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
    override fun onStart(){
        val output=Bundle()
        try{
            check(targetContext.packageName.endsWith(".lab"))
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
