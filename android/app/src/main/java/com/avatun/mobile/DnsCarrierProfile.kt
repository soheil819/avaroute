// SPDX-License-Identifier: GPL-3.0-or-later
package com.avatun.mobile

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.net.URI
import java.net.InetAddress
import java.net.Inet6Address
import java.net.URLDecoder
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.cert.CertificateFactory
import java.util.Base64
import java.util.Locale

/** Strict import boundary for independent DNS tunnel engines. Profiles do not
 * name native executables, local listeners, protect sockets or runtime paths.
 * Missing resolver lists are deliberately empty: only the service's verified
 * physical network may supply them. No hardcoded public resolver fallback. */
internal object DnsCarrierProfile {
    private const val MAX = 32768
    private val titles = linkedMapOf("dnstt" to "DNSTT", "vaydns" to "VayDNS",
        "slipstream" to "SlipStream", "masterdns" to "MasterDNS", "stormdns" to "StormDNS",
        "cottendns" to "CottenDNS", "soar" to "Soar")
    private val schemes = setOf("dnst", "slipnet", "masterdns", "stormdns", "cottendns", "soar")
    private val controls = Regex("[\\p{Cc}\\p{Cf}]")
    private val hex64 = Regex("[0-9a-fA-F]{64}")
    private val label = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
    private val recordTypes = setOf("txt","cname","a","aaaa","mx","ns","srv")
    private val masterOptions = setOf("BASE_ENCODE_DATA", "UPLOAD_COMPRESSION_TYPE", "DOWNLOAD_COMPRESSION_TYPE","RESOLVER_BALANCING_STRATEGY","MICRO_BURST_TEST_ENABLED","RESOLVER_TRANSPORT")
    private val cottenBooleans = setOf("LEGACY_SESSION_ID","FAST_CONNECT","ADAPTIVE_DUPLICATION","DNS_EDNS_COOKIE","MTU_ADAPTIVE_GROUPING")
    private val cottenStrings = mapOf("STARTUP_MODE" to setOf("resolvers"),"CONFIG_PRESET" to setOf("default","speed","survival","tcp-survival"),
        "TUNNEL_MODE" to setOf("legacy","cottenmax"),"RESOLVER_IP_MODE" to setOf("auto","dual","ipv4","ipv6"),
        "RESOLVER_TRANSPORT" to setOf("udp","tcp","auto"))
    private val cottenInts = mapOf("MIN_UPLOAD_MTU" to 20..512,"MAX_UPLOAD_MTU" to 20..512,
        "MIN_DOWNLOAD_MTU" to 100..4096,"MAX_DOWNLOAD_MTU" to 100..4096,
        "RESOLVER_UDP_CONNECTION_POOL_SIZE" to 1..128,"STREAM_QUEUE_INITIAL_CAPACITY" to 1..4096,
        "ORPHAN_QUEUE_INITIAL_CAPACITY" to 1..4096,"DNS_RESPONSE_FRAGMENT_STORE_CAPACITY" to 1..4096,
        "MTU_BACKGROUND_PARALLELISM" to 1..8,"QNAME_LABEL_LENGTH" to 1..63,
        "MTU_PROBE_SAMPLES" to 1..10,"EDNS_UDP_SIZE" to 512..4096)
    private val cottenNumbers = mapOf("MTU_TEST_TIMEOUT_RESOLVERS" to 0.1..30.0,"MTU_TEST_TIMEOUT_LOGS" to 0.1..30.0,
        "SOCKS_UDP_ASSOCIATE_READ_TIMEOUT_SECONDS" to 1.0..120.0,"MTU_MAX_LOSS" to 0.0..1.0,"MTU_GROUP_GAP_RATIO" to 0.0..1.0)
    private val cottenOptions = cottenBooleans + cottenStrings.keys + cottenInts.keys + cottenNumbers.keys + "QUERY_TYPES"
    private val soarRanges = mapOf("safeQName" to 0..253,"maxQName" to 0..253,
        "maxAnswer" to 512..1232,"holdMs" to 1..1500,"maxInflight" to 1..1024,
        "maxPathWindow" to 1..256,"maxStreams" to 1..256,"streamWindowKiB" to 1..1024,
        "discoveryWant" to 1..16,"discoveryConcurrency" to 1..16,"discoveryPaceMs" to 1..60000,
        "sendBufferKiB" to 1..512,"sessionIdleSeconds" to 1..110,"dialTimeoutSeconds" to 1..120)

    data class Profile(val kind: String, val title: String, val domain: String, val config: JSONObject, val providerId:String?=null, val resolverDefaults:JSONArray?=null) {
        val displayKind: String get() = titles.getValue(kind)
        /** Encode a normalized dnst-url-spec JSON envelope; this also retains
         * explicit resolver address lines when joining a pasted profile. */
        fun canonicalLink(): String {
            val transport = JSONObject(config.toString()).apply { remove("backend"); remove("resolvers") }
            val root = JSONObject().put("tag",title).put("transport",transport)
                .put("resolvers",config.getJSONArray("resolvers"))
            config.optJSONObject("backend")?.let { root.put("backend",it) }
            providerId?.let{root.put("id",it)}
            resolverDefaults?.let{root.put("resolverDefaults",it)}
            val encoded = "dnst://" + Base64.getUrlEncoder().withoutPadding().encodeToString(root.toString().toByteArray())
            require(encoded.length <= MAX)
            return encoded
        }
    }

