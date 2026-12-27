package com.avatun.mobile

import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder

/** Official Hysteria URI contract. Leaf certificate pin is enforced by the
 * Hysteria core; insecure-without-pin and unreachable local endpoints fail closed. */
internal object AvaHysteriaProfile {
    private val hostPattern=Regex("^[A-Za-z0-9.:-]{1,253}$")
    private val pinPattern=Regex("(?i)[a-f0-9]{64}|(?:[a-f0-9]{2}:){31}[a-f0-9]{2}")
    private fun decode(s:String)=URLDecoder.decode(s.replace("+","%2B"),"UTF-8")
    data class Profile(val host:String,val port:Int,val auth:String,val sni:String,val pin:String,val pinOnly:Boolean,val obfs:String) {
        fun forIP(ip:String)=JSONObject().put("server",ip).put("port",port).put("auth",auth)
            .put("sni",sni).put("pin",pin).put("pinOnly",pinOnly).put("obfs",obfs)
    }
    fun parse(value:String):Profile?=runCatching {
        val link=Hysteria2Profile.normalizeLink(value)?:error("scheme")
        require(link.length in 10..8192&&link.none(Char::isWhitespace))
        val uri=URI(link)
        require(uri.rawPath.orEmpty() in setOf("","/"))
        val host=uri.host?.removeSurrounding("[","]")?:error("host")
        require(hostPattern.matches(host)&&!host.equals("localhost",true)&&!host.startsWith("127.")&&host !in setOf("0.0.0.0","::","::1"))
        val port=if(uri.port==-1)443 else uri.port
        require(port in 1..65535)
        val params=linkedMapOf<String,String>()
        for(pair in uri.rawQuery.orEmpty().split('&').filter(String::isNotEmpty)){
            val halves=pair.split('=',limit=2);require(halves.size==2)
            val k=decode(halves[0]).lowercase();val v=decode(halves[1])
            require(k !in params && v.length<=2048 && v.none(Char::isISOControl))
            params[k]=v
        }
        require(params.keys.all{it in setOf("sni","pinsha256","insecure","allowinsecure","skip-cert-verify","security","alpn","fp","obfs","obfs-password","remarks","remark","name","title","ps","tag","config-name")})
        require(params["security"] in setOf(null,"tls"))
        require(params["alpn"] in setOf(null,"","h3"))
        require(params["fp"] in setOf(null,"","chrome"))
        val flags=listOf("insecure","allowinsecure","skip-cert-verify").mapNotNull(params::get)
        require(flags.size<=1 && flags.all{it.lowercase() in setOf("0","1","false","true")})
        val insecure=flags.singleOrNull()?.lowercase() in setOf("1","true")
        val pin=params["pinsha256"].orEmpty()
        require(pin.isEmpty()||pinPattern.matches(pin))
        require(!insecure||pin.isNotEmpty())
        val sni=params["sni"]?.takeIf(String::isNotBlank)?:host
        require(hostPattern.matches(sni))
        val auth=decode(uri.rawUserInfo.orEmpty());require(auth.length<=2048&&auth.none(Char::isISOControl))
        val obfs=when(params["obfs"]){
            null,"","none"->"".also{require(params["obfs-password"].isNullOrEmpty())}
            "salamander"->requireNotNull(params["obfs-password"]).also{require(it.toByteArray().size in 4..2048)}
            else->error("obfuscation")
        }
        Profile(host,port,auth,sni,pin.replace(":","").lowercase(),insecure,obfs)
    }.getOrNull()
}
