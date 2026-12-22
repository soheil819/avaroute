package com.avatun.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.text.BidiFormatter
import android.text.TextDirectionHeuristics
import android.util.Base64
import org.infradead.libopenconnect.LibOpenConnect
import java.io.File
import java.security.KeyStore
import java.text.NumberFormat
import java.util.Locale
import java.util.concurrent.Executors

class AnyConnectVpnService : VpnService() {
    internal companion object {
        const val START = "com.avatun.mobile.START_ANYCONNECT"
        private const val NOTIFICATION_ID = 28175
        private const val RECONNECT_TIMEOUT_SECONDS = 45
        private const val TRAFFIC_INTERVAL_MS = 2_000L
        private const val TRAFFIC_STALE_MS = 6_000L
        private const val ERRNO_INVALID_SESSION = -1 // OpenConnect returns -EPERM on rejected cookies or unsafe address changes.
        private const val ERRNO_TERMINATED = -32 // -EPIPE: the remote explicitly closed the session.
        // Access to these references (and start/stop completions) is main-thread confined.
        private var queued: OcRequest? = null
        private var owner: AnyConnectVpnService? = null
        var state = "disconnected"
            private set
        internal fun liveRates() = owner?.homeRates?.takeIf { state == "connected" && SystemClock.elapsedRealtime() - it.at <= TRAFFIC_STALE_MS }
        fun busy() = queued != null || owner != null
        fun enqueue(req: OcRequest): Boolean {
            if (busy()) return false
            queued = req
            state = "connecting"
            return true
        }
        fun expire(req: OcRequest) {
            if (queued !== req) return
            queued = null
            state = "failed"
            req.reject("E_OC_START")
        }
        fun cancel(done: () -> Unit) {
            queued?.reject("E_OC_CANCELLED")
            queued = null
            val running = owner
            if (running == null) { state = "disconnected"; done() }
            else running.requestStop(done)
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val guard = Any()
    @Volatile private var cancelled = false
    @Volatile private var timedOut = false
    private var client: LibOpenConnect? = null
    // Changes under guard; the native engine calls us on its serial worker.
    private class ReconnectAttempt(val deadlineMs: Long, val timeoutCode: String)
    private var reconnectAttempt: ReconnectAttempt? = null
    private var reconnectFailure: String? = null
    private val disconnects = mutableListOf<() -> Unit>()
    private var startResult: OcRequest? = null
    private val deadline = Runnable { if (startResult != null) { timedOut = true; requestStop() } }
    internal data class HomeRates(val up:Double,val down:Double,val at:Long,val session:String,val upBytes:Long,val downBytes:Long)
    private var homeRates:HomeRates? = null // main thread only
    private val historySession = java.util.UUID.randomUUID().toString()
    private var historyStarted = false
    private var trafficSinceMs = 0L // main thread only
    private var lastTrafficText: String? = null
    private var trafficBaseline: OcTrafficSample? = null
    private val trafficTicker = object : Runnable {
        override fun run() {
            if (owner !== this@AnyConnectVpnService || state != "connected" || cancelled) return
            val now = SystemClock.elapsedRealtime()
            if (now - (trafficBaseline?.atMs ?: trafficSinceMs) >= TRAFFIC_STALE_MS) {
                trafficBaseline = null
                homeRates = null
                publishTraffic(AvaAppLanguage.read(this@AnyConnectVpnService).unavailable)
            }
            // requestStats writes to OpenConnect's asynchronous command pipe.
            // Keep the native instance alive until the request has been written.
            synchronized(guard) {
                if (!cancelled && reconnectAttempt == null) {
                    try {
                        client?.requestStats()
                    } catch (_: LinkageError) {
                        publishTraffic(AvaAppLanguage.read(this@AnyConnectVpnService).unavailable)
                        return
                    }
                }
            }
            main.postDelayed(this, TRAFFIC_INTERVAL_MS)
        }
    }

    private fun stopTraffic() {
        main.removeCallbacks(trafficTicker)
        trafficBaseline = null
        homeRates = null
        lastTrafficText = null
    }

    private fun publishTraffic(text: String) {
        if (lastTrafficText == text) return
        lastTrafficText = text
        runCatching { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification("connected", text)) }
    }

    private fun acceptTraffic(oc: LibOpenConnect, sample: OcTrafficSample) {
        if (owner !== this || state != "connected" || cancelled || sample.atMs < trafficSinceMs) return
        if (!synchronized(guard) { client === oc && reconnectAttempt == null }) return
        if (sample.up < 0 || sample.down < 0) {
            trafficBaseline = null
            homeRates = null
            publishTraffic(AvaAppLanguage.read(this@AnyConnectVpnService).unavailable)
            return
        }
        AvaTrafficHistory.observe(this,"anyconnect",historySession,sample.up,sample.down,sample.atMs)
        val rate = trafficBaseline?.let(sample::rateSince)
        trafficBaseline = sample
        homeRates = rate?.let { HomeRates(it.up,it.down,sample.atMs,trafficSinceMs.toString(),sample.up,sample.down) }
        val strings = AvaAppLanguage.read(this)
        publishTraffic(if (rate == null) strings.measuring
            else "↓ ${strings.download} ${formatRate(rate.down, strings.rtl)}  ·  ↑ ${strings.upload} ${formatRate(rate.up, strings.rtl)}")
    }

    private fun formatRate(value: Double, rtl: Boolean): String {
        val units = arrayOf("B/s", "KB/s", "MB/s", "GB/s")
        var cursor = value
        var unit = 0
        while (cursor >= 1000.0 && unit < units.lastIndex) {
            cursor /= 1000.0
            unit++
        }
        val number = NumberFormat.getNumberInstance(Locale.US).apply {
            isGroupingUsed = false
            maximumFractionDigits = if (unit == 0) 0 else 1
        }.format(cursor)
        return BidiFormatter.getInstance(rtl).unicodeWrap("$number ${units[unit]}", TextDirectionHeuristics.LTR)
    }


    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action != START || owner != null) {
            if (owner == null) stopSelf(startId)
            return START_NOT_STICKY
        }
        val req = queued
        queued = null
        try {
            startForeground(NOTIFICATION_ID, notification("connecting"))
        } catch (_: Exception) {
            state = "failed"
            req?.reject("E_OC_START")
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (req == null) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        cancelled = false
        timedOut = false
        owner = this
        startResult = req
        main.postDelayed(deadline, 30_000)
        worker.execute { runTunnel(req, startId) }
        return START_NOT_STICKY
    }

