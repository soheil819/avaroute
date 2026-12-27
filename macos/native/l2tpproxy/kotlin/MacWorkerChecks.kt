package ir.hostava.l2tpproxy

import com.arcansecurity.vpn.l2tpipsec.core.tunnel.*
import java.io.*
import java.util.concurrent.*

/** Only compiled by the offline test script; production worker never includes fixture peer. */
fun main() {
    check(safeHost("gateway.invalid") && !safeHost("http://gateway") && !safeHost("001.1.1.1"))
    val fake = FakeVpnServer("fixture-psk")
    val config = VpnConfig("203.0.113.7", "fixture-psk", "u", "p", mtu=1380,
        connectTimeoutMs=20_000, ikeRetransmitTimeoutMs=1000, ikeMaxRetransmits=3)
    val clientInput = PipedInputStream(32768)
    val controllerOutput = OutputFrames(DataOutputStream(PipedOutputStream(clientInput)))
    val controllerPipe = PipedInputStream(32768)
    val controllerInput = DataInputStream(controllerPipe)
    val clientOutput = OutputFrames(DataOutputStream(PipedOutputStream(controllerPipe)))
    val pool = Executors.newCachedThreadPool()
    val worker = pool.submit<Boolean> { runWorker(config, UdpSocketFactory { fake },
        DataInputStream(clientInput), clientOutput) }
    try {
        fun next(): Frame = pool.submit<Frame> { readFrame(controllerInput) }.get(30, TimeUnit.SECONDS)
        val ready = next()
        check(ready.type == 1) { "Authenticated fixture did not become ready" }
        val params = String(ready.payload).split("\n")
        check(params[0] == "10.10.10.100" && params[1] == "1350" && params.contains("10.10.10.1"))
        // Synthetic IPv4 datagram, not a network request. Fake server mirrors the packet
        // only after successfully authenticating/decrypting IKEv1/ESP/L2TP/PPP.
        val packet = ByteArray(28).apply {
            this[0]=0x45; this[3]=28; this[8]=64; this[9]=17
            this[12]=10; this[13]=10; this[14]=10; this[15]=100.toByte()
            this[16]=10; this[17]=10; this[18]=10; this[19]=1
            this[20]=3; this[21]=1; this[22]=0; this[23]=53; this[25]=8
        }
        check(ipv4Packet(packet, packet.size))
        controllerOutput.frame(2, packet)
        val returned = next()
        check(returned.type == 2 && packet.contentEquals(returned.payload))
        check(fake.espFailures.get() == 0 && fake.ipPacketsReceived.get() == 1)
        controllerOutput.frame(2, ByteArray(40).apply { this[0]=0x60 })
        controllerOutput.frame(2, packet.copyOf().apply { this[3]=0 })
        Thread.sleep(250)
        check(fake.ipPacketsReceived.get() == 1)
        controllerOutput.frame(4)
        check(worker.get(20, TimeUnit.SECONDS))
        println("PASS: actual Kotlin Mac worker framing + authenticated IKE/ESP/L2TP/PPP + packet round trip + IPv6/malformed rejection + stop")
    } finally { clientInput.close(); controllerInput.close(); pool.shutdownNow() }
}
