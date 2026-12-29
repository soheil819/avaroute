package com.avatun.mobile

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.TetheringManager
import android.net.TetheringInterface
import android.os.Build
import java.io.Closeable
import java.net.NetworkInterface
import java.util.concurrent.Executor

/** Wi-Fi station from a real connectivity Network, hotspot from public API
 * where available. On older OEMs only explicit AP interface names are accepted.
 * An arbitrary private interface (including VPN, cellular, USB) is not Wi-Fi. */
internal class LanProxyDiscovery(context: Context) : Closeable {
    private val manager=context.getSystemService(ConnectivityManager::class.java)
    @Volatile private var tethered:Set<String> = emptySet()
    private val api:Closeable?=if(Build.VERSION.SDK_INT>=36)
        runCatching { Api36.watch(context) { tethered=it } }.getOrNull() else null
    fun scopes(): Set<LanProxyScope> {
        val wifi = runCatching {
            manager?.allNetworks.orEmpty().mapNotNull { n ->
                val caps=manager?.getNetworkCapabilities(n) ?: return@mapNotNull null
                if(!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
                    return@mapNotNull null
                manager?.getLinkProperties(n)?.interfaceName
            }.toSet()
        }.getOrDefault(emptySet())
        return runCatching {
            val names=tethered
            NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().filter {
                it.isUp && !it.isLoopback &&
                    (it.name in wifi || it.name in names || api==null && LanProxyScope.dedicatedApName(it.name))
            }.flatMap { iface ->
                iface.interfaceAddresses.mapNotNull { LanProxyScope.of(iface.name,it.address,it.networkPrefixLength.toInt()) }
            }.groupBy { it.address.hostAddress }.values.mapNotNull { candidates ->
                candidates.maxByOrNull { it.prefixLength }
            }.take(8).toSet()
        }.getOrDefault(emptySet())
    }
    override fun close() { runCatching { api?.close() }; tethered=emptySet() }

    // Only loaded/called on API 36; no reflection into private tether APIs.
    private object Api36 {
        fun watch(context:Context, update:(Set<String>)->Unit):Closeable {
            val manager=requireNotNull(context.getSystemService(TetheringManager::class.java))
            val callback=object:TetheringManager.TetheringEventCallback {
                override fun onTetheredInterfacesChanged(interfaces:Set<TetheringInterface>) {
                    update(interfaces.filter { it.type==TetheringManager.TETHERING_WIFI }.map { it.getInterface() }.toSet())
                }
            }
            manager.registerTetheringEventCallback(Executor { it.run() },callback)
            return Closeable { manager.unregisterTetheringEventCallback(callback) }
        }
    }
}
