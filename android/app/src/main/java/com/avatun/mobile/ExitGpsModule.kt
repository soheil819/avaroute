package com.avatun.mobile

import android.app.AppOpsManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.location.LocationServices
import android.content.Intent
import android.location.Criteria
import android.location.Location
import android.location.LocationManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import java.util.concurrent.Executors

class ExitGpsPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(ExitGpsModule(context), ExitZoneModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

internal data class ExitPoint(val lat: Double, val lon: Double) {
    init {
        require(lat in -90.0..90.0 && lon in -180.0..180.0 && !(lat == 0.0 && lon == 0.0))
    }
}

private fun Context.allowed(): Boolean = Build.VERSION.SDK_INT >= 30 &&
        this.getSystemService(AppOpsManager::class.java)?.unsafeCheckOpNoThrow(
            AppOpsManager.OPSTR_MOCK_LOCATION, this.applicationInfo.uid, this.packageName
        ) == AppOpsManager.MODE_ALLOWED


private fun Context.marker() = java.io.File(noBackupFilesDir, "ava-exit-gps-active")

@Suppress("DEPRECATION")
internal class ExitGpsModule(private val app: ReactApplicationContext) : ReactContextBaseJavaModule(app), LifecycleEventListener {
    override fun getName() = "AvaExitGps"
    private val main = Handler(Looper.getMainLooper())

    private var requested = false
    private val service = Intent(app, ExitGpsService::class.java)
    private val locations = app.getSystemService(LocationManager::class.java)

    init {
        app.addLifecycleEventListener(this)
        main.post {
            if (app.marker().exists() && !ExitGpsService.running) ExitGpsService.recover(app)
        }
    }

    private fun startIfReady() {
        if (!requested || Build.VERSION.SDK_INT < 30 || !app.allowed() || locations?.isLocationEnabled != true) return
        try {
            app.startForegroundService(service)
        } catch (_: IllegalStateException) {
            // Android can restrict background starts. Retry when the activity resumes.
            ExitGpsService.state = "foreground"
        }
    }

    @ReactMethod fun session(active: Boolean) {
        main.post {
            requested = active
            if (active) startIfReady() else app.stopService(service)
        }
    }

    override fun onHostResume() {
        main.post { if (!ExitGpsService.running) startIfReady() }
    }
    override fun onHostPause() = Unit
    override fun onHostDestroy() = Unit

    @ReactMethod fun status(promise: Promise) {
        main.post {
            promise.resolve(when {
                Build.VERSION.SDK_INT < 30 -> "unsupported"
                ExitGpsService.state == "cleanup" -> "cleanup"
                !app.allowed() -> "permission"
                locations?.isLocationEnabled != true -> "location"
                else -> ExitGpsService.state
            })
        }
    }

    @ReactMethod fun accuracyStatus(promise: Promise) {
        try {
            if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(app) != ConnectionResult.SUCCESS) {
                promise.resolve("unsupported")
                return
            }
            LocationServices.getSettingsClient(app).isGoogleLocationAccuracyEnabled()
                .addOnCompleteListener { task ->
                    promise.resolve(when {
                        !task.isSuccessful -> "unknown"
                        task.result == true -> "on"
                        else -> "off"
                    })
                }
        } catch (_: Exception) { promise.resolve("unknown") }
    }

    @ReactMethod fun openAccuracy(promise: Promise) {
        main.post {
            val activity = app.currentActivity
            if (activity == null || activity.isFinishing || activity.isDestroyed) {
                promise.resolve("failed")
                return@post
            }
            // Play services exposes this screen on some devices. Fall back to
            // Android's public Location settings when the action is unavailable.
            val direct = Intent("com.google.android.gms.location.settings.LOCATION_ACCURACY")
                .setPackage("com.google.android.gms")
            for ((intent, result) in listOf(direct to "direct",
                Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS) to "location")) {
                try {
                    activity.startActivity(intent)
                    promise.resolve(result)
                    return@post
                } catch (_: android.content.ActivityNotFoundException) {
                } catch (_: SecurityException) {
                }
            }
            promise.resolve("failed")
        }
    }

    @ReactMethod fun settings(location: Boolean, promise: Promise) {
        val action = if (location) Settings.ACTION_LOCATION_SOURCE_SETTINGS else Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS
        try {
            app.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            promise.resolve(true)
        } catch (_: Exception) { promise.resolve(false) }
    }


    override fun invalidate() {
        app.removeLifecycleEventListener(this)
        // The React host is destroyed when the task is swiped away. The VPN
        // and GPS service outlive it. Only explicit session changes stop sync.
        main.post { requested = false }
        super.invalidate()
    }
}

@Suppress("DEPRECATION")
class ExitGpsService : Service() {
    companion object {
        internal var running = false
            private set
        internal var state = "idle"
        private val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, "fused")