    /** Local preference uses stable provider identity, not credentials or
     * the resolver itself; key rotations and row reorder do not lose it. */
    private fun identity(values:List<String>):String {
        val raw=JSONArray(values).toString().toByteArray(Charsets.UTF_8)
        return java.security.MessageDigest.getInstance("SHA-256").digest(raw).joinToString(""){"%02x".format(it.toInt() and 255)}
    }
    fun legacyResolverIdentity(profile:Profile):String=identity(listOf(profile.kind,profile.domain,profile.title))
    fun resolverIdentity(profile:Profile):String=profile.providerId?.let{identity(listOf(profile.kind,it))}?:legacyResolverIdentity(profile)
    fun resolverPreference(profile:Profile):JSONObject =
        JSONObject().put("resolvers",profile.config.getJSONArray("resolvers")).apply{
            val transport=when(profile.kind){
                "cottendns","masterdns","stormdns"->profile.config.optJSONObject("options")?.optString("RESOLVER_TRANSPORT")
                "soar"->profile.config.optJSONObject("soar")?.optString("transport")
                else->null
            }
            transport?.takeIf{it.isNotBlank()}?.let{put("transport",it)}
        }
    fun withResolverPreference(profile:Profile,pref:JSONObject):Profile {
        only(pref,setOf("resolvers","transport"))
        val cfg=JSONObject(profile.config.toString())
        if(pref.has("resolvers"))cfg.put("resolvers",pref.getJSONArray("resolvers"))
        if(pref.has("transport")){
            val value=pref.getString("transport")
            when(profile.kind){
                "cottendns","masterdns","stormdns"->{
                    require(value in if(profile.kind=="cottendns")setOf("auto","udp","tcp") else setOf("udp","tcp"))
                    val opts=cfg.optJSONObject("options")?:JSONObject()
                    opts.put("RESOLVER_TRANSPORT",value);cfg.put("options",opts)
                }
                "soar"->{
                    require(value in setOf("auto","udp","tcp","on","only","off"))
                    val opts=cfg.optJSONObject("soar")?:JSONObject()
                    opts.put("transport",value);cfg.put("soar",opts)
                }
                else->error("unsupported resolver transport")
            }
        }
        // Keep the original provider metadata independent of local overrides.
        return requireNotNull(parse(profile.copy(config=cfg).canonicalLink()))
    }
    fun restoreDefaultResolvers(profile:Profile):Profile {
        val defaults=profile.resolverDefaults?:return profile
        return withResolverPreference(profile,JSONObject().put("resolvers",defaults))
    }

    fun available(kind: String): Boolean = kind in titles && AvaDnsSupport.available(kind)
    fun isLink(value: String): Boolean = value.substringBefore("://").lowercase(Locale.ROOT) in schemes && value.contains("://")
    fun displayKind(kind: String): String? = titles[kind.lowercase(Locale.ROOT)]
    fun advertisedKind(link: String): String = when {
        link.startsWith("dnst://",true) -> runCatching {
            val b=link.substringAfter("://").substringBefore('#')
            val type=if('/' in b)URI(link).path?.trim('/')?.substringBefore('/') else json(utf8(b64(b))).optJSONObject("transport")?.optString("type")
            type?.let(::displayKind)
        }.getOrNull() ?: "DNS Tunnel"
        link.startsWith("slipnet://",true) -> runCatching {
            val type=utf8(b64(link.substringAfter("://").substringBefore('#'))).split('|').getOrNull(1)
            when(type) {"dnstt","dnstt_ssh"->"DNSTT";"vaydns","vaydns_ssh"->"VayDNS";"ss","slipstream_ssh"->"SlipStream";"soar"->"Soar";else->"DNS Tunnel"}
        }.getOrDefault("DNS Tunnel")
        else -> displayKind(link.substringBefore("://")) ?: "DNS Tunnel"
    }
    fun isJson(value: JSONObject): Boolean = value.optString("type").lowercase(Locale.ROOT) in titles ||
        value.optString("schema") == "whitedns.profile" || value.optJSONObject("transport")?.optString("type") in titles

