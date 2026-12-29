package com.avatun.mobile

import android.net.Network
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import com.arcansecurity.vpn.l2tpipsec.core.tunnel.*
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.SocketTimeoutException
import java.util.concurrent.atomic.AtomicBoolean

/** Pin the control/data sockets to the selected non-VPN network, with protection checked before
 * traffic is allowed out. The destination is the single resolved peer; there's no relay. */
internal class L2tpProtectedSockets(
    private val service: VpnService,
    private val network: Network,
    private val peer: Inet4Address,
) : UdpSocketFactory {
    private var closed = false
    private val sockets = mutableSetOf<DatagramSocket>()

    private fun socket(): DatagramSocket = DatagramSocket(null).also { s ->
        try {
            check(service.protect(s))
            network.bindSocket(s)
            s.bind(InetSocketAddress(0))
        } catch (_: Exception) {
            s.close()
            throw IOException("VPN socket protection/binding failed.")
        }
    }

    @Synchronized override fun open(): UdpSocketChannel {
        if (closed) throw IOException("L2TP cancelled.")
        val address = socket().use { probe ->
            probe.connect(InetSocketAddress(peer, 500))
            probe.localAddress as? Inet4Address
                ?: throw IOException("No IPv4 route to L2TP peer.")
        }
        check(!address.isAnyLocalAddress && !address.isLoopbackAddress)
        val s = socket()
        sockets.add(s)
        return object : UdpSocketChannel {
            override val localAddress: InetAddress = address
            override val localPort: Int get() = s.localPort
            override fun send(data: ByteArray, offset: Int, length: Int, destination: InetSocketAddress) {
                if (destination.address != peer || destination.port !in setOf(500, 4500))
                    throw IOException("Foreign IPsec peer.")
                s.send(DatagramPacket(data, offset, length, destination))
            }
            override fun receive(buffer: ByteArray, timeoutMs: Int): Datagram? {
                s.soTimeout = timeoutMs.coerceAtLeast(1)
                val packet = DatagramPacket(buffer, buffer.size)
                return try {
                    s.receive(packet)
                    Datagram(packet.length, InetSocketAddress(packet.address, packet.port))
                } catch (_: SocketTimeoutException) { null }
            }
            override fun close() { s.close(); synchronized(this@L2tpProtectedSockets) { sockets.remove(s) } }
        }
    }

    @Synchronized fun closeAll() {
        closed = true
        sockets.forEach { it.close() }
        sockets.clear()
    }
}

/** App-owned VpnService adapter. Fail rather than silently accepting missing DNS, IPv6 leakage,
 * failed app-routing policies, or revoked consent. */
internal class L2tpAndroidTun(
    private val service: VpnService,
    private val network: Network,
    private val allowed: () -> Boolean,
) : TunProvider {
    @Volatile private var active: TunInterface? = null

    @Synchronized override fun establish(params: TunParameters): TunInterface? {
        check(allowed())
        val address = ipv4(params.address) ?: throw IOException("Invalid negotiated IPv4 address.")
        val dns = params.dnsServers.map { ipv4(it) ?: throw IOException("Invalid negotiated DNS address.") }.distinct()
        check(dns.isNotEmpty())
        val builder = service.Builder().setSession("AvaRoute · L2TP/IPsec")
            .setMtu(params.mtu)
            .addAddress(address, params.prefixLength)
            .addRoute("0.0.0.0", 0)
            // No IPv6 address, route, DNS server, or allowFamily(AF_INET6): Android blocks
            // this unconfigured family instead of bypassing the tunnel.
            .setBlocking(true)
            .setUnderlyingNetworks(arrayOf(network))
        dns.forEach(builder::addDnsServer)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) builder.setMetered(true)
        AppTrafficPolicy.apply(service, builder)
        val descriptor = builder.establish() ?: return null
        val tun = DescriptorTun(descriptor)
        active = tun
        if (!allowed()) { tun.close(); active = null; return null }
        return tun
    }

    @Synchronized fun close() { active?.close(); active = null }

    private fun ipv4(text: String): Inet4Address? {
        val parts = text.split('.')
        if (parts.size != 4) return null
        val bytes = parts.map { it.toIntOrNull()?.takeIf { n -> n in 0..255 }?.toByte() ?: return null }.toByteArray()
        val addr = InetAddress.getByAddress(bytes) as Inet4Address
        return addr.takeUnless { it.isAnyLocalAddress || it.isMulticastAddress || it.isLoopbackAddress }
    }

    private class DescriptorTun(private val descriptor: ParcelFileDescriptor) : TunInterface {
        private val closed = AtomicBoolean(false)
        override fun readPacket(buffer: ByteArray): Int {
            // Operate on the fd directly: FileInputStream/FileOutputStream wrap
            // errno as an opaque IOException, losing the distinction between
            // transient packet-buffer pressure and a dead interface.
            while (!closed.get()) {
                try { return Os.read(descriptor.fileDescriptor, buffer, 0, buffer.size) }
                catch (e: ErrnoException) {
                    if (closed.get()) return -1
                    if (e.errno == OsConstants.EINTR || e.errno == OsConstants.EAGAIN) {
                        Thread.sleep(10) // avoid spinning if the device is temporarily nonblocking
                        continue
                    }
                    throw IOException("TUN read unavailable", e)
                }
            }
            return -1
        }
        override fun writePacket(buffer: ByteArray, offset: Int, length: Int) {
            acceptPacket(buffer, offset, length)
        }
        override fun acceptPacket(buffer: ByteArray, offset: Int, length: Int): Boolean {
            if (closed.get()) throw IOException("TUN closed.")
            repeat(2) {
                try {
                    // TUN writes are complete packets. Never retry a partial write
                    // as a separate fragment or claim bytes the kernel did not accept.
                    return Os.write(descriptor.fileDescriptor, buffer, offset, length) == length
                } catch (e: ErrnoException) {
                    if (closed.get()) throw IOException("TUN closed.")
                    when (e.errno) {
                        OsConstants.EINTR -> Unit // retry once
                        OsConstants.EAGAIN, OsConstants.ENOBUFS, OsConstants.EMSGSIZE, OsConstants.EINVAL -> return false
                        else -> throw IOException("TUN write unavailable", e)
                    }
                }
            }
            return false
        }
        override fun close() {
            if (!closed.compareAndSet(false, true)) return
            // The one shared descriptor owns the read/write fd.
            runCatching { descriptor.close() }
        }
    }
}
