package com.avatun.mobile

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import androidx.core.content.ContextCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class SshVpnPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(SshVpnModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class SshVpnModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val main = Handler(Looper.getMainLooper())
    private class Consent(val config: String, val promise: Promise)
    private var consent: Consent? = null // never serialized to disk or placed in activity intent
    private var consentTimer: Runnable? = null
    private val listener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != SshVpnIpc.CONSENT) return
            val pending = clearConsent() ?: return
            if (resultCode == Activity.RESULT_OK) request(SshVpnIpc.START, pending.promise, pending.config)
            else pending.promise.reject("E_SSH_CONSENT", "VPN consent was denied.")
        }
    }

    init { context.addActivityEventListener(listener) }

    override fun getName() = "AvaSshVpn"
    private fun supported() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && XrayCapabilities.supported(Build.VERSION.SDK_INT, Build.SUPPORTED_ABIS)

    @ReactMethod fun capability(promise: Promise) { promise.resolve(supported()) }

    @ReactMethod fun connect(configJson: String, promise: Promise) {
        main.post {
            if (!supported()) {
                promise.reject("E_SSH_UNSUPPORTED", "SSH TUN requires Android 8 or later and a supported native architecture.")
                return@post
            }
            if (consent != null) {
                promise.reject("E_SSH_BUSY", "A VPN request is already in progress.")
                return@post
            }
            try { SshVpnProfile.parse(configJson) } catch (_: Exception) {
                promise.reject("E_SSH_PROFILE", "SSH tunnel settings are invalid.")
                return@post
            }
            try {
                val intent = VpnService.prepare(context)
                if (intent == null) request(SshVpnIpc.START, promise, configJson)
                else {
                    val activity = context.currentActivity ?: error("No active view")
                    val pending = Consent(configJson, promise)
                    consent = pending
                    val timer = Runnable {
                        if (consent === pending) {
                            clearConsent()?.promise?.reject("E_SSH_CONSENT", "VPN consent timed out.")
                        }
                    }
                    consentTimer = timer
                    main.postDelayed(timer, 60000L)
                    activity.startActivityForResult(intent, SshVpnIpc.CONSENT)
                }
            } catch (_: Exception) {
                clearConsent()
                promise.reject("E_SSH_RUNTIME", "Could not request VPN consent.")
            }
        }
    }

    @ReactMethod fun status(promise: Promise) {
        if (!supported()) { promise.resolve("unsupported"); return }
        main.post {
            if (consent != null) promise.resolve("connecting") else request(SshVpnIpc.STATUS, promise)
        }
    }

    @ReactMethod fun disconnect(promise: Promise) {
        if (!supported()) { promise.resolve("disconnected"); return }
        main.post {
            clearConsent()?.promise?.reject("E_SSH_CANCELLED", "VPN connection was cancelled.")
            request(SshVpnIpc.STOP, promise)
        }
    }

    private fun clearConsent(): Consent? {
        consentTimer?.let(main::removeCallbacks)
        consentTimer = null
        return consent.also { consent = null }
    }

    private fun request(operation: Int, promise: Promise, config: String? = null) {
        val intent = Intent(context, SshVpnService::class.java).setAction(SshVpnIpc.ACTION)
        val passive = operation != SshVpnIpc.START
        fun present() = AvaStartedService.started(context, SshVpnService::class.java.name)
        if (passive && present() == false) {
            when (operation) {
                SshVpnIpc.STATUS -> promise.resolve("disconnected")
                SshVpnIpc.STOP -> promise.resolve("disconnected")
                else -> promise.resolve(null)
            }
            return
        }
        var finished = false
        var attemptedBind = false
        lateinit var connection: ServiceConnection
        lateinit var timeout: Runnable
        fun finish(result: String? = null, error: String? = null) {
            if (finished) return
            finished = true
            main.removeCallbacks(timeout)
            if (attemptedBind) runCatching { context.unbindService(connection) }
            if (error != null) promise.reject(error, "SSH tunnel operation did not complete.")
            else promise.resolve(result ?: "disconnected")
        }
        val messenger = Messenger(Handler(Looper.getMainLooper()) { reply ->
            if (reply.sendingUid == context.applicationInfo.uid) {
                finish(reply.data.getString("state"), reply.data.getString("error"))
            }
            true
        })
        fun unavailable() {
            if (operation == SshVpnIpc.STATUS) finish(if (present() == false) "disconnected" else "unknown")

            else if (operation == SshVpnIpc.STOP && present() == false) finish("disconnected")
            else finish(error = "E_SSH_RUNTIME")
        }
        timeout = Runnable {
            if (operation == SshVpnIpc.START) {
                // Cancel a local attempt that did not respond; no credentials in Intent.
                runCatching { context.stopService(intent) }
            }
            if (passive) unavailable() else finish(error = "E_SSH_TIMEOUT")
        }
        connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, binder: IBinder) {
                if (finished) return
                try {
                    Messenger(binder).send(Message.obtain(null, operation).apply {
                        replyTo = messenger
                        if (config != null) data = Bundle().apply { putString("config", config) }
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
            if (operation == SshVpnIpc.START) ContextCompat.startForegroundService(context, intent)
            attemptedBind = true
            // Status/stop/metrics never instantiate an idle service.
            if (!context.bindService(intent, connection, if(passive) 0 else Context.BIND_AUTO_CREATE)) {
                unavailable()
            } else main.postDelayed(timeout, if (operation == SshVpnIpc.START) 45000L else if (operation == SshVpnIpc.STOP) 17000L else 6000L)
        } catch (_: Exception) { unavailable() }
    }

    override fun invalidate() {
        context.removeActivityEventListener(listener)
        main.post { clearConsent()?.promise?.reject("E_SSH_CANCELLED", "The view closed.") }
        super.invalidate()
    }
}
