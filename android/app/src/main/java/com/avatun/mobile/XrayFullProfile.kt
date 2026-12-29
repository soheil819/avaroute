package com.avatun.mobile

import libXray.LibXray
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket

/** Explicitly created by the local JSON editor, never by subscription import.
 * The Android VPN FD, traffic counters and safe listener boundary are owned by
 * AvaRoute. Everything accepted here is applied, not silently discarded. */
internal object XrayFullProfile {
    const val PREFIX = "ava-core:"
    private val tags = Regex("[A-Za-z0-9._-]{1,64}")
    private val protectedLog = JSONObject().put("loglevel","none").put("access","none").put("error","none")
    private val protectedPolicy = JSONObject().put("system",JSONObject().put("statsInboundUplink",true).put("statsInboundDownlink",true))
    private fun keys(obj:JSONObject)=obj.keys().asSequence().toSet()
    private fun only(obj:JSONObject,allowed:Set<String>)=require(keys(obj).all { it in allowed })
    private fun same(a:Any?,b:Any?):Boolean {
        if(a is JSONObject && b is JSONObject)return keys(a)==keys(b)&&keys(a).all { same(a.get(it),b.get(it)) }
        if(a is JSONArray && b is JSONArray)return a.length()==b.length()&&(0 until a.length()).all{same(a.get(it),b.get(it))}
        return a==b
    }

    fun invoke(method:String,payload:JSONObject=JSONObject()):JSONObject {
        val response=JSONObject(LibXray.invoke(JSONObject().put("apiVersion",3).put("method",method).put("payload",payload).toString()))
        check(response.optBoolean("success"))
        return response
    }
    fun objectValue(text:String):JSONObject {
        val tokener=JSONTokener(text)
        val data=tokener.nextValue() as? JSONObject ?: throw IllegalArgumentException()
        require(tokener.nextClean()=='\u0000')
        return data
    }

    /** The ordinary link projection used by the VPN, probe and editor. */
    fun project(profile:String):JSONObject {
        require(profile.length in 10..XrayIpc.MAX_CONFIG)
        if(profile.startsWith(XraySubscription.JSON_PREFIX))
            return XraySubscription.checkedOutbound(objectValue(profile.removePrefix(XraySubscription.JSON_PREFIX)))
        if(StunnelProfile.isLink(profile))return requireNotNull(StunnelProfile.outbound(profile))
        if(MasqueProfile.isLink(profile))return requireNotNull(MasqueProfile.fromLink(profile))
        require(XraySubscription.isShareLink(profile))
        val text=Hysteria2Profile.normalizeLink(profile)
            ?: if(profile.startsWith("socks5://"))"socks://"+profile.removePrefix("socks5://") else profile
        val converted=invoke("convertShareLinksToXrayJson",JSONObject().put("text",text)).getJSONObject("data")
        val outs=converted.getJSONArray("outbounds")
        require(outs.length()==1)
        return XraySubscription.checkedOutbound(outs.getJSONObject(0))
    }
    fun eligible(profile:String):Boolean {
        if(profile.startsWith(PREFIX))return true
        // Independent core/bridge profiles do not have a native Xray config.
        if(DnsCarrierProfile.isLink(profile)||profile.trimStart().startsWith("{")||
            StunnelProfile.isLink(profile)||AvaSingProfile.isLink(profile)||
            (AvaHysteriaProfile.parse(profile)!=null&&AvaSingSupport.hysteriaAvailable()))return false
        return profile.startsWith(XraySubscription.JSON_PREFIX)||XraySubscription.isShareLink(profile)
    }

    fun ordinary(outbound:JSONObject,options:XrayClientOptions):JSONObject {
        val inbound=JSONObject().put("protocol","tun").put("tag","vpn")
            .put("settings",JSONObject().put("name","avaXray").put("mtu",options.mtu))
        if(options.routing.enabled)inbound.put("sniffing",options.routing.sniffing())
        val inbounds=JSONArray().put(inbound)
        options.localProxy?.appendTo(inbounds)
        val outbounds=JSONArray().put(outbound.put("tag","proxy"))
        val core=JSONObject().put("log",JSONObject(protectedLog.toString()))
            .put("inbounds",inbounds).put("outbounds",outbounds).put("stats",JSONObject())
            .put("policy",JSONObject(protectedPolicy.toString()))
        options.routing.apply(core,outbounds)
        return core
    }

