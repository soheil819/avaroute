package com.avatun.mobile

import android.app.*
import android.content.Context
import android.content.Intent
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.AtomicFile
import com.facebook.react.bridge.*
import java.io.File
import java.util.concurrent.Executors
import org.json.JSONObject

// All mutations (including restore and a rapid server switch) run on a single queue.
internal object ZoneSync {
    val queue = Executors.newSingleThreadExecutor()
    @Volatile var running = false
    @Volatile var state = "idle"
    @Volatile var target: String? = null
    private fun file(c: Context) = AtomicFile(File(c.noBackupFilesDir, "ava-zone-v1"))
    fun data(c: Context): JSONObject {
        val store = file(c)
        return if (store.baseFile.exists()) JSONObject(String(store.readFully())) else JSONObject()
    }
    fun save(c: Context, data: JSONObject) {
        val store = file(c)
        val out = store.startWrite()
        try {
            out.write(data.toString().toByteArray())
            store.finishWrite(out)
        } catch (e: Exception) { store.failWrite(out); throw e }
    }
    fun saved(d: JSONObject): PhoneZone? = if (d.has("oldId"))
        PhoneZone(d.getString("oldId"), d.getBoolean("oldAuto")) else null

    fun remember(c: Context, zone: PhoneZone) {
        val d = data(c)
        if (!d.has("oldId")) save(c, d.put("oldId", zone.id).put("oldAuto", zone.auto))
    }
    fun restore(c: Context, retry: Boolean = true) {
        target = null
        state = "idle"
        val d = data(c)
        val old = saved(d) ?: return
        val now = PhoneZone.read(c)
        if (now != old && !(now.auto && old.auto)) {
            state = "restore"
            if (!retry || !d.has("port")) return
            if (runCatching { LocalZoneAccess.change(c, d.getInt("port"), old) }.isFailure) return
        }
        d.remove("oldId")
        d.remove("oldAuto")
        save(c, d)
        state = "idle"
    }
}

internal class ExitZoneModule(private val app: ReactApplicationContext) : ReactContextBaseJavaModule(app) {
    override fun getName() = "AvaExitZone"
    private val service = Intent(app, ExitZoneService::class.java)
    init {
        ZoneSync.queue.execute { if (!ZoneSync.running) runCatching { ZoneSync.restore(app) } }
    }

    private fun submit(promise: Promise, operation: String = "status", work: () -> Any) {
        ZoneSync.queue.execute {
            try { promise.resolve(work()) }
            catch (e: Exception) {
                val causes = generateSequence<Throwable>(e) { it.cause }.take(8).map { it.javaClass.simpleName }.toList()
                val kind = when {
                    causes.any { it.contains("SSL") || it.contains("Certificate") || it.contains("KeyStore") || it.contains("InvalidKey") } -> "E_ZONE_TLS"
                    causes.any { it.contains("Timeout") } -> "E_ZONE_TIMEOUT"
                    causes.any { it.contains("ConnectException") || it.contains("NoRoute") } -> "E_ZONE_CONNECT"
                    causes.any { it.contains("Authentication") || it.contains("PairingRequired") } -> "E_ZONE_AUTH"
                    else -> "E_ZONE"
                }
                // Only operation and exception types: never log a pairing code, key or command.
                android.util.Log.w("AvaExitZone", "$operation failed: $kind (${causes.joinToString("/")})")
                promise.reject(kind, "Time zone operation failed: $kind")
            }
        }
    }
    @ReactMethod fun session(active: Boolean) {
        if (Build.VERSION.SDK_INT < 30) return
        if (active) {
            try { app.startForegroundService(service) }
            catch (_: Exception) { ZoneSync.state = "foreground" }
        } else {
            app.stopService(service)
            if (!ZoneSync.running) ZoneSync.queue.execute { runCatching { ZoneSync.restore(app) } }
        }
    }
    @ReactMethod fun pairingNotification(promise: Promise) {
        try { promise.resolve(ZonePairingNotification.begin(app)) }
        catch (_: Exception) { promise.resolve(false) }
    }
    @ReactMethod fun pair(port: Int, code: String, promise: Promise) = submit(promise, "pair") {
        LocalZoneAccess.pair(app, port, code)
        ZoneSync.save(app, ZoneSync.data(app).put("paired", true))
        true
    }
    @ReactMethod fun verify(port: Int, promise: Promise) = submit(promise, "verify") {
        LocalZoneAccess.change(app, port, null)
        ZoneSync.save(app, ZoneSync.data(app).put("port",port))
        if (!ZoneSync.running) ZoneSync.restore(app)
        true
    }
    @ReactMethod fun forget(promise: Promise) = submit(promise) {
        val d = ZoneSync.data(app)
        check(!ZoneSync.running && ZoneSync.saved(d) == null)
        LocalZoneAccess.forget(app)
        d.remove("port")
        d.remove("paired")
        ZoneSync.save(app, d)
        true
    }
    @ReactMethod fun settings(developer: Boolean, promise: Promise) {
        try {
            val action = if (developer) Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS else Settings.ACTION_DATE_SETTINGS
            app.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            promise.resolve(true)
        } catch (_: Exception) { promise.resolve(false) }
    }
    @ReactMethod fun status(promise: Promise) = submit(promise) {
        val current = PhoneZone.read(app)
        if (!ZoneSync.running && ZoneSync.state == "restore") ZoneSync.restore(app, false)
        val d = ZoneSync.data(app)
        val old = ZoneSync.saved(d)
        Arguments.createMap().apply {
            putString("state", ZoneSync.state)
            putString("zone", current.id)
            putBoolean("auto", current.auto)
            putString("target", ZoneSync.target)
            putString("previous", old?.id)
            putBoolean("wasAuto", old?.auto == true)
            putBoolean("paired", d.optBoolean("paired"))
            putBoolean("verified", d.has("port"))
            putBoolean("wireless", Settings.Global.getInt(app.contentResolver,"adb_wifi_enabled",0) == 1)
        }
    }
}

