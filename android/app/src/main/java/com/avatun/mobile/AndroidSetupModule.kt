package com.avatun.mobile

import android.app.Activity
import android.app.ActivityManager
import android.app.NotificationManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import android.net.VpnService
import android.os.Handler
import android.os.Looper
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class AndroidSetupPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(AndroidSetupModule(reactContext))
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class AndroidSetupModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "AvaAndroidSetup"

    private val homeGeoIp = HomeGeoIp(context)
    private val geoWorker = java.util.concurrent.Executors.newSingleThreadExecutor()

    @ReactMethod
    fun killSwitchStatus(promise: Promise) {
        promise.resolve(Arguments.createMap().apply {
            putBoolean("supported", Build.VERSION.SDK_INT >= 29)
            if (Build.VERSION.SDK_INT >= 29) {
                // Some Android vendor builds report the caller API as false until a VPN
                // interface is established, even though lockdown is already configured.
                // Prefer the actual system-owned configuration when it is readable.
                // A failed read is unknown, never a fake off or an inferred on.
                val configured = runCatching {
                    val resolver = context.contentResolver
                    val owner = Settings.Secure.getString(resolver, "always_on_vpn_app")
                    val lockdown = Settings.Secure.getInt(resolver, "always_on_vpn_lockdown", -1)
                    if (lockdown !in 0..1) null else (owner == context.packageName) to (owner == context.packageName && lockdown == 1)
                }.getOrNull()
                val live = runCatching { VpnService().let { it.isAlwaysOn to it.isLockdownEnabled } }.getOrNull()
                val state = configured ?: live?.takeIf { it.first || it.second }
                if (state == null) {
                    putNull("alwaysOn"); putNull("enabled")
                } else {
                    putBoolean("alwaysOn", state.first)
                    putBoolean("enabled", state.first && state.second)
                }
            } else { putNull("alwaysOn"); putNull("enabled") }
        })
    }

    @ReactMethod
    fun openKillSwitchSettings(promise: Promise) {
        main.post {
            promise.resolve(runCatching {
                context.startActivity(Intent(Settings.ACTION_VPN_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true
            }.getOrDefault(false))
        }
    }

    @ReactMethod
    fun homeExitCountry(promise: Promise) {
        geoWorker.execute { promise.resolve(runCatching { homeGeoIp.exitCountry() }.getOrNull()) }
    }

    override fun invalidate() {
        geoWorker.shutdownNow()
        super.invalidate()
    }

    private val deviceSession = AdminDeviceSession(context)
    private val deviceWorker = java.util.concurrent.Executors.newSingleThreadExecutor()

    private fun deviceAction(promise: Promise, run: () -> Any?) {
        deviceWorker.execute {
            try { promise.resolve(run()) }
            catch (_: Exception) { promise.reject("E_DEVICE_SESSION", "Unable to update device session") }
        }
    }

    @ReactMethod
    fun rememberAdminDevice(base: String, key: String, promise: Promise) =
        deviceAction(promise) { deviceSession.save(base,key); true }

    @ReactMethod
    fun resumeAdminDevice(base: String, promise: Promise) =
        deviceAction(promise) { deviceSession.resume(base) }

    @ReactMethod
    fun hasAdminDevice(base: String, promise: Promise) =
        deviceAction(promise) { deviceSession.available(base) }

    @ReactMethod
    fun forgetAdminDevice(base: String, promise: Promise) =
        deviceAction(promise) {
            AdminOutageAlerts.stop(context,base)
            deviceSession.forget(base)
        }

    @ReactMethod
    fun adminOutageMonitorStatus(base: String, promise: Promise) =
        deviceAction(promise) {
            Arguments.createMap().apply {
                putBoolean("configured",AdminOutageAlerts.panel(context) == base)
                putBoolean("running",AdminOutageAlerts.running == base)
                putBoolean("paired",deviceSession.available(base))
            }
        }

    @ReactMethod
    fun setAdminOutageMonitor(base: String, enabled: Boolean, promise: Promise) =
        deviceAction(promise) {
            if (enabled) {
                check(deviceSession.available(base))
                AdminOutageAlerts.enable(context,base)
            } else AdminOutageAlerts.stop(context,base)
            true
        }

    @ReactMethod
    fun takeAdminOutageTap(promise: Promise) { promise.resolve(AdminOutageAlerts.take()) }

    private val main = Handler(Looper.getMainLooper())
    private var dnsConsent: Pair<String, Promise>? = null
    private var dnsPending = false

    init {
        context.addActivityEventListener(object : BaseActivityEventListener() {
            override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
                if (requestCode != 6751) return
                val request = dnsConsent ?: return
                dnsConsent = null
                if (resultCode == Activity.RESULT_OK) launchDns(request.first, request.second)
                else request.second.reject("consent", "VPN consent declined")
            }
        })
    }

    @ReactMethod
    fun recordQuickVpn(engine: String, token: String, options: String?) { QuickVpnTileState.record(context, engine, token, options) }

    @ReactMethod
    fun publishQuickVpn(engine: String?) { QuickVpnTileState.publish(context, engine) }

    @ReactMethod
    fun dnsVpnStatus(promise: Promise) {
        main.post {
            promise.resolve(Arguments.createMap().apply {
                putString("phase", JustDnsVpnService.phase)
                putString("resolver", JustDnsVpnService.resolver)
                putString("failure", JustDnsVpnService.failure)
                putBoolean("supported", JustDnsVpn.supported())
            })
        }
    }

    @ReactMethod
    fun startDnsVpn(input: String, promise: Promise) {
        val ip = JustDnsVpn.parseResolver(input)
        if (ip == null) { promise.reject("input", "Invalid resolver IPv4 address"); return }
        main.post {
            if (!JustDnsVpn.supported()) { promise.reject("unsupported", "DNS VPN unavailable"); return@post }
            if (dnsPending || dnsConsent != null || JustDnsVpnService.phase in setOf("connecting", "connected", "stopping")) {
                promise.reject("busy", "VPN in use"); return@post
            }
            try {
                JustDnsVpn.conflict(context)?.let { promise.reject(it, "VPN settings conflict"); return@post }
                val consent = VpnService.prepare(context)
                if (consent == null) launchDns(ip, promise)
                else {
                    val activity = context.currentActivity ?: error("No active application")
                    val request = ip to promise
                    dnsConsent = request
                    activity.startActivityForResult(consent, 6751)
                    main.postDelayed({
                        if (dnsConsent === request) {
                            dnsConsent = null
                            promise.reject("consent", "VPN consent timed out")
                        }
                    }, 60_000)
                }
            } catch (_: Exception) {
                dnsConsent = null
                promise.reject("start", "Unable to start DNS VPN")
            }
        }
    }

    private fun launchDns(ip: String, promise: Promise) {
        try {
            JustDnsVpn.conflict(context)?.let { promise.reject(it, "VPN settings conflict"); return }
            val intent = Intent(context, JustDnsVpnService::class.java).setAction(JustDnsVpn.START).putExtra(JustDnsVpn.RESOLVER, ip)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
            dnsPending = true
            waitForDns(promise, true)
        } catch (_: Exception) { promise.reject("start", "Unable to start DNS VPN") }
    }

    @ReactMethod
    fun stopDnsVpn(promise: Promise) {
        main.post {
            if (dnsPending || dnsConsent != null) { promise.reject("busy", "VPN operation in progress"); return@post }
            if (JustDnsVpnService.phase in setOf("disconnected", "failed")) { promise.resolve(true); return@post }
            try {
                context.startService(Intent(context, JustDnsVpnService::class.java).setAction(JustDnsVpn.STOP))
                dnsPending = true
                waitForDns(promise, false)
            } catch (_: Exception) { promise.reject("stop", "Unable to stop DNS VPN") }
        }
    }

    private fun waitForDns(promise: Promise, starting: Boolean) {
        var ticks = 0
        main.postDelayed(object : Runnable {
            override fun run() {
                val phase = JustDnsVpnService.phase
                if (phase == if (starting) "connected" else "disconnected") {
                    dnsPending = false
                    promise.resolve(true)
                } else if (starting && phase == "failed" && ticks > 1 || ++ticks >= 60) {
                    dnsPending = false
                    if (starting && phase != "failed") runCatching {
                        context.stopService(Intent(context, JustDnsVpnService::class.java))
                    }
                    promise.reject(if (starting) JustDnsVpnService.failure ?: "start" else "stop", "DNS VPN operation failed")
                } else main.postDelayed(this, 200)
            }
        }, 200)
    }

    @ReactMethod
    fun status(promise: Promise) {
        try {
            val power = context.getSystemService(PowerManager::class.java)
            val notifications = context.getSystemService(NotificationManager::class.java)
            val activity = context.getSystemService(ActivityManager::class.java)
            promise.resolve(Arguments.createMap().apply {
                putBoolean("notifications", notifications.areNotificationsEnabled())
                putBoolean("batteryExempt", power.isIgnoringBatteryOptimizations(context.packageName))
                putBoolean("backgroundRestricted", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && activity.isBackgroundRestricted)
            })
        } catch (_: Exception) {
            promise.reject("E_SETUP_STATUS", "Android settings status unavailable")
        }
    }

    @ReactMethod
    fun openPrivateDns(promise: Promise) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) { promise.resolve(false); return }
        context.runOnUiQueueThread {
            for (action in listOf(Settings.ACTION_WIRELESS_SETTINGS, Settings.ACTION_SETTINGS)) {
                try {
                    val activity = context.currentActivity ?: error("No active settings caller")
                    activity.startActivity(Intent(action))
                    promise.resolve(true)
                    return@runOnUiQueueThread
                } catch (_: Exception) { /* Manufacturer settings can differ. */ }
            }
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun copyDnsHostname(host: String, promise: Promise) {
        val label = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
        val labels = host.split('.')
        if (host.length > 253 || labels.size < 2 || labels.last().none { it in 'a'..'z' } ||
            labels.any { !label.matches(it) }) { promise.resolve(false); return }
        context.runOnUiQueueThread {
            promise.resolve(runCatching {
                val clipboard = context.getSystemService(ClipboardManager::class.java)
                clipboard.setPrimaryClip(ClipData.newPlainText("Private DNS", host))
            }.isSuccess)
        }
    }

    @ReactMethod
    fun openSettings(kind: String, promise: Promise) {
        val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        val intent = when (kind) {
            "battery" -> details
            "notifications" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                else details
            else -> { promise.reject("E_SETUP_KIND", "Invalid settings category"); return }
        }
        try {
            val activity = context.currentActivity ?: error("No active settings caller")
            activity.startActivity(intent)
            promise.resolve(true)
        } catch (_: Exception) {
            try {
                context.startActivity(details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                promise.resolve(true)
            } catch (_: Exception) {
                promise.reject("E_SETUP_SETTINGS", "Unable to open Android app settings")
            }
        }
    }
}
