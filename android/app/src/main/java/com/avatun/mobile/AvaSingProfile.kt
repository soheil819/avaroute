package com.avatun.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.util.UUID

/** Parse the exact Rebecca share-link contract. Never accept arbitrary sing-box JSON. */
internal object AvaSingProfile {
    private val kinds = setOf("anytls", "tuic", "shadowtls")
    private val hostPattern = Regex("^[A-Za-z0-9.:-]{1,253}$")
    private val cipherMethods = setOf("aes-128-gcm", "aes-256-gcm", "chacha20-ietf-poly1305", "2022-blake3-aes-128-gcm", "2022-blake3-aes-256-gcm", "2022-blake3-chacha20-poly1305")
    private val fingerprints = setOf("chrome","firefox","safari","edge","ios","android","random","randomized","chrome_pq")
    private fun decode(s: String) = URLDecoder.decode(s, "UTF-8")
    private fun secret(s: String) = s.takeIf { it.isNotEmpty() && it.length <= 2048 && it.none(Char::isISOControl) } ?: error("secret")
    fun isLink(s: String) = s.substringBefore("://").lowercase() in kinds && "://" in s
    data class Profile(val kind: String, val host: String, val port: Int, val entries: JSONArray) {
        fun forIP(ip: String): JSONArray {
            require(hostPattern.matches(ip))
            val result = JSONArray(entries.toString())
            for (i in 0 until result.length()) result.getJSONObject(i).put("server",ip)
            return result
        }
    }
    fun parse(link: String): Profile? = runCatching {
        require(link.length in 10..32768 && link.none(Char::isWhitespace) && isLink(link))
        val uri=URI(link)
        val kind=uri.scheme.lowercase()
        val host=uri.host?.removeSurrounding("[","]") ?: error("host")
        require(hostPattern.matches(host) && !host.equals("localhost",true) && !host.startsWith("127.") && host !in setOf("::1","0.0.0.0","::") && uri.port in 1..65535)
        require(uri.rawPath.isNullOrEmpty() || uri.rawPath=="/")
        val query=linkedMapOf<String,String>()
        for(pair in uri.rawQuery.orEmpty().split('&').filter(String::isNotEmpty)) {
            val key=decode(pair.substringBefore('='))
            require(key !in query)
            query[key]=decode(pair.substringAfter('=',""))
        }
        val baseKeys=setOf("sni","alpn","fp","insecure","allow_insecure","allowInsecure","skip-cert-verify")
        val protocolKeys=when(kind){
            "anytls"->emptySet()
            "tuic"->setOf("congestion_control","udp_relay_mode")
            else->setOf("version","handshake_port","method","ss_password","strict_mode","wildcard_sni")
        }
        require(query.keys.all { it in baseKeys || it in protocolKeys })
        for(key in listOf("insecure","allow_insecure","allowInsecure","skip-cert-verify")) require(query[key]?.lowercase() in setOf(null,"","0","false","no"))
        val sni=query["sni"]?.takeIf(String::isNotEmpty) ?: host
        require(hostPattern.matches(sni))
        val tls=JSONObject().put("enabled",true).put("server_name",sni).put("insecure",false)
        query["alpn"]?.takeIf(String::isNotEmpty)?.let { raw ->
            val items=raw.split(',');require(items.size in 1..8 && items.all { it.matches(Regex("[A-Za-z0-9./_-]{1,32}")) })
            tls.put("alpn",JSONArray(items))
        }
        query["fp"]?.takeIf(String::isNotEmpty)?.let {
            require(kind!="tuic" && it in fingerprints)
            tls.put("utls",JSONObject().put("enabled",true).put("fingerprint",it))
        }
        val user=uri.rawUserInfo ?: error("userinfo")
        fun entry(type:String,tag:String)=JSONObject().put("type",type).put("tag",tag).put("server",host).put("server_port",uri.port)
        val entries=when(kind){
            "anytls"->JSONArray().put(entry(kind,"proxy").put("password",secret(decode(user))).put("tls",tls))
            "tuic"->{
                require(':' in user)
                val id=decode(user.substringBefore(':'));require(UUID.fromString(id).toString().equals(id,true))
                val cc=query["congestion_control"]?:"bbr";require(cc in setOf("bbr","cubic","new_reno"))
                val udp=query["udp_relay_mode"]?:"native";require(udp in setOf("native","quic"))
                JSONArray().put(entry(kind,"proxy").put("uuid",id).put("password",secret(decode(user.substringAfter(':'))))
                    .put("congestion_control",cc).put("udp_relay_mode",udp).put("tls",tls))
            }
            else->{
                val version=query["version"]?.toIntOrNull()?:3;require(version in 2..3)
                val method=query["method"]?:error("method");require(method in cipherMethods)
                val password=secret(query["ss_password"]?:error("ss password"))
                require(query["handshake_port"]?.toIntOrNull() in setOf(null,443))
                require(query["strict_mode"] in setOf(null,"0","1","true","false") && query["wildcard_sni"] in setOf(null,"off","authed","all"))
                // ShadowTLS carries a TCP Shadowsocks session; never silently
                // send its UDP traffic directly. UDP-over-TCP is not assumed.
                val inner=entry("shadowsocks","proxy").put("method",method).put("password",password).put("detour","carrier").put("network","tcp")
                val outer=entry("shadowtls","carrier").put("version",version).put("password",secret(decode(user))).put("tls",tls)
                JSONArray().put(inner).put(outer)
            }
        }
        Profile(kind,host,uri.port,entries)
    }.getOrNull()
}
