package com.avatun.mobile

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import android.content.ServiceConnection
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.util.concurrent.Executors

class XrayPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(XrayModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

internal object XrayIpc {
    const val ACTION = "com.avatun.mobile.XRAY_CONTROL"
    const val START = 1
    const val STOP = 2
    const val STATUS = 3
    const val PROBE = 4
    const val PROBE_BATCH = 5
    const val PROBE_CONNECTED = 6
    const val RATES = 7
    const val TRAFFIC_SNAPSHOT = 8
    const val PROBE_ACTION = "com.avatun.mobile.XRAY_PROBE_ONLY"
    const val CONSENT = 6743
    const val MAX_CONFIG = 32768
}

class XrayModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val main = Handler(Looper.getMainLooper())
    private val subscriptionWorker = Executors.newSingleThreadExecutor()
    private var abortCold: (() -> Unit)? = null // main thread only
    private val libraryWorker = Executors.newSingleThreadExecutor()
    private val library by lazy { XrayLibraryStore(context.applicationContext) }

    private fun entryMap(entry: XrayLibraryStore.Entry) = Arguments.createMap().apply {
        putString("id", entry.id)
        putString("kind", entry.kind)
        putString("label", entry.label)
        entry.provider?.let { putString("provider", it) }
    }

    private fun libraryAction(promise: Promise, action: () -> Any?) {
        libraryWorker.execute {
            try { promise.resolve(action()) }
            catch (_: IllegalArgumentException) { promise.reject("E_SAVED_INVALID", "Invalid saved profile.") }
            catch (_: Exception) { promise.reject("E_SAVED_ACCESS", "Could not access encrypted profiles.") }
        }
    }

    @ReactMethod
    fun restoreSelection(promise: Promise) = libraryAction(promise) {
        library.restoreSelection()?.let { restored ->
            entryMap(restored.entry).apply {
                putString("value", restored.source)
                putString("usage", restored.usage)
                if (restored.selected != null) putInt("selected", restored.selected) else putNull("selected")
                putArray("rows", Arguments.createArray().apply {
                    val rows = restored.rows
                    if (rows != null) for (index in 0 until rows.length()) {
                        val row = rows.getJSONObject(index)
                        pushMap(Arguments.createMap().apply {
                            putString("name", row.getString("name"))
                            putString("kind", row.getString("kind"))
                            putString("profile", if (row.isNull("profile")) null else row.getString("profile"))
                            if(!row.isNull("nativeConfig"))putString("nativeConfig",row.getString("nativeConfig"))
                            if(row.optBoolean("localEdit"))putBoolean("localEdit",true)
                            if(row.has("localEditKey"))putString("localEditKey",row.getString("localEditKey"))
                            if(row.has("dnsResolverKey"))putString("dnsResolverKey",row.getString("dnsResolverKey"))
                        })
                    }
                })
            }
        }
    }

    @ReactMethod
    fun rememberSelection(id: String?, expectedSource: String?, rowsJson: String?, selected: Int, usage: String?, promise: Promise) =
        libraryAction(promise) { library.rememberSelection(id, expectedSource, rowsJson, selected, usage) }

    @ReactMethod
    fun rememberEditedSelection(id: String, expectedSource: String, rowsJson: String, selected: Int, usage: String?, promise: Promise) =
        libraryAction(promise) { library.rememberEditedSelection(id, expectedSource, rowsJson, selected, usage) }

    @ReactMethod
    fun subscriptionDnsOverrides(id:String,expectedSource:String,rowsJson:String,promise:Promise)=libraryAction(promise){
        val rows=library.subscriptionDnsOverrides(id,expectedSource,rowsJson)
        Arguments.createArray().apply{
            for(i in 0 until rows.length()){
                val row=rows.getJSONObject(i)
                pushMap(Arguments.createMap().apply{
                    putString("name",row.getString("name"));putString("kind",row.getString("kind"))
                    putString("profile",if(row.isNull("profile"))null else row.getString("profile"))
                    if(!row.isNull("nativeConfig"))putString("nativeConfig",row.getString("nativeConfig"))
                    if(row.optBoolean("localEdit"))putBoolean("localEdit",true)
                    if(row.has("localEditKey"))putString("localEditKey",row.getString("localEditKey"))
                    if(row.has("dnsResolverKey"))putString("dnsResolverKey",row.getString("dnsResolverKey"))
                })
            }
        }
    }

    @ReactMethod
    fun rememberDnsEditedSelection(id:String,expectedSource:String,rowsJson:String,selected:Int,usage:String?,index:Int,originalProfile:String,editedProfile:String,resolverEdited:Boolean,transportEdited:Boolean,promise:Promise)=
        libraryAction(promise){library.rememberDnsEditedSelection(id,expectedSource,rowsJson,selected,usage,index,originalProfile,editedProfile,resolverEdited,transportEdited)}

    @ReactMethod
    fun listSaved(promise: Promise) = libraryAction(promise) {
        Arguments.createArray().apply { library.list().forEach { pushMap(entryMap(it)) } }
    }

    @ReactMethod
    fun parseStandaloneNative(source: String, promise: Promise) = libraryAction(promise) {
        XraySubscription.standaloneNativeRow(source)?.takeIf { it.nativeConfig != null }?.let { row ->
            Arguments.createMap().apply {
                putString("name",row.name)
                putString("kind",row.kind)
                putString("profile",null)
                putString("nativeConfig",row.nativeConfig)
            }
        }
    }

    @ReactMethod
    fun editableProfile(source: String, promise: Promise) = libraryAction(promise) {
        runCatching { ProfileEditor.editable(source) }.getOrDefault(source)
    }

    @ReactMethod
    fun fullProfileJson(source:String, options:String, promise:Promise) = libraryAction(promise) {
        XrayFullProfile.preview(source,XrayClientOptions.parse(options))
    }

    @ReactMethod
    fun validateProfileEdit(original: String, value: String, name: String, kind: String?, nativeArgs: Boolean, promise: Promise) = libraryAction(promise) {
        try {
            val label = ProfileEditor.label(name)
            if (nativeArgs) {
                val checkedKind = requireNotNull(kind)
                val args = ProfileEditor.native(checkedKind, value)
                Arguments.createMap().apply {
                    putString("name",label); putString("kind",checkedKind); putNull("profile")
                    putString("nativeConfig",args); putBoolean("localEdit",true)
                }
            } else {
                var edit = ProfileEditor.source(original,value)
                if(kind==null){
                    val dns=edit.row.profile?.let{DnsCarrierProfile.parse(it)}
                    if(dns!=null&&dns.config.getJSONArray("resolvers").length()==0){
                        val restored=DnsCarrierProfile.restoreDefaultResolvers(dns).canonicalLink()
                        edit=ProfileEditor.Edited(restored,edit.row.copy(profile=restored))
                    }
                }
                require(kind == null || edit.row.kind == kind || (edit.source.startsWith(XrayFullProfile.PREFIX)&&XrayFullProfile.parse(edit.source).matchesKind(kind)))
                Arguments.createMap().apply {
                    putString("name",label); putString("kind",kind?:edit.row.kind)
                    putString("profile",edit.row.profile); edit.row.nativeConfig?.let { putString("nativeConfig",it) }
                    putString("source",edit.source); putBoolean("localEdit",true)
                }
            }
        } catch (_: Exception) { throw IllegalArgumentException("Invalid edited configuration.") }
    }

    @ReactMethod
    fun savedSource(id: String, promise: Promise) = libraryAction(promise) { library.getSource(id) }

    @ReactMethod
    fun saveSource(id: String?, kind: String, label: String, source: String, promise: Promise) =
        libraryAction(promise) { entryMap(library.upsert(kind, label, source, id)) }

    @ReactMethod
    fun deleteSaved(id: String, promise: Promise) = libraryAction(promise) { library.remove(id) }

    private data class PendingConsent(val profile: String, val options: String, val promise: Promise)
    private var consent: PendingConsent? = null
    private var consentTimer: Runnable? = null
    private val listener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != XrayIpc.CONSENT) return
            val pending = consent ?: return
            clearConsent()
            if (resultCode == Activity.RESULT_OK) request(XrayIpc.START, pending.promise, pending.profile, pending.options)
            else pending.promise.reject("E_XRAY_CONSENT", "VPN consent was denied.")
        }
    }

    init { context.addActivityEventListener(listener) }

    private fun clearConsent() {
        consentTimer?.let(main::removeCallbacks)
        consentTimer = null
        consent = null
    }

    private fun supported() = XrayCapabilities.supported(Build.VERSION.SDK_INT, Build.SUPPORTED_ABIS)

    override fun getName() = "AvaXray"

    @ReactMethod
    fun capability(promise: Promise) { promise.resolve(supported()) }

    private fun avaRequest(url: String, promise: Promise) {
        subscriptionWorker.execute {
            try { promise.resolve(XraySubscription.avaService(url)) }
            catch (e: XraySubscription.ImportError) { promise.reject(e.code, "Ava Service request failed.") }
            catch (_: Exception) { promise.reject("E_AVA_REQUEST", "Ava Service request failed.") }
        }
    }

    @ReactMethod
    fun queryAvaService(url: String, promise: Promise) = avaRequest(url, promise)

    @ReactMethod
    fun queryOrdinarySubscriptionUsage(url: String, promise: Promise) {
        subscriptionWorker.execute {
            try { promise.resolve(XraySubscription.ordinaryUsage(url)) }
            catch (e: XraySubscription.ImportError) { promise.reject(e.code, "Subscription usage request failed.") }
            catch (_: Exception) { promise.reject("E_SUB_NETWORK", "Subscription usage request failed.") }
        }
    }

    @ReactMethod
    fun importSubscription(url: String, promise: Promise) {
        subscriptionWorker.execute {
            try {
                val subscription = XraySubscription.fetch(url)
                val result = Arguments.createArray()
                subscription.rows.forEach { row ->
                    result.pushMap(Arguments.createMap().apply {
                        putString("name", row.name)
                        putString("kind", row.kind)
                        putString("profile", row.profile)
                        row.nativeConfig?.let{putString("nativeConfig",it)}
                    })
                }
                promise.resolve(Arguments.createMap().apply {
                    putArray("rows", result)
                    putString("usage", subscription.usage)
                })
            } catch (e: XraySubscription.ImportError) {
                promise.reject(e.code, "Subscription import failed.")
            } catch (_: Exception) {
                promise.reject("E_SUB_FORMAT", "Subscription format is not supported.")
            }
        }
    }

    @ReactMethod
    fun connect(profile: String, options: String, promise: Promise) {
        main.post {
            if (!supported()) {
                promise.reject("E_NOT_SUPPORTED", "Xray is not supported on this device.")
                return@post
            }
            if (consent != null) {
                promise.reject("E_BUSY", "A VPN request is already in progress.")
                return@post
            }
            val clean = profile.trim()
            if (clean.length !in 10..XrayIpc.MAX_CONFIG ||
                !(clean.startsWith(XrayFullProfile.PREFIX) || clean.startsWith(XraySubscription.JSON_PREFIX) ||
                  XraySubscription.isShareLink(clean))) {
                promise.reject("E_XRAY_PROFILE", "Enter a single supported Xray profile.")
                return@post
            }
            try {
                XrayClientOptions.parse(options)
            } catch (_: Exception) {
                promise.reject("E_XRAY_OPTIONS", "Xray options are invalid.")
                return@post
            }
            try {
                val intent = VpnService.prepare(context)
                if (intent == null) {
                    request(XrayIpc.START, promise, clean, options)
                } else {
                    val activity = context.currentActivity ?: error("No active view")
                    consent = PendingConsent(clean, options, promise)
                    val timer = Runnable {
                        if (consent?.promise === promise) {
                            clearConsent()
                            promise.reject("E_XRAY_CONSENT", "VPN consent timed out.")
                        }
                    }
                    consentTimer = timer
                    main.postDelayed(timer, 60000)
                    activity.startActivityForResult(intent, XrayIpc.CONSENT)
                }
            } catch (_: Exception) {
                clearConsent()
                promise.reject("E_XRAY_RUNTIME", "Could not request VPN consent.")
            }
        }
    }

    @ReactMethod
    fun status(promise: Promise) {
        if (!supported()) { promise.resolve("unsupported"); return }
        main.post {
            if (consent != null) promise.resolve("connecting") else request(XrayIpc.STATUS, promise)
        }
    }

    @ReactMethod
    fun disconnect(promise: Promise) { main.post { request(XrayIpc.STOP, promise) } }

    @ReactMethod
    fun probe(profile: String, options: String, promise: Promise) { main.post {
        if (!supported()) promise.reject("E_NOT_SUPPORTED", "Xray not supported.")
        else if (profile.length > XrayIpc.MAX_CONFIG || options.length > XrayClientOptions.MAX_LENGTH) {
            promise.reject("E_XRAY_PROFILE", "Profile is invalid.")
        } else request(XrayIpc.PROBE, promise, profile.trim(), options)
    } }

    /** Native engines own a temporary Android VPN rather than an Xray outbound.
     * Only test through our verified VPN network; never fall back to mobile/Wi-Fi. */
    @ReactMethod
    fun nativeProbeIdle(promise: Promise) {
        val cm=context.getSystemService(android.net.ConnectivityManager::class.java)
        promise.resolve(Build.VERSION.SDK_INT >= 30 && cm != null && cm.allNetworks.none {
            cm.getNetworkCapabilities(it)?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN) == true
        })
    }

    @ReactMethod
    fun probeNativeVpn(options: String, promise: Promise) {
        val opts = runCatching { XrayClientOptions.parse(options) }.getOrNull()
        if (opts == null) {
            promise.reject("E_XRAY_OPTIONS", "Invalid probe settings.")
            return
        }
        // A slow DNS/HTTP resolver must not occupy the subscription or library
        // executor, and an unresponsive platform request must never leave the
        // JavaScript bulk-test promise unresolved.
        main.post {
            val cancelled = java.util.concurrent.atomic.AtomicBoolean(false)
            val connection = java.util.concurrent.atomic.AtomicReference<java.net.HttpURLConnection?>()
            var done = false
            lateinit var deadline: Runnable
            lateinit var task: Thread
            fun finish(value: Int) {
                if (done) return
                done = true
                cancelled.set(true)
                main.removeCallbacks(deadline)
                task.interrupt()
                connection.getAndSet(null)?.let { stale ->
                    Thread({ runCatching { stale.disconnect() } }, "ava-probe-close").apply { isDaemon = true }.start()
                }
                if (value >= 0) promise.resolve(value)
                else promise.reject("E_NATIVE_PROBE", "VPN data probe failed or timed out.")
            }
            deadline = Runnable { finish(-1) }
            task = Thread({
                var value = -1
                try {
                    val readyBy = android.os.SystemClock.elapsedRealtime() + AvaProbePolicy.NATIVE_READY_MS
                    var network = ExitNetwork.vpn(context)
                    while (network == null && !cancelled.get() && android.os.SystemClock.elapsedRealtime() < readyBy) {
                        Thread.sleep(250)
                        network = ExitNetwork.vpn(context)
                    }
                    val chosen = requireNotNull(network)
                    check(!cancelled.get() && chosen == ExitNetwork.vpn(context))
                    value = AvaLiveHttpProbe.measure(opts, chosen, { chosen == ExitNetwork.vpn(context) }, cancelled, connection)
                } catch (_: Exception) {}
                val measured = value
                main.post { finish(measured) }
            }, "ava-native-http-probe").apply { isDaemon = true }
            main.postDelayed(deadline, AvaProbePolicy.NATIVE_READY_MS + AvaProbePolicy.liveBudgetMs(opts.probeTimeout))
            task.start()
        }
    }

    @ReactMethod
    fun probeConnected(options: String, promise: Promise) { main.post {
        if (!supported()) promise.reject("E_NOT_SUPPORTED", "Xray not supported.")
        else if (options.length > XrayClientOptions.MAX_LENGTH) promise.reject("E_XRAY_OPTIONS", "Options are invalid.")
        else request(XrayIpc.PROBE_CONNECTED, promise, options = options)
    } }

    @ReactMethod
    fun abortColdProbe(promise: Promise) { main.post {
        val abort = abortCold
        if (abort != null) abort()
        // Only the disposable isolated probe process can be killed. The
        // actual Xray VPN, and all independent VPN engines, are untouched.
        promise.resolve(true)
    } }

    @ReactMethod
    fun probeBatch(input: ReadableArray, options: String, promise: Promise) { main.post {
        if (!supported()) {
            promise.reject("E_NOT_SUPPORTED", "Xray not supported.")
            return@post
        }
        try {
            require(input.size() in 1..5 && options.length <= XrayClientOptions.MAX_LENGTH)
            val profiles = ArrayList<String>(input.size())
            for (i in 0 until input.size()) {
                val value = requireNotNull(input.getString(i)).trim()
                require(value.length <= XrayIpc.MAX_CONFIG)
                profiles.add(value)
            }
            request(XrayIpc.PROBE_BATCH, promise, options = options, profiles = profiles)
        } catch (_: Exception) { promise.reject("E_XRAY_PROFILE", "Invalid batch.") }
    } }

    @ReactMethod
    fun listApps(promise: Promise) {
        try {
            val pm = context.packageManager
            val rows = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
                .distinctBy { it.activityInfo.packageName }
                .map { it.activityInfo.packageName to it.loadLabel(pm).toString().take(100) }
                .sortedBy { it.second.lowercase() }
            val result = Arguments.createArray()
            rows.forEach { (id, name) ->
                result.pushMap(Arguments.createMap().apply { putString("id", id); putString("name", name) })
            }
            promise.resolve(result)
        } catch (_: Exception) { promise.reject("E_XRAY_OPTIONS", "Cannot list apps.") }
    }

    @ReactMethod
    fun saveAppTraffic(mode: String, input: ReadableArray, promise: Promise) {
        try {
            require(input.size() <= 120)
            val packages = (0 until input.size()).map { requireNotNull(input.getString(it)) }
            AppTrafficPolicy.save(context, mode, packages)
            promise.resolve(true)
        } catch (_: Exception) {
            promise.reject("E_APP_TRAFFIC", "App traffic settings could not be saved.")
        }
    }

    @ReactMethod
    fun appIcons(input: ReadableArray, promise: Promise) {
        try {
            require(input.size() <= 40)
            val pm = context.packageManager
            val result = Arguments.createMap()
            for (i in 0 until input.size()) {
                val id = input.getString(i) ?: continue
                if (id.length !in 1..255 || !id.matches(Regex("[a-zA-Z0-9_.]+"))) continue
                // Drawable belongs to the locally installed package. Never send or persist it.
                runCatching {
                    val drawable = pm.getApplicationIcon(id).mutate()
                    val bitmap = Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888)
                    try {
                        drawable.setBounds(0, 0, bitmap.width, bitmap.height)
                        drawable.draw(Canvas(bitmap))
                        val out = ByteArrayOutputStream()
                        if (bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)) {
                            result.putString(id, "data:image/png;base64," +
                                Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP))
                        }
                    } finally {
                        bitmap.recycle()
                    }
                }
            }
            promise.resolve(result)
        } catch (_: Exception) { promise.reject("E_XRAY_OPTIONS", "Cannot read app icons.") }
    }

    @ReactMethod
    fun rates(promise: Promise) { main.post { request(XrayIpc.RATES, promise) } }

    @ReactMethod
    fun trafficSnapshot(promise: Promise) { main.post { request(XrayIpc.TRAFFIC_SNAPSHOT, promise) } }

    private fun request(operation: Int, promise: Promise, profile: String? = null, options: String? = null, profiles: ArrayList<String>? = null) {
        val coldProbe = operation == XrayIpc.PROBE || operation == XrayIpc.PROBE_BATCH
        if (coldProbe && abortCold != null) {
            promise.reject("E_XRAY_PROBE_BUSY", "A cold probe is still active.")
            return
        }
        val intent = if (coldProbe) Intent(context, XrayProbeService::class.java).setAction(XrayIpc.PROBE_ACTION)
            else Intent(context, XrayVpnService::class.java).setAction(XrayIpc.ACTION)
        val passive = operation == XrayIpc.STATUS || operation == XrayIpc.RATES ||
            operation == XrayIpc.TRAFFIC_SNAPSHOT || operation == XrayIpc.STOP || operation == XrayIpc.PROBE_CONNECTED
        fun present() = if (operation == XrayIpc.STOP) AvaStartedService.exists(context, XrayVpnService::class.java.name)
            else AvaStartedService.started(context, XrayVpnService::class.java.name)
        if (passive && present() == false) {
            when (operation) {
                XrayIpc.STATUS -> promise.resolve("disconnected")
                XrayIpc.STOP -> promise.resolve(true)
                XrayIpc.RATES, XrayIpc.TRAFFIC_SNAPSHOT -> promise.resolve(null)
                else -> promise.reject("E_XRAY_PROBE", "No active Xray VPN.")
            }
            return
        }
        var finished = false
        var bound = false
        lateinit var connection: ServiceConnection
        lateinit var timeout: Runnable

        fun finish(result: String?, error: String? = null, delays: IntArray? = null, metrics: Bundle? = null) {
            if (finished) return
            finished = true
            if (coldProbe) abortCold = null
            main.removeCallbacks(timeout)
            if (bound) runCatching { context.unbindService(connection) }
            if (error != null) promise.reject(error, "Xray operation did not complete.")
            else if (operation == XrayIpc.RATES || operation == XrayIpc.TRAFFIC_SNAPSHOT) promise.resolve(metrics?.let {
                Arguments.createMap().apply {
                    if (it.containsKey("up")) putDouble("up", it.getDouble("up"))
                    if (it.containsKey("down")) putDouble("down", it.getDouble("down"))
                    if (it.containsKey("upBytes")) putDouble("upBytes", it.getLong("upBytes").toDouble())
                    if (it.containsKey("downBytes")) putDouble("downBytes", it.getLong("downBytes").toDouble())
                    putDouble("at", it.getLong("at").toDouble())
                    putString("session", it.getString("session"))
                }
            })
            else if (operation == XrayIpc.STOP) promise.resolve(result == "disconnected")
            else if (operation == XrayIpc.PROBE || operation == XrayIpc.PROBE_CONNECTED) promise.resolve(result?.toIntOrNull())
            else if (operation == XrayIpc.PROBE_BATCH) {
                if (delays == null || delays.size != profiles?.size) promise.reject("E_XRAY_PROBE", "Invalid batch result.")
                else promise.resolve(Arguments.createArray().apply { delays.forEach { pushInt(it) } })
            }
            else promise.resolve(result)
        }

        val client = Messenger(Handler(Looper.getMainLooper()) { reply ->
            if (reply.sendingUid != context.applicationInfo.uid) return@Handler true
            val b = reply.data
            finish(if (operation == XrayIpc.PROBE || operation == XrayIpc.PROBE_CONNECTED) b.getInt("delay", -1).toString() else b.getString("state"), b.getString("error"), b.getIntArray("delays"), b.getBundle("metrics"))
            true
        })
        fun unavailable() {
            if (operation == XrayIpc.STATUS) finish(if (present() == false) "disconnected" else "unknown")
            else if (operation == XrayIpc.RATES || operation == XrayIpc.TRAFFIC_SNAPSHOT) finish(null)
            else if (operation == XrayIpc.STOP && present() == false) finish("disconnected")
            else {
                if (operation == XrayIpc.START) android.util.Log.w("AvaCoreLifecycle", "Xray start: service unavailable or IPC timeout")
                finish(null, "E_XRAY_RUNTIME")
            }
        }
        timeout = Runnable {
            if (!finished && coldProbe) AvaProbeProcess.stopTimedOutProbe(context)
            unavailable()
        }
        if (coldProbe) abortCold = { timeout.run() }
        connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, binder: IBinder) {
                if (finished) return
                try {
                    Messenger(binder).send(Message.obtain(null, operation).apply {
                        replyTo = client
                        data = Bundle().apply {
                            if (profile != null) putString("profile", profile)
                            if (options != null) putString("options", options)
                            if (profiles != null) putStringArrayList("profiles", profiles)
                        }
                    })
                } catch (_: Exception) { unavailable() }
            }
            override fun onServiceDisconnected(name: ComponentName) { unavailable() }
            override fun onNullBinding(name: ComponentName) { unavailable() }
            override fun onBindingDied(name: ComponentName) { unavailable() }
        }
        try {
            if (operation == XrayIpc.START) androidx.core.content.ContextCompat.startForegroundService(context, intent)
            bound = context.bindService(intent, connection, if (passive) 0 else Context.BIND_AUTO_CREATE)
            if (!bound) unavailable()
            else {
                val requested = runCatching { XrayClientOptions.parse(options).probeTimeout }.getOrDefault(7)
                val budget = when {
                    coldProbe -> AvaProbePolicy.coldBudgetMs(requested, profiles ?: listOf(profile))
                    operation == XrayIpc.PROBE_CONNECTED -> AvaProbePolicy.coldBudgetMs(requested, listOf("vless://")) + 5_000L
                    operation == XrayIpc.STATUS || operation == XrayIpc.RATES || operation == XrayIpc.TRAFFIC_SNAPSHOT -> 3_000L
                    else -> 25_000L
                }
                main.postDelayed(timeout, budget)
            }
        } catch (_: Exception) { unavailable() }
    }

    override fun invalidate() {
        context.removeActivityEventListener(listener)
        subscriptionWorker.shutdownNow()
        libraryWorker.shutdownNow()
        main.post {
            consent?.promise?.reject("E_XRAY_RUNTIME", "The view closed.")
            clearConsent()
        }
        super.invalidate()
    }
}