    fun preview(profile:String,options:XrayClientOptions):String? {
        if(!eligible(profile))return null
        if(profile.startsWith(PREFIX))return parse(profile).json.toString(2)
        val core=ordinary(project(profile),options)
        // Explicit DNS section and DNS routing in the editable core. Other
        // system traffic uses the proxy first, preserving the default route.
        core.put("dns",JSONObject().put("servers",JSONArray(options.dns)))
        val outbounds=core.getJSONArray("outbounds")
        outbounds.put(JSONObject().put("protocol","dns").put("tag","ava-dns").put("settings",JSONObject()))
        val routing=core.optJSONObject("routing")?:JSONObject().put("domainStrategy","AsIs").put("rules",JSONArray())
        val existing=routing.getJSONArray("rules")
        val rules=JSONArray().put(JSONObject().put("type","field").put("port","53").put("inboundTag",JSONArray().put("vpn")).put("outboundTag","ava-dns"))
        for(i in 0 until existing.length())rules.put(existing.getJSONObject(i))
        routing.put("rules",rules);core.put("routing",routing)
        return core.toString(2)
    }

    data class Config(val json:JSONObject,val mtu:Int,val protocol:String) {
        fun runtime(fd:Int):JSONObject=JSONObject(json.toString()).put("env",JSONObject().put("xray.tun.fd",fd.toString()))
        fun probe():JSONObject=JSONObject().put("outbounds",json.getJSONArray("outbounds")).apply{
            json.optJSONObject("dns")?.let{put("dns",it)}
            json.optJSONObject("routing")?.let{put("routing",it)}
        }
        fun runtimeLocalProxy(proxy:XrayLocalProxy?):JSONObject=JSONObject(json.toString()).also { runtime ->
            val tags=runtime.optJSONObject("dns")?.optString("tag")?.takeIf(String::isNotEmpty)?.let{setOf(it)} ?: emptySet()
            proxy?.appendMissingTo(runtime.getJSONArray("inbounds"),tags)
        }
        fun checkPorts(proxy:XrayLocalProxy?=null) {
            val sockets=mutableListOf<ServerSocket>()
            try {
                val ins=runtimeLocalProxy(proxy).getJSONArray("inbounds")
                for(i in 1 until ins.length()){
                    val server=ServerSocket().also(sockets::add);server.reuseAddress=true
                    server.bind(InetSocketAddress(InetAddress.getByAddress(byteArrayOf(127,0,0,1)),ins.getJSONObject(i).getInt("port")))
                }
            }finally{sockets.forEach{runCatching{it.close()}}}
        }
        // libXray's testXray constructs but does not start a temporary
        // instance. Use only our filtered config; never send the managed FD
        // or filesystem log paths into the validation process. WireGuard
        // constructors may acquire a TUN, so leave those to real VPN startup.
        fun testConstruction(){
            val outs=json.getJSONArray("outbounds")
            if((0 until outs.length()).any{outs.getJSONObject(it).getString("protocol")=="wireguard"})return
            invoke("testXray",JSONObject().put("xrayJson",json.toString()))
        }
        fun stored():String=(PREFIX+json.toString()).also{require(it.length<=XrayIpc.MAX_CONFIG)}
        fun kind():String=when(protocol){"shadowsocks"->"SS";"wireguard"->"WIREGUARD_XRAY";else->protocol.uppercase()}
        fun matchesKind(kind:String):Boolean=when(protocol) {
            "shadowsocks"->kind in setOf("SS","SHADOWSOCKS")
            "socks"->kind in setOf("SOCKS","SOCKS5")
            "hysteria"->kind in setOf("HY2","HYSTERIA","HYSTERIA2")
            "wireguard"->kind=="WIREGUARD_XRAY"
            else->kind.equals(protocol,true)
        }
    }

    fun parse(source:String):Config {
        require(source.startsWith(PREFIX)&&source.length<=XrayIpc.MAX_CONFIG)
        return validate(objectValue(source.removePrefix(PREFIX)))
    }

    private fun sniffing(obj:JSONObject) {
        only(obj,setOf("enabled","destOverride","routeOnly","metadataOnly","domainsExcluded"))
        obj.optJSONArray("destOverride")?.let{a->require(a.length()<=4 && (0 until a.length()).all{a.getString(it) in setOf("http","tls","quic","fakedns")})}
    }

