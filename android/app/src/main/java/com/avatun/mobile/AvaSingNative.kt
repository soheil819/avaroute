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
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.net.ServerSocket
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.Executors
import java.io.File
import kotlin.concurrent.thread

/** Dedicated native library, kept separate from libXray. */
internal object AvaSingNative {
    private val loaded=runCatching { System.loadLibrary("avasing");nativeVersion()=="avasing/1.14.11" }.getOrDefault(false)
    fun available()=loaded
    private external fun nativeVersion():String
    external fun nativeStart(data:ByteArray,path:String,port:Int,user:String,password:String):Long
    external fun nativeStop(id:Long)
}
/** Availability can be queried without loading a second Go runtime in Xray. */
internal object AvaSingSupport {
    @Volatile private var present=false
    fun initialize(context:Context){present=File(context.applicationInfo.nativeLibraryDir,"libavasing.so").isFile}
    fun available()=present
}

/** Separate Android process isolates the two independent Go runtimes. */
class AvaSingCoreService:Service(){
    private val worker=Executors.newSingleThreadExecutor()
    private val sessions=mutableSetOf<Long>()
    private val receiver=Messenger(Handler(Looper.getMainLooper()){ message->
        if(message.sendingUid!=applicationInfo.uid)return@Handler true
        val data=message.data
        val reply=message.replyTo
        val what=message.what
        worker.execute{
            var result=-1L
            try{
                if(what==1&&AvaSingNative.available()){
                    val path=data.getString("path").orEmpty()
                    val json=data.getByteArray("json")?:error("config")
                    try{
                        require(path.startsWith("@ava-sb-"))
                        result=AvaSingNative.nativeStart(json,path,data.getInt("port"),data.getString("user").orEmpty(),data.getString("pass").orEmpty())
                        if(result>0)sessions.add(result)
                    }finally{json.fill(0)}
                }else if(what==2){
                    val id=data.getLong("id",-1)
                    if(sessions.remove(id)){AvaSingNative.nativeStop(id);result=0}
                }
            }catch(_:Throwable){result=-1}
            runCatching{reply?.send(Message.obtain().apply{this.data=Bundle().apply{putLong("result",result)}})}
        }
        true
    })
    override fun onBind(intent:Intent?):IBinder=receiver.binder
    override fun onUnbind(intent:Intent?):Boolean{
        worker.execute{sessions.toList().forEach{runCatching{AvaSingNative.nativeStop(it)}};sessions.clear()}
        return false
    }
    override fun onDestroy(){
        worker.execute{sessions.toList().forEach{runCatching{AvaSingNative.nativeStop(it)}};sessions.clear()}
        worker.shutdown();super.onDestroy()
    }
}

internal class AvaSingRemoteSession(private val context:Context):AutoCloseable{
    private val ready=CountDownLatch(1)
    @Volatile private var remote:Messenger?=null
    private var id=-1L
    private val connection=object:ServiceConnection{
        override fun onServiceConnected(name:ComponentName,binder:IBinder){remote=Messenger(binder);ready.countDown()}
        override fun onServiceDisconnected(name:ComponentName){remote=null;ready.countDown()}
        override fun onNullBinding(name:ComponentName){ready.countDown()}
        override fun onBindingDied(name:ComponentName){remote=null;ready.countDown()}
    }
    private val bound=context.bindService(Intent(context,AvaSingCoreService::class.java),connection,Context.BIND_AUTO_CREATE)
    private fun request(operation:Int,data:Bundle):Long{
        check(bound && ready.await(8,TimeUnit.SECONDS))
        val target=remote?:error("core disconnected")
        val done=CountDownLatch(1)
        var result=-1L
        val response=Messenger(Handler(Looper.getMainLooper()){message->
            if(message.sendingUid==context.applicationInfo.uid){result=message.data.getLong("result",-1);done.countDown()}
            true
        })
        target.send(Message.obtain(null,operation).apply{replyTo=response;this.data=data})
        check(done.await(15,TimeUnit.SECONDS))
        return result
    }
    fun start(bytes:ByteArray,path:String,port:Int,user:String,password:String){
        id=request(1,Bundle().apply{putByteArray("json",bytes);putString("path",path);putInt("port",port);putString("user",user);putString("pass",password)})
        check(id>0)
    }
    override fun close(){
        if(id>0)runCatching{request(2,Bundle().apply{putLong("id",id)})}
        id=-1
        if(bound)runCatching{context.unbindService(connection)}
    }
}
internal class AvaSingBridge private constructor(
    private val session:AvaSingRemoteSession, private val protector:LocalServerSocket, val outbound:JSONObject
):AutoCloseable {
    override fun close(){
        // The native runtime may be waiting on a protect request; close it first.
        runCatching { session.close() }
        runCatching { protector.close() }
    }
    companion object {
        fun open(service:VpnService,profile:AvaSingProfile.Profile):AvaSingBridge {
            check(AvaSingSupport.available())
            val manager=service.getSystemService(ConnectivityManager::class.java)
            val network=manager.allNetworks.firstOrNull { n->
                manager.getNetworkCapabilities(n)?.let { c ->
                    c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)&&
                        c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                }==true
            }?:error("no underlying network")
            val ip=network.getAllByName(profile.host).firstOrNull { !it.isLoopbackAddress && !it.isAnyLocalAddress }
                ?.hostAddress?.substringBefore('%')?:error("unreachable server")
            val socketName="ava-sb-"+UUID.randomUUID().toString()
            val server=LocalServerSocket(socketName)
            thread(name="ava-sing-protect",isDaemon=true) {
                while(true){
                    val peer=try{server.accept()}catch(_:Exception){break}
                    peer.use { s ->
                        runCatching {
                            if(s.peerCredentials.uid!=Process.myUid())return@runCatching
                            s.soTimeout=3000
                            if(s.inputStream.read()!=1)return@runCatching
                            val fds=s.ancillaryFileDescriptors?:return@runCatching
                            try{
                                if(fds.size!=1)return@runCatching
                                ParcelFileDescriptor.dup(fds[0]).use{pfd->
                                    if(service.protect(pfd.fd)){s.outputStream.write(1);s.outputStream.flush()}
                                }
                            }finally{fds.forEach{fd->runCatching{Os.close(fd)}}}
                        }
                    }
                }
            }
            val port=ServerSocket(0,1,InetAddress.getByName("127.0.0.1")).use{it.localPort}
            val user=UUID.randomUUID().toString().replace("-","")
            val pass=UUID.randomUUID().toString()+UUID.randomUUID().toString()
            val bytes=profile.forIP(ip).toString().toByteArray(Charsets.UTF_8)
            val session=AvaSingRemoteSession(service)
            try{session.start(bytes,"@$socketName",port,user,pass)}
            catch(e:Throwable){runCatching{session.close()};server.close();throw e}
            finally{bytes.fill(0)}
            val auth=JSONObject().put("user",user).put("pass",pass)
            val upstream=JSONObject().put("address","127.0.0.1").put("port",port).put("users",JSONArray().put(auth))
            val out=JSONObject().put("protocol","socks").put("settings",JSONObject().put("servers",JSONArray().put(upstream)))
            return AvaSingBridge(session,server,out)
        }
    }
}
