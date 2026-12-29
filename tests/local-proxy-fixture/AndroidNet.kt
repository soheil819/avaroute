package android.net

import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketAddress
import javax.net.SocketFactory

class IpPrefix(private val raw: InetAddress, val prefixLength: Int) {
    fun contains(address: InetAddress): Boolean {
        val a = raw.address; val b = address.address
        if (a.size != b.size) return false
        for (i in 0 until prefixLength) {
            val bit = 1 shl (7-i%8)
            if ((a[i/8].toInt() and bit) != (b[i/8].toInt() and bit)) return false
        }
        return true
    }
}
class RouteInfo(val destination: IpPrefix, val type: Int = RTN_UNICAST) {
    companion object { const val RTN_UNICAST = 1; const val RTN_THROW = 9 }
}
class LinkProperties(val routes: List<RouteInfo>, val dnsServers: List<InetAddress>, val interfaceName:String?=null)
class NetworkCapabilities(val ownerUid: Int, val vpn: Boolean) {
    companion object { const val TRANSPORT_VPN = 4; const val TRANSPORT_WIFI=1 }
    fun hasTransport(type: Int) = vpn && type == TRANSPORT_VPN
}
class Network(val caps: NetworkCapabilities, var links: LinkProperties, val fixturePort: Int) {
    var created = 0
    var resolved = 0
    var connects = 0
    val socketFactory = object : SocketFactory() {
        override fun createSocket(): Socket {
            created++
            // The fixture stands in for a VPN-bound Android SocketFactory. No internet traffic.
            return object : Socket() {
                override fun connect(endpoint: SocketAddress?, timeout: Int) {
                    check(endpoint is InetSocketAddress && !endpoint.address.isLoopbackAddress)
                    connects++
                    super.connect(InetSocketAddress(InetAddress.getLoopbackAddress(), fixturePort), timeout)
                }
            }
        }
        override fun createSocket(h: String, p: Int): Socket = error("Unresolved host reached socket")
        override fun createSocket(h: String, p: Int, a: InetAddress, q: Int): Socket = error("Unexpected socket")
        override fun createSocket(a: InetAddress, p: Int): Socket = error("Unexpected socket")
        override fun createSocket(a: InetAddress, p: Int, b: InetAddress, q: Int): Socket = error("Unexpected socket")
    }
    fun getAllByName(host: String): Array<InetAddress> { resolved++; check(host == "fixture.invalid"); return arrayOf(InetAddress.getByAddress(byteArrayOf(93, 1, 2, 3))) }
}
object InetAddresses {
    fun isNumericAddress(host: String) = host.matches(Regex("[0-9.]+|[0-9a-fA-F:]+"))
    fun parseNumericAddress(host: String): InetAddress = InetAddress.getByName(host)
}
class ConnectivityManager {
    var activeNetwork: Network? = null
    val allNetworks: Array<Network> get() = listOfNotNull(activeNetwork).toTypedArray()
    var registered: NetworkCallback? = null
    fun getNetworkCapabilities(n: Network): NetworkCapabilities? = n.caps
    fun getLinkProperties(n: Network): LinkProperties? = n.links
    fun registerDefaultNetworkCallback(callback: NetworkCallback) { check(registered == null); registered = callback }
    fun unregisterNetworkCallback(callback: NetworkCallback) { check(registered === callback); registered = null }
    fun activate(n: Network?) {
        val previous = activeNetwork
        activeNetwork = n
        if (previous != null && previous != n) registered?.onLost(previous)
        if (n != null) { registered?.onAvailable(n); registered?.onCapabilitiesChanged(n,n.caps); registered?.onLinkPropertiesChanged(n,n.links) }
    }
    open class NetworkCallback {
        open fun onAvailable(network: Network) {}
        open fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {}
        open fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) {}
        open fun onLost(network: Network) {}
    }
}

class TetheringInterface(val type:Int,private val name:String) { fun getInterface()=name }
class TetheringManager {
    companion object { const val TETHERING_WIFI=0 }
    interface TetheringEventCallback { fun onTetheredInterfacesChanged(interfaces:Set<TetheringInterface>) {} }
    fun registerTetheringEventCallback(executor:java.util.concurrent.Executor,callback:TetheringEventCallback) {}
    fun unregisterTetheringEventCallback(callback:TetheringEventCallback) {}
}