    private fun requestStop(done: (() -> Unit)? = null) {
        if (done != null) disconnects.add(done)
        cancelled = true
        AvaTrafficHistory.finish(this,"anyconnect")
        stopTraffic()
        synchronized(guard) {
            reconnectAttempt?.let { main.removeCallbacksAndMessages(it) }
            reconnectAttempt = null
            client?.cancel()
        }
    }

    override fun onRevoke() { main.post { requestStop() } }

    override fun onDestroy() {
        main.removeCallbacks(deadline)
        requestStop()
        worker.shutdown()
        super.onDestroy()
    }

    private fun showState(next: String) {
        state = next
        stopTraffic()
        if (next == "connected") {
            trafficSinceMs = SystemClock.elapsedRealtime()
            if(!historyStarted){
                AvaTrafficHistory.observe(this,"anyconnect",historySession,0,0)
                historyStarted=true
            }
            publishTraffic(AvaAppLanguage.read(this).measuring)
            main.post(trafficTicker)
        } else {
            runCatching { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(next)) }
        }
    }

    private fun notification(phase: String, traffic: String? = null): Notification {
        val mgr = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) mgr.createNotificationChannel(
            NotificationChannel("ava_anyconnect", "avaTUN AnyConnect", NotificationManager.IMPORTANCE_LOW)
        )
        val intent = PendingIntent.getActivity(this, NOTIFICATION_ID, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "ava_anyconnect")
            else @Suppress("DEPRECATION") Notification.Builder(this)
        val strings = AvaAppLanguage.read(this)
        val description = when (phase) {
            "connecting" -> strings.connecting
            "reconnecting" -> strings.reconnecting
            else -> traffic ?: strings.measuring
        }
        return n.setContentTitle("AvaRoute · Cisco AnyConnect").setContentText(description)
            .setStyle(Notification.BigTextStyle().bigText(description))
            .setSmallIcon(R.drawable.ic_notice_anyconnect).setContentIntent(intent)
            .setOnlyAlertOnce(true).setShowWhen(false).setOngoing(true).build()
    }

    /** Reconnection is only allowed for a running, server-authenticated tunnel, using its current native cookie. */
    private fun beginReconnect(oc: LibOpenConnect, expiresAtEpochMs: Long?): Boolean = synchronized(guard) {
        if (cancelled || reconnectFailure != null || client !== oc) return@synchronized false
        val now = SystemClock.elapsedRealtime()
        reconnectAttempt?.let { attempt ->
            if (now < attempt.deadlineMs) return@synchronized true
            reconnectFailure = attempt.timeoutCode
            oc.cancel()
            return@synchronized false
        }
        val remainingSession = expiresAtEpochMs?.minus(System.currentTimeMillis())
        if (remainingSession != null && remainingSession <= 0L) {
            reconnectFailure = "E_OC_EXPIRED"
            oc.cancel()
            return@synchronized false
        }
        val maxWaitMs = RECONNECT_TIMEOUT_SECONDS * 1000L
        val waitMs = minOf(remainingSession ?: maxWaitMs, maxWaitMs)
        val attempt = ReconnectAttempt(now + waitMs,
            if (remainingSession != null && remainingSession <= maxWaitMs) "E_OC_EXPIRED" else "E_OC_RECONNECT_TIMEOUT")
        reconnectAttempt = attempt
        main.post {
            synchronized(guard) {
                if (owner === this && reconnectAttempt === attempt && !cancelled && reconnectFailure == null) showState("reconnecting")
            }
        }
        // OpenConnect's budget counts sleep intervals; this watchdog also caps each socket/TLS handshake.
        main.postAtTime({
            synchronized(guard) {
                if (client === oc && reconnectAttempt === attempt && !cancelled && reconnectFailure == null) {
                    reconnectFailure = attempt.timeoutCode
                    oc.cancel()
                }
            }
        }, attempt, SystemClock.uptimeMillis() + waitMs)
        true
    }

    private fun finishReconnect(oc: LibOpenConnect, expected: OcNetwork, restored: OcNetwork?): Boolean = synchronized(guard) {
        if (cancelled || client !== oc || reconnectFailure != null) return@synchronized false
        val attempt = reconnectAttempt ?: return@synchronized false
        if (SystemClock.elapsedRealtime() >= attempt.deadlineMs) {
            reconnectFailure = attempt.timeoutCode
            return@synchronized false
        }
        if (restored == null || !expected.hasSameRouting(restored)) {
            reconnectFailure = "E_OC_ROUTES"
            return@synchronized false
        }
        main.removeCallbacksAndMessages(attempt)
        reconnectAttempt = null
        main.post {
            synchronized(guard) {
                // A second transport drop may happen before this callback reaches the UI.
                if (owner === this && client === oc && reconnectAttempt == null && !cancelled && reconnectFailure == null) showState("connected")
            }
        }
        true
    }

    private fun failReconnect(oc: LibOpenConnect, error: String) = synchronized(guard) {
        if (client === oc && !cancelled && reconnectFailure == null) {
            reconnectFailure = error
            oc.cancel()
        }
    }

    private fun runTunnel(req: OcRequest, startId: Int) {
        var ca: File? = null
        var tun: ParcelFileDescriptor? = null
        var error: String? = null
        var session: LibOpenConnect? = null
        var usernameSubmitted = false
        var passwordSubmitted = false
        var challenge = false
        var tlsRejected = false
        var protectFailed = false
        var negotiated: OcNetwork? = null
        var expiresAtEpochMs: Long? = null
        try {
            if (cancelled) throw OcFailure("E_OC_CANCELLED")
            ca = systemCas()
            val oc = object : LibOpenConnect("AnyConnect avaTUN") {
                override fun onStatsUpdate(stats: VPNStats?) {
                    if (stats == null) return
                    val sample = OcTrafficSample(SystemClock.elapsedRealtime(), stats.txBytes, stats.rxBytes)
                    main.post { acceptTraffic(this, sample) }
                }
                override fun onProgress(level: Int, msg: String?) {
                    // In pinned OpenConnect v9.21, 401 already returns -EPERM. Treat a 403
                    // CONNECT as terminal too, without retaining or logging any engine output.
                    if (negotiated != null && msg?.startsWith("Got inappropriate HTTP CONNECT response: HTTP/1.1 403 ") == true) {
                        failReconnect(this, "E_OC_SESSION")
                    }
                }
                override fun onValidatePeerCert(message: String?): Int {
                    tlsRejected = true
                    if (negotiated != null) failReconnect(this, "E_OC_TLS")
                    return -1
                }
                override fun onProtectSocket(fd: Int): Boolean {
                    if (cancelled || negotiated != null && !beginReconnect(this, expiresAtEpochMs)) return false
                    val ok = runCatching { protect(fd) }.getOrDefault(false) && !cancelled
                    if (!ok) protectFailed = true
                    return ok
                }
                override fun onReconnected() {
                    val plan = negotiated
                    val restored = runCatching { ipInfo?.let(::ocIpv4Network) }.getOrNull()
                    if (plan == null || !finishReconnect(this, plan, restored)) {
                        // Native callbacks are synchronous. Close the candidate TLS transport
                        // before native can resume packet forwarding with stale Android routes.
                        resetSSL()
                        cancel()
                    }
                }
                override fun onProcessAuthForm(form: AuthForm): Int {
                    if (cancelled || negotiated != null) return OC_FORM_RESULT_CANCELLED
                    if (passwordSubmitted || !form.method.equals("POST", true) || !form.error.isNullOrBlank()) {
                        challenge = !passwordSubmitted && form.error.isNullOrBlank()
                        return OC_FORM_RESULT_CANCELLED
                    }
                    val relevant = form.opts.filter { it.flags and OC_FORM_OPT_IGNORE.toLong() == 0L }
                    val users = relevant.filter { it.type == OC_FORM_OPT_TEXT && it.name == "username" }
                    val passwords = relevant.filter { it.type == OC_FORM_OPT_PASSWORD && it.name == "password" }
                    val groups = relevant.filter { it.type == OC_FORM_OPT_SELECT && it === form.authgroupOpt }
                    val unsupported = relevant.any { it !in users && it !in passwords && it !in groups && it.type != OC_FORM_OPT_HIDDEN }
                    val password = req.password
                    // ocserv commonly asks for username first, then password in its next POST.
                    // Accept only these two exact shapes or the original combined form.
                    val validStep = if (usernameSubmitted)
                        users.isEmpty() && passwords.size == 1 && groups.isEmpty()
                    else users.size == 1 && passwords.size <= 1
                    if (!validStep || groups.size > 1 || unsupported || password == null ||
                        groups.any { form.authgroupSelection !in it.choices.indices || it.choices[form.authgroupSelection].name.isNullOrEmpty() }) {
                        challenge = true
                        return OC_FORM_RESULT_CANCELLED
                    }
                    groups.forEach { it.value = it.choices[form.authgroupSelection].name }
                    users.singleOrNull()?.let { it.value = req.user; usernameSubmitted = true }
                    passwords.singleOrNull()?.let {
                        it.value = password
                        req.password = null
                        passwordSubmitted = true
                    }
                    return OC_FORM_RESULT_OK
                }
                override fun onWriteNewConfig(buf: ByteArray?) = 0 // Never persist configuration or cookies.
            }
            session = oc
            synchronized(guard) {
                client = oc
                reconnectFailure = null
                if (cancelled) oc.cancel()
            }
            if (cancelled) throw OcFailure("E_OC_CANCELLED")
            oc.setLogLevel(LibOpenConnect.PRG_ERR)
            oc.setSystemTrust(false)
            oc.setCAFile(ca.absolutePath)
            if (oc.setProtocol("anyconnect") != 0 || oc.parseURL(req.url) != 0 || oc.disableDTLS() != 0 || oc.disableIPv6() != 0) {
                throw OcFailure("E_OC_INPUT")
            }
            if (oc.obtainCookie() != 0) throw OcFailure(when {
                tlsRejected -> "E_OC_TLS"
                protectFailed -> "E_OC_NETWORK"
                challenge -> "E_OC_AUTH_FORM"
                passwordSubmitted || usernameSubmitted -> "E_OC_AUTH"
                else -> "E_OC_NETWORK"
            })
            // Reject automatically obtained sessions: this preview supports one explicit password submission.
            if (!passwordSubmitted) throw OcFailure("E_OC_AUTH_FORM")
            if (cancelled || oc.makeCSTPConnection() != 0) throw OcFailure(if (tlsRejected) "E_OC_TLS" else "E_OC_NETWORK")
            val plan = runCatching { oc.ipInfo?.let(::ocIpv4Network) }.getOrNull() ?: throw OcFailure("E_OC_ROUTES")
            val fd = buildTun(plan)
            tun = fd
            if (cancelled) throw OcFailure("E_OC_CANCELLED")
            // Library does not close an externally supplied TUN FD when no vpnc-script is set.
            if (oc.setupTunFD(fd.fd) != 0) throw OcFailure("E_OC_START")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                // OpenConnect reports Unix epoch zero when the server omits its session limit.
                expiresAtEpochMs = runCatching { oc.authExpiration?.toEpochMilli()?.takeIf { it > 0L } }.getOrNull()
            }
            negotiated = plan
            main.post {
                if (owner === this && !cancelled && startResult === req) {
                    main.removeCallbacks(deadline)
                    startResult = null
                    showState("connected")
                    req.result.resolve("connected")
                }
            }
            if (!cancelled) {
                val result = oc.mainloop(RECONNECT_TIMEOUT_SECONDS, LibOpenConnect.RECONNECT_INTERVAL_MIN)
                if (!cancelled) {
                    error = synchronized(guard) { reconnectFailure } ?: when (result) {
                        ERRNO_INVALID_SESSION, ERRNO_TERMINATED -> "E_OC_SESSION"
                        else -> "E_OC_NETWORK"
                    }
                }
            }
        } catch (e: OcFailure) {
            error = e.code
        } catch (_: Exception) {
            error = "E_OC_START"
        } catch (_: LinkageError) {
            error = "E_OC_START"
        } finally {
            req.password = null
            synchronized(guard) {
                reconnectAttempt?.let { main.removeCallbacksAndMessages(it) }
                reconnectAttempt = null
                client = null
                runCatching { session?.destroy() }
            }
            runCatching { tun?.close() }
            ca?.delete()
            main.post {
                if (owner !== this) return@post
                main.removeCallbacks(deadline)
                stopTraffic()
                val code = if (timedOut) "E_OC_TIMEOUT" else if (cancelled) "E_OC_CANCELLED" else error
                startResult?.reject(code ?: "E_OC_START")
                startResult = null
                AvaTrafficHistory.finish(this,"anyconnect")
                owner = null
                state = if (cancelled && !timedOut) "disconnected" else if (code != null) "failed" else "disconnected"
                disconnects.toList().also { disconnects.clear() }.forEach { it() }
                stopSelf(startId)
            }
        }
    }

    private fun systemCas(): File {
        var staged: File? = null
        try {
            val store = KeyStore.getInstance("AndroidCAStore").apply { load(null) }
            val roots = store.aliases().toList().filter { it.startsWith("system:") }
            require(roots.isNotEmpty())
            val f = File.createTempFile("oc-system-", ".pem", cacheDir)
            staged = f
            f.bufferedWriter(Charsets.US_ASCII).use { writer ->
                roots.forEach { alias ->
                    val cert = store.getCertificate(alias) ?: error("Missing system CA")
                    writer.write("-----BEGIN CERTIFICATE-----\n")
                    Base64.encodeToString(cert.encoded, Base64.NO_WRAP).chunked(64).forEach {
                        writer.write(it); writer.newLine()
                    }
                    writer.write("-----END CERTIFICATE-----\n")
                }
            }
            return f
        } catch (_: Exception) {
            staged?.delete()
            throw OcFailure("E_OC_TLS")
        }
    }

    private fun buildTun(plan: OcNetwork): ParcelFileDescriptor {
        val builder = Builder().setSession("avaTUN AnyConnect").setMtu(plan.mtu)
            .addAddress(plan.address, plan.prefix)
        plan.routes.forEach { (ip, bits) -> builder.addRoute(ip, bits) }
        plan.dns.forEach { builder.addDnsServer(it) }
        AppTrafficPolicy.apply(this, builder)
        if (Build.VERSION.SDK_INT >= 29) builder.setMetered(false)
        return builder.establish() ?: throw OcFailure("E_OC_CONSENT")
    }

    private class OcFailure(val code: String) : Exception()
}

