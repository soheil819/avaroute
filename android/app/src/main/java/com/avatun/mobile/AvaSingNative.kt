package com.avatun.mobile

import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.net.ConnectivityManager
import android.net.LocalServerSocket
import android.net.NetworkCapabilities
import android.net.VpnService
import android.os.ParcelFileDescriptor
import android.os.Process
import android.system.Os
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.net.ServerSocket
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.io.File
import kotlin.concurrent.thread

/** Dedicated native library, kept separate from libXray. */
internal object AvaSingNative {
    private val loaded=runCatching { System.loadLibrary("avasing");nativeVersion()==("avasing/1.14.11-mieru/3.41.0-trusttunnel/0.3.3-sq-sudoku/1.19.36-wstunnel/11.1.0"+if(BuildConfig.AVA_NAIVE)"-naive" else "") }.getOrDefault(false)
    fun available()=loaded
    private external fun nativeVersion():String
    external fun nativeStart(data:ByteArray,path:String,port:Int,user:String,password:String):Long
    external fun nativeStop(id:Long)
}
internal object AvaHysteriaNative {
    private val loaded=runCatching{System.loadLibrary("avahysteria");nativeVersion()=="avahysteria/2.14.1"}.getOrDefault(false)
    fun available()=loaded
    private external fun nativeVersion():String
    external fun nativeStart(data:ByteArray,path:String,port:Int,user:String,password:String):Long
    external fun nativeStop(id:Long)
}
/** Availability can be queried without loading a second Go runtime in Xray. */
internal object AvaSingSupport {
    @Volatile private var present=false
    @Volatile private var hysteria=false
    fun initialize(context:Context){
        present=File(context.applicationInfo.nativeLibraryDir,"libavasing.so").isFile
        hysteria=File(context.applicationInfo.nativeLibraryDir,"libavahysteria.so").isFile
    }
    fun available()=present
    fun hysteriaAvailable()=hysteria
}

/** Separate Android process isolates the two independent Go runtimes. */
abstract class AvaProxyCoreService:Service(){
    protected abstract fun nativeAvailable():Boolean
    protected abstract fun startNative(data:ByteArray,path:String,port:Int,user:String,password:String):Long
    protected abstract fun stopNative(id:Long)
    private val worker=AvaCoreWorker()
    private val sessions=mutableMapOf<String,Long>()
    private val receiver=Messenger(Handler(Looper.getMainLooper()){ message->
        if(message.sendingUid!=applicationInfo.uid)return@Handler true
        val data=message.data
        val reply=message.replyTo
        val what=message.what
        fun respond(result:Long){
            runCatching{reply?.send(Message.obtain().apply{this.data=Bundle().apply{putLong("result",result)}})}
        }
        if(!worker.submit {
            var result=-1L
            try{
                val token=data.getString("token").orEmpty()
                require(token.length==36 && UUID.fromString(token).toString()==token)
                if(what==1&&nativeAvailable()){
                    require(token !in sessions)
                    val path=data.getString("path").orEmpty()
                    val json=data.getByteArray("json")?:error("config")
                    try{
                        require(path.startsWith("@ava-sb-"))
                        result=startNative(json,path,data.getInt("port"),data.getString("user").orEmpty(),data.getString("pass").orEmpty())
                        if(result>0)sessions[token]=result
                    }finally{json.fill(0)}
                }else if(what==3 && BuildConfig.DEBUG && packageName.endsWith(".lab")){
                    // Debug-only isolated worker smoke check; no network or session.
                    result=if(nativeAvailable()) 1L else -1L
                }else if(what==2){
                    // A client may time out before receiving the native ID.
                    // The client-generated token still allows ordered cleanup.
                    sessions.remove(token)?.let{stopNative(it)}
                    result=0
                }
            }catch(_:Throwable){result=-1}
            respond(result)
        }){
            // A Messenger can deliver a queued request to an old, destroyed
            // service instance. Do not crash its main thread or start a new
            // native session after the final cleanup has been scheduled.
            data.getByteArray("json")?.fill(0)
            respond(-1L)
        }
        true
    })
    private fun clearSessions(){
        sessions.values.toList().forEach{runCatching{stopNative(it)}}
        sessions.clear()
    }
    override fun onBind(intent:Intent?):IBinder{
        worker.bind()
        return receiver.binder
    }
    override fun onUnbind(intent:Intent?):Boolean{
        worker.unbind(::clearSessions)
        return false
    }
    override fun onDestroy(){
        worker.destroy(::clearSessions)
        super.onDestroy()
    }
}

