package com.avatun.mobile

import android.app.Activity
import android.content.Intent
import android.content.Context
import android.net.VpnService
import android.net.Uri
import android.os.SystemClock
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import com.wireguard.android.backend.GoBackend
import com.wireguard.android.backend.Tunnel
import com.wireguard.config.Config
import java.util.concurrent.Executors
import java.util.UUID

class WireGuardPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
        listOf(WireGuardModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}

internal object WireGuardRuntime {
    private const val MAX_CONFIG_CHARS = 262144
    val worker = Executors.newSingleThreadScheduledExecutor()
    private var currentBackend: GoBackend? = null
    fun backend(context: Context): GoBackend = currentBackend ?: GoBackend(context.applicationContext)
        .also { currentBackend=it }
    val tunnel = object: Tunnel {
        override fun getName() = "avaTunnel"
        override fun onStateChange(newState: Tunnel.State) = Unit
    }
    var sessionStartMillis=0L
    private var historyTask:java.util.concurrent.ScheduledFuture<*>?=null
    private fun historySample(context:Context,force:Boolean=false):Boolean {
        val b=backend(context)
        if(sessionStartMillis==0L||b.getState(tunnel)!=Tunnel.State.UP)return false
        val s=b.getStatistics(tunnel)
        AvaTrafficHistory.observe(context,"wireguard",sessionStartMillis.toString(),s.totalTx(),s.totalRx(),force=force)
        return true
    }
    fun startHistory(context:Context){
        historyTask?.cancel(false)
        val app=context.applicationContext
        AvaTrafficHistory.observe(app,"wireguard",sessionStartMillis.toString(),0,0)
        historyTask=worker.scheduleWithFixedDelay({
            val live=runCatching{historySample(app)}.getOrNull()
            if(live==false){historyTask?.cancel(false);historyTask=null;AvaTrafficHistory.finish(app,"wireguard")}
        },0L,2L,java.util.concurrent.TimeUnit.SECONDS)
    }
    fun stopHistory(context:Context){
        historyTask?.cancel(false);historyTask=null
        runCatching{historySample(context,true)}
        AvaTrafficHistory.finish(context,"wireguard")
    }
    fun readDocument(context:Context, uri: Uri): String {
        require(uri.scheme == "content")
        return context.contentResolver.openInputStream(uri)?.use { stream ->
            val bytes = ByteArray(MAX_CONFIG_CHARS + 1)
            try {
                var used = 0
                while (used < bytes.size) {
                    val size = stream.read(bytes, used, bytes.size - used)
                    if (size <= 0) break
                    used += size
                }
                require(used <= MAX_CONFIG_CHARS)
                String(bytes, 0, used, Charsets.UTF_8).trimStart('\uFEFF')
            } finally { bytes.fill(0) }
        } ?: error("No stream")
    }

}

class WireGuardModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

    private companion object {
        const val CONSENT_REQUEST = 6742
        const val IMPORT_REQUEST = 6759
        const val MAX_CONFIG_CHARS = 262144
    }

    private val worker = WireGuardRuntime.worker
    private val backend get() = WireGuardRuntime.backend(context)
    private val tunnel get() = WireGuardRuntime.tunnel
    // Only the serial worker touches the pending request or the backend.
    private data class Pending(val config: Config, val promise: Promise)
    private var pending: Pending? = null
    private var consentOutstanding = false
    private var fileImport: Promise? = null
    private val documentLinks = WireGuardDocumentLinks(context)
    private data class ImportTicket(val token: String, val uri: Uri, val flags: Int, val expires: Long)
    private var importTicket: ImportTicket? = null
    private var sessionStartMillis:Long
        get() = WireGuardRuntime.sessionStartMillis
        set(value) { WireGuardRuntime.sessionStartMillis=value }
    private val listener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (worker.isShutdown) return
            if (requestCode == IMPORT_REQUEST) {
                val uri = data?.data
                val flags = data?.flags ?: 0
                worker.execute {
                    val promise = fileImport ?: return@execute
                    fileImport = null
                    if (resultCode != Activity.RESULT_OK) { promise.resolve(null); return@execute }
                    if (uri?.scheme != "content") {
                        promise.reject("E_WG_IMPORT", "The selected file could not be opened.")
                        return@execute
                    }
                    try {
                        val configText = readDocument(uri)
                        parseConfig(configText)
                        val token = UUID.randomUUID().toString()
                        importTicket = ImportTicket(token, uri, flags, SystemClock.elapsedRealtime() + 600_000L)
                        val output = Arguments.createMap()
                        output.putString("config", configText)
                        output.putString("token", token)
                        promise.resolve(output)
                    } catch (_: Exception) {
                        promise.reject("E_WG_IMPORT", "The selected file is not a valid WireGuard configuration.")
                    }
                }
                return
            }
            if (requestCode != CONSENT_REQUEST) return
            worker.execute {
                consentOutstanding = false
                val request = pending ?: return@execute
                pending = null
                if (resultCode != Activity.RESULT_OK) {
                    request.promise.reject("E_WG_CONSENT", "VPN permission was not granted.")
                } else {
                    start(request.config, request.promise)
                }
            }
        }
    }

    init { context.addActivityEventListener(listener) }

    override fun getName() = "AvaWireGuard"

    @ReactMethod
    fun capability(promise: Promise) {
        promise.resolve(android.os.Build.VERSION.SDK_INT >= 24)
    }

    private fun parseConfig(text: String): Config {
        require(text.isNotBlank() && text.length <= MAX_CONFIG_CHARS)
        return text.reader().buffered().use { Config.parse(it) }.also { require(it.peers.isNotEmpty()) }
    }

    private fun readDocument(uri: Uri) = WireGuardRuntime.readDocument(context,uri)

    private fun publicRef(ref: WireGuardDocumentLinks.Ref) = Arguments.createMap().apply {
        putString("id", ref.id)
        putString("label", ref.label)
    }

    @ReactMethod
    fun listLinked(promise: Promise) {
        worker.execute {
            try {
                val output = Arguments.createArray()
                documentLinks.list().forEach { output.pushMap(publicRef(it)) }
                promise.resolve(output)
            } catch (_: Exception) { promise.reject("E_WG_LINK", "Could not load linked configurations.") }
        }
    }

    @ReactMethod
    fun saveLinked(token: String, label: String, promise: Promise) {
        worker.execute {
            val ticket = importTicket
            if (ticket == null || ticket.token != token || SystemClock.elapsedRealtime() > ticket.expires) {
                promise.resolve(null)
                return@execute
            }
            importTicket = null
            try {
                parseConfig(readDocument(ticket.uri))
                promise.resolve(documentLinks.link(ticket.uri, ticket.flags, label)?.let { publicRef(it) })
            } catch (_: Exception) { promise.reject("E_WG_LINK", "Could not link the selected configuration.") }
        }
    }

    @ReactMethod
    fun readLinked(id: String, promise: Promise) {
        worker.execute {
            try {
                val config = readDocument(documentLinks.uri(id))
                parseConfig(config)
                promise.resolve(config)
            } catch (_: Exception) { promise.reject("E_WG_LINK", "Linked configuration unavailable or invalid.") }
        }
    }

    @ReactMethod
    fun renameLinked(id: String, label: String, promise: Promise) {
        worker.execute {
            try { promise.resolve(publicRef(documentLinks.rename(id, label))) }
            catch (_: Exception) { promise.reject("E_WG_LINK", "Could not rename the configuration.") }
        }
    }

    @ReactMethod
    fun deleteLinked(id: String, promise: Promise) {
        worker.execute {
            try { promise.resolve(documentLinks.delete(id)) }
            catch (_: Exception) { promise.reject("E_WG_LINK", "Could not remove the configuration.") }
        }
    }

    @ReactMethod
    fun validateConfig(text: String, promise: Promise) {
        worker.execute {
            try { parseConfig(text); promise.resolve(true) }
            catch (_: Exception) { promise.reject("E_WG_CONFIG", "The WireGuard configuration is invalid.") }
        }
    }

    @ReactMethod
    fun importConfig(promise: Promise) {
        worker.execute {
            if (fileImport != null || consentOutstanding) {
                promise.reject("E_WG_BUSY", "A request is already in progress.")
                return@execute
            }
            val activity = context.currentActivity
            if (activity == null || activity.isFinishing) {
                promise.reject("E_WG_ACTIVITY", "Open the app before selecting a file.")
                return@execute
            }
            fileImport = promise
            importTicket = null
            activity.runOnUiThread {
                try {
                    // .conf files are commonly tagged as octet-stream by document providers.
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                    }
                    activity.startActivityForResult(intent, IMPORT_REQUEST)
                } catch (_: Exception) {
                    if (!worker.isShutdown) worker.execute {
                        if (fileImport === promise) {
                            fileImport = null
                            promise.reject("E_WG_IMPORT", "The file chooser could not be opened.")
                        }
                    }
                }
            }
        }
    }

    @ReactMethod
    fun metrics(promise: Promise) {
        worker.execute {
            try {
                if (backend.getState(tunnel) != Tunnel.State.UP) {
                    promise.resolve(null)
                    return@execute
                }
                val stats = backend.getStatistics(tunnel)
                val latest = stats.peers().maxOfOrNull { key -> stats.peer(key)?.latestHandshakeEpochMillis() ?: 0L } ?: 0L
                val output = Arguments.createMap()
                output.putDouble("latestHandshakeMs", if (latest > 0L && latest >= sessionStartMillis - 2_000L) latest.toDouble() else 0.0)
                output.putDouble("rxBytes", stats.totalRx().toDouble())
                output.putDouble("txBytes", stats.totalTx().toDouble())
                output.putString("session", sessionStartMillis.toString())
                output.putDouble("at", android.os.SystemClock.elapsedRealtime().toDouble())
                promise.resolve(output)
            } catch (_: Exception) {
                promise.resolve(null)
            }
        }
    }

    @ReactMethod
    fun connect(configText: String, promise: Promise) {
        worker.execute {
            if (consentOutstanding || backend.getState(tunnel) == Tunnel.State.UP) {
                promise.reject("E_WG_BUSY", "Disconnect the existing VPN first.")
                return@execute
            }
            if (configText.isBlank() || configText.length > MAX_CONFIG_CHARS) {
                promise.reject("E_WG_CONFIG", "Enter a valid WireGuard configuration.")
                return@execute
            }
            val config = try {
                parseConfig(configText)
            } catch (_: Exception) {
                promise.reject("E_WG_CONFIG", "The WireGuard configuration is invalid.")
                return@execute
            }
            if (config.peers.isEmpty()) {
                promise.reject("E_WG_CONFIG", "The configuration needs at least one peer.")
                return@execute
            }
            try {
                val consent = VpnService.prepare(context.applicationContext)
                if (consent == null) {
                    start(config, promise)
                } else {
                    val activity = context.currentActivity
                    if (activity == null || activity.isFinishing) {
                        promise.reject("E_WG_ACTIVITY", "Open the app before requesting VPN permission.")
                        return@execute
                    }
                    val request = Pending(config, promise)
                    pending = request
                    consentOutstanding = true
                    activity.runOnUiThread {
                        try {
                            activity.startActivityForResult(consent, CONSENT_REQUEST)
                        } catch (_: Exception) {
                            if (!worker.isShutdown) worker.execute {
                                consentOutstanding = false
                                if (pending === request) {
                                    pending = null
                                    promise.reject("E_WG_CONSENT", "Could not open Android VPN permission.")
                                }
                            }
                        }
                    }
                }
            } catch (_: Exception) {
                promise.reject("E_WG_RUNTIME", "Could not prepare WireGuard.")
            }
        }
    }

    private fun start(config: Config, promise: Promise) {
        try {
            sessionStartMillis = System.currentTimeMillis()
            val routed = WireGuardAppTrafficPolicy.apply(config, AppTrafficPolicy.snapshot(context))
            if (backend.setState(tunnel, Tunnel.State.UP, routed) != Tunnel.State.UP) {
                sessionStartMillis = 0
                promise.reject("E_WG_RUNTIME", "Could not start WireGuard.")
                return
            }
            WireGuardRuntime.startHistory(context)
            promise.resolve("connecting")
        } catch (_: Exception) {
            sessionStartMillis = 0
            promise.reject("E_WG_RUNTIME", "Could not start WireGuard.")
        }
    }

    @ReactMethod
    fun status(promise: Promise) {
        worker.execute {
            try {
                if (pending != null) {
                    promise.resolve("connecting")
                } else if (backend.getState(tunnel) != Tunnel.State.UP) {
                    promise.resolve("disconnected")
                } else {
                    val stats = backend.getStatistics(tunnel)
                    val handshaken = stats.peers().any { key ->
                        val time = stats.peer(key)?.latestHandshakeEpochMillis() ?: 0L
                        time > 0L && time >= sessionStartMillis - 2_000L
                    }
                    promise.resolve(if (handshaken) "connected" else "connecting")
                }
            } catch (_: Exception) {
                promise.resolve("unknown")
            }
        }
    }

    @ReactMethod
    fun disconnect(promise: Promise) {
        worker.execute {
            pending?.promise?.reject("E_WG_CANCELLED", "The VPN request was cancelled.")
            pending = null
            try {
                if (backend.getState(tunnel) == Tunnel.State.UP) {
                    WireGuardRuntime.stopHistory(context)
                    backend.setState(tunnel, Tunnel.State.DOWN, null)
                }
                sessionStartMillis = 0L
                promise.resolve(true)
            } catch (_: Exception) {
                promise.reject("E_WG_RUNTIME", "Could not stop WireGuard.")
            }
        }
    }

    override fun invalidate() {
        context.removeActivityEventListener(listener)
        worker.execute {
            fileImport?.resolve(null)
            fileImport = null
            importTicket = null
            pending?.promise?.reject("E_WG_CANCELLED", "The VPN request was cancelled.")
            pending = null
            // A running VPN belongs to the native runtime, not to the React view.
            // Do not tear it down when the view is detached or re-created.
        }
        super.invalidate()
    }
}
