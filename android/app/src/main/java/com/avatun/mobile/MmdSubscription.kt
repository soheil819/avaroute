package com.avatun.mobile

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okio.ByteString.Companion.decodeBase64
import java.net.URI
import java.net.URLDecoder

/** vpn-ui transport records. Never interpret a descriptive carrier as a real Xray profile. */
internal object MmdSubscription {
    private val attr=Regex("""([A-Za-z][A-Za-z0-9:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')""")
    private val template=Regex("""<template\b[^>]{0,8192}>""",RegexOption.IGNORE_CASE)
    private val anchor=Regex("""<a\b[^>]{0,8192}>""",RegexOption.IGNORE_CASE)
    private val filename=Regex("""(ovpn-[0-9]{1,12}-(?:udp|tcp)|(?:wgc|awg)-[0-9]{1,12}-[0-9]{1,8})""")
    private val detail=Regex("""(?i)(?:^|[^\p{L}\p{N}])(OpenVPN|OpenConnect|SSTP|IKEv2|L2TP(?:/IPsec)?|PPTP|SSH|WireGuard|AmneziaWG)\s+user=([^\s]+)""")
    private val controls=Regex("[\\p{Cc}\\p{Cf}]")
    private val wgFields=Regex("(?im)^\\s*(PrivateKey|Address|PublicKey|Endpoint|AllowedIPs)\\s*=")
    private val awgFields=Regex("(?im)^\\s*(Jc|H1|H2|H3|H4)\\s*=")
    private val remotes=Regex("""(?im)^\s*remote\s+([^\s#;]+)\s+(\d{1,5})(?:\s|$)""")
    data class Download(val url:HttpUrl,val key:String)
    data class Card(val kind:String,val host:String,val port:Int,val user:String,val pass:String?,val specialAuth:Boolean,val l2tpPsk:String?=null)
    data class Profile(val kind:String,val title:String,val args:List<String>?,val carrier:Card?=null)
    data class Page(val downloads:List<Download>)

    private fun attributes(tag:String)=attr.findAll(tag).associate { m ->
        m.groupValues[1].lowercase() to m.groupValues[2].ifEmpty { m.groupValues[3] }
            .replace("&amp;","&").replace("&#43;","+")
    }
    private fun sameOrigin(a:HttpUrl,b:HttpUrl)=a.scheme==b.scheme&&a.host==b.host&&a.port==b.port&&
        b.username.isEmpty()&&b.password.isEmpty()&&b.fragment==null
    fun page(source:HttpUrl, html:String):Page?{
        val expected=source.encodedPath.trimEnd('/')
        val verified=template.findAll(html).take(16).any {
            val a=attributes(it.value)
            val sub=a["data-sub-url"]?.let(source::resolve)
            a["id"]=="subscription-data"&&a["data-sid"]==source.pathSegments.lastOrNull()&&sub!=null&&
                sameOrigin(source,sub)&&sub.encodedPath.trimEnd('/')==expected
        }
        if(!verified)return null
        val prefix="$expected/configs/"
        val result=anchor.findAll(html).take(4096).mapNotNull { m->
            val a=attributes(m.value)
            if("sub-config-btn" !in a["class"].orEmpty().split(Regex("\\s+"))) return@mapNotNull null
            val candidate=a["href"]?.let(source::resolve)?:return@mapNotNull null
            if(!sameOrigin(source,candidate)||candidate.query!=null||!candidate.encodedPath.startsWith(prefix))return@mapNotNull null
            val key=candidate.encodedPath.removePrefix(prefix)
            if(!filename.matches(key))return@mapNotNull null
            Download(candidate,key)
        }.distinctBy { it.key }.take(13).toList()
        return Page(result)
    }

    private fun decode(s:String)=runCatching { URLDecoder.decode(s.replace("+","%2B"),"UTF-8") }.getOrNull()
    private fun kind(label:String)=when(label.lowercase()){
        "openconnect"->"OpenConnect";"openvpn"->"OpenVPN";"sstp"->"SSTP";"ikev2"->"IKEv2"
        "l2tp","l2tp/ipsec"->"L2TP/IPsec";"pptp"->"PPTP";"ssh"->"SSH";"wireguard"->"WireGuard";"amneziawg"->"AmneziaWG";else->""
    }
    private fun safe(s:String,max:Int)=s.isNotEmpty()&&s.length<=max&&!controls.containsMatchIn(s)
    /** Shared constraints with AvaL2tp and the manual setup: an IPv4 or ASCII DNS
     * host only; exact literal credentials; no invisible/control characters. */
    internal fun validL2tpArgs(host:String,user:String,password:String,psk:String):List<String>? {
        if(host.length>253||!host.split('.').all { it.matches(Regex("[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")) })return null
        if(host.matches(Regex("[0-9]+(?:\\.[0-9]+){3}"))&&host.split('.').any{
                it.toIntOrNull()?.let { n->n>255 }!=false || it.length>1&&it.startsWith('0') })return null
        fun literal(value:String,max:Int)=safe(value,max)&&value.isNotBlank()
        return if(literal(user,256)&&literal(password,1024)&&literal(psk,1024))listOf(host,user,password,psk) else null
    }

