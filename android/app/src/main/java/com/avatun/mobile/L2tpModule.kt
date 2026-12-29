package com.avatun.mobile

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.net.URI

internal data class L2tpEndpoint(val host: String)

internal fun parseL2tpEndpoint(server: String): L2tpEndpoint? = runCatching {
    val value = server.trim()
    require(value.length in 1..253 && value.all { it.code in 33..126 })
    val uri = URI("l2tp://$value")
    require(uri.host != null && uri.userInfo == null && uri.port == -1)
    require(uri.rawPath == "" && uri.rawQuery == null && uri.rawFragment == null)
    require(!uri.host.contains(':') && !uri.host.contains('%'))
    require(uri.host.matches(Regex("[A-Za-z0-9._-]+")))
    L2tpEndpoint(uri.host)
}.getOrNull()

internal class L2tpRequest(val endpoint: L2tpEndpoint, val user: String,
                           var password: String?, var psk: String?, val promise: Promise) {
    fun wipe() { password = null; psk = null }
    fun reject(code: String) {
        wipe()
        promise.reject(code, "L2TP/IPsec connection failed.")
    }
}

class L2tpPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> = listOf(L2tpModule(reactContext))
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class L2tpModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val main = Handler(Looper.getMainLooper())
    private var consent: L2tpRequest? = null
    private var consentOpen = false
    private companion object { const val REQUEST = 6757 }

    private val listener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != REQUEST || !consentOpen) return
            consentOpen = false
            val request = consent ?: return
            consent = null
            if (resultCode == Activity.RESULT_OK) start(request)
            else request.reject("E_L2TP_CONSENT")
        }
    }

    init { context.addActivityEventListener(listener) }

    override fun getName() = "AvaL2tp"

    @ReactMethod fun capability(promise: Promise) = promise.resolve(Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)

    @ReactMethod fun status(promise: Promise) = main.post {
        promise.resolve(if (consent != null) "connecting" else L2tpVpnService.state)
    }.let { Unit }

    @ReactMethod fun diagnostic(promise: Promise) = main.post {
        promise.resolve(L2tpVpnService.diagnostic)
    }.let { Unit }

    @ReactMethod fun rates(promise: Promise) {
        main.post {
            promise.resolve(L2tpVpnService.liveRates()?.let { rate ->
                Arguments.createMap().apply {
                    putDouble("up", rate.up)
                    putDouble("down", rate.down)
                    putDouble("at", rate.at.toDouble())
                    putString("session", rate.session)
                    putDouble("upBytes", rate.upBytes.toDouble())
                    putDouble("downBytes", rate.downBytes.toDouble())
                }
            })
        }
    }

    @ReactMethod fun stats(promise: Promise) = rates(promise)

    @ReactMethod fun connect(server: String, username: String, password: String, psk: String, promise: Promise) {
        val endpoint = parseL2tpEndpoint(server)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || endpoint == null ||
            MmdSubscription.validL2tpArgs(server, username, password, psk) == null) {
            promise.reject("E_L2TP_INPUT", "Invalid L2TP settings.")
            return
        }
        main.post {
            val request = L2tpRequest(endpoint, username, password, psk, promise)
            if (consentOpen || L2tpVpnService.busy() || QuickVpnTileState.vpns(context).isNotEmpty()) return@post request.reject("E_BUSY")
            val activity = context.currentActivity
            if (activity == null || activity.isFinishing || activity.isDestroyed) return@post request.reject("E_L2TP_CONSENT")
            try {
                val intent = VpnService.prepare(activity)
                if (intent == null) start(request)
                else {
                    consent = request
                    consentOpen = true
                    activity.startActivityForResult(intent, REQUEST)
                    main.postDelayed({
                        if (consent === request) {
                            consent = null
                            consentOpen = false
                            request.reject("E_L2TP_CONSENT")
                        }
                    }, 60_000)
                }
            } catch (_: Exception) {
                consentOpen = false
                consent = null
                request.reject("E_L2TP_CONSENT")
            }
        }
    }

    private fun start(request: L2tpRequest) {
        if (QuickVpnTileState.vpns(context).isNotEmpty() || !L2tpVpnService.enqueue(request)) return request.reject("E_BUSY")
        val intent = Intent(context, L2tpVpnService::class.java).setAction(L2tpVpnService.ACTION_START)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
            else context.startService(intent)
            main.postDelayed({ L2tpVpnService.expire(request) }, 8000)
        } catch (_: Exception) {
            L2tpVpnService.expire(request)
        }
    }

    @ReactMethod fun disconnect(promise: Promise) {
        main.post {
            consent?.reject("E_L2TP_CANCELLED")
            consent = null
            consentOpen = false
            L2tpVpnService.cancel { promise.resolve(true) }
        }
    }

    override fun invalidate() {
        context.removeActivityEventListener(listener)
        main.post {
            consent?.reject("E_L2TP_CANCELLED")
            consent = null
        }
        super.invalidate()
    }
}
