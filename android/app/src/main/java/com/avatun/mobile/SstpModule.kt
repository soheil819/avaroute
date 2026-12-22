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

internal data class SstpEndpoint(val host: String, val port: Int, val authority: String)
internal class SstpRequest(val endpoint: SstpEndpoint, val user: String, var password: String?, val promise: Promise) {
    fun reject(code: String) {
        password = null
        promise.reject(code, "SSTP connection failed.")
    }
}

internal fun parseSstpEndpoint(server: String): SstpEndpoint? = runCatching {
    val value = server.trim()
    require(value.length in 1..512 && value.all { it.code in 33..126 })
    val uri = URI(if (value.contains("://")) value else "https://$value")
    require(uri.scheme.equals("https", true) || uri.scheme.equals("sstp", true))
    require(uri.host != null && uri.userInfo == null && uri.rawQuery == null && uri.rawFragment == null)
    require(uri.rawPath == null || uri.rawPath == "" || uri.rawPath == "/")
    val host = uri.host.removeSurrounding("[", "]")
    val port = if (uri.port == -1) 443 else uri.port
    require(port in 1..65535)
    val hostText = if (host.contains(':')) "[$host]" else host
    SstpEndpoint(host, port, if (port == 443) hostText else "$hostText:$port")
}.getOrNull()

class SstpPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> = listOf(SstpModule(reactContext))
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class SstpModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val main = Handler(Looper.getMainLooper())
    private var consent: SstpRequest? = null
    private var consentOpen = false
    private companion object { const val REQUEST = 6755 }

    private val listener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != REQUEST || !consentOpen) return
            consentOpen = false
            val request = consent ?: return
            consent = null
            if (resultCode == Activity.RESULT_OK) start(request)
            else request.reject("E_SSTP_CONSENT")
        }
    }

    init { context.addActivityEventListener(listener) }

    override fun getName() = "AvaSstp"

    @ReactMethod fun capability(promise: Promise) = promise.resolve(true)

    @ReactMethod fun status(promise: Promise) = main.post {
        promise.resolve(if (consent != null) "connecting" else SstpVpnService.state)
    }.let { Unit }

    @ReactMethod fun rates(promise: Promise) {
        main.post {
            promise.resolve(SstpVpnService.liveRates()?.let { rate ->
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

    @ReactMethod fun connect(server: String, username: String, password: String, promise: Promise) {
        val endpoint = parseSstpEndpoint(server)
        if (endpoint == null || username.length !in 1..128 || username.any { it.code !in 32..126 } || username.isBlank() ||
            password.length !in 1..256 || password.any { it.isISOControl() }) {
            promise.reject("E_SSTP_INPUT", "Invalid SSTP settings.")
            return
        }
        main.post {
            val request = SstpRequest(endpoint, username, password, promise)
            if (consentOpen || SstpVpnService.busy()) return@post request.reject("E_BUSY")
            val activity = context.currentActivity
            if (activity == null || activity.isFinishing || activity.isDestroyed) return@post request.reject("E_SSTP_CONSENT")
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
                            request.reject("E_SSTP_CONSENT")
                        }
                    }, 60_000)
                }
            } catch (_: Exception) {
                consentOpen = false
                consent = null
                request.reject("E_SSTP_CONSENT")
            }
        }
    }

    private fun start(request: SstpRequest) {
        if (!SstpVpnService.enqueue(request)) return request.reject("E_BUSY")
        val intent = Intent(context, SstpVpnService::class.java).setAction(SstpVpnService.ACTION_START)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
            else context.startService(intent)
            main.postDelayed({ SstpVpnService.expire(request) }, 8000)
        } catch (_: Exception) {
            SstpVpnService.expire(request)
        }
    }

    @ReactMethod fun disconnect(promise: Promise) {
        main.post {
            consent?.reject("E_SSTP_CANCELLED")
            consent = null
            SstpVpnService.cancel { promise.resolve(true) }
        }
    }

    override fun invalidate() {
        context.removeActivityEventListener(listener)
        main.post {
            consent?.reject("E_SSTP_CANCELLED")
            consent = null
        }
        super.invalidate()
    }
}