    private fun keys(obj: JSONObject): Set<String> = obj.keys().asSequence().toSet()
    private fun only(obj: JSONObject, allowed: Set<String>) = require(keys(obj).all { it in allowed })
    private fun string(obj: JSONObject, key: String, fallback: String = ""): String {
        if (!obj.has(key)) return fallback
        return obj.get(key) as? String ?: error("string")
    }
    private fun integer(obj: JSONObject, key: String): Int {
        val value = obj.get(key)
        require(value is Number && value.toDouble().isFinite() && value.toDouble() == value.toInt().toDouble())
        return value.toInt()
    }
    private fun bool(obj: JSONObject, key: String): Boolean = obj.get(key) as? Boolean ?: error("bool")
    private fun safe(s: String, max: Int = 1024): String = s.also { require(it.length <= max && !controls.containsMatchIn(it)) }
    private fun parseKind(value: String): String = value.lowercase(Locale.ROOT).also { require(it in titles) }
    private fun percent(s: String): String = URLDecoder.decode(s.replace("+","%2B"), "UTF-8").also {
        require(!it.contains('\uFFFD') && !controls.containsMatchIn(it))
    }
    private fun b64(value: String): ByteArray {
        require(value.length in 1..MAX && Regex("^[A-Za-z0-9_+/-]+={0,2}$").matches(value))
        require(!(value.contains('+') || value.contains('/')) || !(value.contains('-') || value.contains('_')))
        val result = if (value.contains('-') || value.contains('_')) Base64.getUrlDecoder().decode(value) else Base64.getDecoder().decode(value)
        require(result.isNotEmpty())
        return result
    }
    private fun utf8(bytes: ByteArray): String = Charsets.UTF_8.newDecoder()
        .onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
        .decode(ByteBuffer.wrap(bytes)).toString()
    private fun json(text: String): JSONObject {
        require(text.length <= MAX)
        val t = JSONTokener(text)
        val o = t.nextValue() as? JSONObject ?: error("json")
        require(t.nextClean() == '\u0000')
        return o
    }

    private fun domain(value: String, multi: Boolean): String {
        val domains = if (multi) value.split(',') else listOf(value)
        require(domains.size in 1..16)
        return domains.map { it.trim().trimEnd('.').lowercase(Locale.ROOT) }.onEach {
            require(it.length in 1..253 && it.contains('.') && it.split('.').all(label::matches) &&
                !it.matches(Regex("[0-9.]+")) && !it.endsWith(".localhost"))
        }.distinct().joinToString(",")
    }

    /** Resolver address grammar is literal IP[:port], never a host or URL.
     * IPv6 may be unbracketed only when the port is omitted. */
    fun resolver(value: String): String? = runCatching {
        require(value.length in 1..96 && value.none(Char::isWhitespace) && '%' !in value)
        val host: String
        val port: Int
        when {
            value.startsWith("[") -> {
                val end = value.indexOf(']')
                require(end > 1)
                host = value.substring(1,end)
                port = if (end == value.lastIndex) 53 else {
                    require(value[end+1] == ':')
                    value.substring(end+2).toIntOrNull() ?: error("port")
                }
                require(':' in host)
            }
            value.count { it == ':' } > 1 -> { host = value; port = 53 }
            ':' in value -> {
                host = value.substringBefore(':')
                port = value.substringAfter(':').toIntOrNull() ?: error("port")
            }
            else -> { host = value; port = 53 }
        }
        require(port in 1..65535)
        if (':' in host) {
            require(host.matches(Regex("[0-9a-fA-F:.]+")))
            val ip = InetAddress.getByName(host) as? Inet6Address ?: error("ipv6")
            require(!ip.isAnyLocalAddress && !ip.isLoopbackAddress && !ip.isMulticastAddress && !ip.isLinkLocalAddress)
            "[${ip.hostAddress}]:$port"
        } else {
            val parts = host.split('.')
            require(parts.size == 4 && parts.all { it.matches(Regex("0|[1-9][0-9]{0,2}")) && it.toInt() in 0..255 })
            val ip = parts.map(String::toInt)
            require(ip[0] in 1..223 && ip[0] != 127 && !(ip[0] == 169 && ip[1] == 254))
            "$host:$port"
        }
    }.getOrNull()

    /** Only the protected DNSTT/VayDNS UDP/DoH/DoT client accepts an
     * encrypted resolver URL. Preserve the exact TLS authority, and let the
     * VPN service supply DNS-resolved address pins from its physical network.
     * The imported profile can never contain resolver_ips itself. */
    fun encryptedResolverHost(value: String): String? = runCatching {
        require(value.length in 10..512 && value.none(Char::isWhitespace) && !controls.containsMatchIn(value))
        val uri=URI(value)
        require(uri.scheme in setOf("https","tls") && uri.rawUserInfo==null && uri.rawQuery==null && uri.rawFragment==null &&
            (uri.port==-1 || uri.port in 1..65535))
        require(if(uri.scheme=="https")uri.rawPath=="/dns-query" else uri.rawPath.orEmpty().isEmpty())
        val host=uri.host?.removePrefix("[")?.removeSuffix("]")?:error("host")
        if(host.matches(Regex("[0-9.]+")) || ':' in host) {
            require(resolver(host)!=null)
        } else {
            // Do not invoke DNS during parsing or accept arbitrary authorities.
            require(host.length in 1..253 && host.contains('.') && host.lowercase(Locale.ROOT).split('.').all(label::matches) &&
                !host.lowercase(Locale.ROOT).endsWith(".localhost"))
            require(!host.endsWith('.'))
        }
        // Reject percent-encoded hostnames, encoded paths, and unusual empty ports.
        val expectedAuthority=if(':' in host)"[$host]" else host
        require(uri.rawAuthority==expectedAuthority || (uri.port!=-1 && uri.rawAuthority=="$expectedAuthority:${uri.port}"))
        host
    }.getOrNull()

