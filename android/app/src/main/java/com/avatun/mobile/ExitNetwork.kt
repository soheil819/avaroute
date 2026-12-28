package com.avatun.mobile

import android.content.Context
import android.net.Network
import android.os.Build
import java.util.concurrent.FutureTask
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import java.net.Inet4Address
import java.net.Proxy
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

internal data class ExitMetadata(val point: ExitPoint?, val zone: String?)

internal object ExitNetwork {
    private val zones by lazy { java.util.TimeZone.getAvailableIDs().toSet() }
    private val requests = mutableMapOf<Network, FutureTask<ExitMetadata>>()

    // Only coalesce concurrent requests. Never reuse an earlier exit after a profile change.
    fun lookup(app: Context, network: Network): ExitMetadata {
        val task = synchronized(requests) {
            requests.getOrPut(network) { FutureTask { request(app, network) } }
        }
        try {
            task.run()
            return task.get()
        } finally {
            synchronized(requests) { if (task.isDone && requests[network] === task) requests.remove(network) }
        }
    }

    fun vpn(app: Context): Network? {
        if (Build.VERSION.SDK_INT < 30) return null
        val cm = app.getSystemService(ConnectivityManager::class.java) ?: return null
        val network = cm.activeNetwork ?: return null
        val caps = cm.getNetworkCapabilities(network) ?: return null
        if (!caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) || caps.ownerUid != app.applicationInfo.uid) return null
        val routes = cm.getLinkProperties(network)?.routes ?: return null
        val halves = routes.filter { it.destination.address is Inet4Address &&
            (Build.VERSION.SDK_INT < 33 || it.type == android.net.RouteInfo.RTN_UNICAST) }
        return network.takeIf { halves.any { it.isDefaultRoute } ||
            halves.count { it.destination.prefixLength == 1 } >= 2 }
    }

    private fun request(app: Context, network: Network): ExitMetadata {
        check(network == vpn(app))
        val request = network.openConnection(URL("https://get.geojs.io/v1/ip/geo.json"), Proxy.NO_PROXY) as HttpsURLConnection
        try {
            request.connectTimeout = 5000
            request.readTimeout = 5000
            request.instanceFollowRedirects = false
            request.useCaches = false
            request.setRequestProperty("Cache-Control", "no-store")
            check(request.responseCode == 200)
            val text = request.inputStream.bufferedReader().use { reader ->
                val buffer = CharArray(8193)
                var n = 0
                while (n < buffer.size) {
                    val count = reader.read(buffer, n, buffer.size - n)
                    if (count < 0) break
                    n += count
                }
                check(n < buffer.size)
                String(buffer, 0, n)
            }
            val json = JSONObject(text)
            val point = runCatching { ExitPoint(json.getDouble("latitude"), json.getDouble("longitude")) }.getOrNull()
            val zone = json.optString("timezone").takeIf { it in zones }
            check(network == vpn(app))
            return ExitMetadata(point, zone)
        } finally { request.disconnect() }
    }
}
