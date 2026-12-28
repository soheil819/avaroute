package com.avatun.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.util.UUID

/** Parse the exact Rebecca share-link contract. Never accept arbitrary sing-box JSON. */
internal object AvaSingProfile {
    private val kinds = setOf("anytls", "tuic", "shadowtls", "mieru", "mierus", "naive+https", "naive+quic", "tt", "trusttunnel", "sq", "shadowquic", "sudoku", "wss")
    private val hostPattern = Regex("^[A-Za-z0-9.:-]{1,253}$")
    private val cipherMethods = setOf("aes-128-gcm", "aes-256-gcm", "chacha20-ietf-poly1305", "2022-blake3-aes-128-gcm", "2022-blake3-aes-256-gcm", "2022-blake3-chacha20-poly1305")
    private val fingerprints = setOf("chrome","firefox","safari","edge","ios","android","random","randomized","chrome_pq")
    private fun decode(s: String) = URLDecoder.decode(s, "UTF-8")
    private fun secret(s: String) = s.takeIf { it.isNotEmpty() && it.length <= 2048 && it.none(Char::isISOControl) } ?: error("secret")
    private fun flag(value: String?): Boolean? = when(value?.lowercase()) {
        null -> null
        "0", "false" -> false
        "1", "true" -> true
        else -> error("invalid boolean flag")
    }
    fun isLink(s: String) = s.substringBefore("://").lowercase() in kinds && "://" in s
    data class Profile(val kind: String, val host: String, val port: Int, val entries: JSONArray) {
        fun forIP(ip: String): JSONArray {
            require(hostPattern.matches(ip))
            val result = JSONArray(entries.toString())
            for (i in 0 until result.length()) result.getJSONObject(i).put("server",ip)
            return result
        }
    }
    private fun sudokuProfile(host:String,port:Int,key:String,aead:String,table:String,mask:String,packed:Boolean):Profile {
        require(hostPattern.matches(host) && !host.equals("localhost",true) && !host.startsWith("127.") &&
            host !in setOf("::1","0.0.0.0","::") && port in 1..65535)
        require(key.isNotBlank() && secret(key)==key && aead in setOf("chacha20-poly1305","aes-128-gcm"))
        val ascii=when(table){"entropy"->"prefer_entropy";"ascii"->"prefer_ascii";else->table}
        require(ascii in setOf("prefer_entropy","prefer_ascii","up_ascii_down_entropy","up_entropy_down_ascii"))
        require(mask in setOf("legacy","off"))
        val outbound=JSONObject().put("type","sudoku").put("tag","proxy").put("server",host)
            .put("server_port",port).put("key",key).put("aead",aead).put("ascii",ascii).put("httpmask",mask).put("packed",packed)
        return Profile("sudoku",host,port,JSONArray().put(outbound))
    }
    fun parse(link: String): Profile? = runCatching {
        require(link.length in 10..32768 && link.none(Char::isWhitespace) && isLink(link))
        if(WstunnelProfile.isLink(link))return@runCatching WstunnelProfile.profile(link)?:error("WSTunnel contract")
        // Official Sudoku short links encode a compact JSON record in base64url.
        // Rebecca additionally exports URL-style links; both require a supplied key.
        if(link.startsWith("sudoku://",true) && '@' !in link && '?' !in link && ':' !in link.substringAfter("://").substringBefore('#')) {
            val encoded=link.substringAfter("://").substringBefore('#')
            if(encoded.matches(Regex("[A-Za-z0-9_-]{10,8192}={0,2}"))){
                val raw=String(android.util.Base64.decode(encoded,android.util.Base64.URL_SAFE),Charsets.UTF_8)
                val data=JSONObject(raw)
                require(data.keys().asSequence().all { it in setOf("n","h","p","k","a","e","m","x","hd","hm","ht","hh","hy","hx","t","ts") })
                require(data.optString("hm","legacy") in setOf("","legacy") && !data.optBoolean("ht") &&
                    data.optString("hh").isEmpty() && data.optString("hy").isEmpty() &&
                    data.optString("hx","off") in setOf("","off") && data.optString("t").isEmpty() &&
                    (data.optJSONArray("ts")?.length()?:0)==0)
                return@runCatching sudokuProfile(data.getString("h"),data.getInt("p"),data.getString("k"),
                    data.optString("e","chacha20-poly1305"),data.optString("a","entropy"),
                    if(data.optBoolean("hd"))"off" else "legacy",data.optBoolean("x"))
            }
        }
        val uri=URI(link)
        val rawKind=uri.scheme.lowercase()
        val kind=rawKind.let { if(it=="mierus")"mieru" else if(it.startsWith("naive+"))"naive" else if(it=="tt")"trusttunnel" else if(it=="sq")"shadowquic" else it }
        val host=uri.host?.removeSurrounding("[","]") ?: error("host")
        require(hostPattern.matches(host) && !host.equals("localhost",true) && !host.startsWith("127.") && host !in setOf("::1","0.0.0.0","::") && (uri.port in 1..65535 || kind=="mieru" && uri.port==-1))
        require(uri.rawPath.isNullOrEmpty() || uri.rawPath=="/")
        val query=linkedMapOf<String,String>()
        for(pair in uri.rawQuery.orEmpty().split('&').filter(String::isNotEmpty)) {
            val key=decode(pair.substringBefore('='))
            require(key !in query)
            query[key]=decode(pair.substringAfter('=',""))
        }
        if(kind=="sudoku"){
            require(query.keys.all { it in setOf("key","aead","ascii","httpmask","mask","packed") })
            val user=uri.rawUserInfo?.let { decode(it.replace("+","%2B")) }
            require(user==null || query["key"]==null || user==query["key"])
            val key=user?:query["key"]?:error("key")
            // Rebecca uses mask=1 to mean HTTP masking enabled, mask=0 disabled.
            // Normalize to the native legacy/off dialect; reject ambiguous links.
            val rbMask=flag(query["mask"])?.let { if(it)"legacy" else "off" }
            val explicitMask=query["httpmask"]
            require(rbMask==null || explicitMask==null || rbMask==explicitMask)
            val packed=flag(query["packed"])?:false
            return@runCatching sudokuProfile(host,uri.port,key,query["aead"]?:"chacha20-poly1305",
                query["ascii"]?:"prefer_entropy",explicitMask?:rbMask?:"legacy",packed)
        }
        if(kind=="shadowquic"){
            require(query.keys.all { it in setOf("sni","alpn","zero_rtt") })
            // RB custom.5 advertises whether the server allows early data.
            // A full authenticated handshake remains compatible and avoids replay.
            flag(query["zero_rtt"])
            val sni=query["sni"]?.takeIf(String::isNotEmpty)?:error("sni")
            require(hostPattern.matches(sni))
            val alpn=query["alpn"]?.split(',')?:listOf("h3")
            require(alpn.size in 1..3 && alpn.all { it in setOf("h3","h2","http/1.1") })
            val info=uri.rawUserInfo?:error("userinfo")
            require(':' in info)
            val username=secret(decode(info.substringBefore(':').replace("+","%2B")))
            val password=secret(decode(info.substringAfter(':').replace("+","%2B")))
            require(username.length<=256 && username.none(Char::isWhitespace))
            val tls=JSONObject().put("enabled",true).put("server_name",sni).put("insecure",false).put("alpn",JSONArray(alpn))
            val outbound=JSONObject().put("type","shadowquic").put("tag","proxy").put("server",host)
                .put("server_port",uri.port).put("username",username).put("password",password).put("tls",tls)
            return@runCatching Profile(kind,host,uri.port,JSONArray().put(outbound))
        }
        if(kind=="trusttunnel"){
            require(query.keys.all { it in setOf("sni","quic","h3","alpn") })
            val standardQuic=flag(query["quic"])
            val rebeccaH3=flag(query["h3"])
            require(standardQuic==null || rebeccaH3==null || standardQuic==rebeccaH3)
            val quic=standardQuic?:rebeccaH3?:false
            val alpn=query["alpn"]
            require(alpn==null || alpn==(if(quic)"h3" else "h2"))
            val sni=query["sni"]?.takeIf(String::isNotEmpty)?:host
            require(hostPattern.matches(sni))
            val info=uri.rawUserInfo?:error("userinfo")
            require(':' in info)
            val username=secret(decode(info.substringBefore(':').replace("+","%2B")))
            val password=secret(decode(info.substringAfter(':').replace("+","%2B")))
            require(username.length<=256 && username.none(Char::isWhitespace))
            val tls=JSONObject().put("enabled",true).put("server_name",sni).put("insecure",false)
            val outbound=JSONObject().put("type","trusttunnel").put("tag","proxy").put("server",host)
                .put("server_port",uri.port).put("username",username).put("password",password)
                .put("quic",quic).put("tls",tls)
            return@runCatching Profile(kind,host,uri.port,JSONArray().put(outbound))
        }
        if(kind=="naive"){
            require(query.keys.all { it in setOf("sni","alpn") })
            val quic=rawKind=="naive+quic"
            val alpn=query["alpn"]
            require(alpn==null || alpn==(if(quic)"h3" else "h2"))
            val sni=query["sni"]?.takeIf(String::isNotEmpty)?:host
            require(hostPattern.matches(sni))
            val info=uri.rawUserInfo?:error("userinfo")
            require(':' in info)
            val username=secret(decode(info.substringBefore(':').replace("+","%2B")))
            val password=secret(decode(info.substringAfter(':').replace("+","%2B")))
            // HTTP Basic separates the username and password at the first colon;
            // a percent-encoded colon is still a colon after URI decoding.
            require(username.length<=256 && ':' !in username && username.none(Char::isWhitespace))
            val tls=JSONObject().put("enabled",true).put("server_name",sni).put("insecure",false)
            // Official Naive HTTPS/QUIC selects its own ALPN; sing-box rejects custom ALPN.
            val outbound=JSONObject().put("type","naive").put("tag","proxy").put("server",host)
                .put("server_port",uri.port).put("username",username).put("password",password)
                .put("quic",quic).put("tls",tls)
            return@runCatching Profile(kind,host,uri.port,JSONArray().put(outbound))
        }
        if(kind=="mieru"){
            // Rebecca's compact dialect carries the port in the URL and
            // transport in the query. The official simple form uses protocol.
            require(query.keys.all { it in setOf("transport","protocol","port","mtu") })
            val mtu=query["mtu"]?.toIntOrNull()
            require(query["mtu"]==null || mtu in 1200..1500)
            val queryPort=query["port"]?.toIntOrNull()
            require(query["port"]==null || queryPort in 1..65535)
            require(uri.port==-1 || queryPort==null || uri.port==queryPort)
            val port=uri.port.takeIf { it in 1..65535 } ?: queryPort ?: error("port")
            require(query["transport"]==null || query["protocol"]==null || query["transport"].equals(query["protocol"],true))
            val transport=(query["transport"]?:query["protocol"]?:error("transport")).uppercase()
            require(transport in setOf("TCP","UDP"))
            val info=uri.rawUserInfo?:error("userinfo")
            require(':' in info) // Do not assume the account's password.
            val username=secret(decode(info.substringBefore(':').replace("+","%2B")))
            val password=secret(decode(info.substringAfter(':').replace("+","%2B")))
            require(username.length<=256 && username.none(Char::isWhitespace))
            val entry=JSONObject().put("type","mieru").put("tag","proxy").put("server",host)
                .put("server_port",port).put("username",username).put("password",password).put("transport",transport)
            mtu?.let { entry.put("mtu",it) }
            return@runCatching Profile(kind,host,port,JSONArray().put(entry))
        }
        val baseKeys=setOf("sni","alpn","fp","insecure","allow_insecure","allowInsecure","skip-cert-verify")
        val protocolKeys=when(kind){
            "anytls"->emptySet()
            "tuic"->setOf("congestion_control","udp_relay_mode","zero_rtt_handshake","heartbeat")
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
                val id=decode(user.substringBefore(':').replace("+","%2B"));require(UUID.fromString(id).toString().equals(id,true))
                val cc=query["congestion_control"]?:"bbr";require(cc in setOf("bbr","cubic","new_reno"))
                val udp=query["udp_relay_mode"]?:"native";require(udp in setOf("native","quic"))
                // Match Rebecca's TUIC defaults explicitly; never enable early
                // data unless the user-provided link explicitly requests it.
                val zeroRtt=flag(query["zero_rtt_handshake"])?:false
                val heartbeat=query["heartbeat"]?:"10s"
                val duration=Regex("([0-9]{1,6})(ms|s|m)").matchEntire(heartbeat)?:error("heartbeat")
                val durationMs=duration.groupValues[1].toLong()*when(duration.groupValues[2]){"ms"->1L;"s"->1000L;else->60000L}
                require(durationMs in 1000..300000)
                if(!tls.has("alpn"))tls.put("alpn",JSONArray(listOf("h3")))
                JSONArray().put(entry(kind,"proxy").put("uuid",id).put("password",secret(decode(user.substringAfter(':').replace("+","%2B"))))
                    .put("congestion_control",cc).put("udp_relay_mode",udp).put("zero_rtt_handshake",zeroRtt)
                    .put("heartbeat",heartbeat).put("tls",tls))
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