    private fun resolverForKind(value: String, kind: String): String? = resolver(value)
        ?: value.takeIf { kind in setOf("dnstt","vaydns") && encryptedResolverHost(it)!=null }

    fun resolverLine(line: String): List<String> {
        val tokens = line.trim().split(Regex("[,\\s]+")).filter(String::isNotEmpty)
        if (tokens.isEmpty() || tokens.size > 16) return emptyList()
        return tokens.map { resolver(it) ?: return emptyList() }.distinct()
    }

    private fun resolvers(obj: JSONObject, hints: List<String>, kind: String): JSONArray {
        val array = if (obj.has("resolvers")) obj.getJSONArray("resolvers") else JSONArray()
        require(array.length() <= 16)
        val given = (0 until array.length()).map { resolverForKind(array.get(it) as? String ?: error("resolver"),kind) ?: error("resolver") }
        val values = if (given.isNotEmpty()) given else hints.map { resolver(it) ?: error("resolver") }
        require(values.size <= 16)
        return JSONArray(values.distinct())
    }

    private fun backend(obj: JSONObject?): JSONObject {
        val b = obj ?: JSONObject().put("type","socks")
        only(b,setOf("type","user","password"))
        require(string(b,"type") == "socks") // no unverified SSH host key/unsupported cipher fallback
        val user = safe(string(b,"user"),255)
        val pass = safe(string(b,"password"),255)
        require(user.isEmpty() == pass.isEmpty())
        require(user.toByteArray().size <= 255 && pass.toByteArray().size <= 255)
        return JSONObject().put("type","socks").apply {
            if (user.isNotEmpty()) put("user",user).put("password",pass)
        }
    }

    private fun certificate(value: String): String {
        // Require an explicit pin; no trust-all mode, no externally fetched cert.
        require(value.length in 1..16384)
        val der = if (value.startsWith("-----BEGIN CERTIFICATE-----")) {
            val match = Regex("(?s)^-----BEGIN CERTIFICATE-----\\s*([A-Za-z0-9+/=\\r\\n]+)\\s*-----END CERTIFICATE-----\\s*$").matchEntire(value)
                ?: error("cert")
            b64(match.groupValues[1].filterNot(Char::isWhitespace))
        } else b64(value)
        val cert = CertificateFactory.getInstance("X.509").generateCertificate(der.inputStream())
        require(cert.encoded.contentEquals(der))
        return Base64.getUrlEncoder().withoutPadding().encodeToString(der)
    }

    private fun duration(value: String): String {
        require(value.matches(Regex("[0-9]{1,6}(?:ms|s|m|h)")))
        return value
    }

    private fun checkedCottenOptions(input: JSONObject): JSONObject {
        only(input,cottenOptions)
        val out=JSONObject()
        for(k in keys(input)) {
            val value:Any=when {
                k in cottenBooleans -> bool(input,k)
                k in cottenStrings -> string(input,k).also { require(it in cottenStrings.getValue(k)) }
                k in cottenInts -> integer(input,k).also { require(it in cottenInts.getValue(k)) }
                k in cottenNumbers -> (input.get(k) as? Number ?: error("number")).toDouble()
                    .also { require(it.isFinite() && it in cottenNumbers.getValue(k)) }
                k=="QUERY_TYPES" -> {
                    val a=input.getJSONArray(k);require(a.length() in 1..5)
                    JSONArray((0 until a.length()).map { a.get(it) as? String ?: error("record") }
                        .also { require(it.all { r -> r in setOf("TXT","CNAME","HTTPS","AAAA","A","NULL") }) })
                }
                else -> error("option")
            }
            out.put(k,value)
        }
        return out
    }

