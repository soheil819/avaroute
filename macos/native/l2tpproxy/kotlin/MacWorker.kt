package ir.hostava.l2tpproxy

import com.arcansecurity.vpn.l2tpipsec.core.tunnel.*
import java.io.*
import java.net.*
import java.nio.charset.StandardCharsets
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

// Internal pipe protocol: a uint32 length (including type), then type + data; at most 4KiB.
// No subprocess output contains credentials. The app supplies them over a private pipe,
// and the JVM launches no userspace listener, routes, or subprocesses.
private const val READY = 1
private const val PACKET = 2
private const val FAIL = 3
private const val STOP = 4
private const val MAX_FRAME = 4096
private const val MAX_MTU = 1380
internal data class Frame(val type: Int, val payload: ByteArray)

internal fun readFrame(input: DataInputStream): Frame {
    val size = input.readInt()
    require(size in 1..MAX_FRAME)
    val type = input.readUnsignedByte()
    val data = ByteArray(size - 1)
    input.readFully(data)
    return Frame(type, data)
}
internal class OutputFrames(private val output: DataOutputStream) {
    @Synchronized fun frame(type: Int, payload: ByteArray = ByteArray(0)) {
        require(payload.size + 1 <= MAX_FRAME)
        output.writeInt(payload.size + 1)
        output.writeByte(type)
        output.write(payload)
        output.flush()
    }
}
internal fun ipv4Packet(data: ByteArray, length: Int): Boolean {
    if (length !in 20..data.size || (data[0].toInt() and 0xf0) != 0x40) return false
    val header = (data[0].toInt() and 15) * 4
    val declared = ((data[2].toInt() and 255) shl 8) or (data[3].toInt() and 255)
    return header in 20..length && declared == length
}
private val literalHost = Regex("[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")
internal fun safeHost(host: String): Boolean {
    if (host.length !in 1..253 || !host.split('.').all { literalHost.matches(it) }) return false
    if (host.matches(Regex("[0-9]+(?:\\.[0-9]+){3}"))) {
        if (host.split('.').any { it.toIntOrNull()?.let { n -> n > 255 } != false ||
                    (it.length > 1 && it.startsWith('0')) }) return false
    }
    return true
}
private fun safeLiteral(value: String, max: Int): Boolean =
    value.isNotBlank() && value.length <= max && !Regex("[\\p{Cc}\\p{Cf}]").containsMatchIn(value)
private fun readText(input: DataInputStream, maxBytes: Int): String {
    val count = input.readInt()
    require(count in 1..maxBytes)
    val bytes = ByteArray(count)
    input.readFully(bytes)
    return try {
        StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes)).toString()
    } finally { bytes.fill(0) }
}
internal fun checkedIpv4(s: String): Inet4Address? {
    val parts = s.split('.')
    if (parts.size != 4) return null
    val octets = parts.map { p ->
        if (p.isEmpty() || p.any { it !in '0'..'9' } || p.length > 3 || (p.length > 1 && p[0] == '0')) return null
        p.toIntOrNull()?.takeIf { it in 0..255 }?.toByte() ?: return null
    }.toByteArray()
    val address = InetAddress.getByAddress(octets) as Inet4Address
    return address.takeUnless { it.isAnyLocalAddress || it.isLoopbackAddress || it.isMulticastAddress || address.hostAddress == "255.255.255.255" }
}

// Only ever sends UDP IKEv1 to the chosen IPv4 peer, on 500/4500. No bare L2TP.
internal class MacSockets(private val peer: Inet4Address) : UdpSocketFactory {
    override fun open(): UdpSocketChannel {
        val routeAddress = DatagramSocket().use { probe ->
            probe.connect(InetSocketAddress(peer, 500))
            probe.localAddress as? Inet4Address ?: throw IOException("No IPv4 route")
        }
        check(!routeAddress.isAnyLocalAddress && !routeAddress.isLoopbackAddress)
        val socket = DatagramSocket(InetSocketAddress(routeAddress, 0))
        return object : UdpSocketChannel {
            override val localAddress get() = routeAddress
            override val localPort get() = socket.localPort
            override fun send(data: ByteArray, offset: Int, length: Int, destination: InetSocketAddress) {
                if (destination.address != peer || destination.port !in setOf(500, 4500))
                    throw IOException("Foreign IPsec peer")
                socket.send(DatagramPacket(data, offset, length, destination))
            }
            override fun receive(buffer: ByteArray, timeoutMs: Int): Datagram? {
                val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs.toLong().coerceAtLeast(1))
                while (true) {
                    val remaining = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime())
                    if (remaining <= 0) return null
                    socket.soTimeout = remaining.coerceIn(1, Int.MAX_VALUE.toLong()).toInt()
                    val packet = DatagramPacket(buffer, buffer.size)
                    try { socket.receive(packet) } catch (_: SocketTimeoutException) { return null }
                    if (packet.address == peer && packet.port in setOf(500, 4500))
                        return Datagram(packet.length, InetSocketAddress(peer, packet.port))
                }
            }
            override fun close() { socket.close() }
        }
    }
}