        internal fun recover(context: Context) {
            val manager = context.getSystemService(LocationManager::class.java) ?: return
            val marker = context.marker()
            // Older versions only replaced GPS and left an empty marker.
            val names = if (marker.length() == 0L) providers.take(1) else providers
            val failed = names.map { runCatching { manager.removeTestProvider(it) }.isFailure }.any { it }
            if (!failed) marker.delete()
            state = if (failed) "cleanup" else "idle"
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val locations by lazy { getSystemService(LocationManager::class.java) }

    private var generation = 0L
    private var bound: Network? = null
    private var point: ExitPoint? = null
    private var installed = false
    private var nextLookup = 0L
    private var fetching = false
    private var started = 0L
    private val fused by lazy {
        if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(this) == ConnectionResult.SUCCESS)
            LocationServices.getFusedLocationProviderClient(this) else null
    }
    private var enabling = false
    private var enabled = false

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val fa = AvaAppLanguage.read(this).rtl
        val title = if (fa) "هماهنگی GPS با خروجی VPN" else "VPN exit GPS sync"
        val channel = "ava_exit_gps"
        getSystemService(NotificationManager::class.java)!!.createNotificationChannel(
            NotificationChannel(channel, title, NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        startForeground(28642, Notification.Builder(this, channel).setSmallIcon(R.drawable.ic_quick_vpn)
            .setContentTitle(title).setContentIntent(open).setOngoing(true)
            .setContentText(if (fa) "موقعیت آزمایشی تا قطع VPN یا خاموش کردن گزینه فعال است."
                else "Mock location runs until you disconnect or turn off GPS sync.").build())
        running = true
        started = SystemClock.elapsedRealtime()
        main.removeCallbacks(tick)
        clear("waiting")
        main.postDelayed(tick, 650)
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running = false
        main.removeCallbacks(tick)
        clear("idle")
        worker.shutdownNow()
        super.onDestroy()
    }

    private fun clear(status: String) {
        generation++
        point = null
        bound = null
        fetching = false
        nextLookup = 0
        if (enabling || enabled) runCatching { fused?.setMockMode(false) }
        enabling = false
        enabled = false
        if (installed || marker().exists()) recover(this)
        installed = false
        state = if (marker().exists()) "cleanup" else status
    }

    private fun fix(name: String, p: ExitPoint) = Location(name).apply {
        latitude = p.lat
        longitude = p.lon
        accuracy = 1000f
        time = System.currentTimeMillis()
        elapsedRealtimeNanos = SystemClock.elapsedRealtimeNanos()
    }

    private fun publish(p: ExitPoint) {
        val manager = checkNotNull(locations)
        if (!installed) {
            marker().writeText("v2")
            for (name in providers) {
                manager.addTestProvider(name, false, name == "gps", false, false, true, true, true,
                    Criteria.POWER_LOW, Criteria.ACCURACY_FINE)
                manager.setTestProviderEnabled(name, true)
            }
            installed = true
        }
        for (name in providers) manager.setTestProviderLocation(name, fix(name, p))
        val client = fused
        if (client == null) {
            state = "active"
            return
        }
        val token = generation
        if (enabling) return
        if (!enabled) {
            enabling = true
            client.setMockMode(true).addOnCompleteListener { task ->
                if (token != generation) return@addOnCompleteListener
                enabling = false
                enabled = task.isSuccessful
                if (!enabled) state = "fusedError"
            }
            return
        }
        client.setMockLocation(fix("fused", p)).addOnCompleteListener { task ->
            if (token != generation) return@addOnCompleteListener
            enabled = task.isSuccessful
            state = if (enabled) "active" else "fusedError"
        }
    }

    private val tick = object : Runnable {
        override fun run() {
            try {
                if (!allowed() || locations?.isLocationEnabled != true) {
                    stopSelf()
                    return
                }
                val current = ExitNetwork.vpn(this@ExitGpsService)
                if (current == null && (bound != null || SystemClock.elapsedRealtime() - started > 15000)) {
                    clear("waiting")
                    stopSelf()
                    return
                }
                if (current != null) update(current)
            } catch (_: Exception) { clear("error") }
            main.postDelayed(this, 1000)
        }
    }

    private fun update(network: Network) {
        if (bound != network) {
            clear("looking")
            bound = network
        }
        point?.let { publish(it) }
        if (fetching || SystemClock.elapsedRealtime() < nextLookup) return
        val token = generation
        fetching = true
        state = "looking"
        worker.execute {
            val result = runCatching { ExitNetwork.lookup(this, network).point }.getOrNull()
            main.post {
                if (token != generation) return@post
                fetching = false
                if (!runCatching { network == ExitNetwork.vpn(this) && allowed() }.getOrDefault(false)) return@post clear("waiting")
                point = result
                if (result == null) {
                    state = "error"
                    nextLookup = SystemClock.elapsedRealtime() + 30000
                } else nextLookup = Long.MAX_VALUE
            }
        }
    }
}
