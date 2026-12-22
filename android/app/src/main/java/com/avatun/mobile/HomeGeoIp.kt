package com.avatun.mobile

import android.content.Context
import android.net.ConnectivityManager
import android.net.InetAddresses
import android.net.NetworkCapabilities
import android.net.RouteInfo
import android.os.Build
import java.net.Inet4Address
import java.net.InetAddress
import java.net.Proxy
import java.net.URL
import java.util.zip.GZIPInputStream
import javax.net.ssl.HttpsURLConnection

/** Geolocates a verified VPN exit, never the configured gateway or physical network. */
internal class HomeGeoIp(private val context: Context) {
    private val v4 by lazy { read("4", 10) }
    private val v6 by lazy { read("6", 34) }
    private fun read(family: String, stride: Int): ByteArray =
        context.assets.open("geoip/dbip-$family.binpack").use { asset ->
            GZIPInputStream(asset).use { it.readBytes().also { bytes -> require(bytes.size % stride == 0) } }
        }

    fun exitCountry(): String? {
        // On older Android releases exclusion (throw) routes may be hidden.
        if (Build.VERSION.SDK_INT < 33) return null
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return null
        val network = cm.activeNetwork ?: return null
        fun stillOwnVpn(): Boolean {
            val cap = cm.getNetworkCapabilities(network) ?: return false
            return cm.activeNetwork == network && cap.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
                cap.ownerUid == context.applicationInfo.uid
        }
        if (!stillOwnVpn()) return null
        val link = cm.getLinkProperties(network) ?: return null
        // Use a fixed HTTPS IPv4 address, with no external DNS query or proxy override.
        val routes = link.routes.filter { it.destination.address is Inet4Address }
        val destination = InetAddresses.parseNumericAddress("1.1.1.1")
        val alternateHalf = InetAddresses.parseNumericAddress("129.0.0.1")
        fun covered(ip: InetAddress): Boolean = routes.filter { it.matches(ip) }
            .maxByOrNull { it.destination.prefixLength }?.let {
                it.type == RouteInfo.RTN_UNICAST && it.destination.prefixLength <= 1
            } == true
        // Both IPv4 halves must be explicitly tunneled (allows OpenVPN def1).
        if (!covered(destination) || !covered(alternateHalf)) return null
        val request = network.openConnection(URL("https://1.1.1.1/cdn-cgi/trace"), Proxy.NO_PROXY) as? HttpsURLConnection ?: return null
        request.instanceFollowRedirects = false
        request.connectTimeout = 4000
        request.readTimeout = 4000
        request.useCaches = false
        request.setRequestProperty("Accept", "text/plain")
        request.setRequestProperty("Cache-Control", "no-store")
        try {
            if (!stillOwnVpn() || request.responseCode != 200) return null
            val body = request.inputStream.use { stream ->
                val out = java.io.ByteArrayOutputStream()
                val block = ByteArray(512)
                while (true) {
                    val count = stream.read(block)
                    if (count < 0) break
                    if (out.size() + count > 2048) return null
                    out.write(block, 0, count)
                }
                out.toString("US-ASCII")
            }
            if (!stillOwnVpn()) return null
            val address = parseExit(body) ?: return null
            // Never retain or return the raw IP to the UI.
            return find(address.address)
        } finally {
            request.disconnect()
        }
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
    private fun parseExit(body: String): InetAddress? {
        val candidate = traceIp(body) ?: return null
        return runCatching { InetAddresses.parseNumericAddress(candidate) }.getOrNull()?.takeUnless {
            it.isAnyLocalAddress || it.isLoopbackAddress || it.isLinkLocalAddress ||
                it.isSiteLocalAddress || it.isMulticastAddress
        }
    }

    private fun find(ip: ByteArray): String? {
        val data = when (ip.size) { 4 -> v4; 16 -> v6; else -> return null }
        val stride = ip.size * 2 + 2
        fun compare(offset: Int): Int {
            for (i in ip.indices) {
                val d = (ip[i].toInt() and 255) - (data[offset + i].toInt() and 255)
                if (d != 0) return d
            }
            return 0
        }
        var lo = 0
        var hi = data.size / stride - 1
        while (lo <= hi) {
            val mid = lo + (hi - lo) / 2
            val offset = mid * stride
            when {
                compare(offset) < 0 -> hi = mid - 1
                compare(offset + ip.size) > 0 -> lo = mid + 1
                else -> return String(data, offset + ip.size * 2, 2, Charsets.US_ASCII)
            }
        }
        return null
    }

    companion object {
        @JvmStatic internal fun traceIp(body: String): String? {
            if (body.length > 2048) return null
            return body.lineSequence().filter { it.startsWith("ip=") }.map { it.substring(3).trim() }
                .toList().singleOrNull()?.takeIf {
                    it.length in 3..45 && Regex("[0-9A-Fa-f:.]+").matches(it)
                }
        }
    }
}
