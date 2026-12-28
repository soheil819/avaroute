package com.avatun.mobile

import android.net.RouteInfo
import android.os.Build
import java.net.InetAddress

/** Never allow a SOCKS/HTTP destination to fall through a VPN's split/excluded routes. */
internal object LocalProxyVpnRoutes {
    fun routesTo(routes: List<RouteInfo>, address: InetAddress): Boolean {
        if (address.isAnyLocalAddress || address.isLoopbackAddress || address.isLinkLocalAddress || address.isMulticastAddress) return false
        val candidates = routes.filter { it.destination.contains(address) }
        val prefix = candidates.maxOfOrNull { it.destination.prefixLength } ?: return false
        val best = candidates.filter { it.destination.prefixLength == prefix }
        // Android 13 added excluded (RTN_THROW) routes and public route types.
        // A more specific non-unicast route must override a default route.
        return Build.VERSION.SDK_INT < 33 || best.all { it.type == RouteInfo.RTN_UNICAST }
    }
}
