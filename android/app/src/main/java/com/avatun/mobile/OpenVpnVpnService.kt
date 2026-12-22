package com.avatun.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.IpPrefix
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.Keep
import java.net.InetAddress
import java.util.concurrent.Executors

@Keep
class OpenVpnVpnService : VpnService() {
    internal companion object {
        const val START = "com.avatun.mobile.START_OPENVPN"
        private const val NOTIFICATION_ID = 28176
        private const val CHANNEL_ID = "ava_openvpn"
        private var queued: OpenVpnRequest? = null // main looper only
        private var owner: OpenVpnVpnService? = null
        var state = "disconnected"
            private set
        fun liveRates() = owner?.rates?.takeIf {
            state == "connected" && SystemClock.elapsedRealtime() - it.at <= 5000
        }
        fun busy() = queued != null || owner != null

        fun enqueue(req: OpenVpnRequest): Boolean {
            if (busy()) return false
            queued = req
            state = "connecting"
            return true
        }

        fun expire(req: OpenVpnRequest) {
            if (queued !== req) return
            queued = null
            state = "failed"
            req.wipe()
            req.failure("E_OVPN_START")
        }

        fun cancel(done: () -> Unit) {
            queued?.let { it.wipe(); it.failure("E_OVPN_CANCELLED") }
            queued = null
            val running = owner
            if (running == null) { state = "disconnected"; done() }
            else running.requestStop(done)
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val meter = OpenVpnTrafficMeter() // main looper only
    private var rates: OpenVpnRates? = null
    private var session = ""
    private val historySession = java.util.UUID.randomUUID().toString()
    private var historyStarted = false
    private val worker = Executors.newSingleThreadExecutor()
    private var builder: Builder? = null // synchronous JNI callbacks, worker only
    private var connectedResult: OpenVpnRequest? = null
    private val disconnects = mutableListOf<() -> Unit>()
    @Volatile private var cancelled = false
    private var timedOut = false
    private val deadline = Runnable { if (connectedResult != null) { timedOut = true; requestStop() } }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action != START || owner != null) {
            if (owner == null) stopSelf(startId)
            return START_NOT_STICKY
        }
        val req = queued
        queued = null
        if (req == null) { stopSelf(startId); return START_NOT_STICKY }

        try {
            startForeground(NOTIFICATION_ID, notification("connecting"))
        } catch (_: Exception) {
            state = "failed"
            req.wipe(); req.failure("E_OVPN_START")
            stopSelf(startId)
            return START_NOT_STICKY
        }
        cancelled = false
        timedOut = false
        owner = this
        connectedResult = req
        main.postDelayed(deadline, 38_000)
        worker.execute {
            val result = try {
                if (cancelled) 7
                else OpenVpnNative.nativeRun(this, req.profile, req.user, req.password)
            } catch (_: Throwable) {
                6
            } finally {
                req.wipe()
                builder = null
            }
            main.post { finish(result, startId) }
        }
        return START_NOT_STICKY
    }

    private fun finish(result: Int, startId: Int) {
        if (owner !== this) return
        main.removeCallbacks(deadline)
        val code = when {
            timedOut -> "E_OVPN_TIMEOUT"
            cancelled || result == 7 -> "E_OVPN_CANCELLED"
            result == 1 -> "E_OVPN_PROFILE"
            result == 2 -> "E_OVPN_AUTH"
            result == 3 -> "E_OVPN_TIMEOUT"
            result == 4 -> "E_OVPN_CERT"
            result == 5 -> "E_OVPN_TUN"
            result == 8 -> "E_OVPN_UNAVAILABLE"
            result == 9 -> "E_OVPN_CREDENTIALS"
            result == 10 -> "E_OVPN_CHALLENGE"
            else -> "E_OVPN_NETWORK"
        }
        connectedResult?.failure(code)
        connectedResult = null
        state = if (cancelled && !timedOut) "disconnected" else "failed"
        owner = null
        AvaTrafficHistory.finish(this,"openvpn")
        clearTraffic()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
        val callbacks = disconnects.toList()
        disconnects.clear()
        callbacks.forEach { it() }
    }

