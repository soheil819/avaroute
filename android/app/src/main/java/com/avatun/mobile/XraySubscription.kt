package com.avatun.mobile

import android.net.Uri
import android.util.Base64
import okhttp3.HttpUrl
import okhttp3.Response
import okhttp3.ConnectionPool
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.URI
import java.net.UnknownHostException
import java.nio.charset.CodingErrorAction
import java.nio.ByteBuffer
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException

internal object XraySubscription {
    internal const val JSON_PREFIX = "ava-outbound:"
    private const val MAX_BODY = 2 * 1024 * 1024
    private const val MAX_ROWS = 1024
    private val controls = Regex("[\\p{Cc}\\p{Cf}]")
    private val scheme = Regex("^[A-Za-z][A-Za-z0-9+.-]{0,20}://")
    private val base64Chars = Regex("^[A-Za-z0-9+/=_-]+$")
    private val client = OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(7, TimeUnit.SECONDS).readTimeout(7, TimeUnit.SECONDS)
        .callTimeout(14, TimeUnit.SECONDS).build()

    // Ava's configuration endpoint can wait for two upstream reads. A fresh
    // connection also avoids carrying a TLS socket over from the status check.
    private val ordinaryUsageClient = client.newBuilder()
        .connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS)).build()

    private val avaDownloadClient = client.newBuilder()
        .connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS))
        .readTimeout(16, TimeUnit.SECONDS).callTimeout(23, TimeUnit.SECONDS).build()
    // Billing runs over the same tunneled route as subscription download. Avoid
    // carrying a stale TLS socket between the status poll and a payment action.
    private val avaCustomerClient = avaDownloadClient.newBuilder().build()
    private val avaLinkPath = Regex("^/ava/sub/[A-Za-z0-9_-]{43}$")
    private val avaMmdLinkPath = Regex("^/ava/mmd/sub/[A-Za-z0-9_-]{43}$")


    private fun isAvaWrapper(url: HttpUrl): Boolean =
        url.query == null && (avaLinkPath.matches(url.encodedPath) || avaMmdLinkPath.matches(url.encodedPath))
    private fun isAvaWrapperPath(url: HttpUrl): Boolean =
        avaLinkPath.matches(url.encodedPath) || avaMmdLinkPath.matches(url.encodedPath)

    private fun executeSubscriptionRequest(
        request: Request,
        verifiedClient: OkHttpClient,
        timeoutMs: Long? = null,
    ): Response {
        return verifiedClient.newCall(request).apply {
            timeoutMs?.let { timeout().timeout(it, TimeUnit.MILLISECONDS) }
        }.execute()
    }

    private fun Request.Builder.subscriptionIdentity(original:HttpUrl,target:HttpUrl):Request.Builder {
        val headers=try{AvaSubscriptionIdentity.headers(original,target)}
        catch(_:Exception){throw ImportError("E_HWID_STORAGE")}
        headers.forEach { (name,value)->header(name,value) }
        return this
    }

    /** Explicit denial signals are respected even on successful HTTP responses.
     * Never retry without HWID, mutate the ID, or fetch other formats to bypass a device limit. */
    private fun checkHwidResponse(response:Response) {
        fun flag(name:String)=response.header(name)?.trim()?.let{it.equals("true",true)||it=="1"}==true
        when {
            flag("X-Hwid-Blocked")->throw ImportError("E_HWID_BLOCKED")
            flag("X-Hwid-Max-Devices-Reached")->throw ImportError("E_HWID_LIMIT")
            flag("X-Hwid-Not-Supported")->throw ImportError("E_HWID_REQUIRED")
            !response.isSuccessful&&response.header("X-Hwid-Limit")?.trim()?.equals("true",true)==true->throw ImportError("E_HWID_LIMIT")
        }
        // PasarGuard v5.6.0 returns a bounded JSON detail with HTTP 403.
        if(response.code==403&&response.header("Content-Type")?.substringBefore(';')?.trim()?.equals("application/json",true)==true){
            val detail=runCatching {
                val data=response.peekBody(4097).bytes()
                if(data.size>4096)null else JSONObject(strictText(data)).optString("detail")
            }.getOrNull()
            when(detail?.trim()?.lowercase(java.util.Locale.ROOT)){
                "device limit reached"->throw ImportError("E_HWID_LIMIT")
                "hwid header required","hwid required"->throw ImportError("E_HWID_REQUIRED")
                "device blocked"->throw ImportError("E_HWID_BLOCKED")
            }
        }
    }

    data class Row(val name: String, val kind: String, val profile: String?, val nativeConfig: String? = null)
    class ImportError(val code: String) : Exception()

    private fun checkedUrl(value: String, allowHttp: Boolean = false): HttpUrl {
        val raw = value.trim()
        if (raw.length !in 10..8192 || raw.any(Char::isWhitespace)) throw ImportError("E_SUB_URL")
        val parsed = try { URI(raw) } catch (_: Exception) { throw ImportError("E_SUB_URL") }
        val url = raw.toHttpUrlOrNull() ?: throw ImportError("E_SUB_URL")
        val allowedSchemes=if(allowHttp)setOf("http","https") else setOf("https")
        if (parsed.scheme?.lowercase(java.util.Locale.ROOT) !in allowedSchemes || parsed.rawUserInfo != null || url.fragment != null ||
            url.username.isNotEmpty() || url.password.isNotEmpty()) throw ImportError("E_SUB_URL")
        if (isAvaWrapperPath(url) && (!url.isHttps || url.query != null)) throw ImportError("E_AVA_LINK")
        return url
    }

    private data class Downloaded(val body: String, val usage: String?)
    data class Subscription(val rows: List<Row>, val usage: String?)

    // Return only bounded numeric fields; do not retain arbitrary header content.
    fun sanitizedUsage(raw: String?): String? {
        if (raw.isNullOrBlank() || raw.length > 1024) return null
        val allowed = setOf("upload", "download", "total", "expire")
        val fields = linkedMapOf<String, Long>()
        val seen = hashSetOf<String>()
        for (pair in raw.split(';')) {
            val name = pair.substringBefore('=').trim().lowercase(java.util.Locale.ROOT)
            if (name !in allowed) continue
            if (!seen.add(name)) return null
            val value = pair.substringAfter('=', "").trim()
            if (!value.matches(Regex("[0-9]{1,16}"))) continue
            val number = value.toLongOrNull() ?: continue
            if (number <= if (name == "expire") 253402300799L else 9007199254740991L) fields[name] = number
        }
        return fields.entries.joinToString(";") { (k, v) -> "$k=$v" }.ifEmpty { null }
    }

    private fun download(value: String): Downloaded = withOrdinaryResponse(value) { response ->
        val body = response.body ?: throw ImportError("E_SUB_FORMAT")
        if (body.contentLength() > MAX_BODY) throw ImportError("E_SUB_SIZE")
        val buffer = ByteArray(8192)
        val bytes = ByteArrayOutputStream()
        body.byteStream().use { stream ->
            while (true) {
                val n = stream.read(buffer)
                if (n < 0) break
                if (bytes.size() + n > MAX_BODY) throw ImportError("E_SUB_SIZE")
                bytes.write(buffer, 0, n)
            }
        }
        Downloaded(strictText(bytes.toByteArray()), sanitizedUsage(response.header("subscription-userinfo")))
    }

    // Some subscription servers only include usage on GET. Read headers without
    // parsing/downloading the profile list, using exactly the import transport policy.
    fun ordinaryUsage(value: String): String? =
        withOrdinaryResponse(value, usageOnly = true) { response ->
            sanitizedUsage(response.header("subscription-userinfo"))
        }

    private fun <T> withOrdinaryResponse(value: String, usageOnly: Boolean = false, parse: (Response) -> T): T {
        val original = checkedUrl(value, allowHttp = true)
        if (usageOnly && isAvaWrapper(original)) throw ImportError("E_AVA_LINK")
        var url = original
        try {
            repeat(3) { hop ->
                val request = Request.Builder().url(url)
                    .header("User-Agent", "avaTUN/1.4.2 (Android subscription client)")
                    .header("Accept", "text/plain, application/json")
                    .header("Cache-Control", "no-store")
                    .subscriptionIdentity(original,url)
                    .build()
                val next = executeSubscriptionRequest(request, if (usageOnly) ordinaryUsageClient else client).use { response ->
                    checkHwidResponse(response)
                    if (response.code in setOf(301, 302, 303, 307, 308) && hop < 2) {
                        val target = response.header("Location")?.let(url::resolve)
                        val safeScheme = target?.isHttps == true || (target?.scheme=="http" && !original.isHttps)
                        val safePort = target != null && (target.port == original.port ||
                            (original.scheme=="http" && target.isHttps && target.port == 443))
                        if (target == null || !safeScheme || target.host != original.host ||
                            !safePort || target.username.isNotEmpty() ||
                            target.password.isNotEmpty() || target.fragment != null) throw ImportError("E_SUB_REDIRECT")
                        if (usageOnly && isAvaWrapperPath(target)) throw ImportError("E_SUB_REDIRECT")
                        target
                    } else {
                        if (!response.isSuccessful) throw ImportError("E_SUB_HTTP")
                        return parse(response)
                    }
                }
                url = next
            }
        } catch (e: ImportError) { throw e }
        catch (_: SSLException) { throw ImportError("E_SUB_TLS") }
        catch (_: UnknownHostException) { throw ImportError("E_SUB_NETWORK") }
        catch (_: Exception) { throw ImportError("E_SUB_NETWORK") }
        throw ImportError("E_SUB_REDIRECT")
    }

    fun avaService(value: String): String {
        val link = checkedUrl(value)
        val mmd = avaMmdLinkPath.matches(link.encodedPath)
        if ((!mmd && !avaLinkPath.matches(link.encodedPath)) || link.query != null) throw ImportError("E_AVA_LINK")
        val token = link.pathSegments.last()
        val customerPath = if (mmd) "/api/v1/ava-service/mmd/customer" else "/api/v1/ava-service/customer"
        val target = link.newBuilder().encodedPath(customerPath).query(null).build()
        val request = Request.Builder().url(target)
            .header("Authorization", "Bearer " + token)
            .header("Accept", "application/json")
            .header("Cache-Control", "no-store")
            .header("Connection", "close")
        val built = request.build()
        repeat(2) { attempt ->
            val canRetry = attempt == 0
            try {
                avaCustomerClient.newCall(built).execute().use { response ->
                    if (response.code == 503 && canRetry) return@use
                    if (response.code == 404) throw ImportError("E_AVA_LINK")
                    if (!response.isSuccessful) throw ImportError(when (response.code) {
                        429, 503 -> "E_AVA_BUSY"
                        else -> "E_AVA_REQUEST"
                    })
                    if (response.header("Content-Type")?.substringBefore(';')?.lowercase() != "application/json")
                        throw ImportError("E_AVA_REQUEST")
                    val body = response.peekBody(32769).bytes()
                    if (body.size > 32768) throw ImportError("E_AVA_REQUEST")
                    return try { strictText(body) } catch (_: java.nio.charset.CharacterCodingException) {
                        throw ImportError("E_AVA_REQUEST")
                    }
                }
            } catch (_: SSLException) {
                throw ImportError("E_AVA_REQUEST")
            } catch (_: IOException) {
                if (!canRetry) throw ImportError("E_AVA_REQUEST")
            }
            if (canRetry) Thread.sleep(300)
        }
        throw ImportError("E_AVA_REQUEST")
    }

    private fun downloadAva(link: HttpUrl): String {
        val request = Request.Builder().url(link)
            .header("Accept", "text/plain, application/json")
            .header("Cache-Control", "no-store")
            .header("Connection", "close")
            .subscriptionIdentity(link,link)
            .build()
        repeat(2) { attempt ->
            try {
                avaDownloadClient.newCall(request).execute().use { response ->
                    checkHwidResponse(response)
                    if (!response.isSuccessful) throw ImportError(when (response.code) {
                        404, 410 -> "E_SUB_NOT_FOUND"
                        429, 500, 502, 503, 504 -> "E_SUB_UPSTREAM"
                        else -> "E_SUB_HTTP"
                    })
                    val data = response.peekBody((MAX_BODY + 1).toLong()).bytes()
                    if (data.size > MAX_BODY) throw ImportError("E_SUB_SIZE")
                    return strictText(data)
                }
            } catch (_: SSLException) {
                throw ImportError("E_SUB_TLS")
            } catch (e: IOException) {
                if (attempt == 1) {
                    val reason = when {
                        e is java.net.SocketTimeoutException -> "timeout"
                        e is UnknownHostException -> "dns"
                        e.message?.contains("unexpected end", ignoreCase = true) == true -> "end_of_stream"
                        e.message?.contains("newline", ignoreCase = true) == true -> "response_header"
                        else -> e.javaClass.simpleName
                    }
                    android.util.Log.i("AvaSubImport", "Ava download failed: " + reason)
                    throw ImportError("E_SUB_NETWORK")
                }
            }
        }
        throw ImportError("E_SUB_NETWORK")
    }

    private fun readMmd(origin:HttpUrl,url:HttpUrl,accept:String,limit:Int,timeoutMillis:Long):String?{
        val request=Request.Builder().url(url).header("Accept",accept)
            .header("User-Agent","Mozilla/5.0 (Android) AvaClient")
            .header("Cache-Control","no-store").header("Connection","close").subscriptionIdentity(origin,url).build()
        return try{
            executeSubscriptionRequest(request,avaDownloadClient,timeoutMillis).use{response->
                    checkHwidResponse(response)
                    if(!response.isSuccessful)return null
                    val body=response.peekBody((limit+1).toLong()).bytes()
                    if(body.size>limit)return null
                    strictText(body)
                }
        }catch(e:ImportError){if(e.code.startsWith("E_HWID_"))throw e else null}
        catch(_:Exception){null}
    }
    private fun mmdLines(body:String):List<String>{
        val trimmed=body.trim().trimStart('\uFEFF')
        val text=if(trimmed.contains("://"))trimmed else {
            val encoded=trimmed.filterNot(Char::isWhitespace)
            if(encoded.isEmpty()||!base64Chars.matches(encoded))return emptyList()
            runCatching{strictText(Base64.decode(encoded,Base64.DEFAULT))}.getOrElse{
                runCatching{strictText(Base64.decode(encoded,Base64.URL_SAFE))}.getOrElse{return emptyList()}
            }
        }
        return text.lineSequence().map(String::trim).filter{scheme.containsMatchIn(it)}.take(MAX_ROWS+1).toList()
    }
    private fun nativeRow(entry:MmdSubscription.Profile)=Row(entry.title,entry.kind,null,
        entry.args?.let{JSONArray(it).toString()})

    private fun mmdImport(link:HttpUrl,raw:String):List<Row>?{
        val lines=mmdLines(raw)
        if(lines.size>MAX_ROWS)throw ImportError("E_SUB_SIZE")
        val parsedCards=lines.mapNotNull(MmdSubscription::card)
        val hasCarrier=lines.any { MmdSubscription.carrierLabel(it)!=null }
        val maybeHtml=raw.trimStart().startsWith("<")
        if(!hasCarrier&&lines.none{it.startsWith("wireguard://")||it.startsWith("ssh://")}&&
            !(lines.isEmpty()&&(maybeHtml||link.encodedPath.substringBeforeLast('/').endsWith("/sub"))))return null
        val htmlLink=link.newBuilder().removeAllQueryParameters("html").removeAllQueryParameters("view").build()
        val html=if(maybeHtml)raw else readMmd(link,htmlLink,"text/html",MAX_BODY,5000L)
        val page=html?.let { MmdSubscription.page(link,it) }
        if(page==null&&!hasCarrier)return null
        if(page==null&&hasCarrier)throw ImportError("E_MMD_DOWNLOAD")
        if(page!=null&&page.downloads.size>12)throw ImportError("E_SUB_SIZE")
        val stop=System.nanoTime()+TimeUnit.SECONDS.toNanos(16)
        val seen=HashSet<String>()
        val downloaded=page?.downloads.orEmpty().mapNotNull{download->
            val remain=TimeUnit.NANOSECONDS.toMillis(stop-System.nanoTime())
            if(remain<100)return@mapNotNull null
            val config=readMmd(link,download.url,"application/octet-stream, text/plain",262144,remain.coerceAtMost(4000L))
                ?:return@mapNotNull null
            val profile=MmdSubscription.downloaded(download,config,parsedCards)?:return@mapNotNull null
            profile
        }
        val replacedCarriers=downloaded.mapNotNull{it.carrier}.toSet()
        val ordinary=lines.mapIndexedNotNull{index,line->
            val card=MmdSubscription.card(line) ?: if(page!=null)MmdSubscription.legacySsh(line) else null
            if(card!=null){
                if(card in replacedCarriers)return@mapIndexedNotNull null
                val id=card.kind+"|"+card.host.lowercase()+"|"+card.port+"|"+card.user
                val verifiedL2tp=link.isHttps&&page!=null&&card.kind=="L2TP/IPsec"&&
                    parsedCards.filter { it.kind==card.kind&&it.host.equals(card.host,true)&&it.port==card.port&&it.user==card.user }
                        .map { it.pass to it.l2tpPsk }.distinct().size==1
                return@mapIndexedNotNull if(seen.add(id))nativeRow(MmdSubscription.local(card,verifiedL2tp=verifiedL2tp))else null
            }
            if(page!=null&&line.startsWith("wireguard://"))return@mapIndexedNotNull null
            MmdSubscription.carrierLabel(line)?.let{ label->
                return@mapIndexedNotNull nativeRow(MmdSubscription.Profile(label,label,null))
            }
            linkRow(line,index+1)
        }
        val profiles=(ordinary+downloaded.map(::nativeRow)).take(MAX_ROWS)
        // If a verified re-fetch loses a config, treat it as incomplete; never
        // silently replace the last complete encrypted profile set with partial data.
        if(page!=null&&downloaded.size!=page.downloads.size)throw ImportError("E_MMD_DOWNLOAD")
        return profiles.ifEmpty{null}
    }

    /** WG-Mate serves WireGuard in the subscription body but publishes OpenVPN profiles
     * separately at /api/sub/{token}/openvpn.ovpn?n={serverIndex}. */
    private fun wgMateImport(link:HttpUrl,raw:String):List<Row>? {
        if (!Regex("^/sub/[A-Za-z0-9_-]{16,128}$").matches(link.encodedPath)) return null
        val lines=mmdLines(raw)
        if (lines.none { it.startsWith("wireguard://",true) }) return null
        val htmlLink=link.newBuilder().removeAllQueryParameters("html").removeAllQueryParameters("view").build()
        val html=readMmd(link,htmlLink,"text/html",MAX_BODY,5000L) ?: run {
            android.util.Log.i("AvaSubImport","WG-Mate page unavailable")
            return null
        }
        if (!Regex("(?is)<title[^>]*>\\s*WG-Mate\\s*\\|").containsMatchIn(html)) {
            android.util.Log.i("AvaSubImport","WG-Mate title not recognized; bytes=${html.length}")
            return null
        }
        val path="/api/sub/${link.pathSegments.last()}/openvpn.ovpn"
        val profiles=ArrayList<Row>()
        val fingerprints=HashSet<String>()
        val downloadedConfigs=HashSet<Int>()
        val stop=System.nanoTime()+TimeUnit.SECONDS.toNanos(16)
        for(index in 0 until 8) {
            if(TimeUnit.NANOSECONDS.toMillis(stop-System.nanoTime())<100) break
            val target=link.newBuilder().encodedPath(path).query(null)
                .apply { if(index>0)addQueryParameter("n",index.toString()) }.build()
            val config=readMmd(link,target,"application/octet-stream, text/plain",262144,
                TimeUnit.NANOSECONDS.toMillis(stop-System.nanoTime()).coerceAtMost(3500L)) ?: break
            if(!downloadedConfigs.add(config.hashCode())) break
            val imported=wgMateOpenVpn(config,index) ?: continue
            val fingerprint=imported.nativeConfig ?: continue
            if(!fingerprints.add(fingerprint)) break
            profiles += imported
        }
        android.util.Log.i("AvaSubImport","WG-Mate profiles=${profiles.size}; servers queried")
        val wg=lines.mapIndexedNotNull { i,line ->
            linkRow(line,i+1)
        }
        return (wg+profiles).take(MAX_ROWS).ifEmpty{null}
    }

    private fun wgMateOpenVpn(input:String,index:Int):Row? {
        val profile = importOpenVpnProfile(input, requireServerRoleIfMissing = true) ?: return null
        val title="OpenVPN · ${profile.remotes.first().host.take(160)}"
        val args=JSONArray().put(profile.config).put(profile.username).put(profile.password).toString()
        return Row(title,profile.kind,null,args)
    }

    /** Imports this panel's six share links plus its separately rendered OpenVPN/WireGuard/AWG files. */
    private fun panelSubscriptionImport(link:HttpUrl,raw:String):List<Row>? {
        if(link.host!="5.160.131.254"||link.port!=8000||
            !Regex("^/sub/[A-Za-z0-9_-]{16,128}$").matches(link.encodedPath))return null
        val lines=mmdLines(raw)
        val rows=ArrayList<Row>()
        val cards=lines.mapNotNull(MmdSubscription::card)
        lines.forEachIndexed { index,line ->
            val row=MmdSubscription.card(line)?.let { nativeRow(MmdSubscription.local(it)) }
                ?: MmdSubscription.carrierLabel(line)?.let { Row(it,it,null) }
                ?: if(line.startsWith("ssh://",true)) {
                    MmdSubscription.legacySsh(line)?.let { nativeRow(MmdSubscription.local(it)) }
                        ?: linkRow(line,index+1)
                } else linkRow(line,index+1)
            if(row!=null)rows+=row
        }
        val panelNameKinds=setOf("SS","VMESS","VLESS","TROJAN","SSH","WIREGUARD")
        val panelBaseName=rows.firstNotNullOfOrNull { row ->
            if(row.kind.uppercase(java.util.Locale.ROOT) !in panelNameKinds)return@firstNotNullOfOrNull null
            val name=clean(row.name.substringBefore('['))
            val kind=row.kind
            val generated=name.equals(kind,true) ||
                name.matches(Regex("(?i)^${Regex.escape(kind)}\\s+\\d+$")) ||
                name.startsWith("$kind ·",true)
            name.takeIf { it.isNotBlank() && !generated }
        }.orEmpty()
        val infoUrl=link.newBuilder().addPathSegment("info").query(null).build()
        val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(35)
        fun remainingTimeout(maxMillis:Long):Long {
            val remaining=TimeUnit.NANOSECONDS.toMillis(deadline-System.nanoTime())
            if(remaining<=0)throw ImportError("E_PANEL_TIMEOUT")
            return minOf(maxMillis,remaining)
        }
        val info=readMmd(link,infoUrl,"application/json",MAX_BODY,remainingTimeout(5000L))?.let {
            runCatching { JSONObject(it) }.getOrNull()
        } ?: throw ImportError("E_PANEL_INFO")
        val nativeProfiles=panelNativeVpnRows(info,panelBaseName)
        rows+=nativeProfiles
        android.util.Log.i("AvaSubImport","Panel VPN file profiles=${nativeProfiles.size}")
        val token=link.pathSegments.last()
        val page=readMmd(link,link,"text/html",MAX_BODY,remainingTimeout(6000L))
            ?: throw ImportError("E_PANEL_PAGE")
        run {
            val pageBase=link.newBuilder().encodedPath(link.encodedPath.trimEnd('/')+"/").query(null).build()
            val pathPattern=Regex("(?i)^/sub/${Regex.escape(token)}/(ov|wg|awg)/([A-Za-z0-9._%+%-]{1,180}\\.(?:ovpn|conf))$")
            val endpoints=Regex("(?is)\\bhref\\s*=\\s*['\\\"]([^'\\\"<>]{1,2048})['\\\"]").findAll(page).mapNotNull { match ->
                val href=match.groupValues[1].replace("&amp;","&")
                val url=pageBase.resolve(href) ?: return@mapNotNull null
                if(url.host!=link.host || url.port!=link.port || (link.isHttps&&!url.isHttps) ||
                    url.username.isNotEmpty() || url.password.isNotEmpty() || url.fragment!=null)return@mapNotNull null
                val parts=pathPattern.matchEntire(url.encodedPath) ?: return@mapNotNull null
                val folder=parts.groupValues[1].lowercase()
                val filename=parts.groupValues[2]
                if(filename.contains("..")||filename.contains("%2f",true)||filename.contains('/')||filename.contains('\\'))return@mapNotNull null
                folder to Pair(url.newBuilder().query(null).build(),filename)
            }.distinctBy { it.second.first.encodedPath }.take(24).toList()
            for((folder,payload) in endpoints) {
                val (url,filename)=payload
                val config=readMmd(link,url,"application/octet-stream, text/plain",262144,remainingTimeout(5000L))
                    ?: throw ImportError("E_PANEL_DOWNLOAD")
                when(folder) {
                    "ov" -> panelOpenVpn(config,filename,panelBaseName)?.let(rows::add)
                    "wg","awg" -> {
                        val mode=if(folder=="awg")"awg" else "wgc"
                        val downloaded=MmdSubscription.Download(url,"$mode-1-1")
                        val profile=MmdSubscription.downloaded(downloaded,config,cards)
                            ?: throw ImportError("E_PANEL_PROFILE")
                        val exportedEndpoint=profileEndpoint(profile)
                        if(folder=="wg"&&exportedEndpoint!=null&&rows.any {
                            it.kind=="WireGuard"&&rowEndpoint(it)==exportedEndpoint
                        })continue
                        val fileLabel=clean(Uri.decode(filename).substringBeforeLast('.'))
                        val displayProfile=profile.copy(title=fileLabel.ifBlank { profile.title })
                        rows+=nativeRow(displayProfile)
                    }
                }
            }
        }
        android.util.Log.i("AvaSubImport","Multi-protocol panel profiles=${rows.size}")
        return rows.withIndex().distinctBy { (index,row) ->
            val payload=row.profile?:row.nativeConfig
            if(payload!=null) row.kind+"|"+payload else "incomplete|$index"
        }.map { it.value }.take(MAX_ROWS).ifEmpty { null }
    }

    /** The panel's /info endpoint backs the VPN Files tabs shown in its user page. */
    private fun panelNativeVpnRows(info:JSONObject,panelBaseName:String):List<Row> {
        val rows=ArrayList<Row>()
        val supported=listOf("anyconnect" to "OpenConnect","sstp" to "SSTP","ikev2" to "IKEv2")
        for((field,kind) in supported) {
            val records=info.optJSONArray(field)?:continue
            for(index in 0 until minOf(records.length(),64)) {
                val item=records.optJSONObject(index)?:continue
                val server=clean(item.optString("server").ifBlank { item.optString("address") }).take(253)
                val port=item.optString("port").toIntOrNull()?.takeIf { it in 1..65535 }?:continue
                val username=item.optString("username")
                val password=item.optString("password")
                val remark=clean(item.optString("remark"))
                val name=remark.ifBlank { panelBaseName.ifBlank { kind } }
                val endpoint=panelVpnEndpoint(server,port)
                val validCredentials=username.isNotBlank()&&username.length<=256&&
                    password.isNotBlank()&&password.length<=1024&&
                    !controls.containsMatchIn(username)&&!controls.containsMatchIn(password)
                val args=if(endpoint!=null&&validCredentials&&(kind!="IKEv2"||port==500)) when(kind) {
                    "OpenConnect","SSTP"->JSONArray().put(endpoint).put(username).put(password).toString()
                    "IKEv2"->JSONArray().put(server).put(username).put(username).put(password).toString()
                    else->null
                } else null
                rows+=Row(name,kind,null,args)
            }
        }
        return rows
    }

    private fun cleanPanelBaseName(raw:String):String {
        return raw.replace(Regex("(?i)\\{[^{}]*\\}")," ")
            .replace(Regex("(?i)(?:^|[-_\\s])(?:USERNAME|PROTOCOL|TRANSPORT|SERVER_IP)(?=$|[-_\\s])")," ")
            .replace(Regex("[-_\\s]*\\d{1,4}$"),"")
            .replace(Regex("\\s+")," ")
            .trim(' ','-','_','–','·',':','[',']')
            .take(100)
    }

    private fun panelVpnEndpoint(server:String,port:Int):String? {
        val host=server.removeSurrounding("[","]")
        if(host.isBlank()||host.length>253||!Regex("(?i)^[a-z0-9.:-]+$").matches(host)||
            host.startsWith(".")||host.endsWith(".")||".." in host||host.contains("://"))return null
        val authority=if(':' in host)"[$host]" else host
        val endpoint="https://$authority:$port".toHttpUrlOrNull()?:return null
        if(endpoint.port!=port||endpoint.encodedPath!="/"||endpoint.query!=null||endpoint.fragment!=null)return null
        return endpoint.toString().removeSuffix("/")
    }

    private fun panelOpenVpn(input:String,filename:String,panelBaseName:String):Row? {
        val profile=importOpenVpnProfile(input)
        val kind=profile?.kind ?: "OpenVPN"
        val label=clean(filename.substringBeforeLast('.').replace(Regex("[^A-Za-z0-9._ -]"),""))
        val displayName=label.ifBlank { panelBaseName.ifBlank { kind } }
        if(profile==null)return Row(displayName,kind,null)
        val args=JSONArray().put(profile.config).put(profile.username).put(profile.password).toString()
        return Row(displayName,kind,null,args)
    }

    private fun rowEndpoint(row:Row):String? = row.nativeConfig?.let { raw ->
        runCatching { JSONArray(raw).optString(0) }.getOrNull()?.let { config ->
            Regex("(?im)^\\s*Endpoint\\s*=\\s*([^\\s#;]+)").find(config)?.groupValues?.get(1)
        }
    }

    private fun profileEndpoint(profile:MmdSubscription.Profile):String? = profile.args?.firstOrNull()?.let { config ->
        Regex("(?im)^\\s*Endpoint\\s*=\\s*([^\\s#;]+)").find(config)?.groupValues?.get(1)
    }

    private fun rebeccaImport(link: HttpUrl, raw: String): List<Row>? {
        val infoUrl = RebeccaSubscription.infoUrl(link) ?: return null
        val info = readMmd(link,infoUrl, "application/json", MAX_BODY, 4000L) ?: return null
        val stop = System.nanoTime() + TimeUnit.SECONDS.toNanos(12)
        val native = RebeccaSubscription.profiles(link, info) { url ->
            val remaining = TimeUnit.NANOSECONDS.toMillis(stop - System.nanoTime())
            if (remaining < 100) null else readMmd(link,url, "application/octet-stream, text/plain", 131072, remaining.coerceAtMost(4000L))
        } ?: return null
        // The raw response can be a negotiated JSON subset. Prefer the actual
        // same-account share links when the response is JSON; the ordinary raw
        // link feed is unchanged. This exposes auxiliary core profiles even if
        // the HTTP client's User-Agent negotiated the Xray-only export.
        val normalized=raw.trimStart().trimStart('\uFEFF').trimStart()
        val jsonCount=runCatching {
            when {
                normalized.startsWith("[") -> JSONArray(normalized).length()
                normalized.startsWith("{") -> 1
                else -> null
            }
        }.getOrNull()
        val verifiedCanonical = RebeccaSubscription.canonicalLinks(info)
        val canonical=if(jsonCount!=null) verifiedCanonical else null
        val shareSource=canonical?.takeIf { it.lineSequence().count()>jsonCount!! } ?: raw
        val hasPinnedHysteria = mmdLines(shareSource).any { Hysteria2Profile.pinnedRebeccaLink(it) != null }
        val xrayExport = if (hasPinnedHysteria) {
            val remaining = TimeUnit.NANOSECONDS.toMillis(stop - System.nanoTime())
            if (remaining < 100) null else {
                val url = infoUrl.newBuilder().encodedPath(link.encodedPath.trimEnd('/') + "/v2ray-json").build()
                readMmd(link,url, "application/json", MAX_BODY, remaining.coerceAtMost(3500L))
            }
        } else null
        val pinned = xrayExport?.let(::rebeccaPinnedProfiles).orEmpty()
        val base = try {
            parseWith(shareSource, rebeccaWireGuard = true, trustedRebeccaLinks =
                verifiedCanonical?.takeIf { link.isHttps }?.lineSequence()?.toSet().orEmpty()) { line -> Hysteria2Profile.pinnedRebeccaLink(line)?.takeUnless {
                it.address.equals("localhost",true)||it.address.startsWith("127.")||it.address in setOf("0.0.0.0","::1","::")
            }?.let(pinned::get) }
        } catch (e: ImportError) {
            if (e.code != "E_SUB_EMPTY" && e.code != "E_SUB_FORMAT") throw e
            emptyList()
        }
        // Rebecca/rb-panel offers H3 first even on networks which cannot carry
        // QUIC. The owner selected H2 for this recognized subscription family
        // only; leave standalone links, generic JSON and other panels unchanged.
        val compatibleBase = base.map { row ->
            if (row.kind != "MASQUE" || row.profile?.startsWith(JSON_PREFIX) != true) row
            else row.copy(profile = runCatching {
                val outbound = MasqueProfile.project(JSONObject(row.profile.removePrefix(JSON_PREFIX)))
                outbound.getJSONObject("streamSettings").getJSONObject("tlsSettings")
                    .put("alpn", JSONArray().put("h2"))
                (JSON_PREFIX + MasqueProfile.project(outbound).toString())
                    .takeIf { it.length <= XrayIpc.MAX_CONFIG }
            }.getOrNull())
        }
        // The raw Rebecca share supports Xray WireGuard while /info supplies a native profile.
        // Keep those separate; deduplicate only identical same-engine configurations.
        val seen = compatibleBase.mapNotNull { row ->
            row.nativeConfig?.let { row.kind to it }
        }.toMutableSet()
        val additions = native.map(::nativeRow).filter { row ->
            row.nativeConfig?.let { seen.add(row.kind to it) } ?: true
        }
        val existingDns=compatibleBase.filter { it.kind in setOf("DNSTT","VayDNS","SlipStream","MasterDNS","StormDNS","CottenDNS","Soar","DNS Tunnel") }
            .map { Triple(it.kind,it.name,it.profile) }.toMutableSet()
        val dnsAdditions = if(shareSource==verifiedCanonical) emptyList() else verifiedCanonical.orEmpty().lineSequence()
            .filter(DnsCarrierProfile::isLink).map { dnsCarrierRow(it) }
            .filter { existingDns.add(Triple(it.kind,it.name,it.profile)) }.toList()
        if (compatibleBase.size + additions.size + dnsAdditions.size > MAX_ROWS) throw ImportError("E_SUB_SIZE")
        return (compatibleBase + additions + dnsAdditions).ifEmpty { null }
    }

    private fun rebeccaPinnedProfiles(json: String): Map<Hysteria2Profile.PinnedIdentity, String> {
        val root = runCatching { JSONArray(json) }.getOrNull() ?: return emptyMap()
        if (root.length() > MAX_ROWS) return emptyMap()
        val seen = hashSetOf<Hysteria2Profile.PinnedIdentity>()
        val matched = hashMapOf<Hysteria2Profile.PinnedIdentity, String>()
        for (i in 0 until root.length()) {
            val outbounds = root.optJSONObject(i)?.optJSONArray("outbounds") ?: continue
            if (outbounds.length() != 1) continue
            val outbound = outbounds.optJSONObject(0) ?: continue
            val identity = Hysteria2Profile.pinnedRebeccaOutbound(outbound) ?: continue
            if (!seen.add(identity)) {
                matched.remove(identity)
                continue
            }
            val safe = runCatching { checkedOutbound(outbound) }.getOrNull() ?: continue
            val profile = JSON_PREFIX + safe.toString()
            if (profile.length <= XrayIpc.MAX_CONFIG) matched[identity] = profile
        }
        return matched
    }

    fun fetch(value: String): Subscription {
        val link = checkedUrl(value, allowHttp = true)
        val downloaded = if (isAvaWrapper(link)) Downloaded(downloadAva(link), null) else download(value)
        val body = downloaded.body
        return Subscription(panelSubscriptionImport(link, body) ?: rebeccaImport(link, body)
            ?: wgMateImport(link, body) ?: mmdImport(link, body) ?: parse(body), downloaded.usage)
    }


    private fun strictText(bytes: ByteArray): String = Charsets.UTF_8.newDecoder()
        .onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT)
        .decode(ByteBuffer.wrap(bytes)).toString()

    private fun clean(value: String): String = value.replace(controls, "").trim().take(100)

    private fun standaloneOpenVpn(input: String): Row? = importOpenVpnProfile(input)?.let { profile ->
        val args = JSONArray().put(profile.config).put(profile.username).put(profile.password).toString()
        Row("OpenVPN · ${profile.remotes.first().host.take(80)}", profile.kind, null, args)
    }

    fun parse(body: String): List<Row> = parseWith(body) { null }

    private fun parseWith(body: String, rebeccaWireGuard: Boolean = false, trustedRebeccaLinks: Set<String> = emptySet(), substitute: (String) -> String?): List<Row> {
        fun projected(line: String, i: Int, resolverHints: List<String> = emptyList()): Row? {
            if (DnsCarrierProfile.isLink(line)) return dnsCarrierRow(line, resolverHints)
            if (WstunnelProfile.isLink(line)) {
                val name = shareLinkName(line,Uri.parse(line),"WSTUNNEL") ?: "WSTunnel $i"
                val safe = WstunnelProfile.canonical(line)?.takeIf { AvaSingSupport.available() }
                return Row(name,"WSTUNNEL",safe)
            }
            if (StunnelProfile.isLink(line)) {
                val name = shareLinkName(line,Uri.parse(line),"STUNNEL+TLS") ?: "Stunnel $i"
                return Row(name,"STUNNEL+TLS",StunnelProfile.canonical(line,line in trustedRebeccaLinks))
            }
            if (rebeccaWireGuard && line.startsWith("wireguard://", true)) {
                WireGuardXrayProfile.fromLink(line,i)?.let { (name, outbound) ->
                    return Row(name, "WIREGUARD_XRAY", JSON_PREFIX + outbound.toString())
                }
            }
            return linkRow(line, i)?.let { row ->
            if (row.profile == null && row.kind in setOf("HYSTERIA2", "HY2"))
                substitute(line)?.let { row.copy(profile = it) } ?: row
            else row
            }
        }
        val text = body.trim().trimStart('\uFEFF').trim()
        if (text.isEmpty()) throw ImportError("E_SUB_EMPTY")
        if (text.length > MAX_BODY) throw ImportError("E_SUB_SIZE")
        standaloneOpenVpn(body)?.let { return listOf(it) }
        val decoded = if (!text.startsWith("[") && !text.startsWith("{") && !text.contains("://")) {
            val encoded = text.filterNot(Char::isWhitespace)
            if (!base64Chars.matches(encoded)) throw ImportError("E_SUB_FORMAT")
            try { strictText(Base64.decode(encoded, Base64.DEFAULT)) }
            catch (_: Exception) {
                try { strictText(Base64.decode(encoded, Base64.URL_SAFE)) }
                catch (_: Exception) { throw ImportError("E_SUB_FORMAT") }
            }
        } else text
        val content = decoded.trim().trimStart('\uFEFF').trim()
        if (decoded != text) standaloneOpenVpn(decoded)?.let { return listOf(it) }
        val rows = if (content.startsWith("[") || content.startsWith("{")) {
            try {
                when (val json = JSONTokener(content).nextValue()) {
                    is JSONArray -> {
                        if (json.length() > MAX_ROWS) throw ImportError("E_SUB_SIZE")
                        (0 until json.length()).mapNotNull { i -> when(val entry = json.opt(i)) {
                            is JSONObject -> jsonRow(entry, i + 1)
                            is String -> projected(entry.trim(), i + 1)
                            else -> Row("کانفیگ ${i + 1}", "JSON", null)
                        } }
                    }
                    is JSONObject -> listOf(jsonRow(json, 1))
                    else -> emptyList()
                }
            } catch (e: ImportError) { throw e }
            catch (_: Exception) { throw ImportError("E_SUB_FORMAT") }
        } else {
            if (content.startsWith("<")) throw ImportError("E_SUB_FORMAT")
            val candidates = mutableListOf<Pair<String, MutableList<String>>>()
            var acceptResolverHints=false
            for(line in content.lineSequence().map(String::trim)) {
                if(scheme.containsMatchIn(line)) {
                    acceptResolverHints=false
                    if(line.startsWith("http://",true)||line.startsWith("https://",true)) continue
                    candidates += line to mutableListOf<String>()
                    acceptResolverHints=DnsCarrierProfile.isLink(line)
                    if(candidates.size>MAX_ROWS)throw ImportError("E_SUB_SIZE")
                } else if(acceptResolverHints && line.isNotBlank()) {
                    val hints = DnsCarrierProfile.resolverLine(line)
                    if(hints.isEmpty())acceptResolverHints=false
                    else {
                        val target = candidates.last().second
                        val fresh=hints.filterNot(target::contains)
                        if(target.size + fresh.size > 16)throw ImportError("E_SUB_SIZE")
                        target += fresh
                    }
                }
            }
            candidates.mapIndexedNotNull { i, (link,hints) -> projected(link, i+1, hints) }
        }
        if (rows.isEmpty()) throw ImportError("E_SUB_EMPTY")
        return rows
    }

    private val shareKinds = setOf("vless", "vmess", "trojan", "ss", "socks", "socks5", "hy2", "hysteria2")
    private val protocols = setOf("vless", "vmess", "trojan", "shadowsocks", "socks", "hysteria", "masque", "wireguard")
    private val transportFields = setOf("xhttpSettings", "splithttpSettings", "rawSettings", "tcpSettings",
        "wsSettings", "grpcSettings", "httpupgradeSettings", "httpSettings", "kcpSettings", "hysteriaSettings")
    private val transports = setOf("xhttp", "splithttp", "raw", "tcp", "ws", "grpc", "httpupgrade", "http", "h2", "kcp", "hysteria")

    fun isShareLink(text: String): Boolean {
        if(DnsCarrierProfile.isLink(text) || text.trimStart().startsWith("{")) {
            return DnsCarrierProfile.parse(text)?.let { DnsCarrierProfile.available(it.kind) } == true
        }
        if (text.length !in 10..XrayIpc.MAX_CONFIG || text.any(Char::isWhitespace)) return false
        if (MmdSubscription.carrierLabel(text)=="L2TP/IPsec") return false
        if (StunnelProfile.isLink(text)) return StunnelProfile.canonical(text) != null
        if (AvaSingProfile.isLink(text)) return AvaSingSupport.available() && (!text.startsWith("naive+",true) || BuildConfig.AVA_NAIVE && text.startsWith("naive+https://",true)) && AvaSingProfile.parse(text) != null
        if (MasqueProfile.isLink(text)) return MasqueProfile.fromLink(text) != null
        if (Hysteria2Profile.normalizeLink(text) != null) return (AvaSingSupport.hysteriaAvailable() && AvaHysteriaProfile.parse(text)!=null) || Hysteria2Profile.safeLink(text)
        return scheme.find(text)?.value?.removeSuffix("://") in shareKinds
    }


    // Some subscription generators wrap quota/expiry banners in dummy share
    // links. Recognize the explicit banner, not countries, IPs or arbitrary labels.
    private val quotaBanner = Regex("""(?:^|\s)مانده[ٔ‌ی]?[\s\u200c]+حجم[\s\u200c]+و[\s\u200c]+تاریخ(?:$|[\s:：|·])""")
    private val quotaValue = Regex("""∞|\b(?:day|days|gb|tb|mb)\b|نامحدود|منقضی""", RegexOption.IGNORE_CASE)

    private fun isQuotaBanner(name: String): Boolean {
        val normalized = name.replace('ي', 'ی').replace('ك', 'ک')
        return quotaBanner.containsMatchIn(normalized) && quotaValue.containsMatchIn(normalized)
    }

    private val profileNameKeys=listOf("remarks","remark","ps","name","title","tag","config-name")
    private fun isGeneratedProfileName(name:String,kind:String):Boolean =
        name.equals("Subscription profile",true) || name.equals(kind,true) ||
            Regex("^${Regex.escape(kind)}\\s+\\d+$",RegexOption.IGNORE_CASE).matches(name)
    private fun metadataName(uri:Uri):String? {
        val params=runCatching { uri.queryParameterNames }.getOrNull()?:return null
        for(key in profileNameKeys) {
            val actual=params.firstOrNull { it.equals(key,true) }?:continue
            clean(uri.getQueryParameter(actual).orEmpty()).takeIf(String::isNotBlank)?.let{return it}
        }
        return null
    }
    private fun vmessName(link:String):String?=runCatching {
        val encoded=link.substringAfter("://").substringBefore('#').substringBefore('?')
        val bytes=runCatching { Base64.decode(encoded,Base64.DEFAULT) }.getOrElse {
            Base64.decode(encoded,Base64.URL_SAFE)
        }
        val json=JSONObject(strictText(bytes))
        profileNameKeys.asSequence().map { key->clean(json.optString(key,"")) }
            .firstOrNull(String::isNotBlank)
    }.getOrNull()
    private fun shareLinkName(link:String,uri:Uri,kind:String):String? {
        val fragmentName=clean(uri.fragment.orEmpty()).takeIf { it.isNotBlank()&&!isGeneratedProfileName(it,kind) }
        val payloadName=if(kind=="VMESS") vmessName(link) else null
        return fragmentName ?: payloadName?.takeUnless { isGeneratedProfileName(it,kind) }
            ?: metadataName(uri)?.takeUnless { isGeneratedProfileName(it,kind) }
    }

    /** Standalone native links are not Xray profiles; route them through
     * the same validated profile import and engine selection used by subscriptions. */
    fun standaloneNativeRow(link: String, number: Int = 1): Row? {
        if(link.startsWith("tg://",true)) {
            return if(RebeccaSubscription.validMTProtoLink(link))
                Row("MTProto","MTProto",null,JSONArray().put(link).toString()) else null
        }

        if(link.startsWith("softether://",true)) {
            val p = SoftEtherSstpProfile.parse(link)
                ?: return Row("SoftEther $number", "SOFTETHER", null)
            return nativeRow(MmdSubscription.Profile(SoftEtherSstpProfile.KIND, p.title,
                listOf(p.endpoint, p.username, p.password)))
        }
        if(link.startsWith("ssh://",true)) {
            val card = MmdSubscription.shareSsh(link) ?: MmdSubscription.legacySsh(link) ?: return null
            val row = nativeRow(MmdSubscription.local(card))
            val title=runCatching { shareLinkName(link,Uri.parse(link),"SSH") }.getOrNull()
                ?.takeUnless { candidate -> candidate.contains(card.user) || card.pass?.let { candidate.contains(it) }==true }
            return row.copy(name=title ?: "SSH $number")
        }
        if(link.startsWith("smartdns://",true)) return runCatching {
            val uri=java.net.URI(link)
            require(uri.rawUserInfo==null && uri.rawQuery==null && uri.rawPath.orEmpty() in setOf("","/"))
            val host=uri.host?:error("host")
            require(uri.port in 1..65535)
            val endpoint=JustDnsVpn.parseResolver("$host:${uri.port}")?:error("resolver")
            Row("SmartDNS","SmartDNS",null,JSONArray().put(endpoint).toString())
        }.getOrNull()
        if(link.startsWith("wireguard://",true)) {
            val profile = WireGuardSubscriptionLink.parse(link, number) ?: return null
            return Row(profile.name, "WireGuard", null, JSONArray().put(profile.config).toString())
        }
        return null
    }

    private fun dnsCarrierRow(link: String, hints: List<String> = emptyList()): Row {
        val p = DnsCarrierProfile.parse(link,hints)
        if(p==null) {
            val kind = DnsCarrierProfile.advertisedKind(link)
            return Row(kind,kind,null)
        }
        return Row(p.title,p.displayKind,runCatching { p.canonicalLink() }.getOrNull()?.takeIf { DnsCarrierProfile.available(p.kind) })
    }

    private fun linkRow(link: String, number: Int): Row? {
        if(DnsCarrierProfile.isLink(link))return dnsCarrierRow(link)
        // A descriptive L2TP card is not a valid Trojan runtime profile. Without
        // the verified MMD source, keep only the protocol label, never its secret.
        if(MmdSubscription.carrierLabel(link)=="L2TP/IPsec")return Row("L2TP/IPsec","L2TP/IPsec",null)
        standaloneNativeRow(link, number)?.let { return it }
        val kind = scheme.find(link)?.value?.removeSuffix("://")?.uppercase()?.let { if(it=="MIERUS")"MIERU" else if(it=="TT")"TRUSTTUNNEL" else if(it=="SQ")"SHADOWQUIC" else if(it.startsWith("NAIVE+"))"NAIVE" else it } ?: return null
        val uri = Uri.parse(link)
        val name = shareLinkName(link,uri,kind) ?: "$kind $number"
        if (isQuotaBanner(name)) return Row(name, "INFO", null)
        if (MasqueProfile.isLink(link)) return Row(name, "MASQUE", MasqueProfile.fromLink(link)
            ?.let { JSON_PREFIX + it.toString() }?.takeIf { it.length <= XrayIpc.MAX_CONFIG })
        if(AvaSingSupport.hysteriaAvailable() && AvaHysteriaProfile.parse(link)!=null)
            return Row(name,"HYSTERIA2-NATIVE",Hysteria2Profile.normalizeLink(link))
        val allowed = isShareLink(link) && runCatching {
            listOf("allowInsecure", "insecure", "skip-cert-verify").none {
                uri.getQueryParameter(it)?.lowercase() in setOf("1", "true", "yes")
            }
        }.getOrDefault(false)
        return Row(name, kind, if (allowed) Hysteria2Profile.normalizeLink(link) ?: link else null)
    }

    private fun jsonRow(profile: JSONObject, number: Int): Row {
        if(DnsCarrierProfile.isJson(profile)) {
            val p = DnsCarrierProfile.parseJson(profile)
            val kind = p?.displayKind ?: DnsCarrierProfile.displayKind(profile.optString("type")) ?: "DNS Tunnel"
            return Row(p?.title ?: kind,kind,p?.let { runCatching { it.canonicalLink() }.getOrNull()?.takeIf { _ -> DnsCarrierProfile.available(it.kind) } })
        }
        val outbounds = profile.optJSONArray("outbounds")
        val primary = outbounds?.optJSONObject(0) ?: profile
        val knownHelper = setOf("freedom", "blackhole", "dns")
        val independent = outbounds == null || (1 until outbounds.length()).all {
            outbounds.optJSONObject(it)?.optString("protocol") in knownHelper
        }
        val protocol = clean(primary.optString("protocol", "JSON")).uppercase().ifEmpty { "JSON" }.let { if (it == "WIREGUARD") "WIREGUARD_XRAY" else it }
        val name = profileNameKeys.asSequence().map { key->clean(profile.optString(key,"")) }
            .firstOrNull(String::isNotBlank)
            ?: profileNameKeys.asSequence().map { key->clean(primary.optString(key,"")) }
                .firstOrNull(String::isNotBlank)
            ?: "$protocol $number"
        if (isQuotaBanner(name)) return Row(name, "INFO", null)
        val encoded = try {
            if (!independent) null else (JSON_PREFIX + checkedOutbound(primary).toString())
                .takeIf { it.length <= XrayIpc.MAX_CONFIG }
        } catch (_: Exception) { null }
        return Row(name, protocol, encoded)
    }

    /** VLESS native Encryption is an authenticated transport independently of TLS.
     * Permit the pinned Xray core's exact native ML-KEM/X25519 key format only.
     * Never permit plain VLESS (encryption=none) without TLS/REALITY. */
    private fun nativeEncryptedVless(settings:JSONObject):Boolean = runCatching {
        val account=if(settings.has("vnext")){
            val next=settings.getJSONArray("vnext");require(next.length()==1)
            val users=next.getJSONObject(0).getJSONArray("users");require(users.length()==1)
            users.getJSONObject(0)
        }else settings
        val encryption=account.getString("encryption")
        val parts=encryption.split('.')
        require(parts.size == 4 && parts[0]=="mlkem768x25519plus" && parts[1]=="native" && parts[2] in setOf("0rtt","1rtt"))
        require(parts.drop(3).all{key->
            key.matches(Regex("[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{1579}")) &&
                Base64.decode(key,Base64.URL_SAFE).size in setOf(32,1184)
        })
        true
    }.getOrDefault(false)

    // Imported configuration is treated as data. Never forward root listeners,
    // observatories, DNS overrides or environment options from a subscription.
    fun checkedOutbound(primary: JSONObject): JSONObject {
        val protocol = primary.optString("protocol")
        require(protocol in protocols && !primary.has("proxySettings") && !primary.has("sendThrough"))
        if (protocol == "masque") return MasqueProfile.project(primary)
        if (protocol == "wireguard") return WireGuardXrayProfile.project(primary)
        val settings = primary.optJSONObject("settings") ?: error("missing outbound settings")
        val src = primary.optJSONObject("streamSettings")
        val safe = JSONObject().put("protocol", protocol).put("settings", settings)
        val security = src?.optString("security", "none") ?: "none"
        require(security != "none" || protocol in setOf("vmess", "shadowsocks", "socks") ||
            (protocol=="vless" && nativeEncryptedVless(settings)))
        require(!settings.has("reverse") && !settings.has("proxySettings") && !settings.has("dialerProxy"))
        if (protocol == "hysteria") {
            val stream = requireNotNull(src)
            Hysteria2Profile.checkTransport(settings, stream)
            safe.put("streamSettings", checkedStream(stream, false, hysteria2 = true))
        } else if (src != null) safe.put("streamSettings", checkedStream(src, false))
        primary.optJSONObject("mux")?.let { mux ->
            require(mux.keys().asSequence().all { it in setOf("enabled", "concurrency", "xudpConcurrency", "xudpProxyUDP443") })
            safe.put("mux", mux)
        }
        return safe
    }

    private fun checkedStream(stream: JSONObject, isDownload: Boolean, hysteria2: Boolean = false): JSONObject {
        val network = stream.optString("network", if (isDownload) "xhttp" else "raw")
        val security = stream.optString("security", "none")
        require(network in transports && security in setOf("tls", "reality", "none"))
        // Xray's split dialer expects a SplitHTTP transport for the download leg.
        require(!isDownload || network in setOf("xhttp", "splithttp"))
        val keys = transportFields + setOf("network", "security", "realitySettings", "tlsSettings")
        require(stream.keys().asSequence().all { it in keys || (isDownload && it in setOf("address", "port")) ||
            (hysteria2 && it == "finalmask") })
        val safe = JSONObject().put("network", network).put("security", security)
        if (hysteria2 && !stream.isNull("finalmask")) safe.put("finalmask", stream.getJSONObject("finalmask"))
        if (isDownload) {
            require(security in setOf("tls", "reality"))
            val host = stream.optString("address")
            require(host.length in 1..253 && !host.any { it.isWhitespace() || it in "/@?#" })
            val port = stream.optInt("port")
            require(port in 1..65535)
            safe.put("address", host).put("port", port)
        }
        if (security == "tls") {
            val tls = JSONObject(stream.optJSONObject("tlsSettings")?.toString() ?: "{}")
            require(!tls.optBoolean("allowInsecure"))
            if (hysteria2 && tls.has("show")) {
                require(tls.opt("show") == false)
                tls.remove("show")
            }
            require(tls.keys().asSequence().all { it in setOf("serverName", "alpn", "fingerprint", "minVersion",
                "maxVersion", "allowInsecure", "echConfigList", "pinnedPeerCertificateChainSha256",
                "pinnedPeerCertSha256", "verifyPeerCertInNames") || (hysteria2 && it == "verifyPeerCertByName") })
            safe.put("tlsSettings", tls.put("allowInsecure", false))
        } else if (security == "reality") {
            val reality = JSONObject(stream.getJSONObject("realitySettings").toString())
            require(reality.keys().asSequence().all { it in setOf("fingerprint", "serverName", "password",
                "publicKey", "shortId", "spiderX", "mldsa65Verify", "show") })
            safe.put("realitySettings", reality.put("show", false))
        }
        for (field in transportFields) {
            if (!stream.has(field)) continue
            val options = JSONObject(stream.getJSONObject(field).toString())
            val extra = options.optJSONObject("extra")
            val outerDownload = options.has("downloadSettings")
            if (outerDownload || extra?.has("downloadSettings") == true) {
                require(!isDownload && field in setOf("xhttpSettings", "splithttpSettings"))
                require(!(outerDownload && extra?.has("downloadSettings") == true))
                if (options.has("extra") && options.isNull("extra")) options.remove("extra")
                require(!options.has("extra") || extra != null)
                val owner = if (outerDownload) options else requireNotNull(extra)
                val checked = checkedStream(owner.getJSONObject("downloadSettings"), true)
                // When extra exists, the pinned core reads settings from extra and
                // keeps only host/path/mode from the outer object. Preserve the
                // validated download leg instead of silently turning into one route.
                if (outerDownload && extra != null) {
                    options.remove("downloadSettings")
                    extra.put("downloadSettings", checked)
                } else owner.put("downloadSettings", checked)
            }
            safe.put(field, options)
        }
        return safe
    }
}
