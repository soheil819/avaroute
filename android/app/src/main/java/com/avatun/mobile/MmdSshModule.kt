package com.avatun.mobile

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.net.VpnService
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.ParcelFileDescriptor
import java.net.InetSocketAddress
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.SynchronousQueue
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import androidx.core.content.ContextCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class MmdSshPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(MmdSshModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class MmdSshModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val main = Handler(Looper.getMainLooper())
    private class Consent(val config: MmdSshProfile, val promise: Promise)
    private val discovery = ThreadPoolExecutor(0, 1, 5L, TimeUnit.SECONDS, SynchronousQueue())
    private var consent: Consent? = null // never serialized to disk or placed in activity intent
    private var consentTimer: Runnable? = null
    private val listener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != MmdSshIpc.CONSENT) return
            val pending = clearConsent() ?: return
            if (resultCode == Activity.RESULT_OK) request(MmdSshIpc.START, pending.promise, pending.config)
            else pending.promise.reject("E_MMD_SSH_CONSENT", "VPN consent was denied.")
        }
    }

    init { context.addActivityEventListener(listener) }

    override fun getName() = "AvaMmdSsh"
    private fun supported() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        XrayCapabilities.supported(Build.VERSION.SDK_INT, Build.SUPPORTED_ABIS)

    @ReactMethod fun capability(promise: Promise) {
        if (!supported()) { promise.resolve(false); return }
        try {
            discovery.execute {
                promise.resolve(runCatching {
                    MmdSshTransport(context).use { it.request(MmdSshTransport.CAPABILITY).getBoolean("supported") }
                }.getOrDefault(false))
            }
        } catch (_: java.util.concurrent.RejectedExecutionException) { promise.resolve(false) }
    }

    @ReactMethod fun discoverFingerprint(host: String, port: Int, promise: Promise) {
        if (!supported()) { promise.reject("E_MMD_SSH_UNSUPPORTED", "MMD SSH is unavailable."); return }
        if (!MmdSshProfile.validEndpoint(host, port)) {
            promise.reject("E_MMD_SSH_PROFILE", "SSH endpoint is invalid."); return
        }
        try {
            discovery.execute {
                val result = runCatching {
                    val manager = context.getSystemService(ConnectivityManager::class.java)
                    val network = manager.allNetworks.firstOrNull {
                        val caps = manager.getNetworkCapabilities(it)
                        caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) == true &&
                            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    } ?: error("No underlying network")
                    val addr = network.getAllByName(host).first()
                    network.socketFactory.createSocket().use { socket ->
                        socket.connect(InetSocketAddress(addr, port), 4000)
                        ParcelFileDescriptor.fromSocket(socket).use { fd ->
                            MmdSshTransport(context).use { transport ->
                                transport.request(MmdSshTransport.DISCOVER, Bundle().apply {
                                    putParcelable("socket", fd)
                                    putString("host", host)
                                }).getString("pin") ?: error("No host fingerprint")
                            }
                        }
                    }
                }
                result.onSuccess { promise.resolve(it) }.onFailure {
                    promise.reject("E_MMD_SSH_DISCOVERY", "Could not read the SSH host key.")
                }
            }
        } catch (_: java.util.concurrent.RejectedExecutionException) {
            promise.reject("E_MMD_SSH_BUSY", "A host key lookup is already in progress.")
        }
    }

    @ReactMethod fun connect(host: String, port: Int, username: String, password: String,
        expectedFingerprint: String, promise: Promise) {
        main.post {
            if (!supported()) {
                promise.reject("E_MMD_SSH_UNSUPPORTED", "MMD SSH requires Android 8 or later and a supported native architecture.")
                return@post
            }
            if (consent != null) {
                promise.reject("E_MMD_SSH_BUSY", "A VPN request is already in progress.")
                return@post
            }
            val config = MmdSshProfile.create(host, port, username, password, expectedFingerprint)
            if (config == null) {
                promise.reject("E_MMD_SSH_PROFILE", "SSH tunnel settings are invalid.")
                return@post
            }
            try {
                val intent = VpnService.prepare(context)
                if (intent == null) request(MmdSshIpc.START, promise, config)
                else {
                    val activity = context.currentActivity ?: error("No active view")
                    val pending = Consent(config, promise)
                    consent = pending
                    val timer = Runnable {
                        if (consent === pending) {
                            clearConsent()?.promise?.reject("E_MMD_SSH_CONSENT", "VPN consent timed out.")
                        }
                    }
                    consentTimer = timer
                    main.postDelayed(timer, 60000L)
                    activity.startActivityForResult(intent, MmdSshIpc.CONSENT)
                }
            } catch (_: Exception) {
                clearConsent()
                promise.reject("E_MMD_SSH_RUNTIME", "Could not request VPN consent.")
            }
        }
    }

    @ReactMethod fun status(promise: Promise) {
        if (!supported()) { promise.resolve("unsupported"); return }
        main.post {
            if (consent != null) promise.resolve("connecting") else request(MmdSshIpc.STATUS, promise)
        }
    }

    @ReactMethod fun rates(promise: Promise) {
        if (!supported()) { promise.resolve(null); return }
        main.post {
            if (consent != null) promise.resolve(null) else request(MmdSshIpc.RATES, promise)
        }
    }

    @ReactMethod fun disconnect(promise: Promise) {
        if (!supported()) { promise.resolve(true); return }
        main.post {
            clearConsent()?.promise?.reject("E_MMD_SSH_CANCELLED", "VPN connection was cancelled.")
            request(MmdSshIpc.STOP, promise)
        }
    }

    private fun clearConsent(): Consent? {
        consentTimer?.let(main::removeCallbacks)
        consentTimer = null
        return consent.also { consent = null }
    }

    private fun request(operation: Int, promise: Promise, config: MmdSshProfile? = null) {
        val intent = Intent(context, MmdSshVpnService::class.java).setAction(MmdSshIpc.ACTION)
        val passive = operation != MmdSshIpc.START
        fun present() = AvaStartedService.started(context, MmdSshVpnService::class.java.name)
        if (passive && present() == false) {
            when (operation) {
                MmdSshIpc.STATUS -> promise.resolve("disconnected")
                MmdSshIpc.STOP -> promise.resolve(true)
                else -> promise.resolve(null)
            }
            return
        }
        var finished = false
        var attemptedBind = false
        lateinit var connection: ServiceConnection
        lateinit var timeout: Runnable
        fun finish(result: String? = null, error: String? = null, rates: Bundle? = null) {
            if (finished) return
            finished = true
            main.removeCallbacks(timeout)
            if (attemptedBind) runCatching { context.unbindService(connection) }
            if (operation == MmdSshIpc.RATES) promise.resolve(rates?.let { sample ->
                Arguments.createMap().apply {
                    putDouble("up", sample.getDouble("up"))
                    putDouble("down", sample.getDouble("down"))
                    putDouble("at", sample.getLong("at").toDouble())
                    putString("session", sample.getString("session"))
                    if (sample.containsKey("upBytes")) putDouble("upBytes", sample.getLong("upBytes").toDouble())
                    if (sample.containsKey("downBytes")) putDouble("downBytes", sample.getLong("downBytes").toDouble())
                }
            })
            else if (error != null) promise.reject(error, "SSH tunnel operation did not complete.")
            else if (operation == MmdSshIpc.STATUS) promise.resolve(result ?: "disconnected")
            else promise.resolve(if (operation == MmdSshIpc.START) result == "connected" else result == "disconnected")
        }
        val messenger = Messenger(Handler(Looper.getMainLooper()) { reply ->
            if (reply.sendingUid == context.applicationInfo.uid) {
                finish(reply.data.getString("state"), reply.data.getString("error"), reply.data.getBundle("rates"))
            }
            true
        })
        fun unavailable() {
            if (operation == MmdSshIpc.STATUS) finish(if (present() == false) "disconnected" else "unknown")
            else if (operation == MmdSshIpc.RATES) finish()
            else if (operation == MmdSshIpc.STOP && present() == false) finish("disconnected")
            else finish(error = "E_MMD_SSH_RUNTIME")
        }
        timeout = Runnable {
            if (operation == MmdSshIpc.START) {
                // Cancel a local attempt that did not respond; no credentials in Intent.
                runCatching { context.stopService(intent) }
            }
            if (passive) unavailable() else finish(error = "E_MMD_SSH_TIMEOUT")
        }
        connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, binder: IBinder) {
                if (finished) return
                try {
                    Messenger(binder).send(Message.obtain(null, operation).apply {
                        replyTo = messenger
                        if (config != null) data = config.bundle()
                    })
                } catch (_: Exception) { unavailable() }
            }
            override fun onServiceDisconnected(name: ComponentName) {
                unavailable()
            }
            override fun onNullBinding(name: ComponentName) { unavailable() }
            override fun onBindingDied(name: ComponentName) { unavailable() }
        }
        try {
            if (operation == MmdSshIpc.START) ContextCompat.startForegroundService(context, intent)
            attemptedBind = true
            // Status/stop/metrics never instantiate an idle service.
            if (!context.bindService(intent, connection, if(passive) 0 else Context.BIND_AUTO_CREATE)) {
                unavailable()
            } else main.postDelayed(timeout, if (operation == MmdSshIpc.START) 45000L else if (operation == MmdSshIpc.STOP) 17000L else 6000L)
        } catch (_: Exception) { unavailable() }
    }

    override fun invalidate() {
        context.removeActivityEventListener(listener)
        discovery.shutdownNow()
        main.post { clearConsent()?.promise?.reject("E_MMD_SSH_CANCELLED", "The view closed.") }
        super.invalidate()
    }
}