    /** WhiteDNS's supported legacy settings; unknown features fail closed
     * rather than dropping a requested secure resolver or carrier mode. */
    private fun cottenSettings(s: JSONObject): JSONObject {
        only(s,setOf("configPreset","transportMode","deliveryMode","qnameMode","ipMode","tunnelMode","backgroundScanParallelism"))
        val preset=string(s,"configPreset","default")
        require(preset in setOf("default","speed","survival","tcp-survival","master-storm"))
        val legacy=preset=="master-storm"
        require(string(s,"tunnelMode","legacy")=="legacy")
        val transport=string(s,"transportMode","preset")
        require(transport in setOf("preset","auto","udp","tcp"))
        val delivery=string(s,"deliveryMode","preset")
        require(delivery in setOf("preset","txt","txt-cname","txt-https","txt-aaaa","all"))
        val qname=string(s,"qnameMode","preset")
        require(qname in setOf("preset","off","moderate","aggressive"))
        val ip=string(s,"ipMode","preset")
        require(ip in setOf("preset","auto","dual","ipv4","ipv6"))
        val result=JSONObject().put("CONFIG_PRESET",if(legacy)"default" else preset)
            .put("LEGACY_SESSION_ID",legacy).put("TUNNEL_MODE","legacy")
            .put("RESOLVER_IP_MODE",if(legacy||ip=="preset")"auto" else ip)
            .put("RESOLVER_TRANSPORT",if(legacy)"udp" else if(transport!="preset")transport else if(preset=="tcp-survival")"tcp" else "auto")
            .put("QNAME_LABEL_LENGTH",if(legacy||qname=="off")63 else if(qname=="aggressive")32 else if(qname=="moderate"||preset=="survival")42 else 63)
            .put("QUERY_TYPES",JSONArray(when {
                legacy || delivery=="txt" -> listOf("TXT")
                delivery=="txt-cname" -> listOf("TXT","CNAME")
                delivery=="txt-https" -> listOf("TXT","HTTPS")
                delivery=="txt-aaaa" -> listOf("TXT","AAAA")
                delivery=="all" -> listOf("TXT","CNAME","NULL","HTTPS","AAAA")
                preset=="speed"||preset=="tcp-survival" -> listOf("TXT","HTTPS")
                preset=="survival" -> listOf("TXT","CNAME","HTTPS","A")
                else -> listOf("TXT")
            }))
        if(s.has("backgroundScanParallelism"))result.put("MTU_BACKGROUND_PARALLELISM",integer(s,"backgroundScanParallelism").also { require(it in 1..8) })
        return checkedCottenOptions(result)
    }

    private fun normalize(obj: JSONObject, name: String, hints: List<String>, providerId:String?=null, resolverDefaults:JSONArray?=null): Profile {
        val kind = parseKind(string(obj,"type"))
        val keyed = kind in setOf("masterdns","stormdns","cottendns","soar")
        val specific = when(kind) {
            "dnstt","vaydns" -> setOf("pubkey","record_type","dnstt_compat","clientid_size","idle_timeout","keepalive","backend")
            "slipstream" -> setOf("cert","congestion_control","keep_alive_interval","authoritative","backend")
            "masterdns","stormdns","cottendns" -> setOf("mkey","encryption","options")
            else -> setOf("pubkey","soar")
        }
        only(obj,specific + setOf("type","name","tag","domain","resolvers") + if(keyed)setOf("backend") else emptySet())
        if(keyed && obj.has("backend")) {
            val b=obj.getJSONObject("backend")
            require(b.length()==0 || (b.length()==1 && string(b,"type")=="socks"))
        }
        val d = domain(string(obj,"domain"),kind in setOf("masterdns","stormdns","cottendns"))
        if(kind in setOf("masterdns","stormdns"))require(d.split(',').let { it.size <= 8 && it.all { each -> each.length <= 200 } })
        val out = JSONObject().put("type",kind).put("domain",d).put("resolvers",resolvers(obj,hints,kind))
        val secrets = mutableListOf<String>()
        if (!keyed) {
            val b = backend(if (obj.has("backend")) obj.getJSONObject("backend") else null)
            out.put("backend",b)
            secrets += string(b,"user");secrets += string(b,"password")
        }
        when(kind) {
            "dnstt","vaydns" -> {
                val key = string(obj,"pubkey");require(hex64.matches(key));out.put("pubkey",key.lowercase())
                secrets += key
                val compat=kind=="dnstt" || obj.has("dnstt_compat") && bool(obj,"dnstt_compat")
                val rec = string(obj,"record_type","txt")
                require(rec in recordTypes && (!compat || rec == "txt"))
                out.put("record_type",rec)
                if (obj.has("dnstt_compat")) {
                    val value=bool(obj,"dnstt_compat");require(kind != "dnstt" || value)
                    out.put("dnstt_compat",value)
                }
                if (obj.has("clientid_size")) {
                    val value=integer(obj,"clientid_size");require(value in 1..8 && (!compat || value == 8))
                    out.put("clientid_size",value)
                }
                for (keyName in listOf("idle_timeout","keepalive")) if (obj.has(keyName)) out.put(keyName,duration(string(obj,keyName)))
            }
            "slipstream" -> {
                out.put("cert",certificate(string(obj,"cert")))
                if (obj.has("congestion_control")) out.put("congestion_control",string(obj,"congestion_control").also { require(it in setOf("bbr","dcubic")) })
                if (obj.has("keep_alive_interval")) out.put("keep_alive_interval",integer(obj,"keep_alive_interval").also { require(it in 0..65535) })
                if (obj.has("authoritative")) out.put("authoritative",bool(obj,"authoritative"))
            }
            "masterdns","stormdns","cottendns" -> {
                val key = safe(string(obj,"mkey"));require(key.isNotBlank());secrets += key
                val o = if(obj.has("options"))obj.getJSONObject("options") else null
                val cottenMax = kind=="cottendns" && o?.optString("TUNNEL_MODE")=="cottenmax"
                // Max authenticates with the existing shared credential and
                // derives its signing identity; the legacy AES-GCM setting is
                // not part of this mode's authenticated ephemeral transport.
                // Do not fabricate an encryption number for a Max share.
                out.put("mkey",key)
                if (!cottenMax || obj.has("encryption")) {
                    val method=integer(obj,"encryption");require(method in 3..5 || method==1 && !cottenMax) // explicit legacy XOR compatibility; no implicit downgrade
                    out.put("encryption",method)
                }
                if (o!=null) {
                    if(kind=="cottendns") {
                        if(cottenMax) {
                            // Only verified Max mode + literal resolver transport
                            // are admitted by this adapter. In particular do not
                            // pretend to support ignored advanced legacy options.
                            only(o,setOf("TUNNEL_MODE","RESOLVER_TRANSPORT"))
                        }
                        out.put("options",checkedCottenOptions(o))
                    }
                    else {
                        only(o,masterOptions)
                        val checked=JSONObject()
                        for (k in keys(o)) checked.put(k,when(k){
                            "BASE_ENCODE_DATA","MICRO_BURST_TEST_ENABLED" -> bool(o,k)
                            "RESOLVER_TRANSPORT" -> string(o,k).also{require(it in setOf("udp","tcp"))}
                            else -> integer(o,k).also { require(it in if(k=="RESOLVER_BALANCING_STRATEGY")0..9 else 0..3) }
                        })
                        out.put("options",checked)
                    }
                }
            }
            "soar" -> {
                require(d.length <= 45)
                val key=b64(string(obj,"pubkey"));require(key.size==32)
                out.put("pubkey",Base64.getEncoder().encodeToString(key))
                secrets += string(obj,"pubkey")
                if(obj.has("soar")) {
                    val s=obj.getJSONObject("soar");only(s,soarRanges.keys + setOf("transport","discovery","country"))
                    val settings=JSONObject()
                    if(s.has("discovery"))settings.put("discovery",bool(s,"discovery"))
                    if(s.has("country"))settings.put("country",string(s,"country").also{require(it.isEmpty()||it.matches(Regex("[A-Za-z]{2}")))}.uppercase(Locale.ROOT))
                    if(s.has("transport"))settings.put("transport",string(s,"transport").also { require(it in setOf("auto","on","only","off","tcp","udp")) })
                    for((k,r) in soarRanges) if(s.has(k))settings.put(k,integer(s,k).also { require(it==0 || it in r) })
                    out.put("soar",settings)
                }
            }
        }
        val title = safe(name,256).trim().take(100).takeUnless { it.isBlank() || secrets.any { key->key.isNotEmpty() && it.contains(key) } }
            ?: titles.getValue(kind)
        val stableId=providerId?.takeIf{it.isNotBlank()}?.let{safe(it,256).also{v->require(secrets.none{k->k.isNotEmpty()&&v.contains(k)})}}
        val defaults=resolverDefaults?.let{resolvers(JSONObject().put("resolvers",it),emptyList(),kind)}
            ?:out.getJSONArray("resolvers")
        return Profile(kind,title,d,out,stableId,defaults)
    }