internal data class OcNetwork(val address: String, val prefix: Int, val mtu: Int,
    val routes: List<Pair<String, Int>>, val dns: List<String>) {
    fun hasSameRouting(other: OcNetwork): Boolean = address == other.address &&
        prefix == other.prefix && mtu == other.mtu && routes.toSet() == other.routes.toSet() &&
        dns == other.dns
}

internal fun ocIpv4Network(info: LibOpenConnect.IPInfo): OcNetwork {
    require(info.addr6.isNullOrEmpty() && info.splitExcludes.isEmpty() && info.splitDNS.isEmpty())
    require(info.MTU in 576..9000 && info.splitIncludes.size <= 256 && info.DNS.size <= 8)
    fun ip(text: String): Int {
        val parts = text.split('.')
        require(parts.size == 4 && parts.all { it.matches(Regex("^(0|[1-9][0-9]{0,2})$")) && it.toInt() <= 255 })
        return parts.fold(0) { result, part -> (result shl 8) or part.toInt() }
    }
    fun text(num: Int) = listOf(24,16,8,0).joinToString(".") { ((num ushr it) and 255).toString() }
    fun mask(bits: Int) = if (bits == 0) 0 else -1 shl (32 - bits)
    fun prefix(text: String): Int {
        val bits = if (text.contains('.')) {
            val numeric = ip(text)
            val count = Integer.bitCount(numeric)
            require(numeric == mask(count))
            count
        } else {
            require(text.matches(Regex("^[0-9]{1,2}$")))
            text.toInt()
        }
        require(bits in 0..32)
        return bits
    }
    val addr = info.addr ?: throw IllegalArgumentException()
    require(ip(addr) != 0)
    val mask = info.netmask?.let(::prefix) ?: 32
    val routes = if (info.splitIncludes.isEmpty()) listOf("0.0.0.0" to 0) else
        info.splitIncludes.map {
            val parts = it.split('/')
            require(parts.size == 2)
            val bits = prefix(parts[1])
            text(ip(parts[0]) and mask(bits)) to bits
        }.distinct()
    val dns = info.DNS.distinct().onEach { require(ip(it) != 0) }
    // With only IPv4 configured Android blocks the unconfigured IPv6 family.
    return OcNetwork(addr, mask, info.MTU, routes, dns)
}