    /** The exporter uses literal user=, pass= and psk= fields in an escaped
     * human-readable Trojan carrier. Verify the password against userinfo;
     * accept only an unambiguous single credential field. MMD's default -ieo
     * formatter can append traffic/duration after its generated 16-char key.
     * Custom separators or freeform suffixes are intentionally not guessed. */
    private fun l2tpPsk(tail:String,user:String,password:String):String? {
        val prefix=Regex("(?i)^L2TP(?:/IPsec)?\\s+user=").find(tail)?.value?:return null
        val start=prefix+user+" pass="+password+" psk="
        if(!tail.startsWith(start))return null
        val value=tail.removePrefix(start)
        // Generated keys are alphanumeric. For a terminal custom key allow an
        // exact non-whitespace token without remark separators or delimiters.
        if(value.matches(Regex("[A-Za-z0-9_+.~!@%*()=:]{1,1024}")))return value
        val withInfo=Regex("^([A-Za-z0-9]{16})(?:-[0-9]+(?:\\.[0-9]+)?[ ]*[KMGTPE]?B📊)?(?:-[0-9]+[DHM](?:,[0-9]+[HM])?⏳)?$").matchEntire(value)
        return withInfo?.groupValues?.get(1)
    }

    fun carrierLabel(line:String):String?{
        if(!line.startsWith("trojan://")||line.length>8192)return null
        val uri=runCatching{URI(line)}.getOrNull()?:return null
        if(uri.rawQuery!=null||uri.rawPath.orEmpty().isNotEmpty())return null
        val fragment=uri.rawFragment?.let(::decode)?:return null
        val m=detail.find(fragment)?:return null
        return kind(m.groupValues[1]).ifEmpty{null}
    }
    fun card(line:String):Card?{
        if(!line.startsWith("trojan://")||line.length>8192)return null
        val uri=runCatching{URI(line)}.getOrNull()?:return null
        if(uri.rawQuery!=null||uri.rawPath.orEmpty().isNotEmpty()||uri.port !in 1..65535)return null
        val host=uri.host?.removePrefix("[")?.removeSuffix("]")?:return null
        val secret=uri.rawUserInfo?.let(::decode)?:return null
        val fragment=uri.rawFragment?.let(::decode)?:return null
        if(!safe(host,253)||!safe(secret,1024)||!safe(fragment,4096))return null
        val match=detail.find(fragment)?:return null
        val proto=kind(match.groupValues[1])
        val rawUser=match.groupValues[2]
        val tail=fragment.substring(match.range.first+match.value.indexOf(match.groupValues[1]))
        val marker=" pass=$secret"
        val explicitPass=tail.indexOf(marker)
        val after=if(explicitPass>=0)tail.getOrNull(explicitPass+marker.length) else null
        val hasPass=explicitPass>=0&&(after==null||!after.isLetterOrDigit())
        val user=if(hasPass)tail.substringAfter("user=").substringBefore(marker).trim() else
            if(rawUser.startsWith(secret)&&(rawUser.length==secret.length||
                !rawUser[secret.length].isLetterOrDigit()))secret else return null
        if(!safe(user,256)||user.any(Char::isWhitespace))return null
        val psk=Regex("""(?:^|\s)psk=""").containsMatchIn(tail)
        val l2tpKey=if(proto=="L2TP/IPsec"&&hasPass&&detail.findAll(fragment).count()==1)l2tpPsk(tail,user,secret) else null
        return Card(proto,host,uri.port,user,if(hasPass)secret else null,psk,l2tpKey)
    }

    /** Rebecca uses ssh://user:password@host:port#name rather than the
     * historical base64 MMD encoding. Never invent credentials or skip host key verification. */
    fun shareSsh(line:String):Card? = runCatching {
        require(line.startsWith("ssh://",true) && line.length in 10..8192 && line.none(Char::isWhitespace))
        val uri=URI(line)
        require(uri.scheme.equals("ssh",true) && uri.rawQuery==null && uri.rawPath.orEmpty() in setOf("","/"))
        val host=uri.host?.removeSurrounding("[","]") ?: error("host")
        require(Regex("[A-Za-z0-9.:-]{1,253}").matches(host) && !host.equals("localhost",true) &&
            !host.startsWith("127.") && host !in setOf("0.0.0.0","::","::1") && uri.port in 1..65535)
        val info=uri.rawUserInfo ?: error("userinfo")
        require(':' in info)
        val user=decode(info.substringBefore(':')) ?: error("user")
        val password=decode(info.substringAfter(':')) ?: error("password")
        require(safe(user,256) && user.none(Char::isWhitespace) && safe(password,1024))
        Card("SSH",host,uri.port,user,password,false)
    }.getOrNull()

