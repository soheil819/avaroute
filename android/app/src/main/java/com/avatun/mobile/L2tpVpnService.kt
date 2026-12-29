package com.avatun.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.arcansecurity.vpn.l2tpipsec.core.tunnel.*
import java.net.Inet4Address
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/** Direct rootless IKEv1 PSK + authenticated UDP-encapsulated ESP/transport + L2TP/PPP.
 * No relay, platform legacy PPTP, root privileges or bare-L2TP fallback. */
class L2tpVpnService : VpnService() {
    internal companion object {
        const val ACTION_START = "com.avatun.mobile.START_L2TP"
        private const val NOTIFICATION_ID = 28179
        private const val DIAG_TAG = "AvaL2tp"
        @Volatile var diagnostic: String? = null
            private set
        private var queued: L2tpRequest? = null // main looper
        private var owner: L2tpVpnService? = null
        var state = "disconnected"
            private set
        fun busy() = queued != null || owner != null

        fun liveRates(): OpenVpnRates? =
            owner?.takeIf { state == "connected" && !it.stopRequested.get() }?.let { active ->
                active.tunnel?.let {
                    active.meter.read(it.payloadBytesOut, it.payloadBytesIn, SystemClock.elapsedRealtime(), active.historySession)
                }
            }

        fun enqueue(request: L2tpRequest): Boolean {
            if (busy()) return false
            queued = request
            diagnostic = null
            state = "connecting"
            return true
        }

        fun expire(request: L2tpRequest) {
            if (queued !== request) return
            queued = null
            state = "failed"
            request.reject("E_L2TP_START")
        }

        fun cancel(done: () -> Unit) {
            queued?.reject("E_L2TP_CANCELLED")
            queued = null
            val active = owner
            if (active == null) {
                state = "disconnected"
                done()
            } else {
                active.stopWaiters.add(done)
                active.requestStop(origin = StopOrigin.USER)
            }
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val stopWaiters = mutableListOf<() -> Unit>()
    private val stopRequested = AtomicBoolean(false)
    private var pending: L2tpRequest? = null
    private var finishError: String? = null
    private var sessionStartId = 0
    private var historyStarted = false
    private enum class StopOrigin { USER, DEADLINE, SYSTEM_REVOKED, SERVICE_DESTROYED, SECURITY, NETWORK_MISSING }
    @Volatile private var lastCoreEvent: TunnelDiagnostic? = null
    private var underlaySnapshotMissing = false

    // Only fixed enums/tokens and counters reach logcat or the JS diagnostic
    // bridge; never use exception messages, profile data, hostnames or packet text.
    private fun report(code: String, terminal: Boolean = false) {
        if (terminal) diagnostic = code
        val active = tunnel
        Log.i(DIAG_TAG, "$code up=${active?.payloadBytesOut ?: 0} down=${active?.payloadBytesIn ?: 0}")
    }
    private val historySession = UUID.randomUUID().toString()
    private val meter = OpenVpnTrafficMeter()
    @Volatile private var tunnel: L2tpIpsecTunnel? = null
    @Volatile private var sockets: L2tpProtectedSockets? = null
    @Volatile private var device: L2tpAndroidTun? = null
    @Volatile private var network: Network? = null

    private val historyTicker = object : Runnable {
        override fun run() {
            if (owner !== this@L2tpVpnService || stopRequested.get() || state != "connected") return
            recordHistory()
            val cm = getSystemService(ConnectivityManager::class.java)
            val chosen = network
            if (chosen == null) {
                requestStop("E_L2TP_NETWORK", StopOrigin.NETWORK_MISSING)
                return
            }
            // After establish(), Android may temporarily hide the previous default
            // network from this VPN UID. A null capabilities snapshot is not proof
            // of transport failure. The protected, network-bound socket cannot
            // silently migrate to another network; its real I/O/liveness detects loss.
            val hidden = runCatching { cm.getNetworkCapabilities(chosen) == null }.getOrDefault(true)
            if (hidden != underlaySnapshotMissing) {
                underlaySnapshotMissing = hidden
                report(if (hidden) "UNDERLAY_SNAPSHOT_HIDDEN" else "UNDERLAY_SNAPSHOT_VISIBLE")
            }
            main.postDelayed(this, 2_000)
        }
    }
    private val connectionDeadline = Runnable {
        if (pending != null) requestStop("E_L2TP_TIMEOUT", StopOrigin.DEADLINE)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action != ACTION_START || owner != null) {
            if (owner == null) stopSelf(startId)
            return START_NOT_STICKY
        }
        val request = queued
        queued = null
        try {
            startForeground(NOTIFICATION_ID, notification(false))
        } catch (_: Exception) {
            request?.reject("E_L2TP_START")
            state = "failed"
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (request == null) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val password = request.password
        val psk = request.psk
        request.wipe()
        if (password == null || psk == null || QuickVpnTileState.vpns(this).isNotEmpty()) {
            request.reject("E_L2TP_START")
            state = "failed"
            stopSelf(startId)
            return START_NOT_STICKY
        }
        owner = this
        pending = request
        sessionStartId = startId
        main.postDelayed(connectionDeadline, 55_000)
        Thread({ runEngine(request, password, psk) }, "ava-l2tp-tunnel").apply { isDaemon = true }.start()
        return START_NOT_STICKY
    }

    private fun runEngine(request: L2tpRequest, password: String, psk: String) {
        try {
            check(!stopRequested.get())
            val cm = getSystemService(ConnectivityManager::class.java)
            val chosen = cm.activeNetwork ?: error("No network")
            val capability = cm.getNetworkCapabilities(chosen) ?: error("No network")
            check(capability.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                  !capability.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
            network = chosen
            val peer = chosen.getAllByName(request.endpoint.host).firstOrNull { it is Inet4Address } as? Inet4Address
                ?: error("Missing IPv4 peer")
            check(!peer.isAnyLocalAddress && !peer.isMulticastAddress && !peer.isLoopbackAddress)

            val factory = L2tpProtectedSockets(this, chosen, peer)
            sockets = factory
            val tunProvider = L2tpAndroidTun(this, chosen) { !stopRequested.get() }
            device = tunProvider
            val config = VpnConfig(
                serverHost = peer.hostAddress!!, presharedKey = psk,
                username = request.user, password = password,
                // Upstream defaults: MAIN, AES256 + SHA256 + MODP2048,
                // ESP AES256/HMAC-SHA256; no downgrade or cleartext fallback.
                blockIpv6 = true, forceUdpEncapsulation = true,
                connectTimeoutMs = 45_000,
            )
            val active = L2tpIpsecTunnel(config, factory, tunProvider, object : TunnelListener {
                override fun onStateChanged(state: TunnelState, detail: String?) {
                    report("CORE_STATE_" + state.name)
                }
                override fun onDiagnostic(event: TunnelDiagnostic) {
                    if (event !in setOf(TunnelDiagnostic.TUN_PACKET_DROPPED, TunnelDiagnostic.PPP_REJECTED_CCP,
                            TunnelDiagnostic.PPP_REJECTED_IPV6CP)) lastCoreEvent = event
                    report("CORE_EVENT_" + event.name)
                }
                override fun onConnected(info: TunnelInfo) {
                    if (!info.udpEncapsulated || info.pppAuthDescription == "none") {
                        main.post { requestStop("E_L2TP_SECURITY", StopOrigin.SECURITY) }
                        return
                    }
                    main.post { engineConnected() }
                }
                override fun onFailed(kind: TunnelErrorKind, message: String, cause: Throwable?) {
                    // Do not log or forward upstream exception text, identities or credentials.
                    val event = lastCoreEvent
                    report("CORE_FAILED_" + kind.name + (event?.let { "_" + it.name } ?: ""), terminal = !stopRequested.get())
                    main.post {
                        if (owner === this@L2tpVpnService && !stopRequested.get()) {
                            finishError = when (kind) {
                                TunnelErrorKind.DNS_FAILURE, TunnelErrorKind.NETWORK_UNREACHABLE -> "E_L2TP_NETWORK"
                                TunnelErrorKind.IKE_NO_RESPONSE -> "E_L2TP_TIMEOUT"
                                TunnelErrorKind.IKE_PROPOSAL_REJECTED -> "E_L2TP_PROPOSAL"
                                TunnelErrorKind.IKE_AUTH_FAILED, TunnelErrorKind.PPP_AUTH_FAILED -> "E_L2TP_AUTH"
                                TunnelErrorKind.IPSEC_SA_FAILED -> "E_L2TP_SECURITY"
                                else -> if (historyStarted) "E_L2TP_RUNTIME" else "E_L2TP_FAILED"
                            }
                        }
                    }
                }
            })
            tunnel = active
            if (stopRequested.get()) { factory.closeAll(); return }
            active.run()
        } catch (_: Exception) {
            if (!stopRequested.get()) report("ENGINE_EXCEPTION", terminal = true)
            main.post { if (owner === this && !stopRequested.get()) finishError = "E_L2TP_NETWORK" }
        } finally {
            device?.close()
            sockets?.closeAll()
            main.post { if (owner === this) finish(finishError) }
        }
    }

    private fun engineConnected() {
        if (owner !== this || stopRequested.get()) return
        val req = pending ?: return
        pending = null
        main.removeCallbacks(connectionDeadline)
        state = "connected"
        report("SERVICE_CONNECTED")
        historyStarted = true
        AvaTrafficHistory.observe(this, "l2tp", historySession, 0, 0)
        recordHistory()
        main.post(historyTicker)
        liveRates() // baseline for subsequent poll
        QuickVpnTileState.publish(this, "l2tp")
        runCatching { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(true)) }
        req.promise.resolve("connected")
    }

    private fun recordHistory(force: Boolean = false) {
        if (!historyStarted) return
        tunnel?.let {
            AvaTrafficHistory.observe(this, "l2tp", historySession, it.payloadBytesOut, it.payloadBytesIn, force = force)
        }
    }

    private fun requestStop(error: String? = null, origin: StopOrigin) {
        if (!stopRequested.compareAndSet(false, true)) return
        report("SERVICE_STOP_" + origin.name, terminal = true)
        finishError = error
        main.removeCallbacks(historyTicker)
        main.removeCallbacks(connectionDeadline)
        recordHistory(true)
        tunnel?.stop()
        device?.close() // immediately release the app's VPN interface
        sockets?.let { factory -> main.postDelayed({ factory.closeAll() }, 2_100) }
    }

    private fun finish(error: String?) {
        report("SERVICE_FINISH_" + (if (error == null) "CLOSED" else "FAILED"))
        main.removeCallbacks(historyTicker)
        main.removeCallbacks(connectionDeadline)
        recordHistory(true)
        if (historyStarted) AvaTrafficHistory.finish(this, "l2tp")
        historyStarted = false
        pending?.reject(error ?: "E_L2TP_CANCELLED")
        pending = null
        device?.close()
        sockets?.closeAll()
        meter.clear()
        tunnel = null
        device = null
        sockets = null
        network = null
        owner = null
        state = if (error == null) "disconnected" else "failed"
        if (QuickVpnTileState.active == "l2tp") QuickVpnTileState.publish(this,null)
        stopWaiters.toList().also { stopWaiters.clear() }.forEach { it() }
        stopSelf(sessionStartId)
    }

    override fun onRevoke() { main.post { requestStop(origin = StopOrigin.SYSTEM_REVOKED) } }
    override fun onDestroy() {
        if (owner === this) {
            requestStop(origin = StopOrigin.SERVICE_DESTROYED)
            sockets?.closeAll()
            finish(finishError)
        }
        super.onDestroy()
    }

    private fun notification(connected: Boolean): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) manager.createNotificationChannel(
            NotificationChannel("ava_l2tp", "AvaRoute L2TP/IPsec", NotificationManager.IMPORTANCE_LOW)
        )
        val intent = PendingIntent.getActivity(this, NOTIFICATION_ID, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this,"ava_l2tp")
            else @Suppress("DEPRECATION") Notification.Builder(this)
        return notification.setContentTitle("AvaRoute · L2TP/IPsec")
            .setContentText(AvaAppLanguage.read(this).let { if (connected) it.active else it.connecting })
            .setSmallIcon(R.drawable.ic_notice_sstp).setContentIntent(intent).setOngoing(true).build()
    }
}
