package com.avatun.mobile

import android.content.ComponentName
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.util.AtomicFile
import java.io.File
import org.json.JSONObject

internal object QuickVpnTileState {
    val labels = mapOf("xray" to "Xray", "openvpn" to "OpenVPN", "anyconnect" to "AnyConnect",
        "wireguard" to "WireGuard", "ikev2" to "IKEv2", "sstp" to "SSTP", "l2tp" to "L2TP/IPsec",
        "amneziawg" to "AmneziaWG", "ssh" to "SSH VPN", "dns" to "Just DNS")
    data class Plan(val engine: String, val token: String)
    @Volatile var active: String? = null
        private set
    private fun prefs(context: Context) = context.getSharedPreferences("quick-vpn-tile", Context.MODE_PRIVATE)

    fun plan(context: Context): Plan? {
        val prefs = prefs(context)
        val engine = prefs.getString("engine", null)?.takeIf(labels::containsKey) ?: return null
        return Plan(engine, prefs.getString("token", "").orEmpty())
    }

    fun record(context: Context, engine: String, token: String, options: String?) {
        if (engine !in labels) return
        val safe = token.takeIf {
            it.matches(Regex("[a-f0-9]{64}")) ||
                engine == "dns" && JustDnsVpn.parseResolver(it) == it ||
                engine == "wireguard" && it.matches(Regex("(?:[a-f0-9-]{36}|session-[0-9]{1,10}):[a-f0-9]{64}"))
        }.orEmpty()
        if (plan(context) != Plan(engine, safe)) {
            prefs(context).edit().putString("engine", engine).putString("token", safe).apply()
        }
        if (engine == "xray" && safe.isNotEmpty() && options != null) {
            runCatching { saveXrayOptions(context,safe,options) }
        }
        publish(context, engine)
    }

    fun publish(context: Context, value: String?) {
        // Independent of the React screen and Quick Tile's engine labels (including MMD SSH).
        LocalProxyRuntime.syncEngine(context, value)
        val next = value?.takeIf(labels::containsKey)
        if (active == next) return
        active = next
        update(context)
    }

    private fun xrayOptionsFile(context:Context) =
        AtomicFile(File(context.noBackupFilesDir,"quick-xray-options.v1"))

    private fun saveXrayOptions(context: Context, hash:String, value:String) {
        XrayClientOptions.parse(value)
        val file=xrayOptionsFile(context)
        val stream=file.startWrite()
        try {
            stream.write(JSONObject().put("hash",hash).put("options",value).toString().toByteArray())
            file.finishWrite(stream)
        } catch (e:Exception) {
            file.failWrite(stream)
            throw e
        }
    }

    fun xrayOptions(context:Context, hash:String): String? = runCatching {
        xrayOptionsFile(context).openRead().use {
            check(it.channel.size() in 1..64_000)
            val record=JSONObject(it.readBytes().toString(Charsets.UTF_8))
            val options=record.getString("options")
            if (record.getString("hash") != hash) null
            else XrayAppTrafficOptions.apply(options, AppTrafficPolicy.snapshot(context)).also {
                // Validate the effective ACL and every unchanged Xray setting before connecting.
                XrayClientOptions.parse(it)
            }
        }
    }.getOrNull()

    fun update(context: Context) {
        runCatching { TileService.requestListeningState(context, ComponentName(context, QuickVpnTile::class.java)) }
    }

    @Suppress("DEPRECATION")
    fun vpns(context: Context): List<NetworkCapabilities> {
        val cm = context.getSystemService(ConnectivityManager::class.java)
        return cm.allNetworks.mapNotNull(cm::getNetworkCapabilities).filter { it.hasTransport(NetworkCapabilities.TRANSPORT_VPN) }
    }

    fun isRunning(context: Context): Boolean {
        val vpns = vpns(context)
        if (Build.VERSION.SDK_INT >= 30) {
            if (vpns.any { it.ownerUid == context.applicationInfo.uid }) return true
            if (vpns.isNotEmpty() && vpns.all { it.ownerUid >= 0 }) return false
        }
        return vpns.isNotEmpty() && active != null
    }
}

class QuickVpnTile : TileService() {
    private var listening = false
    private val handler=android.os.Handler(android.os.Looper.getMainLooper())
    private val refresh=object:Runnable {
        override fun run() {
            if (!listening) return
            renderTile()
            handler.postDelayed(this,800)
        }
    }
    override fun onStartListening() {
        super.onStartListening()
        listening=true
        handler.removeCallbacks(refresh)
        refresh.run()
    }
    override fun onStopListening() {
        listening=false
        handler.removeCallbacks(refresh)
        super.onStopListening()
    }
    private fun renderTile() {
        val tile = qsTile ?: return
        val plan = QuickVpnTileState.plan(this)
        val connected = QuickVpnTileState.isRunning(this)
        val name = QuickVpnTileState.labels[QuickVpnTileState.active.takeIf { connected } ?: plan?.engine]
        tile.label = if (Build.VERSION.SDK_INT >= 29 || name == null) "AvaRoute" else "AvaRoute · $name"
        if (Build.VERSION.SDK_INT >= 29) tile.subtitle = name ?: AvaAppLanguage.read(this).quickChoose
        tile.state = if (connected) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.updateTile()
    }

    override fun onClick() {
        super.onClick()
        val act = Runnable { QuickVpnActions.toggle(applicationContext) }
        if (isLocked) unlockAndRun(act) else act.run()
    }
}