class AvaSingCoreService:AvaProxyCoreService(){
    override fun nativeAvailable()=AvaSingNative.available()
    override fun startNative(data:ByteArray,path:String,port:Int,user:String,password:String)=AvaSingNative.nativeStart(data,path,port,user,password)
    override fun stopNative(id:Long)=AvaSingNative.nativeStop(id)
}
class AvaHysteriaCoreService:AvaProxyCoreService(){
    override fun nativeAvailable()=AvaHysteriaNative.available()
    override fun startNative(data:ByteArray,path:String,port:Int,user:String,password:String)=AvaHysteriaNative.nativeStart(data,path,port,user,password)
    override fun stopNative(id:Long)=AvaHysteriaNative.nativeStop(id)
}

internal class AvaSingRemoteSession(
    context: Context,
    private val serviceType: Class<out Service>,
    private val startTimeoutSeconds: Long = 15
): AutoCloseable {
    // Android removes all of a destroyed Service's bindings. Own the native
    // connection with the process context instead and release it explicitly.
    private val context=context.applicationContext
    private val ready=CountDownLatch(1)
    private val closed=AtomicBoolean(false)
    @Volatile private var remote:Messenger?=null
    private val token=UUID.randomUUID().toString()
    private var startSent=false
    private val connection=object:ServiceConnection{
        override fun onServiceConnected(name:ComponentName,binder:IBinder){if(!closed.get())remote=Messenger(binder);ready.countDown()}
        override fun onServiceDisconnected(name:ComponentName){remote=null;ready.countDown()}
        override fun onNullBinding(name:ComponentName){ready.countDown()}
        override fun onBindingDied(name:ComponentName){remote=null;ready.countDown()}
    }
    private val bound=this.context.bindService(Intent(this.context, serviceType),connection,Context.BIND_AUTO_CREATE)
    private fun request(operation:Int,data:Bundle):Long{
        check(bound && ready.await(8,TimeUnit.SECONDS))
        val target=remote?:error("core disconnected")
        val done=CountDownLatch(1)
        var result=-1L
        val response=Messenger(Handler(Looper.getMainLooper()){message->
            if(message.sendingUid==context.applicationInfo.uid){result=message.data.getLong("result",-1);done.countDown()}
            true
        })
        data.putString("token",token)
        // Record intent before sending so timeout/lost response still cleans
        // up the native session if the remote worker accepted the request.
        if(operation==1)startSent=true
        target.send(Message.obtain(null,operation).apply{replyTo=response;this.data=data})
        check(done.await(if(operation==1)startTimeoutSeconds else 5,TimeUnit.SECONDS))
        return result
    }
    fun start(bytes:ByteArray,path:String,port:Int,user:String,password:String){
        check(!closed.get())
        check(request(1,Bundle().apply{putByteArray("json",bytes);putString("path",path);putInt("port",port);putString("user",user);putString("pass",password)})>0)
    }
    override fun close(){
        if(!closed.compareAndSet(false,true))return
        try{
            if(startSent&&remote!=null)runCatching{request(2,Bundle())}
        }finally{
            if(bound)runCatching{context.unbindService(connection)}
            remote=null
        }
    }
}
internal class AvaSingBridge private constructor(
    private val session:AvaSingRemoteSession, private val protector:LocalServerSocket,
    private val closed:AtomicBoolean, val outbound:JSONObject
):AutoCloseable {
    override fun close(){
        if(!closed.compareAndSet(false,true))return
        // Deny/close protect requests first, then stop the native core and
        // unbind before the owning VPN service can be released.
        runCatching { protector.close() }
        runCatching { session.close() }
    }
    companion object {
        fun open(service:VpnService,profile:AvaSingProfile.Profile,isActive:()->Boolean):AvaSingBridge {
            val entry=profile.entries.getJSONObject(0)
            val transport=when(profile.kind){
                "tuic","shadowquic"->"udp"
                "trusttunnel","naive"->if(entry.optBoolean("quic"))"udp" else "tcp"
                "mieru"->if(entry.optString("transport")=="UDP")"udp" else "tcp"
                else->"tcp"
            }
            return openBridged(service,profile.host,profile.kind,transport,false,isActive){ip->profile.forIP(ip).toString()}
        }
        fun openHysteria(service:VpnService,profile:AvaHysteriaProfile.Profile,isActive:()->Boolean):AvaSingBridge =
            openBridged(service,profile.host,"hysteria2","udp",true,isActive){ip->profile.forIP(ip).toString()}
        /** A DNS carrier uses explicit resolver endpoints, not its tunnel
         * domain as an ordinary destination. If none were supplied, only the
         * verified physical network's current DNS servers are admissible. */
        fun openDns(service: VpnService, profile: DnsCarrierProfile.Profile, isActive: () -> Boolean): AvaSingBridge =
            openOnNetwork(service, profile.kind, "resolver", AvaDnsSupport.serviceClass(profile.kind),
                AvaDnsSupport.available(profile.kind), 45, isActive) { network, manager ->
                val data = JSONObject(profile.config.toString())
                data.remove("system_resolvers")
                data.remove("resolver_ips") // imported profiles cannot override trusted bootstrap resolution
                val explicit = data.optJSONArray("resolvers") ?: JSONArray()
                val resolverIPs = JSONObject()
                for (i in 0 until explicit.length()) {
                    val spec = explicit.getString(i)
                    if (!spec.startsWith("https://") && !spec.startsWith("tls://")) continue
                    require(profile.kind == "dnstt" || profile.kind == "vaydns")
                    val host = DnsCarrierProfile.encryptedResolverHost(spec)
                        ?: error("invalid encrypted resolver")
                    // The pinned native engine retains the URI authority for
                    // TLS certificate verification; only its dial address is
                    // resolved on this verified physical network.
                    if (DnsCarrierProfile.resolver(host) != null) continue
                    val ip = network.getAllByName(host).firstOrNull {
                        !it.isLoopbackAddress && !it.isAnyLocalAddress && !it.isMulticastAddress && !it.isLinkLocalAddress
                    }?.hostAddress?.substringBefore('%') ?: error("encrypted resolver unavailable")
                    resolverIPs.put(spec, ip)
                }
                if (resolverIPs.length() > 0) data.put("resolver_ips", resolverIPs)
                if (explicit.length() == 0) {
                    val resolvers = manager.getLinkProperties(network)?.dnsServers.orEmpty()
                        .filterNot { it.isLoopbackAddress || it.isAnyLocalAddress || it.isMulticastAddress || it.isLinkLocalAddress }
                        .mapNotNull { it.hostAddress?.substringBefore('%') }
                        .distinct().take(8)
                    require(resolvers.isNotEmpty()) { "no verified physical DNS resolver" }
                    data.put("system_resolvers", JSONArray(resolvers.map { ip ->
                        if (':' in ip) "[$ip]:53" else "$ip:53"
                    }))
                }
                data.toString()
            }

        private fun openBridged(service:VpnService,host:String,kind:String,transport:String,hysteria:Boolean,isActive:()->Boolean,config:(String)->String):AvaSingBridge =
            openOnNetwork(service,kind,transport,
                if(hysteria) AvaHysteriaCoreService::class.java else AvaSingCoreService::class.java,
                if(hysteria) AvaSingSupport.hysteriaAvailable() else AvaSingSupport.available(),15,isActive) { network, _ ->
                val ip=network.getAllByName(host).firstOrNull { !it.isLoopbackAddress && !it.isAnyLocalAddress && !it.isMulticastAddress }
                    ?.hostAddress?.substringBefore('%')?:error("unreachable server")
                config(ip)
            }

        private fun openOnNetwork(
            service: VpnService, kind: String, transport: String, serviceType: Class<out Service>,
            available: Boolean, startTimeoutSeconds: Long, isActive: () -> Boolean,
            config: (android.net.Network, ConnectivityManager) -> String
        ): AvaSingBridge {
            // Fixed stage/category labels only; never log addresses, URLs,
            // credentials, config JSON, or exception messages.
            fun diagnostic(stage:String){if(BuildConfig.DEBUG)Log.i("AvaSingBridge","$kind $stage")}
            diagnostic("opening")
            check(isActive() && available)
            val manager=service.getSystemService(ConnectivityManager::class.java)
            fun suitable(n:android.net.Network)=manager.getNetworkCapabilities(n)?.let{c->
                c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)&&
                    c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            }==true
            // Resolve and bind on the same underlay. Prefer the actual active
            // network, not an arbitrary stale/metered network from allNetworks.
            val network=manager.activeNetwork?.takeIf(::suitable)
                ?:manager.allNetworks.firstOrNull(::suitable)?:error("no underlying network")
            check(isActive())
            diagnostic("underlay-selected")
            val socketName="ava-sb-"+UUID.randomUUID().toString()
            val server=LocalServerSocket(socketName)
            val closed=AtomicBoolean(false)
            val protectReports=AtomicInteger(0)
            fun protectionReport(stage:String){if(protectReports.incrementAndGet()<=8)diagnostic(stage)}
            var session:AvaSingRemoteSession?=null
            var bytes:ByteArray?=null
            try{
                thread(name="ava-sing-protect",isDaemon=true) {
                    while(!closed.get()&&isActive()){
                        val peer=try{server.accept()}catch(_:Exception){break}
                        peer.use { s ->
                            runCatching {
                                if(s.peerCredentials.uid!=Process.myUid())return@runCatching
                                s.soTimeout=3000
                                val marker=s.inputStream.read()
                                val fds=s.ancillaryFileDescriptors?:return@runCatching
                                try{
                                    if(marker!=1||fds.size!=1||closed.get()||!isActive()||!suitable(network)){
                                        protectionReport("protect-rejected")
                                        return@runCatching
                                    }
                                    ParcelFileDescriptor.dup(fds[0]).use{pfd->
                                        if(!service.protect(pfd.fd)){
                                            protectionReport("$transport-protect-denied")
                                            return@runCatching
                                        }
                                        try{network.bindSocket(pfd.fileDescriptor)}catch(_:Exception){
                                            protectionReport("$transport-bind-denied")
                                            return@runCatching
                                        }
                                        if(!closed.get()&&isActive()){
                                            s.outputStream.write(1);s.outputStream.flush()
                                            protectionReport("$transport-protect-ok")
                                        }
                                    }
                                }finally{fds.forEach{fd->runCatching{Os.close(fd)}}}
                            }
                        }
                    }
                }
                val port=ServerSocket(0,1,InetAddress.getByName("127.0.0.1")).use{it.localPort}
                val user=UUID.randomUUID().toString().replace("-","")
                val pass=UUID.randomUUID().toString()+UUID.randomUUID().toString()
                bytes=config(network,manager).toByteArray(Charsets.UTF_8)
                check(bytes.size in 1..65536)
                diagnostic("underlay-resolved")
                session=AvaSingRemoteSession(service,serviceType,startTimeoutSeconds)
                check(isActive())
                session.start(bytes,"@$socketName",port,user,pass)
                check(isActive())
                diagnostic("core-started")
                val auth=JSONObject().put("user",user).put("pass",pass)
                val upstream=JSONObject().put("address","127.0.0.1").put("port",port).put("users",JSONArray().put(auth))
                val out=JSONObject().put("protocol","socks").put("settings",JSONObject().put("servers",JSONArray().put(upstream)))
                return AvaSingBridge(session,server,closed,out)
            }catch(e:Throwable){
                diagnostic("core-open-failed")
                closed.set(true)
                runCatching{server.close()}
                runCatching{session?.close()}
                throw e
            }finally{bytes?.fill(0)}
        }
    }
}
