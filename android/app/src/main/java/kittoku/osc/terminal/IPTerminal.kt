package kittoku.osc.terminal

import android.os.ParcelFileDescriptor
import com.avatun.mobile.AppTrafficPolicy
import kittoku.osc.SharedBridge
import kotlinx.coroutines.CancellationException
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.InetAddress
import java.nio.ByteBuffer

internal class IPTerminal(private val bridge: SharedBridge) {
    @Volatile private var fd: ParcelFileDescriptor? = null
    private var input: FileInputStream? = null
    @Volatile private var output: FileOutputStream? = null
    private var closed = false

    @Synchronized internal fun initialize(): Boolean {
        if (closed || bridge.currentIPv4.all { it == 0.toByte() } || bridge.currentProposedDNS.all { it == 0.toByte() })
            return false
        val addr = InetAddress.getByAddress(bridge.currentIPv4)
        val dns = InetAddress.getByAddress(bridge.currentProposedDNS)
        if (addr.isAnyLocalAddress || addr.isLoopbackAddress || addr.isMulticastAddress || addr.isLinkLocalAddress ||
            dns.isAnyLocalAddress || dns.isLoopbackAddress || dns.isMulticastAddress || dns.isLinkLocalAddress) return false
        val device = AppTrafficPolicy.apply(bridge.service, bridge.builder)
            .setSession("avaTUN SSTP")
            .addAddress(addr, 32)
            .addRoute("0.0.0.0", 0)
            .addDnsServer(dns)
            .setMtu(minOf(bridge.PPP_MTU, bridge.currentMRU).coerceIn(68, 1500))
            .setBlocking(true)
            .establish() ?: return false
        fd = device
        input = FileInputStream(device.fileDescriptor)
        output = FileOutputStream(device.fileDescriptor)
        return true
    }

    internal fun writePacket(start: Int, size: Int, buffer: ByteBuffer) {
        if (size < 20 || buffer[start].toInt() ushr 4 and 0xF != 4) return
        val total = buffer.getShort(start + 2).toInt() and 0xFFFF
        if (total != size || size > bridge.currentMRU) return
        val tunnel = output ?: return
        tunnel.write(buffer.array(), buffer.arrayOffset() + start, size)
        bridge.traffic.downloaded(size)
    }

    internal fun readPacket(buffer: ByteBuffer) {
        buffer.clear()
        val read = input?.read(buffer.array(), 0, bridge.PPP_MTU) ?: -1
        if (read <= 0) throw CancellationException("SSTP interface closed")
        buffer.position(read)
        buffer.flip()
    }

    @Synchronized internal fun close() {
        closed = true
        output = null
        runCatching { fd?.close() }
        fd = null
    }
}
