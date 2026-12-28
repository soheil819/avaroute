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
    val dnsReplies=java.util.concurrent.LinkedBlockingQueue<Int>()
    @Volatile var error:String?=null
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
   val tun=checkNotNull(bridge.ipTerminal)
   val start=System.nanoTime()
   // Five probes over 40 seconds: catches peers disconnecting immediately after
   // IPCP, plus verifies sustained authenticated data flow.
   repeat(5) { attempt ->
       val txid=0x1234+attempt
       tun.injectDns(txid)
       val deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(8)
       var matched=false
       while(System.nanoTime()<deadline && svc.ended.count>0) {
           if(svc.dnsReplies.poll(300,TimeUnit.MILLISECONDS)==txid) { matched=true; break }
       }
       check(matched){"DNS data-plane reply missing or peer disconnected"}
       check(svc.error==null){"Peer disconnected"}
       val elapsed=TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start)
       println("Verified SSTP/PPP UDP DNS reply #${attempt+1}, elapsed=${elapsed}ms")
       if(attempt<4) check(!svc.ended.await(10,TimeUnit.SECONDS)){"Peer disconnected during sustained test"}
   }
   check(svc.ended.count>0 && svc.error==null){"Peer disconnected"}
   println("Verified sustained SSTP connection and five DNS replies over 40 seconds")
 }finally{c.close(); svc.ended.await(4,TimeUnit.SECONDS); svc.scope.cancel()}
}
