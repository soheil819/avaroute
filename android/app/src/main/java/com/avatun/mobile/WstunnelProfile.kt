package com.avatun.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.net.URI
import java.net.URLDecoder
import java.util.Locale

/** erebe WSTunnel 11.1.0, with Rebecca's fixed remote SOCKS5 bridge.
 * It is not generic WebSocket transport and plaintext ws is never accepted. */
internal object WstunnelProfile {
    private val hostLabel=Regex("[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")
    private val prefixPattern=Regex("[A-Za-z0-9._~-]{1,128}")
    private val bridgePattern=Regex("127\\.0\\.0\\.1:([0-9]{1,5})")
    private val controls=Regex("[\\p{Cc}\\p{Cf}]")
    fun isLink(value:String)=value.startsWith("wss://",true)

    private fun validEndpoint(host:String):Boolean {
        if(host.length !in 3..253)return false
        if(':' in host) return runCatching {
            require(host.matches(Regex("[A-Fa-f0-9:]+")))
            val address=InetAddress.getByName(host)
            address.address.size==16&&!address.isAnyLocalAddress&&!address.isLoopbackAddress&&
                !address.isLinkLocalAddress&&!address.isSiteLocalAddress&&!address.isMulticastAddress&&
                (address.address[0].toInt() and 0xfe)!=0xfc
        }.getOrDefault(false)
        if(host.all { it.isDigit()||it=='.' }) {
            val parts=host.split('.').map { it.toIntOrNull()?:-1 }
            return parts.size==4&&parts.all { it in 0..255 }&&parts[0] in 1..223&&parts[0] !in setOf(10,127)&&
                !(parts[0]==169&&parts[1]==254)&&!(parts[0]==172&&parts[1] in 16..31)&&
                !(parts[0]==192&&parts[1]==168)&&!(parts[0]==100&&parts[1] in 64..127)
        }
        val lower=host.lowercase(Locale.ROOT)
        return '.' in host&&!lower.endsWith(".local")&&!lower.endsWith(".localhost")&&!lower.endsWith(".internal")&&host.split('.').all(hostLabel::matches)
    }

    private data class Parsed(val host:String,val port:Int,val sni:String,val prefix:String,val bridgePort:Int,val fragment:String?)
    private fun parsed(link:String):Parsed?=runCatching {
        require(isLink(link)&&link.length in 10..32768&&!controls.containsMatchIn(link)&&link.none(Char::isWhitespace))
        val uri=URI(link)
        val host=requireNotNull(uri.host).removeSurrounding("[","]")
        require(validEndpoint(host)&&uri.port in 1..65535&&uri.rawUserInfo==null&&uri.rawPath.orEmpty() in setOf("","/"))
        val params=linkedMapOf<String,String>()
        for(pair in uri.rawQuery.orEmpty().split('&').filter(String::isNotEmpty)){
            require('=' in pair)
            val key=URLDecoder.decode(pair.substringBefore('='),"UTF-8")
            val value=URLDecoder.decode(pair.substringAfter('='),"UTF-8")
            require(key in setOf("prefix","target","sni","inner")&&!controls.containsMatchIn(value)&&params.put(key,value)==null)
        }
        // The exact Rebecca legacy form (prefix plus a loopback target) is also
        // recognized when pasted as a standalone link. Generic WSS does not
        // have this contract and is not accepted. The remote connection must
        // still actually complete a SOCKS5 CONNECT before carrying data.
        require(params["inner"] in setOf(null,"socks5"))
        val prefix=requireNotNull(params["prefix"])
        require(prefixPattern.matches(prefix)&&prefix !in setOf(".",".."))
        val bridge=requireNotNull(bridgePattern.matchEntire(requireNotNull(params["target"])))
            .groupValues[1].toInt()
        require(bridge in 1..65535)
        val sni=params["sni"]?.removeSurrounding("[","]")?:host
        require(validEndpoint(sni))
        Parsed(host,uri.port,sni,prefix,bridge,uri.rawFragment)
    }.getOrNull()

    fun canonical(link:String):String? = parsed(link)?.let { p ->
        val host=if(':' in p.host)"[${p.host}]" else p.host
        val sni=if(':' in p.sni)"[${p.sni}]" else p.sni
        "wss://$host:${p.port}?prefix=${p.prefix}&target=127.0.0.1%3A${p.bridgePort}&sni=$sni&inner=socks5"+
            (p.fragment?.let{"#$it"}?:"")
    }

    fun profile(link:String):AvaSingProfile.Profile?=parsed(link)?.let { p ->
        // 'server' is separately resolved on Android's approved underlying
        // network. The remote target becomes only a port in the JWT and is
        // never passed to that network dialer or treated as a local endpoint.
        val tls=JSONObject().put("enabled",true).put("server_name",p.sni).put("insecure",false)
            .put("alpn",JSONArray().put("http/1.1"))
        val entry=JSONObject().put("type","wstunnel").put("tag","proxy").put("server",p.host)
            .put("server_port",p.port).put("authority",p.host).put("prefix",p.prefix)
            .put("bridge_port",p.bridgePort).put("tls",tls)
        AvaSingProfile.Profile("wstunnel",p.host,p.port,JSONArray().put(entry))
    }
}
