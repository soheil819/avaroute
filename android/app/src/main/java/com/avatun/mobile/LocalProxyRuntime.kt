package com.avatun.mobile

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.InetAddresses
import android.net.RouteInfo
import android.os.Build
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.nio.charset.StandardCharsets
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.ConcurrentHashMap

internal data class LocalProxyPrefs(val enabled: Boolean, val socks: Int, val http: Int)

internal object LocalProxySettingsStore {
    private const val FILE = "ava_local_proxy"
    private const val ENABLED = "enabled"
    private const val SOCKS = "socks"
    private const val HTTP = "http"

    fun save(context: Context, prefs: LocalProxyPrefs): Boolean =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit()
            .putBoolean(ENABLED, prefs.enabled).putInt(SOCKS, prefs.socks).putInt(HTTP, prefs.http).commit()

    fun read(context: Context): LocalProxyPrefs {
        val p = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        return LocalProxyPrefs(p.getBoolean(ENABLED, false), p.getInt(SOCKS, 10808), p.getInt(HTTP, 10809))
    }
}

/** Loopback SOCKS5 and HTTP CONNECT listener for non-Xray VPN engines. */
internal object LocalProxyRuntime {
    private const val MAX_HEADER = 32 * 1024
    private const val CONNECT_TIMEOUT_MS = 12_000
    private const val MAX_CLIENTS = 64
    private val lock = Any()
    private var running: Session? = null
    private var desiredEngine: String? = null
    private val nativeEngines = setOf("wireguard", "ikev2", "anyconnect", "openvpn", "sstp", "l2tp", "amneziawg", "ssh", "mmdssh")

    /** The only permissible egress is an explicitly bound, app-owned VPN network. */
    private data class Lease(val network: Network, val routes: List<RouteInfo>, val dns: List<InetAddress>) {
        fun routeTo(address: InetAddress): Boolean = LocalProxyVpnRoutes.routesTo(routes, address)
    }

    private class Session(
        val manager: ConnectivityManager,
        val owner: Int,
        val socks: ServerSocket,
        val http: ServerSocket,
        val pool: ExecutorService
    ) {
        val clients = Semaphore(MAX_CLIENTS)
        val sockets = ConcurrentHashMap.newKeySet<Socket>()
        var callback: ConnectivityManager.NetworkCallback? = null
        var lease: Lease? = null
        var epoch = 0L
        var lostNetwork: Network? = null

        fun snapshot(): Lease? {
            // Do not guess ownership on Android releases where it cannot be verified.
            if (Build.VERSION.SDK_INT < 30) return null
            return runCatching {
                val n = manager.activeNetwork ?: return null
                if (n == lostNetwork) return null
                val caps = manager.getNetworkCapabilities(n) ?: return null
                if (!caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) || caps.ownerUid != owner) return null
                val links = manager.getLinkProperties(n) ?: return null
                Lease(n, links.routes.toList(), links.dnsServers.toList())
            }.getOrNull()
        }

