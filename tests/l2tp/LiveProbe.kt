package com.arcansecurity.vpn.l2tpipsec.core.e2e

import com.arcansecurity.vpn.l2tpipsec.core.tunnel.*
import java.net.InetAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Stdin only, no command-line args, logs, or credential output. Uses an in-memory TUN and normal
 * UDP sockets; does not change networking/routing or persist input. For an authorized test account. */
fun main() {
    val server = readlnOrNull() ?: error("Missing server")
    val username = readlnOrNull() ?: error("Missing username")
    val password = readlnOrNull() ?: error("Missing password")
    val psk = readlnOrNull() ?: error("Missing PSK")
    val provider = FakeTunProvider()
    val done = CountDownLatch(1)
    val connected = CountDownLatch(1)
    var info: TunnelInfo? = null
    var error: TunnelErrorKind? = null
    val tunnel = L2tpIpsecTunnel(
        VpnConfig(server, psk, username, password, connectTimeoutMs = 35_000),
        TestUdpSocketFactory(InetAddress.getByName(server)),
        provider,
        object : TunnelListener {
            override fun onStateChanged(state: TunnelState, detail: String?) { println("Phase: " + state.name) }
            override fun onConnected(value: TunnelInfo) { info = value; connected.countDown() }
            override fun onFailed(kind: TunnelErrorKind, message: String, cause: Throwable?) {
                error = kind; connected.countDown()
                println("Failure category: " + kind.name)
            }
            override fun onDisconnected() { done.countDown() }
        },
    )
    Thread({ tunnel.run() }, "l2tp-live-probe").apply { isDaemon = true }.start()
    try {
        check(connected.await(45, TimeUnit.SECONDS)) { "No handshake completion" }
        check(info != null && error == null) { "Handshake failed" }
        val value = info!!
        println("IKE+ESP+L2TP+PPP authenticated, encryption=" + value.phase1Description + " " + value.phase2Description)
        check(value.udpEncapsulated && value.pppAuthDescription != "none")
        val tun = provider.established!!
        val data = "avaroute-tunnel-test".toByteArray()
        var received = false
        for (sequence in 1..3) {
            tun.inject(IcmpEcho.request(value.assignedAddress, value.peerAddress, 0xBEEF, sequence, data))
            val deadline = System.currentTimeMillis() + 2500
            while (System.currentTimeMillis() < deadline) {
                val packet = tun.awaitInbound(250) ?: continue
                val reply = IcmpEcho.parseReply(packet) ?: continue
                if (reply.identifier == 0xBEEF && reply.sequence == sequence &&
                    reply.sourceIp == value.peerAddress && reply.destinationIp == value.assignedAddress &&
                    reply.payload.copyOf(data.size).contentEquals(data)) {
                    received = true
                    break
                }
            }
            if (received) break
        }
        check(received) { "Authenticated tunnel, but no verified ICMP data-plane reply" }
        check(tunnel.payloadBytesIn > 0 && tunnel.payloadBytesOut > 0)
        println("Verified ICMP roundtrip through in-memory TUN, up=" + tunnel.payloadBytesOut + ", down=" + tunnel.payloadBytesIn)
    } finally { tunnel.stop(); done.await(15, TimeUnit.SECONDS) }
}