    private fun envelope(root: JSONObject, fragment: String, hints: List<String>): Profile {
        only(root,setOf("tag","transport","backend","resolvers","id","resolverDefaults"))
        val transport=JSONObject(root.getJSONObject("transport").toString())
        require(!transport.has("backend") && !transport.has("resolvers") && !transport.has("tag") && !transport.has("name"))
        if(root.has("backend"))transport.put("backend",root.getJSONObject("backend"))
        if(root.has("resolvers"))transport.put("resolvers",root.getJSONArray("resolvers"))
        return normalize(transport,string(root,"tag").ifBlank { fragment },hints,string(root,"id").takeIf{it.isNotBlank()},if(root.has("resolverDefaults"))root.getJSONArray("resolverDefaults") else null)
    }

    private fun readableDnst(link: String, hints: List<String>): Profile {
        val uri=URI(link)
        require(uri.rawUserInfo==null && uri.port==-1 && uri.host!=null)
        val parts=uri.path.orEmpty().trim('/').split('/')
        require(parts.size==2 && parts.all { it.isNotBlank() })
        val kind=parseKind(parts[0])
        val obj=JSONObject().put("type",kind).put("domain",uri.host)
        val keyed=kind in setOf("masterdns","stormdns","cottendns","soar")
        require(!keyed || parts[1]=="socks")
        val backend=JSONObject().put("type",parts[1])
        val seen=mutableSetOf<String>()
        val allowed=mapOf("pubkey" to "pubkey","cert" to "cert","record-type" to "record_type",
            "idle-timeout" to "idle_timeout","keepalive" to "keepalive","mkey" to "mkey",
            "dnstt-compat" to "dnstt_compat","clientid-size" to "clientid_size","encryption" to "encryption",
            "congestion-control" to "congestion_control","keep-alive-interval" to "keep_alive_interval",
            "authoritative" to "authoritative")
        uri.rawQuery?.split('&')?.forEach { pair ->
            val idx=pair.indexOf('=');require(idx>0)
            val k=percent(pair.substring(0,idx));val v=percent(pair.substring(idx+1));require(seen.add(k))
            if(k in setOf("user","password"))backend.put(k,v)
            else {
                val field=allowed[k]?:error("query")
                val typed:Any=when(field) {
                    "encryption","clientid_size","keep_alive_interval" -> v.toIntOrNull()?:error("int")
                    "dnstt_compat","authoritative" -> when(v) {"true","1"->true;"false","0"->false;else->error("bool")}
                    else -> v
                }
                obj.put(field,typed)
            }
        }
        if(!keyed)obj.put("backend",backend) else require(backend.length()==1)
        return normalize(obj,uri.rawFragment?.let(::percent).orEmpty(),hints)
    }

