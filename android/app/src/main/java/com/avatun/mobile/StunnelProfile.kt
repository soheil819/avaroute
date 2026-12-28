package com.avatun.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.util.Locale

/** Rebecca's stunnel carrier can forward to a SOCKS5 bridge on the remote
 * machine. Only TCP is supported; SOCKS UDP ASSOCIATE must never be attempted
 * through an ordinary TLS stream. The target parameter is server metadata,
 * never a client-side destination. */
internal object StunnelProfile {
    private const val scheme = "stunnel+tls"
    private val hostLabel = Regex("[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?")
    private val loopbackTarget = Regex("127\\.0\\.0\\.1:([0-9]{1,5})")
    private const val dnsUpstream = "ava-stunnel-dns-upstream"
    private const val dnsOutbound = "ava-stunnel-dns"
    private const val udpBlock = "ava-stunnel-no-udp"

    fun isLink(link: String): Boolean = link.startsWith("$scheme://", true)

    private fun domain(value: String): Boolean {
        val lower = value.lowercase(Locale.ROOT)
        return value.length in 3..253 && value.contains('.') && !lower.endsWith(".local") &&
            !lower.endsWith(".localhost") && !lower.endsWith(".internal") && !value.all { it.isDigit() || it == '.' } &&
            value.split('.').all(hostLabel::matches)
    }

    /** Legacy Rebecca links do not declare the inner protocol. Only a verified
     * canonical Rebecca /info export may be upgraded to the tested SOCKS5
     * bridge contract. Explicit standalone links must state inner=socks5. */
    fun canonical(link: String, trustedRebecca: Boolean = false): String? = runCatching {
        require(isLink(link) && link.length in 10..32768 && !link.any { it.isWhitespace() || it.isISOControl() })
        val uri = URI(link)
        require(uri.rawUserInfo == null && uri.rawPath.orEmpty() in setOf("", "/") && uri.port in 1..65535)
        val host = requireNotNull(uri.host)
        val publicV4 = host.split('.').takeIf { it.size == 4 }?.map { it.toIntOrNull() ?: -1 }
        require(domain(host) || publicV4?.let { parts ->
            parts.all { it in 0..255 } && parts[0] in 1..223 && parts[0] !in setOf(10,127) &&
                !(parts[0] == 169 && parts[1] == 254) && !(parts[0] == 172 && parts[1] in 16..31) &&
                !(parts[0] == 192 && parts[1] == 168) && !(parts[0] == 100 && parts[1] in 64..127)
        } == true)
        val params = linkedMapOf<String,String>()
        for (pair in uri.rawQuery.orEmpty().split('&').filter(String::isNotEmpty)) {
            require(pair.contains('='))
            val key = URLDecoder.decode(pair.substringBefore('='), "UTF-8")
            val value = URLDecoder.decode(pair.substringAfter('='), "UTF-8")
            require(key in setOf("sni", "target", "inner") && params.put(key,value) == null)
        }
        val sni = requireNotNull(params["sni"])
        require(domain(sni))
        val target = params["target"]
        if (target != null) {
            val targetPort = loopbackTarget.matchEntire(target)?.groupValues?.get(1)?.toIntOrNull() ?: error("target")
            require(targetPort in 1..65535)
        }
        val inner = params["inner"]
        require(inner == "socks5" || (inner == null && trustedRebecca && target != null))
        // Rewrite only to retain public carrier/SNI and an unambiguous inner
        // marker. Drop the remote bridge address before persisting a profile.
        "$scheme://$host:${uri.port}?sni=$sni&inner=socks5" + (uri.rawFragment?.let { "#$it" } ?: "")
    }.getOrNull()

    fun outbound(link: String): JSONObject? = canonical(link)?.let { safe ->
        val uri = URI(safe)
        val sni = uri.rawQuery.substringAfter("sni=").substringBefore('&')
        JSONObject().put("protocol", "socks")
            .put("settings", JSONObject().put("servers", JSONArray().put(JSONObject()
                .put("address", uri.host).put("port", uri.port))))
            .put("streamSettings", JSONObject().put("network", "raw").put("security", "tls")
                .put("tlsSettings", JSONObject().put("serverName", sni).put("allowInsecure", false)
                    .put("minVersion", "1.2")))
    }

    /** Force every tunneled DNS lookup to the configured resolvers via the
     * SOCKS/TLS TCP path. Ordinary UDP is rejected before optional user
     * routing rules so an ASSOCIATE cannot expose traffic to the underlay.
     * A/AAAA are serviced by Xray's DNS outbound; non-IP types receive an
     * empty/negative response and never use a direct transport. */
    fun applyTcpOnly(core: JSONObject, outbounds: JSONArray, resolvers: List<String>) {
        require(resolvers.isNotEmpty())
        val servers = JSONArray()
        resolvers.forEach { ip -> servers.put("tcp://${if (':' in ip) "[$ip]" else ip}:53") }
        core.put("dns", JSONObject().put("tag", dnsUpstream).put("servers", servers))
        outbounds.put(JSONObject().put("tag", dnsOutbound).put("protocol", "dns").put("settings", JSONObject()))
        outbounds.put(JSONObject().put("tag", udpBlock).put("protocol", "blackhole"))
        val route = core.optJSONObject("routing") ?: JSONObject().put("domainStrategy", "AsIs")
        val prior = route.optJSONArray("rules") ?: JSONArray()
        val rules = JSONArray()
            .put(JSONObject().put("type", "field").put("inboundTag", JSONArray().put(dnsUpstream)).put("network","tcp").put("outboundTag", "proxy"))
            .put(JSONObject().put("type", "field").put("port", 53).put("network","udp,tcp").put("outboundTag", dnsOutbound))
            .put(JSONObject().put("type", "field").put("network", "udp").put("outboundTag", udpBlock))
        for (i in 0 until prior.length()) rules.put(prior.get(i))
        core.put("routing", route.put("rules", rules))
    }
}
