package com.avatun.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.net.BindException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket

internal data class XrayLocalProxy private constructor(val socks: Int, val http: Int) {
    // Loopback only. No wildcard, interface selection, UDP or settings from a subscription.
    fun appendTo(inbounds: JSONArray) {
        inbounds.put(inbound("socks", socks, JSONObject().put("auth", "noauth").put("udp", false)))
        inbounds.put(inbound("http", http, JSONObject()))
    }

    /** Add managed inbounds to a runtime copy of an explicit full JSON profile.
     * Exact existing managed inbounds from an editable preview are reused;
     * a custom tag, protocol, port or auth conflict fails rather than rewrites
     * user's configuration or silently sends their local requests elsewhere. */
    fun appendMissingTo(inbounds:JSONArray, reservedTags:Set<String> = emptySet()) {
        val wanted=JSONArray().also(::appendTo)
        val additions=mutableListOf<JSONObject>()
        for(i in 0 until wanted.length()) {
            val target=wanted.getJSONObject(i)
            val port=target.getInt("port")
            val tag=target.getString("tag")
            if(tag in reservedTags)throw BindException("Local proxy tag conflict")
            val matches=(0 until inbounds.length()).map(inbounds::getJSONObject).filter {
                it.optInt("port",-1)==port || it.optString("tag")==tag
            }
            if(matches.isEmpty()) {additions.add(target);continue}
            // Preserve only an exactly compatible managed local inbound. Do
            // not borrow a user-defined port or change its authentication.
            if(matches.size!=1 || !sameInbound(matches.single(),target))throw BindException("Local proxy inbound conflict")
        }
        additions.forEach { inbounds.put(it) }
    }

    private fun sameInbound(a:JSONObject,b:JSONObject):Boolean {
        if(a.keys().asSequence().toSet()!=b.keys().asSequence().toSet())return false
        return a.keys().asSequence().all { key ->
            val x=a.get(key);val y=b.get(key)
            if(x is JSONObject && y is JSONObject) x.keys().asSequence().toSet()==y.keys().asSequence().toSet() &&
                x.keys().asSequence().all { x.get(it)==y.get(it) }
            else x==y
        }
    }

    private fun inbound(protocol: String, port: Int, settings: JSONObject) = JSONObject()
        .put("listen", HOST).put("port", port).put("protocol", protocol)
        .put("tag", "ava-local-$protocol").put("settings", settings)

    fun checkPorts() {
        val loopback = InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1))
        ServerSocket().use { first ->
            first.reuseAddress = true
            first.bind(InetSocketAddress(loopback, socks))
            ServerSocket().use { second ->
                second.reuseAddress = true
                second.bind(InetSocketAddress(loopback, http))
            }
        }
    }

    companion object {
        const val HOST = "127.0.0.1"
        fun parse(source: JSONObject): XrayLocalProxy? {
            if (!source.has("localProxy") || source.isNull("localProxy")) return null
            val obj = source.getJSONObject("localProxy")
            require(obj.length() == 2)
            fun port(key: String): Int {
                val n = obj.get(key) as? Number ?: error("Invalid port")
                val value = n.toInt()
                require(value in 1024..65535 && value.toDouble() == n.toDouble())
                return value
            }
            val socks = port("socks")
            val http = port("http")
            require(socks != http)
            return XrayLocalProxy(socks, http)
        }
    }
}
