package com.avatun.mobile

import android.app.Activity
import android.app.Instrumentation
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.IBinder
import android.content.Context
import android.content.Intent
import android.content.ComponentName
import android.content.ServiceConnection
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.VpnService
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import java.net.ServerSocket
import java.net.InetAddress
import java.net.Socket
import java.net.InetSocketAddress
import java.io.DataInputStream
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import java.util.UUID

/** Debug-only read-only test entry point. Never starts a VPN or changes another app. */
class ProtocolLabInstrumentation:Instrumentation() {
    private var args:Bundle?=null
    override fun onCreate(arguments:Bundle?){args=arguments;super.onCreate(arguments);start()}
    // Real library and protocol probe through the device's existing network.
    // No lab VPN ever starts here, so the user's connected VPN is preserved.
    private fun probe(profile:AvaSingProfile.Profile):String {
        val ip=InetAddress.getAllByName(profile.host).firstOrNull{!it.isLoopbackAddress}?.hostAddress?.substringBefore('%')?:return "DNS unavailable"
        val port=ServerSocket(0,1,InetAddress.getByName("127.0.0.1")).use{it.localPort}
        val user=UUID.randomUUID().toString().replace("-","")
        val password=UUID.randomUUID().toString()+UUID.randomUUID().toString()
        val data=profile.forIP(ip).toString().toByteArray()
        val id=try{AvaSingNative.nativeStart(data,"",port,user,password)}finally{data.fill(0)}
        if(id<=0)return "native start failed"
        try{
            val sock=Socket()
            sock.connect(InetSocketAddress("127.0.0.1",port),3000);sock.soTimeout=10000
            val input=DataInputStream(sock.getInputStream());val out=sock.getOutputStream()
            out.write(byteArrayOf(5,1,2));out.flush()
            check(input.readUnsignedByte()==5&&input.readUnsignedByte()==2)
            val u=user.toByteArray();val p=password.toByteArray()
            out.write(byteArrayOf(1,u.size.toByte()));out.write(u);out.write(p.size);out.write(p);out.flush()
            check(input.readUnsignedByte()==1&&input.readUnsignedByte()==0)
            val dest="www.gstatic.com".toByteArray()
            out.write(byteArrayOf(5,1,0,3,dest.size.toByte()));out.write(dest);out.write(byteArrayOf(1,187.toByte()));out.flush()
            check(input.readUnsignedByte()==5&&input.readUnsignedByte()==0&&input.readUnsignedByte()==0)
            val addrLen=when(input.readUnsignedByte()){1->4;4->16;3->input.readUnsignedByte();else->error("SOCKS")}
            input.readFully(ByteArray(addrLen+2))
            val tls=(SSLSocketFactory.getDefault() as SSLSocketFactory).createSocket(sock,"www.gstatic.com",443,true) as SSLSocket
            tls.use { t->
                t.sslParameters=t.sslParameters.apply{endpointIdentificationAlgorithm="HTTPS"}
                t.startHandshake()
                t.outputStream.write("GET /generate_204 HTTP/1.1\r\nHost: www.gstatic.com\r\nConnection: close\r\n\r\n".toByteArray());t.outputStream.flush()
                val line=t.inputStream.bufferedReader().readLine().orEmpty()
                return if(line.contains(" 204 "))"HTTP 204" else "unexpected HTTP response"
            }
        }catch(e:Throwable){return e.javaClass.simpleName}
        finally{AvaSingNative.nativeStop(id)}
    }
    private fun vpnRequest(operation:Int,profile:String?=null):Bundle {
        val done=CountDownLatch(1)
        var result:Bundle?=null
        var connection:ServiceConnection?=null
        val intent=Intent(targetContext,XrayVpnService::class.java).setAction(XrayIpc.ACTION)
        val catchResult=Messenger(Handler(Looper.getMainLooper()){ m->
            if(m.sendingUid==targetContext.applicationInfo.uid){result=Bundle(m.data);done.countDown()}
            true
        })
        runOnMainSync {
            val serviceConnection=object:ServiceConnection{
                override fun onServiceConnected(name:ComponentName,binder:IBinder){
                    try{Messenger(binder).send(Message.obtain(null,operation).apply{
                        replyTo=catchResult
                        data=Bundle().apply{
                            if(profile!=null)putString("profile",profile)
                            if(operation==XrayIpc.START)putString("options",JSONObject().put("appMode","include")
                                .put("packages",org.json.JSONArray().put(targetContext.packageName)).put("probeTimeout",10).toString())
                        }
                    })}catch(_:Exception){done.countDown()}
                }
                override fun onServiceDisconnected(name:ComponentName){done.countDown()}
            }
            connection=serviceConnection
            if(operation==XrayIpc.START)targetContext.startForegroundService(intent)
            if(!targetContext.bindService(intent,serviceConnection,Context.BIND_AUTO_CREATE))done.countDown()
        }
        try{check(done.await(30,TimeUnit.SECONDS));return result?:error("no service result")}
        finally{runOnMainSync{connection?.let{runCatching{targetContext.unbindService(it)}}}}
    }
    private fun vpnProbe(profile:String):String {
        check(VpnService.prepare(targetContext)==null)
        try{
            val started=vpnRequest(XrayIpc.START,profile)
            if(started.getString("state")!="connected")return "start "+(started.getString("error")?:"failed")
            val manager=targetContext.getSystemService(ConnectivityManager::class.java)
            val vpn=manager.activeNetwork ?: return "no active network"
            if(manager.getNetworkCapabilities(vpn)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN)!=true)return "VPN not default for lab"
            val conn=vpn.openConnection(URL("https://www.gstatic.com/generate_204")) as HttpURLConnection
            conn.connectTimeout=10000;conn.readTimeout=10000;conn.instanceFollowRedirects=false
            return try{"HTTP "+conn.responseCode}finally{conn.disconnect()}
        }catch(e:Throwable){return e.javaClass.simpleName}
        finally{runCatching{vpnRequest(XrayIpc.STOP)}}
    }
    // Load each independent DNS library in its own worker, not in this
    // instrumentation process (multiple Go runtimes must never share one).
    private fun dnsWorkerAvailable(kind: String): Boolean {
        if (!AvaDnsSupport.available(kind)) return false
        val done = CountDownLatch(1)
        var available = false
        val intent = Intent(targetContext, AvaDnsSupport.serviceClass(kind))
        val response = Messenger(Handler(Looper.getMainLooper()) { message ->
            if (message.sendingUid == targetContext.applicationInfo.uid) {
                available = message.data.getLong("result", -1) == 1L
                done.countDown()
            }
            true
        })
        val connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, binder: IBinder) {
                try {
                    Messenger(binder).send(Message.obtain(null, 3).apply {
                        replyTo = response
                        data = Bundle().apply { putString("token", UUID.randomUUID().toString()) }
                    })
                } catch (_: Exception) { done.countDown() }
            }
            override fun onServiceDisconnected(name: ComponentName) { done.countDown() }
            override fun onNullBinding(name: ComponentName) { done.countDown() }
            override fun onBindingDied(name: ComponentName) { done.countDown() }
        }
        var bound = false
        runOnMainSync { bound = targetContext.bindService(intent, connection, Context.BIND_AUTO_CREATE) }
        return try { bound && done.await(15, TimeUnit.SECONDS) && available }
        finally { if (bound) runOnMainSync { runCatching { targetContext.unbindService(connection) } } }
    }

    private fun dnsSmoke(output: Bundle) {
        AvaDnsSupport.initialize(targetContext)
        val kinds = listOf("dnstt", "slipstream", "masterdns", "cottendns", "soar")
        var ok = true
        for (kind in kinds) {
            val present = runCatching { dnsWorkerAvailable(kind) }.getOrDefault(false)
            output.putString("dns_" + kind, if (present) "native loaded" else "unavailable")
            ok = ok && present
        }
        val executable = java.io.File(targetContext.applicationInfo.nativeLibraryDir, "libslipstream_client.so")
        val versionOk = runCatching {
            val proc = ProcessBuilder(executable.absolutePath, "--help").redirectErrorStream(true).start()
            try { proc.waitFor(5, TimeUnit.SECONDS) && proc.exitValue() == 0 }
            finally { if (proc.isAlive) proc.destroyForcibly() }
        }.getOrDefault(false)
        output.putString("slipstream_executable", if (versionOk) "ready" else "unavailable")
        finish(if (ok && versionOk) Activity.RESULT_OK else Activity.RESULT_CANCELED, output)
    }

    private fun profileEditSmoke(output: Bundle) {
        val old = "vless://11111111-1111-4111-8111-111111111111@example.test:443?security=tls#Original"
        val edited = old.replace(":443",":8443")
        val row = ProfileEditor.source(old,edited).row
        check(row.kind=="VLESS" && row.profile==edited)
        check(runCatching { ProfileEditor.source(old,edited.replace(":8443",":99999")) }.isFailure)
        check(runCatching { ProfileEditor.source(old,edited.replace("security=tls","security=tls&allowInsecure=1")) }.isFailure)
        val nativeArgs=org.json.JSONArray().put("ssh.example.test").put("22").put("fixture").put("fixture").toString()
        check(ProfileEditor.native("SSH",nativeArgs)==nativeArgs)
        check(runCatching { ProfileEditor.native("SSH",nativeArgs.replace("22","0")) }.isFailure)
        val temp = java.io.File(targetContext.cacheDir,"profile-edit-smoke-"+UUID.randomUUID()).apply{mkdirs()}
        val isolated = object:android.content.ContextWrapper(targetContext){
            override fun getApplicationContext():Context=this
            override fun getNoBackupFilesDir():java.io.File=temp
        }
        try {
            val store=XrayLibraryStore(isolated)
            val sub=store.upsert("subscription","Fixture","https://example.test/sub")
            fun rowJson(name:String,profile:String,local:Boolean=false)=JSONObject().put("name",name).put("kind","VLESS").put("profile",profile).apply{
                if(local){put("localEdit",true);put("localEditKey","a".repeat(64))}
            }
            val initial=org.json.JSONArray().put(rowJson("Original",old)).toString()
            val changed=org.json.JSONArray().put(rowJson("Edited",edited,true)).toString()
            check(store.rememberSelection(sub.id,"https://example.test/sub",initial,0,null))
            check(store.rememberEditedSelection(sub.id,"https://example.test/sub",changed,0,null))
            check(store.restoreSelection()?.rows?.getJSONObject(0)?.optString("profile")==edited)
            check(store.restoreSelection()?.selected==0)
            check(store.rememberSelection(sub.id,"https://example.test/sub",initial,0,null))
            check(store.restoreSelection()?.rows?.getJSONObject(0)?.optString("profile")==old)
            val single=store.upsert("profile","Before",old)
            check(store.upsert("profile","After",edited,single.id).id==single.id)
            check(store.getSource(single.id)==edited && store.list().size==2)
            output.putString("profile_edit","validated native/URI, encrypted cached edit, refresh original, standalone edit")
        }finally{temp.deleteRecursively()}
        finish(Activity.RESULT_OK,output)
    }

    private fun fullJsonSmoke(output: Bundle) {
        val link="vless://11111111-1111-4111-8111-111111111111@example.test:443?security=tls&sni=example.test&type=tcp#JSONTest"
        val preview=requireNotNull(XrayFullProfile.preview(link,XrayClientOptions.parse(null)))
        val json=JSONObject(preview)
        val out=json.getJSONArray("outbounds").getJSONObject(0).getJSONObject("settings")
        if(out.has("vnext"))out.getJSONArray("vnext").getJSONObject(0).put("port",8443) else out.put("port",8443)
        json.getJSONObject("dns").put("servers",org.json.JSONArray().put("9.9.9.9"))
        val local=JSONObject().put("protocol","socks").put("listen","127.0.0.1").put("tag","qa-local").put("port",18761).put("settings",JSONObject().put("auth","noauth").put("udp",false))
        json.getJSONArray("inbounds").put(local)
        val edited=ProfileEditor.source(link,json.toString(2))
        val full=XrayFullProfile.parse(edited.source)
        check(full.kind()=="VLESS")
        full.testConstruction()
        val core=full.runtime(123)
        check(core.getJSONObject("env").getString("xray.tun.fd")=="123")
        check(core.getJSONObject("dns").getJSONArray("servers").getString(0)=="9.9.9.9")
        check(core.getJSONArray("inbounds").getJSONObject(1).getInt("port")==18761)
        val runtimeOut=core.getJSONArray("outbounds").getJSONObject(0).getJSONObject("settings")
        check((if(runtimeOut.has("vnext"))runtimeOut.getJSONArray("vnext").getJSONObject(0).getInt("port") else runtimeOut.getInt("port"))==8443)
        check(full.probe().getJSONArray("outbounds").getJSONObject(0).getString("tag")=="proxy")
        val unsafe=JSONObject(json.toString())
        unsafe.getJSONArray("inbounds").getJSONObject(1).put("listen","0.0.0.0")
        check(runCatching{XrayFullProfile.validate(unsafe)}.isFailure)
        check(runCatching{XrayFullProfile.validate(JSONObject(json.toString()).put("env",JSONObject().put("xray.tun.fd","99")))}.isFailure)
        output.putString("full_json","projected share, edited DNS/port/local inbound, core construction, runtime fields, protected listeners/FD")
        finish(Activity.RESULT_OK,output)
    }

    private fun dnsOverrideSmoke(output:Bundle){
        AvaDnsSupport.initialize(targetContext)
        fun cotten(key:String,domain:String="c.example.test",name:String="Cotten-QA")=
            requireNotNull(DnsCarrierProfile.parse("cottendns://$domain:53?key=$key&mode=SOCKS5&tunnel_mode=cottenmax#$name"))
        val original=cotten("0123456789abcdef")
        val rotated=cotten("abcdef0123456789")
        val other=cotten("0123456789abcdef","d.example.test","Other-QA")
        val explicit=JSONObject().put("resolvers",org.json.JSONArray().put("192.0.2.55:5353")).put("transport","tcp")
        val updated=DnsCarrierProfile.withResolverPreference(original,explicit)
        check(DnsCarrierProfile.resolverIdentity(original)==DnsCarrierProfile.resolverIdentity(rotated))
        check(DnsCarrierProfile.resolverIdentity(original)!=DnsCarrierProfile.resolverIdentity(other))
        fun row(p:DnsCarrierProfile.Profile,name:String=p.title)=JSONObject().put("name",name).put("kind",p.displayKind).put("profile",p.canonicalLink())
        val temp=java.io.File(targetContext.cacheDir,"dns-resolver-smoke-"+UUID.randomUUID()).apply{mkdirs()}
        val isolated=object:android.content.ContextWrapper(targetContext){
            override fun getApplicationContext():Context=this
            override fun getNoBackupFilesDir():java.io.File=temp
        }
        try{
            val store=XrayLibraryStore(isolated)
            val url="https://example.test/sub"
            val sub=store.upsert("subscription","Fixture",url)
            val loaded=store.subscriptionDnsOverrides(sub.id,url,org.json.JSONArray().put(row(original)).put(row(other)).toString())
            val before=loaded.getJSONObject(0)
            val local=row(updated,"Local name").put("dnsResolverKey",before.getString("dnsResolverKey")).put("localEdit",true)
            val edited=org.json.JSONArray().put(local).put(loaded.getJSONObject(1))
            check(store.rememberDnsEditedSelection(sub.id,url,edited.toString(),0,null,0,original.canonicalLink(),updated.canonicalLink(),true,true))
            val refreshed=store.subscriptionDnsOverrides(sub.id,url,org.json.JSONArray().put(row(other)).put(row(rotated)).toString())
            check(refreshed.getJSONObject(0).getString("profile")==other.canonicalLink())
            val serverRow=refreshed.getJSONObject(1)
            val refreshedProfile=requireNotNull(DnsCarrierProfile.parse(serverRow.getString("profile")))
            check(serverRow.getString("name")=="Cotten-QA"&&!serverRow.optBoolean("localEdit"))
            check(refreshedProfile.config.getString("mkey")==rotated.config.getString("mkey"))
            check(DnsCarrierProfile.resolverPreference(refreshedProfile).toString()==explicit.toString())
            check(store.rememberSelection(sub.id,url,refreshed.toString(),1,null))
            val restored=store.restoreSelection()!!
            check(restored.selected==1&&restored.rows!!.getJSONObject(1).getString("profile")==refreshedProfile.canonicalLink())
            val provider=rotated.copy(resolverDefaults=org.json.JSONArray().put("192.0.2.88:53"))
            val freshWithDefault=DnsCarrierProfile.restoreDefaultResolvers(provider)
            val withDefault=store.subscriptionDnsOverrides(sub.id,url,org.json.JSONArray().put(row(freshWithDefault)).toString())
            val effective=requireNotNull(DnsCarrierProfile.parse(withDefault.getJSONObject(0).getString("profile")))
            check(effective.config.getJSONArray("resolvers").getString(0)=="192.0.2.55:5353")
            val cleared=DnsCarrierProfile.withResolverPreference(effective,JSONObject().put("resolvers",org.json.JSONArray()))
            val clearRow=row(cleared).put("dnsResolverKey",withDefault.getJSONObject(0).getString("dnsResolverKey")).put("localEdit",true)
            check(store.rememberDnsEditedSelection(sub.id,url,org.json.JSONArray().put(clearRow).toString(),0,null,0,effective.canonicalLink(),cleared.canonicalLink(),true,false))
            check(DnsCarrierProfile.parse(store.restoreSelection()!!.rows!!.getJSONObject(0).getString("profile"))!!.config.getJSONArray("resolvers").getString(0)=="192.0.2.88:53")
            val single=store.upsert("profile","Single",original.canonicalLink())
            store.upsert("profile","Single",updated.canonicalLink(),single.id)
            check(store.getSource(single.id)==updated.canonicalLink())
            check(runCatching{DnsCarrierProfile.withResolverPreference(original,JSONObject().put("resolvers",org.json.JSONArray().put("https://dns.example.test/dns-query")))}.isFailure)
            output.putString("dns_resolver","persistent per-sub resolver across refresh, reordering and credential rotation; standalone; isolation and invalid resolver rejection")
        }finally{temp.deleteRecursively()}
        finish(Activity.RESULT_OK,output)
    }

    override fun onStart(){
        val output=Bundle()
        try{
            check(targetContext.packageName.endsWith(".lab"))
            if (args?.getString("dnsSmoke") == "yes") { dnsSmoke(output); return }
            if (args?.getString("profileEditSmoke") == "yes") { profileEditSmoke(output); return }
            if (args?.getString("fullJsonSmoke") == "yes") { fullJsonSmoke(output); return }
            if (args?.getString("dnsOverrideSmoke") == "yes") { dnsOverrideSmoke(output); return }
            check(AvaSingNative.available())
            output.putString("native","sing-box 1.14.11 available")
            val link=targetContext.filesDir.resolve("protocol-lab-subscription.txt")
            if(link.isFile){
                val value=link.readText().trim()
                link.delete()
                val result=XraySubscription.fetch(value)
                val counts=result.rows.groupingBy { it.kind+":"+(if(it.profile!=null||it.nativeConfig!=null)"available" else "unsupported") }.eachCount()
                output.putString("rows",JSONObject(counts).toString())
                output.putInt("total",result.rows.size)
                if(args?.getString("vpn")=="yes"){
                    for(row in result.rows){
                        if(row.kind !in setOf("ANYTLS","TUIC","SHADOWTLS","VLESS"))continue
                        val profile=row.profile?:continue
                        output.putString("vpn_"+row.kind,runCatching{vpnProbe(profile)}.getOrDefault("failed"))
                    }
                }
                if(args?.getString("probe")=="yes"){
                    for(row in result.rows) {
                        val profile=row.profile?.let(AvaSingProfile::parse)?:continue
                        output.putString("probe_"+profile.kind,runCatching{probe(profile)}.getOrDefault("failed"))
                    }
                }
            }
            finish(Activity.RESULT_OK,output)
        }catch(e:XraySubscription.ImportError){
            output.putString("error",e.code);finish(Activity.RESULT_CANCELED,output)
        }catch(e:Throwable){
            output.putString("error",e.javaClass.simpleName);finish(Activity.RESULT_CANCELED,output)
        }
    }
}