    /** Rebecca/rb-panel's actual readable CottenMax link, separate from the
     * historical WhiteDNS base64 JSON. The authority is the delegated DNS
     * tunnel domain, not a bootstrap resolver. Port 53 is the DNS service
     * port; use explicit resolver address lines or the verified physical
     * network's DNS list, never resolve the tunnel domain as a direct socket.
     *
     * CottenMax uses a key-derived authenticated signing identity and fresh
     * ephemeral session encryption. The current backend export contains the
     * shared key, SOCKS5 mode and cottenmax flag, no legacy cipher number. */
    private fun readableCottenMax(link: String, hints: List<String>): Profile {
        val uri=URI(link)
        require(uri.scheme.equals("cottendns",true) && uri.rawUserInfo==null &&
            uri.rawPath.orEmpty() in setOf("","/") && uri.port in setOf(-1,53))
        val host=uri.host?:error("domain")
        require(uri.rawAuthority==host || (uri.port==53 && uri.rawAuthority=="$host:53"))
        val fields=mutableMapOf<String,String>()
        val query=uri.rawQuery?:error("query")
        for(pair in query.split('&')) {
            val split=pair.indexOf('=');require(split>0)
            val k=percent(pair.substring(0,split));val value=percent(pair.substring(split+1))
            require(k in setOf("key","mode","tunnel_mode") && fields.put(k,value)==null)
        }
        require(fields.size==3 && fields["mode"]?.equals("SOCKS5",true)==true &&
            fields["tunnel_mode"]?.equals("cottenmax",true)==true)
        val key=safe(fields["key"]?:error("key"));require(key.isNotBlank())
        val transport=JSONObject().put("type","cottendns").put("domain",host).put("mkey",key)
            .put("options",JSONObject().put("TUNNEL_MODE","cottenmax"))
        return normalize(transport,uri.rawFragment?.let(::percent).orEmpty(),hints)
    }

    private fun whiteDns(root: JSONObject, scheme: String, hints: List<String>): Profile {
        require(string(root,"schema")=="whitedns.profile" && integer(root,"version")==1)
        val p=root.getJSONObject("profile");val server=p.getJSONObject("server")
        val importType=string(root,"import_type").lowercase(Locale.ROOT)
        val engine=string(p,"engine").lowercase(Locale.ROOT)
        val inferred=if(server.has("public_key")&&p.has("soarSettings")&&!server.has("encryption_key"))"soar" else ""
        val kind=parseKind(scheme.ifBlank{importType.ifBlank{engine.ifBlank{inferred}}})
        require(kind in setOf("masterdns","stormdns","cottendns","soar"))
        fun matches(value:String)=value.isBlank()||value==kind||setOf(value,kind)==setOf("masterdns","stormdns")
        require(matches(importType)&&matches(engine))
        val domains=if(server.has("domains")) {
            val a=server.getJSONArray("domains");require(a.length() in 1..16)
            (0 until a.length()).map { a.get(it) as? String ?: error("domain") }.joinToString(",")
        } else string(server,"domain")
        val name=string(p,"name")
        val obj=JSONObject().put("type",kind).put("domain",domains)
        if(p.has("resolvers"))obj.put("resolvers",p.getJSONArray("resolvers"))
        if(kind=="soar") {
            obj.put("pubkey",string(server,"public_key"))
            if(p.has("soarSettings"))obj.put("soar",p.getJSONObject("soarSettings"))
        } else {
            val key=string(server,"encryption_key").ifBlank { string(server,"encryptionKey") }
            val method=when {server.has("encryption_method")->integer(server,"encryption_method")
                server.has("encryptionMethod")->integer(server,"encryptionMethod");else->error("encryption")}
            obj.put("mkey",key).put("encryption",method)
            if(kind=="cottendns") {
                val settings=p.optJSONObject("cottenSettings")
                val explicit=string(server,"tunnel_mode").ifBlank{
                    settings?.let{string(it,"tunnelMode").ifBlank{string(it,"TUNNEL_MODE")}}.orEmpty()
                }
                // Compatibility for Rebecca's current documented CottenMax
                // WhiteDNS export, which labels Max but has no mode field.
                // An explicit wire mode always wins; no connection-time fallback.
                val max=explicit=="cottenmax"||explicit.isBlank()&&name.matches(Regex("(?i)^CottenMax(?:[-_ ].*)?$"))
                require(explicit.isBlank()||explicit in setOf("legacy","cottenmax"))
                if(max){
                    settings?.let{only(it,setOf("tunnelMode","TUNNEL_MODE","transportMode","RESOLVER_TRANSPORT"))}
                    require(method in 3..5)
                    val opts=JSONObject().put("TUNNEL_MODE","cottenmax")
                    val transport=settings?.let{string(it,"transportMode").ifBlank{string(it,"RESOLVER_TRANSPORT")}}.orEmpty()
                    if(transport.isNotBlank()&&transport!="preset")opts.put("RESOLVER_TRANSPORT",transport)
                    obj.put("options",opts)
                }else if(settings!=null)obj.put("options",cottenSettings(settings))
            } else {
                val opts=JSONObject().put("MICRO_BURST_TEST_ENABLED",false)
                val settings=p.optJSONObject("masterSettings")?:p.optJSONObject("masterdnsSettings")
                settings?.let{
                    only(it,masterOptions)
                    for(k in keys(it))opts.put(k,it.get(k))
                }
                if(server.has("MICRO_BURST_TEST_ENABLED"))opts.put("MICRO_BURST_TEST_ENABLED",bool(server,"MICRO_BURST_TEST_ENABLED"))
                obj.put("options",opts)
            }
        }
        return normalize(obj,name,hints,string(p,"id").takeIf{it.isNotBlank()})
    }

