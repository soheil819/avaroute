package com.avatun.mobile

import android.content.Context
import android.net.*
import java.io.DataInputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

private val loop = InetAddress.getByName("127.0.0.1")
private fun route(ip: String, prefix: Int, type: Int = RouteInfo.RTN_UNICAST) = RouteInfo(IpPrefix(InetAddress.getByName(ip), prefix), type)
private fun freePort() = ServerSocket(0, 1, loop).use { it.localPort }
private fun client(port: Int) = Socket().apply { soTimeout = 3000; connect(InetSocketAddress(loop,port), 2000) }
private fun socks(port: Int, host: String? = null): Pair<Int,Socket> {
    val c = client(port)
    val out = c.getOutputStream(); val input = DataInputStream(c.getInputStream())
    out.write(byteArrayOf(5,1,0)); out.flush(); check(input.readUnsignedByte() == 5 && input.readUnsignedByte() == 0)
    val addr = host?.toByteArray(Charsets.US_ASCII)
    val target = if (addr == null) byteArrayOf(1,93,1,2,3) else byteArrayOf(3,addr.size.toByte())+addr
    out.write(byteArrayOf(5,1,0)+target+byteArrayOf(1,-69)); out.flush()
    val reply = ByteArray(10); input.readFully(reply)
    return reply[1].toInt() to c
}
private fun http(port: Int): Pair<String,Socket> {
    val c=client(port); c.getOutputStream().write("CONNECT 93.1.2.3:443 HTTP/1.1\r\nHost: 93.1.2.3\r\n\r\n".toByteArray())
    val line=c.getInputStream().bufferedReader().readLine()
    return line to c
}
fun main() {
    // Scope and authentication are independent of device/network state, and
    // this fixture cannot bind any real non-loopback interface.
    fun ip(s:String)=InetAddress.getByName(s)
    val scope=checkNotNull(LanProxyScope.of("ap0",ip("192.168.43.1"),24))
    check(scope.accepts(ip("192.168.43.2")) && scope.accepts(ip("192.168.43.254")))
    for(peer in listOf("192.168.43.1","192.168.43.0","192.168.43.255","192.168.44.2","8.8.8.8","127.0.0.2","::1"))
        check(!scope.accepts(ip(peer)))
    check(LanProxyScope.of("ap0",ip("0.0.0.0"),24)==null)
    check(LanProxyScope.of("ap0",ip("10.2.3.4"),8)==null)
    check(LanProxyScope.of("ap0",ip("100.64.1.1"),24)==null)
    check(LanProxyScope.of("ap0",ip("2001:db8::1"),64)==null)
    check(LanProxyScope.of("ap0",ip("192.168.43.0"),24)==null)
    check(LanProxyScope.dedicatedApName("ap0")&&LanProxyScope.dedicatedApName("swlan0"))
    for(name in listOf("wlan0","wlan1","tun0","rmnet_data0","eth0","rndis0"))check(!LanProxyScope.dedicatedApName(name))
    val auth=LanProxyAuth.create()
    val other=LanProxyAuth.create()
    check(auth.password.length==32 && auth.password!=other.password && !auth.toString().contains(auth.password))
    check(auth.accepts("ava".toByteArray(),auth.password.toByteArray()))
    check(!auth.accepts("bad".toByteArray(),auth.password.toByteArray()))
    check(!auth.accepts("ava".toByteArray(),other.password.toByteArray()))
    // Actual RFC1929 framing, including exact auth success/failure bytes.
    fun handshake(candidate:String):Pair<Boolean,List<Byte>> {
        val user="ava".toByteArray();val password=candidate.toByteArray()
        val frame=byteArrayOf(1,user.size.toByte())+user+byteArrayOf(password.size.toByte())+password
        val response=java.io.ByteArrayOutputStream()
        val ok=auth.authenticateSocks(DataInputStream(java.io.ByteArrayInputStream(frame)),response)
        return ok to response.toByteArray().toList()
    }
    check(handshake(auth.password)==(true to listOf<Byte>(1,0)))
    check(handshake(other.password)==(false to listOf<Byte>(1,1)))
    val basic=java.util.Base64.getEncoder().encodeToString("ava:${auth.password}".toByteArray())
    val header="Proxy-Authorization: Basic $basic"
    check(auth.acceptsHttp(listOf(header)))
    check(!auth.acceptsHttp(listOf(header,header)))
    check(!auth.acceptsHttp(listOf("Authorization: Basic $basic")))
    check(!other.acceptsHttp(listOf(header))&&!auth.acceptsHttp(emptyList()))

    val upstream = ServerSocket(0,8,loop)
    val worker = thread(isDaemon=true) {
        while (!upstream.isClosed) {
            val connection=runCatching { upstream.accept() }.getOrNull() ?: return@thread
            thread(isDaemon=true) { connection.use { c -> runCatching { while(true) { val b=c.getInputStream().read(); if(b<0)break; c.getOutputStream().write(b); c.getOutputStream().flush() } } } }
        }
    }
    val context=Context(); val manager=context.manager; val p1=freePort(); var p2=freePort(); while (p2==p1) p2=freePort()
    LocalProxySettingsStore.save(context,LocalProxyPrefs(true,p1,p2))
    val routes=listOf(route("0.0.0.0",0)); val dns=listOf(InetAddress.getByName("10.8.0.1"))
    val own=Network(NetworkCapabilities(context.applicationInfo.uid,true),LinkProperties(routes,dns),upstream.localPort)
    val foreign=Network(NetworkCapabilities(99999,true),LinkProperties(routes,dns),upstream.localPort)
    val wifi=Network(NetworkCapabilities(context.applicationInfo.uid,false),LinkProperties(routes,dns),upstream.localPort)
    try {
        // Every native engine uses exactly the same VPN-bound path.
        for(engine in listOf("wireguard","ikev2","anyconnect","openvpn","sstp","l2tp","amneziawg","ssh","mmdssh")) {
            manager.activate(own); LocalProxyRuntime.syncEngine(context,engine)
            val (code,c)=socks(p1,"fixture.invalid"); c.use {
                check(code==0); it.getOutputStream().write(65); it.getOutputStream().flush(); check(it.getInputStream().read()==65)
            }
            val (response,h)=http(p2); h.use {check(response.contains("200 Connection Established"))}
        }
        check(own.resolved==9 && own.created==18 && own.connects==18)
        val (code,pending)=socks(p1); check(code==0)
        manager.activate(wifi)
        pending.use { check(runCatching { it.getInputStream().read()==-1 }.getOrDefault(true)) }
        // No network, a foreign VPN and a non-VPN default reject before any resolver/socket call.
        for(network in listOf(wifi,foreign,null)) {
            manager.activate(network)
            val (failure,c)=socks(p1,"fixture.invalid");c.close();check(failure==5)
            val (response,h)=http(p2);h.close();check(response.contains("502"))
        }
        check(wifi.created==0 && foreign.created==0 && wifi.resolved==0 && foreign.resolved==0)
        // On VPN return the same listeners resume, without a UI restart.
        manager.activate(own)
        val (recovered,c)=socks(p1);c.close();check(recovered==0)
        val before=own.created
        own.links=LinkProperties(routes+route("93.1.2.0",24,RouteInfo.RTN_THROW),dns)
        manager.registered?.onLinkPropertiesChanged(own,own.links)
        val (blocked,b)=socks(p1);b.close();check(blocked==5 && own.created==before)
        check(!LocalProxyVpnRoutes.routesTo(routes,loop))
        check(!LocalProxyVpnRoutes.routesTo(routes,InetAddress.getByName("::1")))
        check(!LocalProxyVpnRoutes.routesTo(routes,InetAddress.getByName("2001:db8::1")))
        check(LocalProxyVpnRoutes.routesTo(listOf(route("::",0)),InetAddress.getByName("2001:db8::1")))
        // DNS not covered by the actual VPN must fail, even though a remote host is routable.
        own.links=LinkProperties(listOf(route("93.1.2.0",24)),dns)
        manager.registered?.onLinkPropertiesChanged(own,own.links)
        val resolved=own.resolved
        val (dnsBlocked,d)=socks(p1,"fixture.invalid");d.close();check(dnsBlocked==5 && own.resolved==resolved)
        // Xray owns its own ports; Just DNS must not be used as a tunnel.
        for(engine in listOf("xray","dns")) {
            LocalProxyRuntime.syncEngine(context,engine)
            check(runCatching { client(p1).close() }.isFailure)
        }
        // The LAN switch remains opt-in; enabling it for Xray never binds a
        // new loopback listener or bypasses a missing app-owned VPN.
        check(!LocalProxySettingsStore.read(context).lan)
        LocalProxySettingsStore.save(context,LocalProxyPrefs(true,p1,p2,lan=true))
        manager.activate(foreign);LocalProxyRuntime.syncEngine(context,"xray")
        val lan=LocalProxyRuntime.lanStatus(context)
        check(lan.state=="waiting-vpn"&&lan.addresses.isEmpty()&&lan.password==null)
        check(runCatching { client(p1).close() }.isFailure)
        check(foreign.created==0&&foreign.resolved==0)
        LocalProxyRuntime.syncEngine(context,"dns")
        check(LocalProxyRuntime.lanStatus(context).state=="waiting-vpn")
        check(runCatching { client(p1).close() }.isFailure)
        println("Local + LAN proxy: source scopes, credentials, 9 native engines, verified routes/DNS, ownership, disconnect, Xray loopback/DNS isolation passed")
    } finally { LocalProxyRuntime.stop(); upstream.close(); worker.join(1000) }
}
