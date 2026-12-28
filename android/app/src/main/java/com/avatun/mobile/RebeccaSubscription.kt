package com.avatun.mobile

import com.wireguard.config.Config
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject
import android.net.Uri

/** Rebecca's documented subscription /info gives access profiles omitted from
 * the ordinary share-link response. Treat it as data, never as a web page. */
internal object RebeccaSubscription {
    private const val MAX_ITEMS = 128
    private val controls = Regex("[\\p{Cc}\\p{Cf}]")
    private val path = Regex("^/sub/[A-Za-z0-9_-]{16,128}/?$")
    private val safeTag = Regex("[A-Za-z0-9._-]{1,160}")
    private val remoteHost = Regex("[A-Za-z0-9_.:\\[\\]-]{1,253}")

    fun infoUrl(link: HttpUrl): HttpUrl? =
        link.takeIf { it.isHttps && it.query == null && path.matches(it.encodedPath) }
            ?.newBuilder()?.encodedPath(link.encodedPath.trimEnd('/') + "/info")?.build()

    private fun array(value: JSONObject, field: String): List<JSONObject> {
        val records = value.optJSONArray(field) ?: return emptyList()
        if (records.length() > MAX_ITEMS) throw XraySubscription.ImportError("E_SUB_SIZE")
        return (0 until records.length()).mapNotNull(records::optJSONObject)
    }

    private fun text(obj: JSONObject, key: String, max: Int): String? =
        (obj.opt(key) as? String)?.takeIf { it.isNotBlank() && it.length <= max && !controls.containsMatchIn(it) }

    private fun title(obj: JSONObject, fallback: String) =
        sequenceOf("remark", "host_name", "filename", "host_tag")
            .mapNotNull { text(obj, it, 512)?.trim()?.take(100) }.firstOrNull() ?: fallback

    private fun downloadUrl(base: HttpUrl, value: String, folder: String, extension: String): HttpUrl? {
        val link = base.resolve(value) ?: return null
        if (!link.isHttps || link.host != base.host || link.port != base.port ||
            link.username.isNotEmpty() || link.password.isNotEmpty() || link.query != null || link.fragment != null) return null
        val prefix = base.encodedPath.trimEnd('/') + "/$folder/"
        if (!link.encodedPath.startsWith(prefix) || !link.encodedPath.endsWith(extension)) return null
        val tag = link.encodedPath.removePrefix(prefix).removeSuffix(extension)
        if (!safeTag.matches(tag)) return null
        return link
    }

    fun validMTProtoLink(link:String):Boolean=runCatching{
        require(link.length in 10..4096 && !controls.containsMatchIn(link))
        val uri=Uri.parse(link)
        require(uri.scheme=="tg"&&uri.host=="proxy"&&uri.path.isNullOrEmpty()&&uri.fragment==null)
        require(uri.queryParameterNames==setOf("server","port","secret")&&uri.queryParameterNames.all{uri.getQueryParameters(it).size==1})
        val host=uri.getQueryParameter("server").orEmpty()
        require(remoteHost.matches(host)&&uri.getQueryParameter("port")?.toIntOrNull() in 1..65535)
        require(uri.getQueryParameter("secret").orEmpty().matches(Regex("(?i)[0-9a-f]{32,1024}")))
        true
    }.getOrDefault(false)

    private fun credentials(obj: JSONObject): Pair<String, String>? {
        val user = text(obj, "username", 256) ?: return null
        val password = text(obj, "password", 1024) ?: return null
        return user to password
    }

    private fun remote(obj: JSONObject, protocol: String, kind: String): MmdSubscription.Profile {
        val host = text(obj, "server", 253)?.takeIf(remoteHost::matches)
        val port = obj.optInt("port", -1)
        val login = credentials(obj)
        val args = if (host == null || obj.optString("protocol") != protocol ||
            obj.optString("auth_mode") != "password" || login == null) null else when (kind) {
            "IKEv2" -> if (port == 500) listOf(host.removeSurrounding("[", "]"), host.removeSurrounding("[", "]"), login.first, login.second) else null
            else -> if (port in 1..65535) runCatching {
                // New Rebecca emits server/address as host:port for these
                // protocols while older versions emit just the hostname.
                // Normalize only if any embedded port agrees with the explicit port.
                fun endpoint(value:String):HttpUrl? {
                    val plain=runCatching { HttpUrl.Builder().scheme("https").host(value).port(port).build() }.getOrNull()
                    if(plain!=null)return plain
                    return "https://$value".toHttpUrlOrNull()?.takeIf { candidate->
                        candidate.port==port && candidate.username.isEmpty() && candidate.password.isEmpty() &&
                         candidate.encodedPath=="/" && candidate.query==null && candidate.fragment==null
                    }
                }
                val url=endpoint(host)?:error("invalid server")
                text(obj,"address",253)?.let{require(endpoint(it)==url)}
                listOf(url.toString(), login.first, login.second)
            }.getOrNull() else null
        }
        return MmdSubscription.Profile(kind, title(obj, kind), args)
    }