internal class PipeTun(val params: TunParameters, private val output: OutputFrames) : TunInterface {
    private val packets = LinkedBlockingQueue<ByteArray>(64)
    private val closed = AtomicBoolean(false)
    fun inject(packet: ByteArray) {
        if (closed.get() || packet.size > params.mtu || !ipv4Packet(packet, packet.size)) return
        // Bounded queue; allow TCP congestion/retransmission rather than unbounded memory.
        packets.offer(packet)
    }
    override fun readPacket(buffer: ByteArray): Int {
        while (!closed.get()) {
            val packet = packets.poll(100, TimeUnit.MILLISECONDS) ?: continue
            if (packet.size > buffer.size) continue
            packet.copyInto(buffer); return packet.size
        }
        return -1
    }
    override fun writePacket(buffer: ByteArray, offset: Int, length: Int) {
        if (closed.get()) throw IOException("Closed")
        if (offset < 0 || length !in 20..params.mtu || offset > buffer.size - length) return
        val packet = buffer.copyOfRange(offset, offset + length)
        if (ipv4Packet(packet, length)) output.frame(PACKET, packet)
    }
    override fun close() { closed.set(true); packets.clear() }
}

internal class PipeProvider(private val output: OutputFrames) : TunProvider {
    @Volatile var tun: PipeTun? = null
        private set
    override fun establish(params: TunParameters): TunInterface? {
        if (params.prefixLength != 32 || params.mtu !in 576..MAX_MTU || !params.blockIpv6 ||
            checkedIpv4(params.address) == null || params.dnsServers.isEmpty() || params.dnsServers.size > 8 ||
            params.dnsServers.any { checkedIpv4(it) == null }) return null
        return PipeTun(params, output).also { tun = it }
    }

    /** Parent isn't allowed to start its localhost proxy until actual authenticated PPP/IPsec. */
    fun ready(info: TunnelInfo, beforeReadyFrame: () -> Unit): Boolean {
        val device = tun ?: return false
        if (!info.udpEncapsulated || info.pppAuthDescription !in setOf("MSCHAP_V2", "CHAP_MD5", "PAP") ||
            info.assignedAddress != device.params.address || info.mtu != device.params.mtu ||
            info.dnsServers != device.params.dnsServers) return false
        val text = listOf(info.assignedAddress, info.mtu.toString(), *info.dnsServers.toTypedArray()).joinToString("\n")
        beforeReadyFrame()
        output.frame(READY, text.toByteArray(StandardCharsets.US_ASCII))
        return true
    }
}

internal fun runWorker(config: VpnConfig, factory: UdpSocketFactory, input: DataInputStream, output: OutputFrames): Boolean {
    val provider = PipeProvider(output)
    val failed = AtomicBoolean(false)
    val ready = AtomicBoolean(false)
    lateinit var tunnel: L2tpIpsecTunnel
    tunnel = L2tpIpsecTunnel(
        config, factory, provider,
        object : TunnelListener {
            override fun onConnected(info: TunnelInfo) {
                if (!provider.ready(info) { ready.set(true) }) { failed.set(true); tunnel.stop() }
            }
            override fun onFailed(kind: TunnelErrorKind, message: String, cause: Throwable?) {
                failed.set(true)
                // Only the enum, never exception details or credentials, crosses IPC.
                runCatching { output.frame(FAIL, kind.name.toByteArray(StandardCharsets.US_ASCII)) }
            }
        }
    )
    val reader = Thread({
        try {
            while (true) {
                val frame = readFrame(input)
                if (frame.type == STOP && frame.payload.isEmpty()) break
                if (frame.type != PACKET || !ready.get()) throw IOException("Unexpected frame")
                provider.tun?.inject(frame.payload)
            }
        } catch (_: Exception) { /* stdin closed or invalid: terminate */ }
        finally { tunnel.stop() }
    }, "mac-l2tp-pipe-reader").apply { isDaemon = true }
    reader.start()
    try { tunnel.run() }
    finally { provider.tun?.close() }
    return ready.get() && !failed.get()
}

fun main() {
    val input = DataInputStream(BufferedInputStream(System.`in`))
    val output = OutputFrames(DataOutputStream(BufferedOutputStream(System.out)))
    try {
        val host = readText(input, 253)
        val username = readText(input, 1024)
        val password = readText(input, 4096)
        val psk = readText(input, 4096)
        require(safeHost(host) && safeLiteral(username, 256) && safeLiteral(password, 1024) && safeLiteral(psk, 1024))
        val address = InetAddress.getAllByName(host).filterIsInstance<Inet4Address>().firstOrNull()
            ?: throw IOException("No IPv4 peer")
        require(checkedIpv4(address.hostAddress) != null)
        // Freeze initial peer resolution; the socket factory refuses every other address.
        val config = VpnConfig(address.hostAddress, psk, username, password, mtu = MAX_MTU, l2tpHostName = "avaroute")
        if (!runWorker(config, MacSockets(address), input, output)) kotlin.system.exitProcess(1)
    } catch (_: Throwable) {
        runCatching { output.frame(FAIL, "INTERNAL".toByteArray(StandardCharsets.US_ASCII)) }
        kotlin.system.exitProcess(1)
    }
}