    fun validate(input:JSONObject):Config {
        only(input,setOf("log","dns","inbounds","outbounds","routing","stats","policy"))
        require(same(input.getJSONObject("log"),protectedLog)&&same(input.getJSONObject("policy"),protectedPolicy)&&input.getJSONObject("stats").length()==0)
        val ins=input.getJSONArray("inbounds")
        require(ins.length() in 1..5)
        val tun=ins.getJSONObject(0)
        only(tun,setOf("protocol","tag","settings","sniffing"))
        require(tun.getString("protocol")=="tun"&&tun.getString("tag")=="vpn")
        val settings=tun.getJSONObject("settings")
        only(settings,setOf("name","mtu"))
        require(settings.getString("name")=="avaXray")
        val mtu=settings.getInt("mtu");require(mtu in 1280..1500)
        tun.optJSONObject("sniffing")?.let(::sniffing)
        val inboundTags=mutableSetOf("vpn")
        val ports=mutableSetOf<Int>()
        for(i in 1 until ins.length()){
            val inbound=ins.getJSONObject(i)
            only(inbound,setOf("listen","port","protocol","tag","settings","sniffing"))
            require(inbound.getString("listen")=="127.0.0.1")
            val protocol=inbound.getString("protocol");require(protocol in setOf("socks","http"))
            val tag=inbound.getString("tag");require(tags.matches(tag)&&inboundTags.add(tag))
            val port=inbound.getInt("port");require(port in 1024..65535&&ports.add(port))
            val config=inbound.getJSONObject("settings")
            // Local-only SOCKS/HTTP, no transparent forwarding or UDP listeners.
            if(protocol=="socks"){
                only(config,setOf("auth","accounts","udp"))
                require(!config.optBoolean("udp")&&config.optString("auth","noauth") in setOf("noauth","password"))
            }else only(config,setOf("accounts","timeout"))
            inbound.optJSONObject("sniffing")?.let(::sniffing)
        }
        val outs=input.getJSONArray("outbounds")
        require(outs.length() in 1..12)
        val output=JSONArray();val outboundTags=mutableSetOf<String>()
        val firstProtocol=outs.getJSONObject(0).getString("protocol")
        for(i in 0 until outs.length()){
            val out=outs.getJSONObject(i)
            val tag=out.getString("tag");require(tags.matches(tag)&&outboundTags.add(tag))
            val protocol=out.getString("protocol")
            val safe=when(protocol) {
                "freedom","blackhole","dns" -> {
                    require(i>0)
                    only(out,setOf("protocol","tag","settings"))
                    val cfg=out.optJSONObject("settings")?:JSONObject()
                    when(protocol){
                        "freedom"->only(cfg,setOf("domainStrategy","redirect","fragment","noises","userLevel"))
                        "blackhole"->only(cfg,setOf("response"))
                        "dns"->only(cfg,setOf("network","address","port","nonIPQuery","blockTypes","userLevel"))
                    }
                    JSONObject(out.toString())
                }
                else -> {
                    val checked=XraySubscription.checkedOutbound(out).put("tag",tag)
                    // Don't silently ignore unrecognized/injected settings.
                    only(out,keys(checked))
                    checked
                }
            }
            if(i==0)require(tag=="proxy"&&protocol !in setOf("freedom","blackhole","dns"))
            output.put(safe)
        }
        input.optJSONObject("dns")?.let{dns->
            only(dns,setOf("servers","hosts","queryStrategy","disableCache","disableFallback","disableFallbackIfMatch","tag","clientIp"))
            dns.optString("tag").takeIf{it.isNotEmpty()}?.let{require(tags.matches(it)&&inboundTags.add(it))}
            require(dns.getJSONArray("servers").length() in 1..16)
            for(i in 0 until dns.getJSONArray("servers").length()){
                val server=dns.getJSONArray("servers").get(i)
                val addr=if(server is JSONObject)server.getString("address") else server as? String?:error("DNS")
                require(addr.isNotBlank()&&addr.length<=1024&&!addr.equals("localhost",true)&&!addr.contains("+local",true))
            }
        }
        input.optJSONObject("routing")?.let{routing->
            only(routing,setOf("domainStrategy","rules"))
            require(routing.optString("domainStrategy","AsIs") in setOf("AsIs","IPIfNonMatch","IPOnDemand"))
            val rules=routing.getJSONArray("rules");require(rules.length()<=256)
            for(i in 0 until rules.length()){
                val rule=rules.getJSONObject(i)
                only(rule,setOf("type","domain","ip","port","sourcePort","network","source","user","inboundTag","protocol","attrs","outboundTag","ruleTag"))
                require(rule.getString("type")=="field"&&rule.getString("outboundTag") in outboundTags)
                for(field in listOf("domain","ip","source"))rule.optJSONArray(field)?.let{a->
                    require(a.length()<=256&&(0 until a.length()).all{j->!a.getString(j).startsWith("ext:",true)})
                }
                rule.optJSONArray("inboundTag")?.let{a->require((0 until a.length()).all{a.getString(it) in inboundTags})}
            }
        }
        val result=JSONObject(input.toString()).put("outbounds",output)
        return Config(result,mtu,firstProtocol).also{it.stored()}
    }
}
