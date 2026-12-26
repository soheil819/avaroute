package ir.hostava.l2tpproxy

import com.arcansecurity.vpn.l2tpipsec.core.tunnel.*
import java.io.*
import java.net.*
import java.nio.file.Files
import java.nio.file.Paths

/** Test-only entrypoint. This is never compiled into or used by the production worker. */
fun main() {
    val input = DataInputStream(BufferedInputStream(System.`in`))
    fun field(): String {
        val n=input.readInt(); check(n in 1..4096)
        return ByteArray(n).also { input.readFully(it) }.toString(Charsets.UTF_8)
    }
    check(field()=="gateway.invalid" && field()=="u" && field()=="p" && field()=="fixture-psk")
    val executableDir = Paths.get(MacChainedFixtureAnchor::class.java.protectionDomain.codeSource.location.toURI()).parent
    val port = Files.readString(executableDir.resolve("fixture-port.txt")).trim().toInt()
    val address=InetAddress.getByName("127.0.0.1")
    val packetSocket=DatagramSocket(InetSocketAddress(address,0))
    packetSocket.connect(address,port)
    val fake = FakeVpnServer("fixture-psk")
    fake.testPacketSink = { payload -> packetSocket.send(DatagramPacket(payload,payload.size)) }
    val thread=Thread({
        val b=ByteArray(1380)
        try {
            while (!packetSocket.isClosed) {
                val p=DatagramPacket(b,b.size);packetSocket.receive(p)
                fake.injectTestPacket(p.data.copyOfRange(0,p.length))
            }
        } catch (_:IOException){}
    },"fixture-packet-recv").apply{isDaemon=true}
    thread.start()
    try {
        val config = VpnConfig("203.0.113.7","fixture-psk","u","p",mtu=1380,
            connectTimeoutMs=20_000,ikeRetransmitTimeoutMs=1000,ikeMaxRetransmits=3)
        check(runWorker(config,UdpSocketFactory{fake},input,
            OutputFrames(DataOutputStream(BufferedOutputStream(System.out)))))
        check(fake.espFailures.get()==0 && fake.ipPacketsReceived.get()>0)
    } finally { packetSocket.close() }
}
private class MacChainedFixtureAnchor
