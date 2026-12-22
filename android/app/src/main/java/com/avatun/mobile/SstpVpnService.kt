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
import android.os.SystemClock
import kittoku.osc.SharedBridge
import kittoku.osc.control.Controller
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class SstpVpnService : VpnService() {
    internal companion object {
        const val ACTION_START = "com.avatun.mobile.START_SSTP"
        private const val NOTIFICATION_ID = 28176
        private var queued: SstpRequest? = null
        private var owner: SstpVpnService? = null
        var state = "disconnected"
            private set
        fun busy() = queued != null || owner != null

        // Sample only the current authenticated tunnel; called on the main looper.
        fun liveRates() = owner?.takeIf { state == "connected" && !it.stopRequested }
            ?.controller?.trafficRates(SystemClock.elapsedRealtime())

        fun enqueue(request: SstpRequest): Boolean {
            if (busy()) return false
            queued = request
            state = "connecting"
            return true
        }

        fun expire(request: SstpRequest) {
            if (queued !== request) return
            queued = null
            state = "failed"
            request.reject("E_SSTP_START")
        }

        fun cancel(done: () -> Unit) {
            queued?.reject("E_SSTP_CANCELLED")
            queued = null
            val active = owner
            if (active == null) {
                state = "disconnected"
                done()
            } else {
                active.stopWaiters.add(done)
                active.requestStop()
            }
        }
    }
    internal val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val main = Handler(Looper.getMainLooper())
    private val stopWaiters = mutableListOf<() -> Unit>()
    private var controller: Controller? = null
    private var pending: SstpRequest? = null
    private var stopRequested = false
    private var sessionStartId = 0
    private val historySession = java.util.UUID.randomUUID().toString()
    private fun recordHistory(force:Boolean=false){
        controller?.trafficTotals()?.let{(up,down)->AvaTrafficHistory.observe(this,"sstp",historySession,up,down,force=force)}
    }
    private val historyTicker = object:Runnable{
        override fun run(){
            if(owner!==this@SstpVpnService||stopRequested||state!="connected")return
            recordHistory()
            main.postDelayed(this,2_000)
        }
    }
    private val connectionDeadline = Runnable {
        if (pending != null) requestStop("E_SSTP_TIMEOUT")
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
            request?.reject("E_SSTP_START")
            state = "failed"
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (request == null) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val password = request.password
        request.password = null
        if (password == null) {
            request.reject("E_SSTP_START")
            state = "failed"
            stopSelf(startId)
            return START_NOT_STICKY
        }
        owner = this
        pending = request
        stopRequested = false
        sessionStartId = startId
        main.postDelayed(connectionDeadline, 30_000)
        try {
            controller = Controller(SharedBridge(this, request.endpoint, request.user, password)).also { it.start() }
        } catch (_: Exception) {
            finish("E_SSTP_START")
        }
        return START_NOT_STICKY
    }

    private fun requestStop(error: String? = null) {
        if (stopRequested) return
        stopRequested = true
        main.removeCallbacks(historyTicker)
        recordHistory(true)
        main.removeCallbacks(connectionDeadline)
        val active = controller
        if (active != null) scope.launch { active.close(error) } else finish(error)
    }

    internal fun engineConnected(value: Controller) {
        main.post {
            if (owner !== this || controller !== value || stopRequested) return@post
            val request = pending ?: return@post
            pending = null
            main.removeCallbacks(connectionDeadline)
            state = "connected"
            AvaTrafficHistory.observe(this,"sstp",historySession,0,0)
            main.post(historyTicker)
            value.trafficRates(SystemClock.elapsedRealtime()) // baseline, before JS begins polling
            runCatching { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(true)) }
            request.promise.resolve("connected")
        }
    }

    internal fun engineEnded(value: Controller, error: String?) {
        main.post { if (owner === this && controller === value) finish(error) }
    }

    private fun finish(error: String?) {
        main.removeCallbacks(historyTicker)
        recordHistory(true)
        AvaTrafficHistory.finish(this,"sstp")
        main.removeCallbacks(connectionDeadline)
        pending?.reject(error ?: "E_SSTP_CANCELLED")
        pending = null
        controller = null
        owner = null
        state = if (error == null) "disconnected" else "failed"
        stopWaiters.toList().also { stopWaiters.clear() }.forEach { it() }
        stopSelf(sessionStartId)
    }

    override fun onRevoke() { main.post { requestStop() } }

    override fun onDestroy() {
        main.removeCallbacks(historyTicker)
        recordHistory(true)
        AvaTrafficHistory.finish(this,"sstp")
        main.removeCallbacks(connectionDeadline)
        // Close descriptors before cancelling the worker pool, including controller startup failures.
        controller?.close()
        scope.cancel()
        super.onDestroy()
    }

    private fun notification(connected: Boolean): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) manager.createNotificationChannel(
            NotificationChannel("ava_sstp", "avaTUN SSTP", NotificationManager.IMPORTANCE_LOW)
        )
        val intent = PendingIntent.getActivity(this, NOTIFICATION_ID, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, "ava_sstp")
            else @Suppress("DEPRECATION") Notification.Builder(this)
        return notification.setContentTitle("AvaRoute · SSTP")
            .setContentText(AvaAppLanguage.read(this).let { if (connected) it.active else it.connecting })
            .setSmallIcon(R.drawable.ic_notice_sstp).setContentIntent(intent).setOngoing(true).build()
    }
}