        fun closeClients() {
            epoch++
            sockets.toList().forEach { runCatching { it.close() } }
            sockets.clear()
        }
    }

    fun start(context: Context, socksPort: Int, httpPort: Int) {
        require(socksPort in 1024..65535 && httpPort in 1024..65535 && socksPort != httpPort)
        require(Build.VERSION.SDK_INT >= 30) { "VPN ownership cannot be verified on this Android version" }
        val manager = context.getSystemService(ConnectivityManager::class.java) ?: error("Connectivity unavailable")
        synchronized(lock) {
            val prefs = LocalProxySettingsStore.read(context)
            if (!prefs.enabled || prefs.socks != socksPort || prefs.http != httpPort) return
            if (running?.let { !it.socks.isClosed && !it.http.isClosed &&
                    it.socks.localPort == socksPort && it.http.localPort == httpPort } == true) return
            stopLocked()
            val loopback = InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1))
            val socks = ServerSocket().apply { reuseAddress = true; bind(InetSocketAddress(loopback, socksPort), MAX_CLIENTS) }
            val http = try {
                ServerSocket().apply { reuseAddress = true; bind(InetSocketAddress(loopback, httpPort), MAX_CLIENTS) }
            } catch (e: Exception) {
                runCatching { socks.close() }
                throw e
            }
            val pool = Executors.newCachedThreadPool { task -> Thread(task, "ava-local-proxy").apply { isDaemon = true } }
            val session = Session(manager, context.applicationInfo.uid, socks, http, pool)
            running = session
            try {
                // Observe the default network, but keep the listener armed through a VPN handoff.
                // A missing/unverified VPN always rejects new requests, never uses the underlay.
                watchVpn(session)
                refreshLocked(session)
                pool.execute { acceptLoop(session, socks, ::serveSocks) }
                pool.execute { acceptLoop(session, http, ::serveHttp) }
            } catch (e: Exception) {
                stopLocked()
                throw e
            }
        }
    }

    /** Entry point used by the native quick-connect state and settings bridge. */
    fun syncEngine(context: Context, engine: String?) = synchronized(lock) {
        desiredEngine = engine?.takeIf(nativeEngines::contains)
        syncPrefs(context)
    }

    fun syncPrefs(context: Context) = synchronized(lock) {
        val prefs = LocalProxySettingsStore.read(context)
        if (!prefs.enabled || desiredEngine == null) {
            stopLocked(); return@synchronized
        }
        runCatching { start(context, prefs.socks, prefs.http) }
        Unit
    }

    fun stop() = synchronized(lock) { stopLocked() }

    private fun stopLocked() {
        val session = running ?: return
        running = null
        runCatching { session.callback?.let(session.manager::unregisterNetworkCallback) }
        session.lease = null
        runCatching { session.socks.close() }; runCatching { session.http.close() }
        session.closeClients()
        session.pool.shutdownNow()
    }

    private fun refreshLocked(session: Session): Lease? {
        if (running !== session) return null
        val next = session.snapshot()
        if (next != session.lease) {
            // Close even pending connections when ownership, route, or DNS changes.
            // Socket binding makes an old socket stay on its original network until closed.
            if (session.lease != null) session.closeClients()
            session.lease = next
        }
        return next
    }

    private fun watchVpn(session: Session) {
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                synchronized(lock) {
                    if (session.lostNetwork == network) session.lostNetwork = null
                    refreshLocked(session)
                }
            }
            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                synchronized(lock) { refreshLocked(session) }
            }
            override fun onLinkPropertiesChanged(network: Network, properties: android.net.LinkProperties) {
                synchronized(lock) { refreshLocked(session) }
            }
            override fun onLost(network: Network) {
                synchronized(lock) {
                    if (running === session && session.lease?.network == network) {
                        session.lostNetwork = network
                        session.lease = null
                        session.closeClients()
                    }
                }
            }
        }
        session.callback = callback
        session.manager.registerDefaultNetworkCallback(callback)
    }

    private fun acceptLoop(session: Session, server: ServerSocket, handler: (Session, Socket) -> Unit) {
        while (!server.isClosed) {
            val socket = try { server.accept() } catch (_: Exception) { break }
            if (!session.clients.tryAcquire()) { runCatching { socket.close() }; continue }
            synchronized(lock) {
                if (running !== session) { session.clients.release(); runCatching { socket.close() }; return }
                session.sockets.add(socket)
            }
            runCatching {
                session.pool.execute {
                    try { socket.soTimeout = 30_000; handler(session, socket) }
                    catch (_: Exception) { runCatching { socket.close() } }
                    finally { session.sockets.remove(socket); session.clients.release(); runCatching { socket.close() } }
                }
            }.onFailure { session.sockets.remove(socket); session.clients.release(); runCatching { socket.close() } }
        }
    }

    private fun connect(session: Session, host: String, port: Int): Socket {
        require(port in 1..65535 && host.length in 1..253 && host.none { it.isWhitespace() || it.isISOControl() })
        val (lease, epoch) = synchronized(lock) {
            val active = refreshLocked(session) ?: error("No app-owned VPN")
            active to session.epoch
        }
        fun checkLease(address: InetAddress? = null) {
            val current = refreshLocked(session)
            check(running === session && current == lease && session.epoch == epoch) { "VPN changed" }
            check(address == null || lease.routeTo(address)) { "Destination not routed by VPN" }
        }
        val addresses = if (InetAddresses.isNumericAddress(host)) {
            arrayOf(InetAddresses.parseNumericAddress(host))
        } else {
            // Explicitly use the VPN's DNS resolver, never the default/system DNS.
            check(lease.dns.isNotEmpty() && lease.dns.all(lease::routeTo)) { "VPN DNS is unavailable or not routed" }
            lease.network.getAllByName(host)
        }
        val end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(CONNECT_TIMEOUT_MS.toLong())
        for (address in addresses.distinct().take(8).filter(lease::routeTo)) {
            val timeout = TimeUnit.NANOSECONDS.toMillis(end - System.nanoTime()).coerceAtMost(CONNECT_TIMEOUT_MS.toLong())
            if (timeout <= 0) break
            val socket = synchronized(lock) {
                checkLease(address)
                // This SocketFactory binds to the chosen VPN netId; it does not fall back to default.
                lease.network.socketFactory.createSocket().apply { soTimeout = 0; session.sockets.add(this) }
            }
            try {
                socket.connect(InetSocketAddress(address, port), timeout.toInt().coerceAtLeast(1))
                synchronized(lock) { checkLease(address); check(!socket.isClosed) }
                return socket
            } catch (e: Exception) {
                session.sockets.remove(socket)
                runCatching { socket.close() }
                synchronized(lock) { checkLease() }
            }
        }
        error("No reachable VPN-routed destination")
    }

    private fun serveSocks(session: Session, client: Socket) {
        val input = DataInputStream(BufferedInputStream(client.getInputStream()))
        val output = BufferedOutputStream(client.getOutputStream())
        if (input.readUnsignedByte() != 5) return
        val methods = input.readUnsignedByte()
        if (methods !in 1..32) return
        val offered = ByteArray(methods); input.readFully(offered)
        if (offered.none { it.toInt() == 0 }) { output.write(byteArrayOf(5, -1)); output.flush(); return }
        output.write(byteArrayOf(5, 0)); output.flush()
        if (input.readUnsignedByte() != 5) return
        val command = input.readUnsignedByte(); input.readUnsignedByte()
        val type = input.readUnsignedByte()
        val host = when (type) {
            1 -> InetAddress.getByAddress(ByteArray(4).also(input::readFully)).hostAddress
            3 -> ByteArray(input.readUnsignedByte()).also(input::readFully).toString(StandardCharsets.US_ASCII)
            4 -> InetAddress.getByAddress(ByteArray(16).also(input::readFully)).hostAddress
            else -> { socksReply(output, 8); return }
        }
        val port = input.readUnsignedShort()
        if (command != 1 || port == 0 || host.isBlank()) { socksReply(output, 7); return }
        val upstream = try { connect(session, host, port) } catch (_: Exception) { socksReply(output, 5); return }
        try { upstream.use {
            socksReply(output, 0)
            relay(session, client, input, output, upstream)
        } } finally { session.sockets.remove(upstream) }
    }

    private fun socksReply(output: BufferedOutputStream, code: Int) {
        output.write(byteArrayOf(5, code.toByte(), 0, 1, 0, 0, 0, 0, 0, 0)); output.flush()
    }

    private fun serveHttp(session: Session, client: Socket) {
        val input = BufferedInputStream(client.getInputStream())
        val output = BufferedOutputStream(client.getOutputStream())
        val headerBytes = readHeader(input) ?: return
        val header = String(headerBytes, StandardCharsets.ISO_8859_1)
        val lines = header.split("\r\n")
        val request = lines.firstOrNull()?.split(' ', limit = 3) ?: return httpError(output, 400, "Bad Request")
        if (request.size != 3) return httpError(output, 400, "Bad Request")
        val method = request[0].uppercase()
        val target = request[1]
        if (method == "CONNECT") {
            val authority = parseAuthority(target, 443) ?: return httpError(output, 400, "Bad Request")
            val upstream = try { connect(session, authority.first, authority.second) }
                catch (_: Exception) { return httpError(output, 502, "Bad Gateway") }
            try { upstream.use {
                output.write("HTTP/1.1 200 Connection Established\r\n\r\n".toByteArray(StandardCharsets.ISO_8859_1)); output.flush()
                relay(session, client, input, output, upstream)
            } } finally { session.sockets.remove(upstream) }
            return
        }
        val uri = runCatching { URI(target) }.getOrNull()
        val hostHeader = lines.drop(1).firstOrNull { it.substringBefore(':').equals("Host", true) }
            ?.substringAfter(':')?.trim()
        val host = uri?.host?.removePrefix("[")?.removeSuffix("]") ?: hostHeader?.let { parseAuthority(it, 80)?.first }
            ?: return httpError(output, 400, "Bad Request")
        val port = uri?.port?.takeIf { it > 0 } ?: hostHeader?.let { parseAuthority(it, 80)?.second } ?: 80
        if (port !in 1..65535 || (uri?.scheme != null && !uri.scheme.equals("http", true)))
            return httpError(output, 400, "Bad Request")
        val upstream = try { connect(session, host, port) }
            catch (_: Exception) { return httpError(output, 502, "Bad Gateway") }
        try { upstream.use {
            val out = BufferedOutputStream(upstream.getOutputStream())
            val path = if (uri?.isAbsolute == true) (uri.rawPath?.takeIf(String::isNotEmpty) ?: "/") +
                (uri.rawQuery?.let { "?$it" } ?: "") else target
            out.write("${request[0]} $path ${request[2]}\r\n".toByteArray(StandardCharsets.ISO_8859_1))
            val expect = lines.drop(1).any { it.substringBefore(':').equals("Expect", true) }
            for (line in lines.drop(1)) {
                if (line.isEmpty() || line.substringBefore(':').equals("Proxy-Connection", true) ||
                    line.substringBefore(':').equals("Proxy-Authorization", true) ||
                    line.substringBefore(':').equals("Connection", true) ||
                    line.substringBefore(':').equals("Expect", true)) continue
                out.write((line + "\r\n").toByteArray(StandardCharsets.ISO_8859_1))
            }
            out.write("Connection: close\r\n\r\n".toByteArray(StandardCharsets.ISO_8859_1)); out.flush()
            if (expect) { output.write("HTTP/1.1 100 Continue\r\n\r\n".toByteArray(StandardCharsets.ISO_8859_1)); output.flush() }
            val contentLength = lines.drop(1).firstOrNull { it.substringBefore(':').equals("Content-Length", true) }
                ?.substringAfter(':')?.trim()?.toLongOrNull()
            val chunked = lines.drop(1).any { it.substringBefore(':').equals("Transfer-Encoding", true) && it.contains("chunked", true) }
            when {
                chunked -> copyChunked(input, out)
                contentLength != null && contentLength > 0 -> copyExact(input, out, contentLength)
            }
            out.flush(); runCatching { upstream.shutdownOutput() }
            pipe(inputFrom(upstream), output)
        } } finally { session.sockets.remove(upstream) }
    }

    private fun relay(session: Session, client: Socket, clientIn: java.io.InputStream, clientOut: java.io.OutputStream, upstream: Socket) {
        client.soTimeout = 0
        upstream.soTimeout = 0
        val upToClient = session.pool.submit {
            runCatching { pipe(upstream.getInputStream(), clientOut) }
            runCatching { client.shutdownOutput() }
        }
        runCatching { pipe(clientIn, upstream.getOutputStream()); upstream.shutdownOutput() }
        try { upToClient.get(24, TimeUnit.HOURS) } catch (_: Exception) { upToClient.cancel(true) }
    }

    /** Interactive protocols (including TLS) cannot wait until EOF for a buffered flush. */
    private fun pipe(input: java.io.InputStream, output: java.io.OutputStream) {
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            if (count == 0) continue
            output.write(buffer, 0, count)
            output.flush()
        }
    }

    private fun readHeader(input: java.io.InputStream): ByteArray? {
        val out = ByteArrayOutputStream()
        var state = 0
        while (out.size() < MAX_HEADER) {
            val b = input.read()
            if (b < 0) return null
            out.write(b)
            state = when {
                state == 0 && b == 13 -> 1
                state == 1 && b == 10 -> 2
                state == 2 && b == 13 -> 3
                state == 3 && b == 10 -> return out.toByteArray()
                b == 13 -> 1
                else -> 0
            }
        }
        throw IllegalArgumentException("HTTP header too large")
    }

    private fun copyExact(input: java.io.InputStream, output: java.io.OutputStream, bytes: Long) {
        var remaining = bytes
        val buffer = ByteArray(16 * 1024)
        while (remaining > 0) {
            val count = input.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
            if (count < 0) throw IllegalArgumentException("Short request body")
            output.write(buffer, 0, count); remaining -= count
        }
    }

    private fun copyChunked(input: BufferedInputStream, output: java.io.OutputStream) {
        repeat(100_000) {
            val line = readCrlfLine(input, 4096) ?: throw IllegalArgumentException("Invalid chunk")
            output.write((line + "\r\n").toByteArray(StandardCharsets.ISO_8859_1))
            val length = line.substringBefore(';').trim().toLongOrNull(16) ?: throw IllegalArgumentException("Invalid chunk")
            if (length == 0L) {
                repeat(100) {
                    val trailer = readCrlfLine(input, 4096) ?: throw IllegalArgumentException("Invalid trailer")
                    output.write((trailer + "\r\n").toByteArray(StandardCharsets.ISO_8859_1))
                    if (trailer.isEmpty()) return
                }
                throw IllegalArgumentException("Too many trailers")
            }
            if (length > 64L * 1024 * 1024) throw IllegalArgumentException("Chunk too large")
            copyExact(input, output, length)
            val ending = ByteArray(2); DataInputStream(input).readFully(ending)
            if (ending[0] != 13.toByte() || ending[1] != 10.toByte()) throw IllegalArgumentException("Invalid chunk ending")
            output.write(ending)
        }
        throw IllegalArgumentException("Too many chunks")
    }

    private fun readCrlfLine(input: java.io.InputStream, limit: Int): String? {
        val out = ByteArrayOutputStream()
        var previous = -1
        while (out.size() < limit) {
            val value = input.read()
            if (value < 0) return null
            if (previous == 13 && value == 10) return out.toByteArray().toString(StandardCharsets.ISO_8859_1).dropLast(1)
            out.write(value); previous = value
        }
        return null
    }

    private fun inputFrom(socket: Socket) = BufferedInputStream(socket.getInputStream())

    private fun parseAuthority(value: String, defaultPort: Int): Pair<String, Int>? {
        val s = value.trim()
        if (s.startsWith("[")) {
            val end = s.indexOf(']'); if (end < 0) return null
            val host = s.substring(1, end)
            val port = if (s.length == end + 1) defaultPort else s.substring(end + 2).toIntOrNull() ?: return null
            return host to port
        }
        val colon = s.lastIndexOf(':')
        if (colon < 0) return s to defaultPort
        return s.substring(0, colon) to (s.substring(colon + 1).toIntOrNull() ?: return null)
    }

    private fun httpError(output: BufferedOutputStream, code: Int, phrase: String) {
        val body = "$code $phrase\n"
        output.write("HTTP/1.1 $code $phrase\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${body.toByteArray().size}\r\n\r\n$body".toByteArray(StandardCharsets.ISO_8859_1))
        output.flush()
    }
}

class AvaLocalProxyPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(AvaLocalProxyModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class AvaLocalProxyModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "AvaLocalProxy"

    @ReactMethod
    fun savePrefs(enabled: Boolean, socks: Int, http: Int, promise: Promise) {
        if (socks !in 1024..65535 || http !in 1024..65535 || socks == http) {
            promise.reject("E_LOCAL_PROXY_PORT", "Invalid local proxy ports."); return
        }
        val before = LocalProxySettingsStore.read(context)
        if (LocalProxySettingsStore.save(context, LocalProxyPrefs(enabled, socks, http))) {
            if (before != LocalProxyPrefs(enabled, socks, http)) LocalProxyRuntime.stop() // Retire old listeners and sockets before new preferences are applied.
            if (enabled) LocalProxyRuntime.syncPrefs(context)
            promise.resolve(true)
        }
        else promise.reject("E_LOCAL_PROXY_SAVE", "Could not save local proxy settings.")
    }

    @ReactMethod
    fun start(socks: Int, http: Int, promise: Promise) {
        try { LocalProxyRuntime.start(context, socks, http); promise.resolve(true) }
        catch (_: Exception) { promise.reject("E_LOCAL_PROXY_START", "Could not start the local proxy.") }
    }

    @ReactMethod
    fun stop(promise: Promise) {
        LocalProxyRuntime.stop(); promise.resolve(true)
    }
}
