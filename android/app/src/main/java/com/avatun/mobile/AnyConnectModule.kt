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
import java.util.concurrent.Executors
import org.infradead.libopenconnect.LibOpenConnect

class AnyConnectPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(AnyConnectModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

internal class OcRequest(val url: String, val user: String, var password: String?, val result: Promise) {
    fun reject(code: String) {
        password = null
        result.reject(code, "AnyConnect: $code")
    }
}

class AnyConnectModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val main = Handler(Looper.getMainLooper())
    private var consent: OcRequest? = null
    private var consentDialog = false
    private var pendingStoredConnect: Promise? = null // Main thread only.
    private val credentials by lazy { AnyConnectCredentialStore(context) }
    private val credentialWorker = Executors.newSingleThreadExecutor()
    private companion object { const val REQUEST = 6744 }

    private val listener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != REQUEST || !consentDialog) return
            consentDialog = false
            val req = consent ?: return
            consent = null
            if (resultCode == Activity.RESULT_OK) start(req) else req.reject("E_OC_CONSENT")
        }
    }

    init { context.addActivityEventListener(listener) }

    override fun getName() = "AvaAnyConnect"
    @ReactMethod fun capability(promise: Promise) {
        promise.resolve(Build.SUPPORTED_ABIS.contains("arm64-v8a") &&
            runCatching { LibOpenConnect.getSupportedProtocols().any { it.name == "anyconnect" } }.getOrDefault(false))
    }

    @ReactMethod fun status(promise: Promise) {
        main.post { promise.resolve(if (consent != null || pendingStoredConnect != null) "connecting" else AnyConnectVpnService.state) }
    }

    @ReactMethod fun rates(promise: Promise) {
        main.post {
            promise.resolve(AnyConnectVpnService.liveRates()?.let { rate ->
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

    @ReactMethod fun remembered(promise: Promise) {
        credentialTask(promise) {
            val metadata = credentials.metadata()
            promise.resolve(metadata?.let { row ->
                Arguments.createMap().apply {
                    putString("server", row.server)
                    putString("username", row.username)
                }
            })
        }
    }

    @ReactMethod fun saveRemembered(server: String, user: String, password: String, promise: Promise) {
        val url = parseServer(server)
        if (url == null || !validOcUser(user) || !validOcPassword(password)) return reject(promise, "E_OC_INPUT")
        credentialTask(promise) { credentials.save(url, user, password); promise.resolve(true) }
    }

    @ReactMethod fun editRemembered(
        originalServer: String, originalUser: String,
        server: String, user: String, replacementPassword: String?,
        promise: Promise,
    ) {
        val originalUrl = parseServer(originalServer)
        val url = parseServer(server)
        val password = replacementPassword?.takeIf { it.isNotEmpty() }
        if (originalUrl == null || url == null || !validOcUser(originalUser) || !validOcUser(user) ||
            (password != null && !validOcPassword(password))) return reject(promise, "E_OC_INPUT")
        credentialTask(promise) {
            try {
                val row = credentials.edit(
                    AnyConnectCredentialStore.Metadata(originalUrl, originalUser),
                    AnyConnectCredentialStore.Metadata(url, user), password,
                )
                promise.resolve(Arguments.createMap().apply {
                    putString("server", row.server)
                    putString("username", row.username)
                })
            } catch (e: AnyConnectCredentialStore.EditRejected) { reject(promise, e.code) }
        }
    }

    @ReactMethod fun forgetRemembered(promise: Promise) {
        main.post {
            cancelStoredLookup()
            credentialTask(promise) { credentials.forget(); promise.resolve(true) }
        }
    }

    @ReactMethod fun connectRemembered(server: String, user: String, promise: Promise) {
        val url = parseServer(server)
        if (url == null || !validOcUser(user)) return reject(promise, "E_OC_INPUT")
        main.post {
            if (consentDialog || pendingStoredConnect != null || AnyConnectVpnService.busy()) {
                return@post reject(promise, "E_BUSY")
            }
            pendingStoredConnect = promise
            try {
                credentialWorker.execute {
                    val saved = runCatching { credentials.passwordFor(url, user) }
                    main.post deliver@{
                        if (pendingStoredConnect !== promise) return@deliver
                        pendingStoredConnect = null
                        if (saved.isFailure) return@deliver reject(promise, "E_OC_SAVED_ACCESS")
                        val password = saved.getOrNull() ?: return@deliver reject(promise, "E_OC_SAVED_MISMATCH")
                        connectValidated(url, user, password, promise)
                    }
                }
            } catch (_: Exception) {
                pendingStoredConnect = null
                reject(promise, "E_OC_SAVED_ACCESS")
            }
        }
    }

    private fun credentialTask(promise: Promise, block: () -> Unit) {
        try {
            credentialWorker.execute {
                try { block() } catch (_: Exception) { reject(promise, "E_OC_SAVED_ACCESS") }
            }
        } catch (_: Exception) { reject(promise, "E_OC_SAVED_ACCESS") }
    }

    @ReactMethod fun connect(server: String, user: String, password: String, promise: Promise) {
        val url = parseServer(server)
        if (url == null || !validOcUser(user) || !validOcPassword(password)) return reject(promise, "E_OC_INPUT")
        main.post { connectValidated(url, user, password, promise) }
    }

    private fun connectValidated(url: String, user: String, password: String, promise: Promise) {
        if (consentDialog || pendingStoredConnect != null || AnyConnectVpnService.busy()) {
            return reject(promise, "E_BUSY")
        }
        val req = OcRequest(url, user, password, promise)
        try {
            val activity = context.currentActivity
            if (activity == null || activity.isFinishing) return req.reject("E_OC_CONSENT")
            val intent = VpnService.prepare(activity)
            if (intent == null) start(req)
            else {
                consent = req
                consentDialog = true
                activity.startActivityForResult(intent, REQUEST)
                main.postDelayed({
                    if (consent === req) {
                        consent = null
                        // Do not open a second dialog while the first result is outstanding.
                        req.reject("E_OC_CONSENT")
                    }
                }, 60_000)
            }
        } catch (_: Exception) {
            consentDialog = false
            consent = null
            req.reject("E_OC_CONSENT")
        }
    }

    private fun cancelStoredLookup() {
        pendingStoredConnect?.let { reject(it, "E_OC_CANCELLED") }
        pendingStoredConnect = null
    }

    private fun reject(promise: Promise, code: String) {
        promise.reject(code, "AnyConnect: $code")
    }

    private fun start(req: OcRequest) {
        if (!AnyConnectVpnService.enqueue(req)) return req.reject("E_BUSY")
        val intent = Intent(context, AnyConnectVpnService::class.java).setAction(AnyConnectVpnService.START)
        try {
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
            else context.startService(intent)
            main.postDelayed({ AnyConnectVpnService.expire(req) }, 8000)
        } catch (_: Exception) {
            AnyConnectVpnService.expire(req)
        }
    }

    @ReactMethod fun disconnect(promise: Promise) {
        main.post {
            cancelStoredLookup()
            consent?.reject("E_OC_CANCELLED")
            consent = null
            AnyConnectVpnService.cancel { promise.resolve(true) }
        }
    }

    override fun invalidate() {
        context.removeActivityEventListener(listener)
        credentialWorker.shutdown()
        main.post { cancelStoredLookup(); consent?.reject("E_OC_CANCELLED"); consent = null }
        super.invalidate()
    }
}

internal fun validOcUser(value: String) = value.length in 1..256 && !value.isBlank() && value.none(Char::isISOControl)
internal fun validOcPassword(value: String) = value.length in 1..1024 && value.none(Char::isISOControl)

internal fun parseServer(input: String): String? = runCatching {
    val value = input.trim()
    require(value.length in 1..1024 && value.none { it.isWhitespace() || it.isISOControl() })
    val uri = URI(if (value.contains("://")) value else "https://$value")
    require(uri.scheme.equals("https", true) && uri.host != null && uri.rawUserInfo == null &&
        uri.rawQuery == null && uri.rawFragment == null && (uri.port == -1 || uri.port in 1..65535))
    require(uri.rawAuthority.matches(Regex("^[A-Za-z0-9.\\-:\\[\\]]+$")))
    val path = uri.rawPath.orEmpty()
    require(path.matches(Regex("^(/[A-Za-z0-9._~/-]*)?$")) &&
        !path.startsWith("//") && path.split('/').none { it == "." || it == ".." })
    "https://${uri.rawAuthority}$path"
}.getOrNull()