    private fun slipnet(body: String, hints: List<String>): Profile {
        val f=utf8(b64(body)).split('|')
        require(f.size in 12..100)
        fun field(i:Int)=f.getOrNull(i).orEmpty()
        val kind=when(field(1)) {"dnstt"->"dnstt";"vaydns"->"vaydns";"ss"->"slipstream";"soar"->"soar";else->error("transport")}
        val obj=JSONObject().put("type",kind).put("domain",field(3))
        val resolverMode=field(22)
        require(resolverMode in if(kind in setOf("dnstt","vaydns"))setOf("","udp","doh","dot") else setOf("","udp"))
        val addr=field(4).ifBlank { field(37) }
        val entries=if(resolverMode=="doh")emptyList() else addr.split(',').filter(String::isNotBlank).map {
            val bits=it.split(':');require(bits.size in 2..3 && bits.getOrNull(2).orEmpty() in setOf("","0","1"))
            (bits[0]+":"+bits[1]) to (bits.getOrNull(2)=="1")
        }
        when(resolverMode) {
            "doh" -> {
                require(encryptedResolverHost(field(21))!=null && field(21).startsWith("https://"))
                obj.put("resolvers",JSONArray(listOf(field(21))))
            }
            "dot" -> {
                // Older SlipNet exports the endpoint address itself. No
                // alternate TLS name is inferred from unrelated fields.
                require(entries.isNotEmpty())
                val urls=entries.map { "tls://${it.first}" }
                require(urls.all { encryptedResolverHost(it)!=null })
                obj.put("resolvers",JSONArray(urls))
            }
            else -> if(entries.isNotEmpty())obj.put("resolvers",JSONArray(entries.map { it.first }))
        }
        if(kind=="slipstream") {
            // SlipNet's historical export lacks a certificate. An unpinned
            // profile remains metadata-only rather than disabling verification.
            error("certificate absent")
        } else obj.put("pubkey",field(11))
        if(kind=="vaydns") {
            if(field(41).isNotBlank())obj.put("dnstt_compat",when(field(41)){"0"->false;"1"->true;else->error("compat")})
            if(field(42).isNotBlank())obj.put("record_type",field(42))
            if(field(49).isNotBlank())obj.put("clientid_size",field(49).toIntOrNull()?:error("clientid"))
        }
        if(kind=="soar") {
            require(field(79) in setOf("","0") && field(80).isBlank())
        } else {
            obj.put("backend",JSONObject().put("type","socks").put("user",field(12)).put("password",field(13)))
        }
        return normalize(obj,field(2),hints)
    }

    fun parse(link: String, resolverHints: List<String> = emptyList()): Profile? = runCatching {
        require(link.length in 10..MAX)
        if(link.trimStart().startsWith("{")) return parseJson(json(link),resolverHints)
        require(link.none(Char::isWhitespace) && !controls.containsMatchIn(link) && isLink(link))
        val scheme=link.substringBefore("://").lowercase(Locale.ROOT)
        val body=link.substringAfter("://")
        if(scheme=="dnst") {
            val content=body.substringBefore('#')
            if(content.contains('/'))readableDnst(link,resolverHints)
            else envelope(json(utf8(b64(content))),body.substringAfter('#',"").let(::percent),resolverHints)
        } else if(scheme=="slipnet")slipnet(body.substringBefore('#'),resolverHints)
        else if(scheme=="cottendns" && '?' in body.substringBefore('#'))readableCottenMax(link,resolverHints)
        else whiteDns(json(utf8(b64(body.substringBefore('#')))),scheme,resolverHints)
    }.getOrNull()

    fun parseJson(value: JSONObject, resolverHints: List<String> = emptyList()): Profile? = runCatching {
        require(value.toString().length <= MAX && isJson(value))
        when {
            value.has("transport")->envelope(value,"",resolverHints)
            value.optString("schema")=="whitedns.profile"->whiteDns(value,"",resolverHints)
            else->normalize(value,string(value,"name").ifBlank { string(value,"tag") },resolverHints)
        }
    }.getOrNull()
}
