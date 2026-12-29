package com.avatun.mobile

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.net.VpnService
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class AmneziaWireGuardPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
        listOf(AmneziaWireGuardModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}

/** Main process: permission and non-exported binder IPC only. Never loads the AWG binaries. */
class AmneziaWireGuardModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

    private companion object { const val CONSENT_REQUEST = 6761 }
    private val main = Handler(Looper.getMainLooper())
    private var remote: Messenger? = null
    private var bound = false
    private var closed = false
    private var startPending = false
    private var activeWorker = false

    // The actual AWG VPN service is explicitly started by GoBackend. A
    // capability-only worker does not mean a tunnel exists.
    private fun backendPresent(): Boolean? = AvaStartedService.started(context,
        "org.amnezia.awg.backend.GoBackend\$VpnService")
    private fun liveWorker() = (activeWorker && remote != null) || backendPresent() == true
    private fun releaseIdleWorker() {
        if (!startPending && !activeWorker && backendPresent() == false && inFlight.isEmpty() && bound) {
            forgetWorker()
        }
    }
    private var consentOutstanding = false
    private var consent: PendingConsent? = null
    private data class PendingConsent(val config: String, val promise: Promise)
    private data class Rpc(val op: Int, val bundle: Bundle, val complete: (Bundle?) -> Unit)
    private val waiting = ArrayDeque<Rpc>()
    private val inFlight = mutableSetOf<(Bundle?) -> Unit>()

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, binder: IBinder) {
            if (closed) return
            remote = Messenger(binder)
            while (waiting.isNotEmpty()) send(waiting.removeFirst())
        }
        override fun onServiceDisconnected(name: ComponentName) { forgetWorker() }
        override fun onBindingDied(name: ComponentName) { forgetWorker() }
        override fun onNullBinding(name: ComponentName) { forgetWorker() }
    }

    private fun forgetWorker() {
        remote = null
        activeWorker = false
        if (bound) runCatching { context.unbindService(connection) }
        bound = false
        while (waiting.isNotEmpty()) waiting.removeFirst().complete(null)
        inFlight.toList().forEach { it(null) }
    }

    private val consentTimeout = Runnable {
        consent?.promise?.reject("E_AWG_CONSENT", "VPN permission was not granted.")
        consent = null
        startPending = false
        // Keep consentOutstanding set until Android sends the result; don't open a conflicting prompt.
    }

    private val listener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != CONSENT_REQUEST) return
            main.post {
                main.removeCallbacks(consentTimeout)
                consentOutstanding = false
                val request = consent ?: return@post
                consent = null
                if (resultCode != Activity.RESULT_OK) {
                    startPending = false
                    request.promise.reject("E_AWG_CONSENT", "VPN permission was not granted.")
                } else start(request.config, request.promise)
            }
        }
    }

    init { context.addActivityEventListener(listener) }

    override fun getName() = "AvaAmneziaWG"

    private fun send(rpc: Rpc) {
        try {
            val worker = remote ?: run { rpc.complete(null); return }
            val client = Messenger(Handler(Looper.getMainLooper()) { reply ->
                if (reply.sendingUid == context.applicationInfo.uid) rpc.complete(reply.data)
                true
            })
            worker.send(Message.obtain(null, rpc.op).apply { replyTo = client; data = rpc.bundle })
        } catch (_: Exception) { rpc.complete(null) }
        finally { rpc.bundle.clear() }
    }

    private fun request(operation: Int, delta: Bundle = Bundle(), callback: (Bundle?) -> Unit) {
        if (closed || inFlight.size >= 24) { delta.clear(); callback(null); return }
        val passive = operation != AmneziaIpc.CAPABILITY && operation != AmneziaIpc.START
        if (passive && !startPending && !liveWorker()) {
            val result = if (backendPresent() == false &&
                (operation == AmneziaIpc.STATUS || operation == AmneziaIpc.STOP))
                Bundle().apply { putString("state", "disconnected") } else null
            delta.clear()
            callback(result)
            releaseIdleWorker()
            return
        }
        var done = false
        lateinit var complete: (Bundle?) -> Unit
        lateinit var timeout: Runnable
        complete = { result ->
            if (!done) {
                done = true
                main.removeCallbacks(timeout)
                inFlight.remove(complete)
                val entry = waiting.firstOrNull { it.complete === complete }
                if (entry != null) { waiting.remove(entry); entry.bundle.clear() }
                val state = result?.getString("state")
                if (operation == AmneziaIpc.START && state == "connecting") activeWorker = true
                if ((operation == AmneziaIpc.STATUS || operation == AmneziaIpc.STOP) && state == "disconnected") activeWorker = false
                callback(result)
                // The initial capability check may bind once, but it must not
                // keep an inactive core resident or resurrect it on polling.
                releaseIdleWorker()
            }
        }
        timeout = Runnable {
            if (operation == AmneziaIpc.START && remote != null) {
                // Keep the worker until the timed-out start has been cancelled.
                activeWorker = true
                complete(null)
                request(AmneziaIpc.STOP) { }
            } else complete(null)
        }
        inFlight.add(complete)
        main.postDelayed(timeout, if (operation == AmneziaIpc.START) 65_000L else 9_000L)
        val rpc = Rpc(operation, delta, complete)
        if (remote != null) send(rpc)
        else {
            waiting.add(rpc)
            if (!bound) {
                try { bound = context.bindService(Intent(context, AmneziaWireGuardWorker::class.java), connection, Context.BIND_AUTO_CREATE) }
                catch (_: Exception) { bound = false }
                if (!bound) forgetWorker()
            }
        }
    }

    @ReactMethod
    fun capability(promise: Promise) {
        main.post { request(AmneziaIpc.CAPABILITY) { promise.resolve(it?.getBoolean("available") == true) } }
    }

    @ReactMethod
    fun connect(configText: String, promise: Promise) {
        main.post {
            if (closed || startPending || consentOutstanding) {
                promise.reject("E_AWG_BUSY", "A request is already in progress.")
                return@post
            }
            if (configText.isBlank() || configText.length > AmneziaIpc.MAX_CONFIG) {
                promise.reject("E_AWG_CONFIG", "The AmneziaWG configuration is invalid.")
                return@post
            }
            startPending = true
            try {
                val ask = VpnService.prepare(context.applicationContext)
                if (ask == null) start(configText, promise)
                else {
                    val activity = context.currentActivity
                    if (activity == null || activity.isFinishing) throw IllegalStateException()
                    consent = PendingConsent(configText, promise)
                    consentOutstanding = true
                    activity.startActivityForResult(ask, CONSENT_REQUEST)
                    main.postDelayed(consentTimeout, 45_000L)
                }
            } catch (_: Exception) {
                consent = null
                consentOutstanding = false
                startPending = false
                promise.reject("E_AWG_CONSENT", "Could not open Android VPN permission.")
            }
        }
    }

    private fun start(configText: String, promise: Promise) {
        request(AmneziaIpc.START, Bundle().apply { putString("config", configText) }) { result ->
            startPending = false
            val state = result?.getString("state")
            if (state == "connecting") promise.resolve(state)
            else promise.reject(result?.getString("error") ?: "E_AWG_RUNTIME", "Could not start AmneziaWG.")
        }
    }

    @ReactMethod
    fun status(promise: Promise) {
        main.post {
            if (startPending) promise.resolve("connecting")
            else request(AmneziaIpc.STATUS) { result ->
                promise.resolve(result?.getString("state") ?: if (result?.getString("error")=="E_AWG_UNSUPPORTED") "unsupported" else "unknown")
            }
        }
    }

    @ReactMethod
    fun rates(promise: Promise) {
        main.post {
            if (startPending) promise.resolve(null)
            else request(AmneziaIpc.RATES) { result ->
                val sample = result?.getBundle("rates")
                if (sample == null) promise.resolve(null)
                else promise.resolve(Arguments.createMap().apply {
                    putDouble("up", sample.getDouble("up"))
                    putDouble("down", sample.getDouble("down"))
                    putDouble("at", sample.getLong("at").toDouble())
                    putString("session", sample.getString("session"))
                })
            }
        }
    }

    @ReactMethod
    fun metrics(promise: Promise) {
        main.post {
            request(AmneziaIpc.METRICS) { result ->
                if (result == null || !result.containsKey("rxBytes")) promise.resolve(null)
                else promise.resolve(Arguments.createMap().apply {
                    putDouble("latestHandshakeMs", result.getDouble("latestHandshakeMs"))
                    putDouble("rxBytes", result.getDouble("rxBytes"))
                    putDouble("txBytes", result.getDouble("txBytes"))
                    putString("session", result.getString("session"))
                    putDouble("at", result.getLong("at").toDouble())
                })
            }
        }
    }

    @ReactMethod
    fun disconnect(promise: Promise) {
        main.post {
            if (consent != null) {
                consent?.promise?.reject("E_AWG_CANCELLED", "The VPN request was cancelled.")
                consent = null
                startPending = false
                main.removeCallbacks(consentTimeout)
            }
            request(AmneziaIpc.STOP) { result ->
                if (result?.getString("state") == "disconnected") promise.resolve(true)
                else promise.reject(result?.getString("error") ?: "E_AWG_RUNTIME", "Could not stop AmneziaWG.")
            }
        }
    }

    override fun invalidate() {
        context.removeActivityEventListener(listener)
        main.post {
            closed = true
            consent?.promise?.reject("E_AWG_CANCELLED", "The VPN request was cancelled.")
            consent = null
            main.removeCallbacks(consentTimeout)
            forgetWorker()
        }
        super.invalidate()
    }
}
