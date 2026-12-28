package com.avatun.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLDecoder
import java.util.Locale

/** Permit only the documented Hysteria 2 client data understood by the pinned Xray
 * transport. A subscription cannot attach arbitrary FinalMask plugins to a VPN. */
internal object Hysteria2Profile {
    private val controls = Regex("[\\p{Cc}\\p{Cf}]")
    private val pin = Regex("(?i)[a-f0-9]{64}|(?:[a-f0-9]{2}:){31}[a-f0-9]{2}")
    private val host = Regex("[A-Za-z0-9_.:\\[\\]-]{1,253}")
    private val secretMax = 2048

    fun normalizeLink(value: String): String? {
        val split = value.indexOf("://")
        if (split < 0) return null
        val normalized = value.substring(0, split).lowercase(Locale.ROOT)
        return if (normalized in setOf("hy2", "hysteria2")) normalized + value.substring(split) else null
    }

    /** Reject insecure aliases even when the pinned converter would ignore one. */
    fun safeLink(link: String): Boolean = runCatching {
        require(normalizeLink(link) != null && !controls.containsMatchIn(link))
        val seen = hashSetOf<String>()
        val query = link.substringBefore('#').substringAfter('?', "")
        for (pair in query.split('&').filter(String::isNotEmpty)) {
            val key = URLDecoder.decode(pair.substringBefore('='), "UTF-8").lowercase(Locale.ROOT)
            val value = URLDecoder.decode(pair.substringAfter('=', ""), "UTF-8")
            require(seen.add(key) && !controls.containsMatchIn(value))
            when (key) {
                "insecure", "allowinsecure", "skip-cert-verify", "skip_cert_verify" ->
                    require(value.lowercase(Locale.ROOT) in setOf("0", "false"))
                // Xray's chain pin is not interchangeable with Hysteria's standard leaf pin.
                "pinsha256" -> require(value.isBlank())
                "security" -> require(value.isBlank() || value == "tls")
                "obfs" -> require(value in setOf("", "none", "salamander"))
            }
        }
        true
    }.getOrDefault(false)

    /** Match the panel's native export, without translating a Hysteria leaf pin ourselves. */
    data class PinnedIdentity(
        val address: String, val port: Int, val auth: String, val sni: String,
        val certificate: String, val salamander: String,
    )

    private fun decoded(value: String) = URLDecoder.decode(value.replace("+", "%2B"), "UTF-8")
    private fun digest(value: String): String {
        require(pin.matches(value))
        return value.replace(":", "").lowercase(Locale.ROOT)
    }
    private fun address(value: String): String {
        require(host.matches(value))
        return okhttp3.HttpUrl.Builder().scheme("https").host(value).build().host
    }

    fun pinnedRebeccaLink(link: String): PinnedIdentity? = runCatching {
        require(normalizeLink(link) != null && link.length in 10..8192 && !controls.containsMatchIn(link))
        val uri = java.net.URI(link)
        require(uri.rawPath.orEmpty() in setOf("", "/"))
        val addr = address(requireNotNull(uri.host))
        val port = (if (uri.port == -1) 443 else uri.port).also { require(it in 1..65535) }
        val auth = decoded(uri.rawUserInfo.orEmpty())
        require(auth.length <= secretMax && !controls.containsMatchIn(auth))
        val query = mutableMapOf<String, String>()
        for (pair in uri.rawQuery.orEmpty().split('&').filter(String::isNotEmpty)) {
            val parts = pair.split('=', limit = 2)
            require(parts.size == 2)
            val key = decoded(parts[0]).lowercase(Locale.ROOT)
            val value = decoded(parts[1])
            require(query.put(key, value) == null && !controls.containsMatchIn(value))
        }
        require(query["security"] in setOf(null, "tls"))
        // Do not match port-hopping or ECH links with a plain export.
        require(listOf("ports", "mport", "hop-interval", "ech").all { it !in query })
        val obfs = when (query["obfs"]) {
            null, "", "none" -> "".also { require(query["obfs-password"].isNullOrEmpty()) }
            "salamander" -> requireNotNull(query["obfs-password"]).also { require(it.length in 4..secretMax) }
            else -> error("Unsupported obfuscation")
        }
        PinnedIdentity(addr, port, auth, address(query["sni"]?.takeIf(String::isNotBlank) ?: addr),
            digest(requireNotNull(query["pinsha256"])), obfs)
    }.getOrNull()

    fun pinnedRebeccaOutbound(outbound: JSONObject): PinnedIdentity? = runCatching {
        require(outbound.getString("protocol") == "hysteria")
        val settings = outbound.getJSONObject("settings")
        val stream = outbound.getJSONObject("streamSettings")
        checkTransport(settings, stream)
        val peer = address(settings.getString("address"))
        val tls = stream.getJSONObject("tlsSettings")
        val hy = stream.getJSONObject("hysteriaSettings")
        val udp = stream.optJSONObject("finalmask")?.optJSONArray("udp")
        require(udp == null || udp.length() <= 1)
        val obfs = if (udp != null && udp.length() == 1) {
            val mask = udp.getJSONObject(0)
            require(mask.getString("type") == "salamander")
            mask.getJSONObject("settings").getString("password")
        } else ""
        PinnedIdentity(peer, settings.getInt("port"), hy.optString("auth", ""),
            address(tls.optString("serverName").ifBlank { peer }),
            digest(tls.getString("pinnedPeerCertSha256")), obfs)
    }.getOrNull()

