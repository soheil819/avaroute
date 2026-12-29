package com.avatun.mobile

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Ikev2VpnProfile
import android.net.VpnManager
import android.net.VpnProfileState
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class Ikev2Package : ReactPackage {
  // React Native reflects on every method of a registered module, including private
  // signatures. VpnManager does not exist before API 30, so an in-method SDK guard
  // cannot prevent NoClassDefFoundError when the JavaScript runtime looks up AvaIkev2.
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) listOf(Ikev2Module(context))
    else emptyList()
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

@androidx.annotation.RequiresApi(Build.VERSION_CODES.R)
class Ikev2Module(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val ui = Handler(Looper.getMainLooper())
  private var pending: Promise? = null
  private var observedFailure = false
  private var requestCounter = 0x4A00
  private var consentRequest = 0
  private val consentTimeout = Runnable {
    val waiting = pending ?: return@Runnable
    pending = null
    manager()?.let { removeProfile(it) }
    waiting.reject("E_IKEV2_CONSENT_TIMEOUT", "VPN consent expired.")
  }

  private val listener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
      if (requestCode != consentRequest) return
      val waiting = pending ?: return
      pending = null
      ui.removeCallbacks(consentTimeout)
      val vpn = manager() ?: run {
        waiting.reject("E_IKEV2_UNAVAILABLE", "Android IKEv2 is unavailable.")
        return
      }
      if (resultCode != Activity.RESULT_OK) {
        val removed = removeProfile(vpn)
        waiting.reject(if (removed) "E_IKEV2_CONSENT_DENIED" else "E_IKEV2_CLEANUP", "VPN permission was not granted.")
      } else {
        start(vpn, waiting)
      }
    }
  }

  init { context.addActivityEventListener(listener) }

  override fun getName() = "AvaIkev2"

  private fun manager(): VpnManager? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_IPSEC_TUNNELS)) {
      context.getSystemService(VpnManager::class.java)
    } else null

  @ReactMethod
  fun capability(promise: Promise) = promise.resolve(manager() != null)

  @ReactMethod
  fun connect(server: String, identity: String, username: String, password: String, promise: Promise) {
    ui.post {
      val vpn = manager()
      if (vpn == null) {
        promise.reject("E_IKEV2_UNAVAILABLE", "Android IKEv2 is unavailable.")
        return@post
      }
      if (pending != null) {
        promise.reject("E_IKEV2_BUSY", "VPN permission is already pending.")
        return@post
      }
      val activity = context.currentActivity
      if (activity == null || activity.isFinishing) {
        promise.reject("E_IKEV2_ACTIVITY", "Open the app before starting VPN.")
        return@post
      }
      val host = server.trim()
      val login = username.trim()
      val localId = identity.trim().ifEmpty { login }
      if (host.isEmpty() || host.length > 253 || host.any { it.isWhitespace() || it in "/?#@" } ||
          login.isEmpty() || password.isEmpty()) {
        promise.reject("E_IKEV2_INPUT", "Enter a VPN host and login.")
        return@post
      }
      // Android platform IKEv2 has no public per-app ACL API. Never silently
      // start an all-app VPN when a different policy was requested.
      if (!supportsAppTraffic()) {
        promise.reject("E_IKEV2_APP_TRAFFIC", "Android IKEv2 does not support per-app routing. Select all apps or another protocol.")
        return@post
      }
      observedFailure = false
      Ikev2Diagnostics.reset()
      var provisionAttempted = false
      try {
        // Null CA uses the platform trust store; no trust-all verifier or weaker fallback.
        val profile = Ikev2VpnProfile.Builder(host, localId)
          .setAuthUsernamePassword(login, password, null)
          .setBypassable(false)
          .build()
        provisionAttempted = true
        val consent = vpn.provisionVpnProfile(profile)
        if (consent == null) {
          start(vpn, promise)
        } else {
          consentRequest = requestCounter++
          if (requestCounter > 0x4AFF) requestCounter = 0x4A00
          pending = promise
          activity.startActivityForResult(consent, consentRequest)
          ui.postDelayed(consentTimeout, 120_000L)
        }
      } catch (_: Exception) {
        pending = null
        ui.removeCallbacks(consentTimeout)
        val removed = !provisionAttempted || removeProfile(vpn)
        promise.reject(if (removed) "E_IKEV2_PROVISION" else "E_IKEV2_CLEANUP", "Could not set up the Android VPN profile.")
      }
    }
  }

  private fun supportsAppTraffic(): Boolean = runCatching {
    AppTrafficPolicy.snapshot(context).mode == "all"
  }.getOrDefault(false)

  @Suppress("DEPRECATION")
  private fun start(vpn: VpnManager, promise: Promise) {
    // Re-check after consent; the user may have changed the ACL meanwhile.
    if (!supportsAppTraffic()) {
      val removed = removeProfile(vpn)
      promise.reject(if (removed) "E_IKEV2_APP_TRAFFIC" else "E_IKEV2_CLEANUP", "Android IKEv2 does not support per-app routing.")
      return
    }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        Ikev2Diagnostics.session = vpn.startProvisionedVpnProfileSession()
      } else vpn.startProvisionedVpnProfile()
      promise.resolve("starting")
    } catch (_: Exception) {
      val removed = removeProfile(vpn)
      promise.reject(if (removed) "E_IKEV2_START" else "E_IKEV2_CLEANUP", "Android could not start the VPN session.")
    }
  }

  @ReactMethod
  fun status(promise: Promise) {
    ui.post {
      val vpn = manager()
      if (vpn == null) { promise.resolve("unsupported"); return@post }
      if (pending != null) { promise.resolve("connecting"); return@post }
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) { promise.resolve("unknown"); return@post }
      try {
        val state = vpn.provisionedVpnProfileState?.state
        val label = when (state) {
          VpnProfileState.STATE_CONNECTED -> {
            Ikev2Diagnostics.clearFailure()
            "connected"
          }
          VpnProfileState.STATE_CONNECTING -> "connecting"
          VpnProfileState.STATE_FAILED -> {
            observedFailure = true
            removeProfile(vpn)
            "failed"
          }
          else -> if (observedFailure || Ikev2Diagnostics.terminal) "failed" else "disconnected"
        }
        promise.resolve(label)
      } catch (_: Exception) { promise.resolve("unknown") }
    }
  }

  @ReactMethod
  fun diagnostic(promise: Promise) {
    ui.post { promise.resolve(Ikev2Diagnostics.failure) }
  }

  // VpnManager scopes these operations to the calling package's platform profile.
  private fun removeProfile(vpn: VpnManager): Boolean {
    try { vpn.stopProvisionedVpnProfile() } catch (_: Exception) { /* Still attempt deletion. */ }
    return try { vpn.deleteProvisionedVpnProfile(); true } catch (_: Exception) { false }
  }

  @ReactMethod
  fun disconnect(promise: Promise) {
    ui.post {
      val vpn = manager()
      if (vpn == null) { promise.resolve(false); return@post }
      val waiting = pending
      pending = null
      ui.removeCallbacks(consentTimeout)
      // Android platform IKEv2 has no public per-app ACL API. Never silently
      // start an all-app VPN when a different policy was requested.
      if (!supportsAppTraffic()) {
        promise.reject("E_IKEV2_APP_TRAFFIC", "Android IKEv2 does not support per-app routing. Select all apps or another protocol.")
        return@post
      }
      observedFailure = false
      Ikev2Diagnostics.reset()
      val removed = removeProfile(vpn)
      waiting?.reject("E_IKEV2_CANCELLED", "VPN setup was cancelled.")
      if (removed) promise.resolve(true)
      else promise.reject("E_IKEV2_CLEANUP", "Android could not remove this app's VPN profile.")
    }
  }

  override fun invalidate() {
    context.removeActivityEventListener(listener)
    ui.post {
      ui.removeCallbacks(consentTimeout)
      if (pending != null) {
        pending = null
        manager()?.let { removeProfile(it) }
      }
    }
    super.invalidate()
  }
}