    /** Rebecca exposes credentials and the public standard ports in /info.
     * tunnel_port is the server's internal tunnel listener, not a dial port.
     * Never enable bare L2TP or infer missing PSK from another profile. */
    private fun l2tp(obj:JSONObject):MmdSubscription.Profile {
        val kind="L2TP/IPsec"
        val host=text(obj,"server",253)
        val address=obj.opt("address")
        val login=credentials(obj)
        val psk=text(obj,"ipsec_psk",1024)
        fun port(key:String,expected:Int)=(obj.opt(key) as? Number)?.toDouble()==expected.toDouble()
        val validModes=(obj.opt("protocol") in listOf(null,"l2tp","l2tp/ipsec"))&&
            (obj.opt("auth_mode") in listOf(null,"password","psk"))&&
            (obj.opt("ipsec_enable") in listOf(null,true))&&(obj.opt("ipsecEnable") in listOf(null,true))
        val args=if(host!=null&&(address==null||address==host)&&login!=null&&psk!=null&&validModes&&
            port("port",1701)&&port("ike_port",500)&&port("natt_port",4500))
            MmdSubscription.validL2tpArgs(host,login.first,login.second,psk) else null
        val rawTitle=title(obj,kind)
        // Never surface a PSK/password accidentally included in a panel-provided label.
        val secrets=listOfNotNull(text(obj,"password",1024),psk)
        val safeTitle=rawTitle.takeUnless { candidate->secrets.any { candidate.contains(it) } } ?: kind
        return MmdSubscription.Profile(kind,safeTitle,args)
    }

    internal fun openVpn(name: String, config: String): MmdSubscription.Profile {
        val profile = importOpenVpnProfile(config)
            ?: return MmdSubscription.Profile("OpenVPN", name, null)
        return MmdSubscription.Profile(profile.kind, name, listOf(profile.config, profile.username, profile.password))
    }

    private fun wireGuardConfig(body: String?): String? = body
        ?.takeIf { it.length in 1..131072 && '\u0000' !in it }
        ?.let { runCatching { Config.parse(it.reader().buffered()).takeIf { cfg -> cfg.peers.isNotEmpty() }?.toWgQuickString() }.getOrNull() }

    /** The panel may negotiate Xray JSON (only its supported Xray core subset)
     * on the main URL. Its same-origin authenticated /info user.links is the
     * canonical share-link feed for other engines. Never derive missing keys
     * from the user object or follow URLs in the link list. */
    fun canonicalLinks(json: String): String? = runCatching {
        val links=JSONObject(json).optJSONObject("user")?.optJSONArray("links") ?: return null
        if(links.length() !in 1..1024) return null
        val schemePattern=Regex("^[A-Za-z][A-Za-z0-9+.-]{0,20}://")
        val rows=(0 until links.length()).map { index ->
            val line=links.opt(index) as? String ?: return null
            require(line.length in 10..32768 && !controls.containsMatchIn(line) && line.none(Char::isWhitespace))
            val scheme=schemePattern.find(line)?.value?.lowercase() ?: return null
            require(scheme !in setOf("http://","https://","file://","javascript://","data://"))
            line
        }
        require(rows.sumOf { it.length+1 } <= 2*1024*1024)
        rows.joinToString("\n")
    }.getOrNull()