    fun checkTransport(settings: JSONObject, stream: JSONObject) {
        keys(settings, "version", "address", "port")
        require(settings.getInt("version") == 2 && host.matches(settings.getString("address")))
        // A server-side loopback/unspecified address leaked in the panel's
        // JSON export is not a usable remote endpoint on Android.
        val peer = address(settings.getString("address"))
        require(!peer.equals("localhost", true) && !peer.endsWith(".localhost", true) &&
            !peer.startsWith("127.") && peer !in setOf("0.0.0.0", "::", "::1"))
        require(settings.getInt("port") in 1..65535)
        keys(stream, "network", "security", "tlsSettings", "hysteriaSettings", "finalmask")
        require(stream.getString("network") == "hysteria" && stream.getString("security") == "tls")
        val hy = stream.getJSONObject("hysteriaSettings")
        keys(hy, "version", "auth", "udpIdleTimeout", "masquerade")
        require(hy.getInt("version") == 2)
        val auth = hy.optString("auth", "")
        require(auth.length <= secretMax && !controls.containsMatchIn(auth))
        require(hy.optInt("udpIdleTimeout") in 2..600 || hy.optInt("udpIdleTimeout") == 0)
        if (!hy.isNull("masquerade")) {
            // Go serializers may emit an empty inbound-only struct on client configs.
            val masq = hy.getJSONObject("masquerade")
            require(masq.keys().asSequence().all { key ->
                when (val v = masq.opt(key)) { is String -> v.isEmpty(); is Boolean -> !v; is Number -> v.toDouble() == 0.0; else -> masq.isNull(key) }
            })
        }
        val tls = stream.optJSONObject("tlsSettings") ?: JSONObject()
        require(!tls.optBoolean("allowInsecure") && !tls.has("pinnedPeerCertificateChainSha256") &&
            !tls.has("verifyPeerCertInNames"))
        if (tls.has("pinnedPeerCertSha256")) {
            require(tls.getString("pinnedPeerCertSha256").split(',').let { it.size <= 8 && it.all { v -> pin.matches(v.trim()) } })
        }
        if (!stream.isNull("finalmask")) checkMask(stream.getJSONObject("finalmask"))
    }

    private fun keys(obj: JSONObject, vararg allowed: String) {
        require(obj.keys().asSequence().all { it in allowed })
    }

    private fun closedRange(text: String, allowed: IntRange): IntRange {
        val parts = text.split('-')
        require(parts.size in 1..2)
        val a = parts.first().toInt()
        val b = parts.last().toInt()
        require(a in allowed && b in allowed && a <= b)
        return a..b
    }

    private fun checkMask(mask: JSONObject) {
        keys(mask, "tcp", "udp", "quicParams")
        require(mask.isNull("tcp") || mask.getJSONArray("tcp").length() == 0)
        val udp = if (mask.isNull("udp")) JSONArray() else mask.getJSONArray("udp")
        require(udp.length() <= 2)
        val kinds = hashSetOf<String>()
        for (i in 0 until udp.length()) {
            val entry = udp.getJSONObject(i)
            keys(entry, "type", "settings")
            val kind = entry.getString("type")
            require(kinds.add(kind))
            val config = entry.getJSONObject("settings")
            when (kind) {
                "salamander" -> {
                    require(i == 0)
                    keys(config, "password", "packetSize")
                    val password = config.getString("password")
                    require(password.length in 4..secretMax && !controls.containsMatchIn(password))
                    // Only upstream's proven Salamander format, not a Gecko fallback.
                    require(config.isNull("packetSize") || config.optString("packetSize") == "0")
                }
                "udphop" -> {
                    keys(config, "mode", "interval", "remotePorts", "remoteIPs")
                    require(config.getString("mode") == "intervalLocal,intervalRemote")
                    require(config.isNull("remoteIPs") || config.getJSONArray("remoteIPs").length() == 0)
                    closedRange(config.getString("interval"), 5..3600)
                    val ports = config.optString("remotePorts").split(',')
                    require(ports.size <= 64 && ports.sumOf { closedRange(it, 1..65535).count() } <= 65535)
                }
                else -> error("unsupported UDP mask")
            }
        }
        if (!mask.isNull("quicParams")) {
            val quic = mask.getJSONObject("quicParams")
            keys(quic, "congestion", "brutalUp", "brutalDown", "bbrProfile", "debug",
                "brutalDisableLossCompensation", "initStreamReceiveWindow", "maxStreamReceiveWindow",
                "initConnectionReceiveWindow", "maxConnectionReceiveWindow", "maxIdleTimeout",
                "keepAlivePeriod", "disablePathMTUDiscovery", "disableChromeParrot", "disableGSO",
                "maxIncomingStreams", "disableStatelessReset")
            require(quic.optString("congestion") in setOf("", "brutal", "bbr", "reno"))
            for (key in listOf("brutalUp", "brutalDown")) {
                require(quic.optString(key).matches(Regex("[0-9A-Za-z. ]{0,32}")))
            }
            // Permit other serializer-emitted defaults, not advanced tuning/debug from remote links.
            val explicit = setOf("congestion", "brutalUp", "brutalDown", "bbrProfile")
            require(quic.keys().asSequence().filterNot { it in explicit }.all {
                when (val v = quic.opt(it)) { is Boolean -> !v; is Number -> v.toDouble() == 0.0; else -> quic.isNull(it) }
            })
        }
    }
}
