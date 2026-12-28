package kittoku.osc.terminal
import kittoku.osc.SharedBridge
import kotlinx.coroutines.CancellationException
import java.nio.ByteBuffer
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal class IPTerminal(private val bridge: SharedBridge) {
 private val queue=LinkedBlockingQueue<ByteArray>()
 private val closed=AtomicBoolean(false)
 private val dnsData=byteArrayOf(0x12,0x34,1,0,0,1,0,0,0,0,0,0,7,'e'.code.toByte(),'x'.code.toByte(),'a'.code.toByte(),'m'.code.toByte(),'p'.code.toByte(),'l'.code.toByte(),'e'.code.toByte(),3,'c'.code.toByte(),'o'.code.toByte(),'m'.code.toByte(),0,0,1,0,1)
 internal fun initialize():Boolean {
  val src=bridge.currentIPv4
  val dest=bridge.currentProposedDNS
  if(src.all{it==0.toByte()}||dest.all{it==0.toByte()})return false
  println("IPCP assigned address and DNS")
  return true
 }
 internal fun injectDns(id:Int) {
  val src=bridge.currentIPv4
  val dest=bridge.currentProposedDNS
  val data=dnsData.copyOf()
  data[0]=(id ushr 8).toByte(); data[1]=id.toByte()
  val packet=ByteBuffer.allocate(20+8+data.size)
  packet.put(0x45).put(0).putShort(packet.capacity().toShort()).putShort(id.toShort()).putShort(0).put(64).put(17).putShort(0)
  packet.put(src).put(dest).putShort(43001.toShort()).putShort(53).putShort((8+data.size).toShort()).putShort(0).put(data)
  val b=packet.array();var sum=0; for(i in 0 until 20 step 2)sum+=((b[i].toInt() and 255) shl 8) or (b[i+1].toInt() and 255)
  while(sum>65535)sum=(sum and 65535)+(sum ushr 16)
  packet.putShort(10,sum.inv().toShort());queue.offer(b)
 }
 internal fun writePacket(start:Int,size:Int,buffer:ByteBuffer){
  if(size<40)return
  val header=(buffer[start].toInt() and 15)*4
  val proto=buffer[start+9].toInt() and 255
  if (proto!=17 || size < header+20 ||
      buffer.getShort(start+header).toInt() and 65535 != 53 ||
      buffer.getShort(start+header+2).toInt() and 65535 != 43001 ||
      buffer[start+header+10].toInt() and 128 == 0) return
  if (!(0..3).all { i ->
      buffer[start+12+i]==bridge.currentProposedDNS[i] &&
          buffer[start+16+i]==bridge.currentIPv4[i]
  }) return
  bridge.service.dnsReplies.offer(buffer.getShort(start+header+8).toInt() and 65535)
 }
 internal fun readPacket(buf:ByteBuffer){
   while(!closed.get()) { val p=queue.poll(1,TimeUnit.SECONDS)?:continue;buf.clear();buf.put(p);buf.flip();return }
   throw CancellationException("fake TUN closed")
 }
 internal fun close(){closed.set(true)}
}