    fun profiles(base: HttpUrl, json: String, download: (HttpUrl) -> String?): List<MmdSubscription.Profile>? {
        val root = runCatching { JSONObject(json) }.getOrNull() ?: return null
        val openvpn = root.optJSONObject("openvpn") ?: return null
        val wg = root.optJSONObject("wireguard") ?: return null
        if (root.optJSONObject("user") == null || openvpn.optJSONArray("profiles") == null ||
            wg.optJSONArray("profiles") == null || root.optJSONArray("ikev2") == null ||
            root.optJSONArray("l2tp") == null || root.optJSONArray("anyconnect") == null) return null
        val ovRecords = array(openvpn, "profiles")
        // Budget is enforced by the caller as well. Preserve metadata when a file is unavailable.
        val fetched = mutableMapOf<HttpUrl, String?>()
        fun body(rec: JSONObject, folder: String, extension: String): String? {
            val url = text(rec, "download_url", 8192)?.let { downloadUrl(base, it, folder, extension) } ?: return null
            if (url in fetched) return fetched[url]
            if (fetched.size >= 12) return null
            return download(url).also { fetched[url] = it }
        }
        return buildList {
            addAll(array(wg, "profiles").map { rec ->
                val link = text(rec, "link", 8192)?.let { WireGuardSubscriptionLink.parse(it, 1) }
                val config = link?.config ?: wireGuardConfig(textMultiline(rec, "body"))
                    ?: wireGuardConfig(body(rec, "wg", ".conf"))
                MmdSubscription.Profile("WireGuard", title(rec, "WireGuard"), config?.let(::listOf))
            })
            root.optJSONObject("amneziawg")?.let { awg ->
                for (rec in array(awg, "profiles")) {
                    val body = textMultiline(rec, "body") ?: body(rec, "awg", ".conf")
                    // Use the existing AmneziaWG parser guard, not the WireGuard engine.
                    val profile = body?.let {
                        MmdSubscription.downloaded(MmdSubscription.Download(base, "awg-rebecca"), it, emptyList())
                    }
                    add(MmdSubscription.Profile("AmneziaWG", title(rec, "AmneziaWG"), profile?.args))
                }
            }
            for ((field, kind) in listOf("ikev2" to "IKEv2", "anyconnect" to "OpenConnect", "sstp" to "SSTP")) {
                addAll(array(root, field).map { remote(it, field, kind) })
            }
            addAll(array(root, "l2tp").map(::l2tp))
            for ((field, kind) in listOf("pptp" to "PPTP", "gre" to "GRE")) {
                // Metadata only: never store unused legacy authentication material.
                addAll(array(root, field).map { MmdSubscription.Profile(kind, title(it, kind), null) })
            }
            for (rec in array(root, "mtproto")) {
                val link = text(rec, "link", 4096)
                val host = text(rec, "server", 253)
                val port = rec.optInt("port",-1)
                val secret = text(rec,"secret",1024)
                val valid = runCatching {
                    require(validMTProtoLink(link?:error("link")))
                    val parsed=Uri.parse(link)
                    parsed.scheme=="tg" && parsed.host=="proxy" && parsed.path.isNullOrEmpty() && parsed.fragment==null &&
                        parsed.queryParameterNames==setOf("server","port","secret") &&
                        parsed.queryParameterNames.all { parsed.getQueryParameters(it).size==1 } &&
                        host!=null && remoteHost.matches(host) && parsed.getQueryParameter("server")==host &&
                        port in 1..65535 && parsed.getQueryParameter("port")==port.toString() &&
                        secret!=null && secret.matches(Regex("(?i)[0-9a-f]{32,1024}")) && parsed.getQueryParameter("secret")==secret
                }.getOrDefault(false)
                add(MmdSubscription.Profile("MTProto","MTProto",if(valid)listOf(link!!)else null))
            }
            // SmartDNS is DNS-only; no registration of the account's IP slots is performed.
            for(rec in array(root,"smartdns")){
                val host=text(rec,"server",253)
                val port=rec.optInt("dns_port", -1)
                val endpoint=if(host!=null && port in 1..65535 && rec.optString("mode")=="smartdns")
                    JustDnsVpn.parseResolver("$host:$port") else null
                add(MmdSubscription.Profile("SmartDNS",title(rec,"SmartDNS"),endpoint?.let(::listOf)))
            }
            for (rec in ovRecords) {
                val name = title(rec, "OpenVPN")
                val profile = (textMultiline(rec, "body") ?: body(rec, "ov", ".ovpn"))?.let { openVpn(name, it) }
                add(profile ?: MmdSubscription.Profile("OpenVPN", name, null))
            }
        }
    }

    private fun textMultiline(obj: JSONObject, key: String) =
        (obj.opt(key) as? String)?.takeIf { it.length in 1..131072 && '\u0000' !in it }
}