class ExitZoneService : Service() {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var generation = 0
    private var network: Network? = null
    private var started = 0L
    private var busy = false
    private var retry = 0L
    override fun onBind(intent: Intent?) = null
    private fun notice(restore: Boolean = false): Notification {
        val fa = AvaAppLanguage.read(this).rtl
        val title = if (fa) "منطقهٔ زمانی VPN" else "VPN time zone"
        val nm = getSystemService(NotificationManager::class.java)!!
        nm.createNotificationChannel(NotificationChannel("ava_zone", title, NotificationManager.IMPORTANCE_LOW))
        val action = if (restore) Intent(Settings.ACTION_DATE_SETTINGS) else Intent(this, MainActivity::class.java)
        val open = PendingIntent.getActivity(this, 28643, action, PendingIntent.FLAG_IMMUTABLE)
        val text = if (restore) {
            val old = ZoneSync.saved(ZoneSync.data(this))
            val label = if (old?.auto == true) (if (fa) "خودکار" else "automatic") else old?.id.orEmpty()
            if (fa) "منطقهٔ زمانی گوشی را برگردانید: $label" else "Restore your phone time zone: $label"
        } else if (fa) "بررسی منطقهٔ زمانی تا قطع اتصال" else "Monitoring the time zone until disconnect"
        return Notification.Builder(this,"ava_zone").setSmallIcon(R.drawable.ic_quick_vpn)
            .setContentTitle(title).setContentText(text).setContentIntent(open).setOngoing(!restore).setAutoCancel(restore).build()
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(28643, notice())
        ZoneSync.running = true
        ZoneSync.state = "looking"
        ZoneSync.target = null
        generation++
        started = SystemClock.elapsedRealtime()
        network = null
        busy = false
        retry = 0
        main.removeCallbacks(tick)
        main.postDelayed(tick, 650)
        return START_NOT_STICKY
    }

    private val tick = object : Runnable {
        override fun run() {
            val now = SystemClock.elapsedRealtime()
            val n = runCatching { ExitNetwork.vpn(this@ExitZoneService) }.getOrNull()
            if (n == null) {
                if (network != null || now - started > 15000) { stopSelf(); return }
            } else {
                if (network != n) {
                    network = n
                    generation++
                    ZoneSync.target = null
                    retry = 0
                    busy = false
                }
                if (!busy && now >= retry) sync(n, generation)
            }
            main.postDelayed(this, 1200)
        }
    }

    private fun sync(n: Network, token: Int) {
        busy = true
        ZoneSync.queue.execute {
            val context = applicationContext
            var delay = 30000L
            try {
                fun valid() = token == generation && n == ExitNetwork.vpn(context)
                if (!valid()) return@execute
                val id = ZoneSync.target ?: checkNotNull(ExitNetwork.lookup(context,n).zone)
                if (!valid()) return@execute
                require(PhoneZone.valid(id))
                ZoneSync.target = id
                val current = PhoneZone.read(context)
                val d = ZoneSync.data(context)
                when {
                    current.id == id -> ZoneSync.state = "matched"
                    !d.has("port") -> {
                        ZoneSync.remember(context, current)
                        ZoneSync.state = "manual"
                        delay = 2000L
                    }
                    else -> {
                        ZoneSync.state = "applying"
                        LocalZoneAccess.change(context, d.getInt("port"), PhoneZone(id,false)) {
                            check(valid())
                            ZoneSync.remember(context, it)
                        }
                        ZoneSync.state = "matched"
                    }
                }
            } catch (_: Exception) {
                if (token == generation) {
                    ZoneSync.state = if (ZoneSync.target == null) "lookupError" else "access"
                    if (ZoneSync.saved(ZoneSync.data(context)) != null) {
                        val target = ZoneSync.target
                        ZoneSync.restore(context)
                        ZoneSync.target = target
                        if (ZoneSync.state == "idle") ZoneSync.state = "access"
                    }
                }
            } finally {
                main.post { if (token == generation) { busy = false; retry = SystemClock.elapsedRealtime()+delay } }
            }
        }
    }

    override fun onDestroy() {
        main.removeCallbacks(tick)
        generation++
        ZoneSync.running = false
        val context = applicationContext
        ZoneSync.queue.execute {
            runCatching {
                ZoneSync.restore(context)
                if (ZoneSync.state == "restore") getSystemService(NotificationManager::class.java)?.notify(28644, notice(true))
            }
        }
        super.onDestroy()
    }
}
