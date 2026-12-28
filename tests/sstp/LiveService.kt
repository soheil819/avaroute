package com.avatun.mobile
import java.net.Socket
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kittoku.osc.SharedBridge
import kittoku.osc.control.Controller
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel

internal data class SstpEndpoint(val host:String,val port:Int,val authority:String)
internal class Assets(private val dir:File) { fun open(path:String)=File(dir,path).inputStream() }
internal class SstpVpnService(root:File) {
    val assets=Assets(root)
    val scope=CoroutineScope(SupervisorJob()+Dispatchers.IO)
    val connected=CountDownLatch(1)
    val ended=CountDownLatch(1)
    val dnsReply=CountDownLatch(1)
    var error:String?=null
    fun Builder() = Any()
    fun protect(socket:Socket)=true
    fun engineConnected(value:Controller){ println("SSTP+MSCHAPv2+IPCP connected"); connected.countDown() }
    fun engineEnded(value:Controller,error:String?){ this.error=error; if(error!=null)println("SSTP failure code="+error); connected.countDown(); ended.countDown() }
}
fun main(args:Array<String>){
 val host=readln(); val port=readln().toInt(); val user=readln(); val pass=readln()
 val svc=SstpVpnService(File(args[0]))
 val bridge=SharedBridge(svc,SstpEndpoint(host,port,"$host:$port"),user,pass)
 val c=Controller(bridge)
 try{
   c.start()
   check(svc.connected.await(45,TimeUnit.SECONDS)){"Connection deadline"}
   check(svc.error==null){"Handshake failed"}
   check(svc.dnsReply.await(12,TimeUnit.SECONDS)){"Authenticated tunnel but DNS data-plane reply absent"}
   println("Verified DNS UDP packet through exact SSTP/PPP data plane (fake TUN)")
 }finally{c.close(); svc.ended.await(4,TimeUnit.SECONDS); svc.scope.cancel()}
}
