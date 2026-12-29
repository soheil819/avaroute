package com.avatun.mobile

import com.wireguard.config.Config
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.net.Inet4Address
import java.net.URI

/** An independent WireGuard outbound for Xray's userspace network stack. */
internal object WireGuardXrayProfile {
    private val settingsKeys = setOf("secretKey","address","peers","mtu","reserved","remoteDNS","noKernelTun")
    private val peerKeys = setOf("publicKey","preSharedKey","endpoint","allowedIPs","keepAlive")
    private val controls = Regex("[\\p{Cc}\\p{Cf}]")
    private fun JSONObject.only(keys: Set<String>) = require(this.keys().asSequence().all { it in keys })
    private fun text(obj: JSONObject, field: String): String =
        (obj.get(field) as String).also { require(it.length in 1..253 && !controls.containsMatchIn(it) && !it.any(Char::isWhitespace)) }
    private fun list(obj: JSONObject, field: String, max: Int): String {
        val array = obj.getJSONArray(field)
        require(array.length() in 1..max)
        return (0 until array.length()).joinToString(", ") {
            (array.get(it) as String).also { v -> require(v.length in 1..253 && !controls.containsMatchIn(v) && !v.any(Char::isWhitespace) && ',' !in v) }
        }
    }
    private fun number(obj: JSONObject, field: String, bounds: IntRange): Int {
        val n = obj.get(field)
        require(n is Int && n in bounds)
        return n
    }

    fun fromLink(link:String, index:Int): Pair<String, JSONObject>? = runCatching {
        val parsed = requireNotNull(WireGuardSubscriptionLink.parse(link,index))
        parsed.name to fromConfig(Config.parse(parsed.config.reader().buffered()))
    }.getOrNull()

    private fun fromConfig(config: Config): JSONObject {
        val iface = config.`interface`
        require(config.peers.size == 1 && iface.addresses.isNotEmpty() && iface.dnsSearchDomains.isEmpty())
        val peer = config.peers.single()
        require(peer.allowedIps.isNotEmpty())
        val endpoint = peer.endpoint.orElseThrow()
        require(endpoint.port in 1..65535)
        val p = JSONObject().put("publicKey",peer.publicKey.toBase64())
            .put("endpoint",endpoint.toString())
            .put("allowedIPs",JSONArray(peer.allowedIps.map { it.toString() }))
        peer.preSharedKey.ifPresent { p.put("preSharedKey",it.toBase64()) }
        peer.persistentKeepalive.ifPresent { p.put("keepAlive",it) }
        val settings = JSONObject().put("secretKey",iface.keyPair.privateKey.toBase64())
            .put("address",JSONArray(iface.addresses.map { it.toString() }))
            .put("noKernelTun",true).put("peers",JSONArray().put(p))
        iface.mtu.ifPresent { require(it in 576..65535); settings.put("mtu",it) }
        if (iface.dnsServers.isNotEmpty()) settings.put("remoteDNS",JSONArray(iface.dnsServers.map { it.hostAddress }))
        return JSONObject().put("protocol","wireguard").put("settings",settings)
    }

    /** IPv6 may only be advertised to Android when the actual WireGuard
     * peer has an IPv6 source address and IPv6 destinations in AllowedIPs. */
    fun supportsIpv6(primary:JSONObject):Boolean {
        if(primary.optString("protocol")!="wireguard") return true
        val settings=primary.getJSONObject("settings")
        val addresses=settings.getJSONArray("address")
        val allowed=settings.getJSONArray("peers").getJSONObject(0).getJSONArray("allowedIPs")
        return (0 until addresses.length()).any{':' in addresses.getString(it)} &&
            (0 until allowed.length()).any{':' in allowed.getString(it)}
    }

    /** Resolve WireGuard's outer endpoint on Android's verified underlay before
     * starting Xray. Its userspace engine otherwise tries to resolve the peer
     * through its own DNS client after the Android TUN is established. Keep
     * the imported hostname and key material unchanged in persistent storage. */
    fun runtimeOutbound(primary:JSONObject, lookup:(String)->List<InetAddress>): JSONObject {
        if(primary.optString("protocol")!="wireguard") return primary
        val result=JSONObject(primary.toString())
        val peer=result.getJSONObject("settings").getJSONArray("peers").getJSONObject(0)
        val endpoint=peer.getString("endpoint")
        val uri=URI("udp://$endpoint")
        val host=requireNotNull(uri.host).removeSurrounding("[", "]")
        require(uri.port in 1..65535)
        // Validated literal endpoints do not require a separate DNS lookup.
        if(':' in host || host.matches(Regex("[0-9]+(?:\\.[0-9]+){3}"))) return result
        val candidates=lookup(host).filterNot { it.isAnyLocalAddress || it.isLoopbackAddress || it.isMulticastAddress || it.isLinkLocalAddress }
        val ip=candidates.firstOrNull{it is Inet4Address}?:candidates.firstOrNull()?:error("WireGuard peer unavailable")
        val address=requireNotNull(ip.hostAddress).substringBefore('%')
        peer.put("endpoint",if(':' in address) "[$address]:${uri.port}" else "$address:${uri.port}")
        return result
    }

    fun project(primary:JSONObject): JSONObject {
        primary.only(setOf("protocol","settings","tag"))
        val s = primary.getJSONObject("settings")
        s.only(settingsKeys)
        if (s.has("noKernelTun")) require(s.get("noKernelTun") is Boolean)
        if (s.has("reserved")) {
            val reserved = s.getJSONArray("reserved")
            require(reserved.length()==3 && (0..2).all { reserved.get(it) is Int && reserved.getInt(it)==0 })
        }
        val peers = s.getJSONArray("peers")
        require(peers.length()==1)
        val p = peers.getJSONObject(0)
        p.only(peerKeys)
        val config = buildString {
            appendLine("[Interface]")
            appendLine("PrivateKey = ${text(s,"secretKey")}")
            appendLine("Address = ${list(s,"address",16)}")
            if (s.has("remoteDNS")) appendLine("DNS = ${list(s,"remoteDNS",16)}")
            if (s.has("mtu")) appendLine("MTU = ${number(s,"mtu",576..65535)}")
            appendLine("[Peer]")
            appendLine("PublicKey = ${text(p,"publicKey")}")
            appendLine("Endpoint = ${text(p,"endpoint")}")
            appendLine("AllowedIPs = ${list(p,"allowedIPs",128)}")
            if (p.has("preSharedKey")) appendLine("PresharedKey = ${text(p,"preSharedKey")}")
            if (p.has("keepAlive")) appendLine("PersistentKeepalive = ${number(p,"keepAlive",0..65535)}")
        }
        return fromConfig(Config.parse(config.reader().buffered()))
    }
}
