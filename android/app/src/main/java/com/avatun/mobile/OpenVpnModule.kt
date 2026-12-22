package com.avatun.mobile

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.Keep
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.util.concurrent.Executors

class OpenVpnPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(OpenVpnModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

@Keep
internal object OpenVpnNative {
    private val ready = runCatching { System.loadLibrary("avaopenvpn"); nativeProbe() == 1 }.getOrDefault(false)
    fun usable(): Boolean = ready
    external fun nativeProbe(): Int
    external fun nativeRun(callback: OpenVpnVpnService, profile: ByteArray, username: ByteArray, password: ByteArray): Int
    external fun nativeStop()
}

internal class OpenVpnRequest(val profile: ByteArray, val user: ByteArray, val password: ByteArray, private var promise: Promise?) {
    fun wipe() { profile.fill(0); user.fill(0); password.fill(0) }
    fun success() { promise?.resolve(true); promise = null }
    fun failure(code: String) { promise?.reject(code, "OpenVPN: $code"); promise = null }
}

class OpenVpnModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val main = Handler(Looper.getMainLooper())
    private val profileStore by lazy { OpenVpnProfileStore(context) }
    private var consent: OpenVpnRequest? = null
    private var consentShowing = false
    private companion object {
        const val REQUEST = 6748
        val profileWorker = Executors.newSingleThreadExecutor()
    }

    private val listener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != REQUEST || !consentShowing) return
            consentShowing = false
            val req = consent ?: return
            consent = null
            if (resultCode == Activity.RESULT_OK) start(req)
            else { req.wipe(); req.failure("E_OVPN_CONSENT") }
        }
    }

    init { context.addActivityEventListener(listener) }

    override fun getName() = "AvaOpenVpn"

    @ReactMethod
    fun capability(promise: Promise) { promise.resolve(OpenVpnNative.usable()) }

    @ReactMethod
    fun status(promise: Promise) {
        main.post { promise.resolve(if (consent != null) "connecting" else OpenVpnVpnService.state) }
    }

    @ReactMethod
    fun rates(promise: Promise) {
        main.post {
            promise.resolve(OpenVpnVpnService.liveRates()?.let { rate ->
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

    @ReactMethod
    fun loadSavedProfile(promise: Promise) = accessProfile(promise) {
        profileStore.restore()?.let(::savedMetadata)
    }

    /** The home screen needs readiness, not the saved profile or its credentials. */
    @ReactMethod
    fun savedProfileSummary(promise: Promise) = accessProfile(promise) {
        profileStore.restore()?.let { saved ->
            Arguments.createMap().apply {
                putBoolean("hasPassword", saved.password.isNotEmpty())
                putBoolean("canConnect", saved.password.isNotEmpty() || !openVpnRequiresCredentials(saved.profile))
                val bytes = (saved.profile + "\u0000" + saved.username).toByteArray(Charsets.UTF_8)
                try {
                    putString("fingerprint", java.security.MessageDigest.getInstance("SHA-256").digest(bytes)
                        .joinToString("") { "%02x".format(it.toInt() and 0xff) })
                } finally { bytes.fill(0) }
            }
        }
    }

    /** The selected stored profile and matching credentials stay in the native layer. */
    @ReactMethod
    fun connectStoredProfile(promise: Promise) {
        profileWorker.execute {
            val saved = try { profileStore.restore() }
            catch (_: Exception) {
                return@execute promise.reject("E_OVPN_SAVED_PROFILE", "Cannot access the saved OpenVPN profile.")
            }
            if (saved == null) promise.reject("E_OVPN_SAVED_PROFILE", "No saved OpenVPN profile.")
            else connect(saved.profile, saved.username, saved.password, promise)
        }
    }

    /** Validate a user-selected or pasted file before showing it as ready. */
    @ReactMethod
    fun prepareProfile(config: String, promise: Promise) {
        profileWorker.execute {
            val profile = importOpenVpnProfile(config)
            if (profile == null) promise.reject("E_OVPN_PROFILE", "Use a self-contained OpenVPN TUN profile.")
            else promise.resolve(Arguments.createMap().apply {
                putString("config", profile.config)
                putString("username", profile.username)
                putString("password", profile.password)
            })
        }
    }

    @ReactMethod
    fun saveProfile(config: String, username: String, password: String, promise: Promise) = accessProfile(promise) {
        savedMetadata(profileStore.save(config, username, password))
    }

    private fun savedMetadata(saved: OpenVpnProfileStore.Saved) = Arguments.createMap().apply {
        putString("config", saved.profile)
        putString("username", saved.username)
        putBoolean("hasPassword", saved.password.isNotEmpty())
    }

    @ReactMethod
    fun connectSaved(config: String, username: String, promise: Promise) {
        profileWorker.execute {
            val password = try { profileStore.credentialsFor(config, username) }
            catch (_: Exception) {
                return@execute promise.reject("E_OVPN_SAVED_PROFILE", "Cannot access the saved OpenVPN profile.")
            }
            if (password == null) promise.reject("E_OVPN_CREDENTIALS", "Saved credentials do not match this profile.")
            else connect(config, username, password, promise)
        }
    }

    @ReactMethod
    fun forgetProfile(promise: Promise) = accessProfile(promise) {
        profileStore.forget()
        true
    }

    private fun accessProfile(promise: Promise, run: () -> Any?) {
        profileWorker.execute {
            try { promise.resolve(run()) }
            catch (_: OpenVpnProfileStore.InvalidProfile) {
                promise.reject("E_OVPN_PROFILE", "Use a self-contained OpenVPN TUN profile.")
            }
            catch (_: OpenVpnProfileStore.CredentialsRequired) {
                promise.reject("E_OVPN_CREDENTIALS", "Enter credentials for this OpenVPN profile.")
            }
            catch (_: Exception) {
                promise.reject("E_OVPN_SAVED_PROFILE", "Cannot access the saved OpenVPN profile.")
            }
        }
    }

    @ReactMethod
    fun connect(config: String, username: String, password: String, promise: Promise) {
        if (!OpenVpnNative.usable()) return promise.reject("E_OVPN_UNAVAILABLE", "OpenVPN engine unavailable")
        val normalized = validateOpenVpnProfile(config)
            ?: return promise.reject("E_OVPN_PROFILE", "OpenVPN profile rejected; use a self-contained, securely authenticated TUN profile")
        if ((username.isEmpty() != password.isEmpty()) || (openVpnRequiresCredentials(normalized) && password.isEmpty()) ||
            !validOpenVpnSecret(username, 256) || !validOpenVpnSecret(password, 1024)) {
            return promise.reject("E_OVPN_CREDENTIALS", "Invalid OpenVPN credentials")
        }
        val req = OpenVpnRequest(normalized.toByteArray(Charsets.UTF_8), username.toByteArray(Charsets.UTF_8), password.toByteArray(Charsets.UTF_8), promise)
        main.post {
            if (consentShowing || OpenVpnVpnService.busy()) {
                req.wipe(); req.failure("E_OVPN_BUSY"); return@post
            }
            try {
                val activity = context.currentActivity
                if (activity == null || activity.isFinishing) {
                    req.wipe(); req.failure("E_OVPN_CONSENT"); return@post
                }
                val intent = VpnService.prepare(activity)
                if (intent == null) start(req)
                else {
                    consent = req
                    consentShowing = true
                    activity.startActivityForResult(intent, REQUEST)
                    main.postDelayed({
                        if (consent === req) {
                            consent = null
                            req.wipe(); req.failure("E_OVPN_CONSENT")
                        }
                    }, 60_000)
                }
            } catch (_: Exception) {
                consent = null
                consentShowing = false
                req.wipe(); req.failure("E_OVPN_CONSENT")
            }
        }
    }

    @ReactMethod
    fun disconnect(promise: Promise) {
        main.post {
            consent?.let { it.wipe(); it.failure("E_OVPN_CANCELLED") }
            consent = null
            OpenVpnVpnService.cancel { promise.resolve(true) }
        }
    }

    private fun start(req: OpenVpnRequest) {
        if (!OpenVpnVpnService.enqueue(req)) { req.wipe(); req.failure("E_OVPN_BUSY"); return }
        val intent = Intent(context, OpenVpnVpnService::class.java).setAction(OpenVpnVpnService.START)
        try {
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
            else context.startService(intent)
            main.postDelayed({ OpenVpnVpnService.expire(req) }, 8000)
        } catch (_: Exception) {
            OpenVpnVpnService.expire(req)
        }
    }
}

internal fun validOpenVpnSecret(value: String, maxBytes: Int): Boolean =
    value.length <= maxBytes && value.none { it.code < 32 || it.code == 127 } &&
        value.toByteArray(Charsets.UTF_8).let { bytes -> try { bytes.size <= maxBytes } finally { bytes.fill(0) } }
