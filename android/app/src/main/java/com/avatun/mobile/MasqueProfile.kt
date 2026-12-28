package com.avatun.mobile

import okhttp3.HttpUrl
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.util.Locale

/** Rebecca's MASQUE CONNECT-IP exports map into the bundled Xray outbound.
 * No arbitrary headers, WARP credentials, or TLS trust-all flags are imported. */
internal object MasqueProfile {
    private val controls = Regex("[\\p{Cc}\\p{Cf}]")
    private val digest = Regex("(?i)[a-f0-9]{64}|(?:[a-f0-9]{2}:){31}[a-f0-9]{2}")
    private val allowedQuery = setOf("security", "path", "sni", "alpn", "fp", "pcs", "vcn", "insecure",
        "allowinsecure", "skip-cert-verify", "remarks", "remark", "name", "title", "tag", "ps", "config-name")
    private val allowedAlpn = setOf("h3", "h2")

    fun isLink(value: String) = value.startsWith("masque://", ignoreCase = true)

    fun fromLink(value: String): JSONObject? = runCatching {
        require(isLink(value) && value.length in 10..8192 && !controls.containsMatchIn(value))
        val uri = URI(value)
        require(uri.rawPath.orEmpty() in setOf("", "/") && uri.port in 1..65535)
        val address = canonicalHost(requireNotNull(uri.host))
        val auth = requireNotNull(uri.rawUserInfo).split(':', limit = 2)
        require(auth.size == 2)
        val query = mutableMapOf<String, String>()
        for (pair in uri.rawQuery.orEmpty().split('&').filter(String::isNotEmpty)) {
            val parts = pair.split('=', limit = 2)
            require(parts.size == 2)
            val key = decode(parts[0]).lowercase(Locale.ROOT)
            val field = decode(parts[1])
            require(key in allowedQuery && field.length <= 2048 && !controls.containsMatchIn(field) &&
                query.put(key, field) == null)
        }
        require(query["security"] in setOf(null, "tls"))
        val unsafeFlags = listOf("insecure", "allowinsecure", "skip-cert-verify").mapNotNull(query::get)
        require(unsafeFlags.size <= 1)
        val requestsLegacyInsecure = unsafeFlags.singleOrNull()?.let { flag ->
            when (flag.lowercase(Locale.ROOT)) {
                "1", "true" -> true
                "0", "false" -> false
                else -> error("Invalid TLS flag")
            }
        } ?: false
        val tls = JSONObject().put("allowInsecure", requestsLegacyInsecure)
        query["sni"]?.let { tls.put("serverName", it) }
        query["alpn"]?.let { tls.put("alpn", JSONArray(it.split(','))) }
        query["fp"]?.let { tls.put("fingerprint", it) }
        query["pcs"]?.let { tls.put("pinnedPeerCertSha256", it) }
        query["vcn"]?.let { tls.put("verifyPeerCertByName", it) }
        val http = JSONObject().put("user", decode(auth[0])).put("pass", decode(auth[1]))
        query["path"]?.let { http.put("path", it) }
        project(JSONObject().put("protocol", "masque")
            .put("settings", JSONObject().put("address", address).put("port", uri.port))
            .put("streamSettings", JSONObject().put("network", "masque").put("security", "tls")
                .put("masqueSettings", http).put("tlsSettings", tls)))
    }.getOrNull()

    fun project(input: JSONObject): JSONObject {
        keys(input, "protocol", "tag", "settings", "streamSettings", "name", "remarks", "remark", "title", "ps")
        require(input.getString("protocol") == "masque")
        val settings = input.getJSONObject("settings")
        keys(settings, "address", "port")
        val address = canonicalHost(settings.getString("address"))
        val port = settings.getInt("port").also { require(it in 1..65535) }
        val stream = input.getJSONObject("streamSettings")
        keys(stream, "network", "security", "tlsSettings", "masqueSettings")
        require(stream.getString("network") == "masque" && stream.getString("security") == "tls")
        val http = stream.getJSONObject("masqueSettings")
        keys(http, "user", "pass", "path")
        val user = field(http.getString("user"), 512).also { require(':' !in it) }
        val pass = field(http.getString("pass"), 1024)
        val outHttp = JSONObject().put("user", user).put("pass", pass)
        if (http.has("path")) {
            val path = field(http.getString("path"), 1024)
            require(path.startsWith('/') && !path.startsWith("//") &&
                path.none { it.isWhitespace() || it in "\\#" })
            outHttp.put("path", path)
        }

        val tls = stream.optJSONObject("tlsSettings") ?: JSONObject()
        require(!stream.has("tlsSettings") || stream.optJSONObject("tlsSettings") != null)
        keys(tls, "serverName", "alpn", "fingerprint", "allowInsecure", "pinnedPeerCertSha256", "verifyPeerCertByName", "show")
        // Rebecca's generated Xray export includes the disabled diagnostics
        // flag. Accept only the explicit JSON boolean false and discard it;
        // do not import logging-enabling or coercible/non-boolean values.
        require(!tls.has("show") || tls.opt("show") == false)
        val sni = if (tls.has("serverName")) canonicalHost(tls.getString("serverName")) else address
        val outTls = JSONObject().put("serverName", sni).put("allowInsecure", false)
        val alpn = if (tls.has("alpn")) tls.getJSONArray("alpn") else JSONArray(listOf("h3", "h2"))
        val protocols = (0 until alpn.length()).map(alpn::getString)
        require(protocols.size in 1..2 && protocols.distinct().size == protocols.size &&
            protocols.all { it in allowedAlpn })
        outTls.put("alpn", JSONArray(protocols))
        if (tls.has("fingerprint")) {
            val fp = tls.getString("fingerprint")
            require(fp.matches(Regex("[A-Za-z0-9_-]{1,48}")))
            outTls.put("fingerprint", fp)
        }
        if (tls.has("verifyPeerCertByName")) {
            val names = tls.getString("verifyPeerCertByName").split(',')
            require(names.size in 1..8)
            outTls.put("verifyPeerCertByName", names.joinToString(",") { canonicalHost(it.trim()) })
        }
        val pin = if (tls.has("pinnedPeerCertSha256")) tls.getString("pinnedPeerCertSha256").also {
            require(digest.matches(it))
            outTls.put("pinnedPeerCertSha256", it.replace(":", "").lowercase(Locale.ROOT))
        } else null
        // Some Rebecca exports carry a legacy insecure flag and a certificate
        // pin together. Only use Xray's authenticated pin, never trust-all.
        val requestedInsecure = if (tls.has("allowInsecure")) tls.getBoolean("allowInsecure") else false
        require(!requestedInsecure || pin != null)

        return JSONObject().put("protocol", "masque")
            .put("settings", JSONObject().put("address", address).put("port", port))
            .put("streamSettings", JSONObject().put("network", "masque").put("security", "tls")
                .put("masqueSettings", outHttp).put("tlsSettings", outTls))
    }

    private fun keys(obj: JSONObject, vararg allowed: String) {
        require(obj.keys().asSequence().all { it in allowed })
    }

    private fun canonicalHost(text: String): String {
        require(text.length in 1..253 && text.none { it.isWhitespace() || it in "/?@#%\\" })
        return HttpUrl.Builder().scheme("https").host(text).build().host
    }

    private fun field(value: String, limit: Int): String =
        value.also { require(it.isNotBlank() && it.length <= limit && !controls.containsMatchIn(it)) }

    private fun decode(value: String): String = URLDecoder.decode(value.replace("+", "%2B"), "UTF-8")
}