    fun legacySsh(line:String):Card?{
        if(!line.startsWith("ssh://")||line.length>8192)return null
        val encoded=line.removePrefix("ssh://").substringBefore('#')
        val bytes=encoded.decodeBase64()?:return null
        val raw=bytes.utf8()
        val account=raw.substringBeforeLast('@',"")
        val hostport=raw.substringAfterLast('@',"")
        val server=("https://"+hostport).toHttpUrlOrNull()?:return null
        val user=account.substringBefore(':')
        val pass=account.substringAfter(':',"")
        if(hostport.substringAfterLast(':').toIntOrNull() !in 1..65535||server.encodedPath!="/"||
            !safe(user,256)||!safe(pass,1024))return null
        return Card("SSH",server.host,server.port,user,pass,false)
    }

    private fun endpoint(c:Card,https:Boolean):String=if(https)
        HttpUrl.Builder().scheme("https").host(c.host).port(c.port).build().toString()
        else c.host
    fun local(c:Card,verifiedL2tp:Boolean=false):Profile{
        val password=c.pass
        val args=if(c.kind=="L2TP/IPsec") {
            if(verifiedL2tp&&c.port==1701&&password!=null&&c.l2tpPsk!=null)validL2tpArgs(c.host,c.user,password,c.l2tpPsk) else null
        } else if(password==null||c.specialAuth)null else when(c.kind){
            "OpenConnect","SSTP"->listOf(endpoint(c,true),c.user,password)
            "SSH"->listOf(endpoint(c,false),c.port.toString(),c.user,password)
            "IKEv2"->if(c.port==500)listOf(endpoint(c,false),c.user,c.user,password) else null
            else->null
        }
        return Profile(c.kind,"${c.kind} · ${c.host}:${c.port}",args)
    }
    fun downloaded(download:Download, config:String, cards:List<Card>):Profile?{
        if(config.isBlank()||config.length>262144||'\u0000' in config)return null
        val key=download.key
        if(key.startsWith("ovpn-")){
            val mode=key.substringAfterLast('-')
            val profile=importOpenVpnProfile(config, mode)
            val fallbackHost=remotes.find(config)?.groupValues?.get(1)?.take(253) ?: ""
            if(profile==null)return Profile("OpenVPN ${mode.uppercase()}",
                "OpenVPN ${mode.uppercase()}"+fallbackHost.takeIf(String::isNotEmpty)?.let { " · $it" }.orEmpty(),null)
            val locations=profile.remotes.map { it.host to it.port }.toSet()
            val hosts=locations.map { it.first }.toSet()
            val exact=cards.filter{it.kind=="OpenVPN"&&hosts==setOf(it.host.lowercase())&&
                (it.host.lowercase() to it.port) in locations}
            val match=exact.distinctBy{ it.user to it.pass }.singleOrNull()
            // Explicit credentials inside the same downloaded file take precedence.
            // A carrier with only a username still prompts for credentials at connection time.
            val login=profile.username.ifEmpty { match?.user.orEmpty() }
            val pass=profile.password.ifEmpty { match?.pass.orEmpty() }
            return Profile("OpenVPN ${mode.uppercase()}","OpenVPN ${mode.uppercase()} · ${locations.first().first}",
                listOf(profile.config,login,pass),match)

        }
        if(!Regex("(?im)^\\s*\\[Interface]\\s*$").containsMatchIn(config)||
            !Regex("(?im)^\\s*\\[Peer]\\s*$").containsMatchIn(config)||
            wgFields.findAll(config).map{it.groupValues[1].lowercase()}.toSet().size!=5)return null
        val kind=if(key.startsWith("awg-"))"AmneziaWG" else "WireGuard"
        if(kind=="AmneziaWG"&&awgFields.findAll(config).map{it.groupValues[1].lowercase()}.toSet().size!=5)return null
        val peer=Regex("(?im)^\\s*Endpoint\\s*=\\s*([^\\s#;]+)").find(config)?.groupValues?.get(1)?.takeIf{safe(it,255)}
        val hostPort=peer?.let{ ("https://"+it).toHttpUrlOrNull() }
        val carrier=if(hostPort!=null)cards.filter{
            it.kind==kind&&it.host.equals(hostPort.host,true)&&it.port==hostPort.port
        }.singleOrNull() else null
        return Profile(kind,kind+(peer?.let{" · $it"}?:""),listOf(config),carrier)
    }
}