    private fun requestStop(done: (() -> Unit)? = null) {
        if (done != null) disconnects.add(done)
        cancelled = true
        AvaTrafficHistory.finish(this,"openvpn")
        clearTraffic()
        runCatching { OpenVpnNative.nativeStop() }
    }

    override fun onRevoke() { main.post { requestStop() } }

    override fun onDestroy() {
        main.removeCallbacks(deadline)
        if (owner === this) requestStop()
        worker.shutdown()
        super.onDestroy()
    }

    @Keep
    fun phase(value: Int) {
        main.post {
            if (owner !== this || cancelled) return@post
            when (value) {
                1 -> {
                    clearTraffic()
                    session = "openvpn-" + SystemClock.elapsedRealtime()
                    if(!historyStarted){
                        AvaTrafficHistory.observe(this,"openvpn",historySession,0,0)
                        historyStarted=true
                    }
                    state = "connected"
                    main.removeCallbacks(deadline)
                    connectedResult?.success()
                    connectedResult = null
                }
                2 -> { clearTraffic(); state = "reconnecting" }
                else -> return@post
            }
            runCatching { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(state)) }
        }
    }

    private fun clearTraffic() {
        meter.clear()
        rates = null
    }

    @Keep
    fun trafficSample(up: Long, down: Long) {
        val at = SystemClock.elapsedRealtime()
        main.post {
            if (owner !== this || cancelled || state != "connected") return@post
            AvaTrafficHistory.observe(this,"openvpn",historySession,up,down,at)
            rates = meter.read(up, down, at, session)
        }
    }

    private fun notification(phase: String): Notification {
        val mgr = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) mgr.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "avaTUN OpenVPN", NotificationManager.IMPORTANCE_LOW)
        )
        val intent = PendingIntent.getActivity(this, NOTIFICATION_ID, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL_ID)
            else @Suppress("DEPRECATION") Notification.Builder(this)
        val strings = AvaAppLanguage.read(this)
        val desc = when (phase) {
            "connecting" -> strings.connecting
            "reconnecting" -> strings.reconnecting
            else -> strings.active
        }
        return n.setContentTitle("AvaRoute · OpenVPN").setContentText(desc)
            .setSmallIcon(R.drawable.ic_notice_openvpn).setContentIntent(intent).setOngoing(true).build()
    }

    @Keep fun beginTun(): Boolean = if (cancelled) false else safe {
        builder = Builder().setSession("avaTUN OpenVPN").setBlocking(false)
    }
    @Keep fun protectSocket(fd: Int): Boolean = !cancelled && protect(fd)
    @Keep fun addAddress(ip: String, prefix: Int): Boolean = applyBuilder { addAddress(ip, prefix) }
    @Keep fun addRoute(ip: String, prefix: Int): Boolean = applyBuilder { addRoute(ip, prefix) }
    @Keep fun excludeRoute(ip: String, prefix: Int): Boolean =
        if (Build.VERSION.SDK_INT >= 33) applyBuilder { excludeRoute(IpPrefix(InetAddress.getByName(ip), prefix)) } else false
    @Keep fun addDns(ip: String): Boolean = applyBuilder { addDnsServer(ip) }
    @Keep fun addSearch(domain: String): Boolean = applyBuilder { addSearchDomain(domain) }
    @Keep fun setMtu(value: Int): Boolean = value in 576..9000 && applyBuilder { setMtu(value) }

    @Keep
    fun establishTun(): Int {
        if (cancelled) return -1
        val b = builder ?: return -1
        builder = null
        return try {
            AppTrafficPolicy.apply(this, b)
            val fd = b.establish() ?: return -1
            if (cancelled) { fd.close(); -1 }
            else fd.detachFd()
        } catch (_: Exception) { -1 }
    }

    private inline fun applyBuilder(action: Builder.() -> Unit): Boolean {
        if (cancelled) return false
        val b = builder ?: return false
        return safe { b.action() }
    }

    private inline fun safe(action: () -> Unit): Boolean =
        try { action(); true } catch (_: Exception) { false }
}
