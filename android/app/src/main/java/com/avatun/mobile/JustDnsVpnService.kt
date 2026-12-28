package com.avatun.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.Settings
import libXray.DialerController
import libXray.LibXray
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

internal object JustDnsVpn {
    const val DNS_ADDRESS = "198.18.53.53"
    const val TUN_ADDRESS = "198.18.53.54"
    const val START = "com.avatun.mobile.DNS_START"
    const val STOP = "com.avatun.mobile.DNS_STOP"
    const val RESOLVER = "resolver"

    fun supported() = XrayCapabilities.supported(Build.VERSION.SDK_INT, Build.SUPPORTED_ABIS)

    private fun ipv4(value:String):String? {
        val fields=value.split('.')
        if(fields.size != 4 || fields.any { it.length !in 1..3 || it.any { c -> c !in '0'..'9' } })return null
        val parts=fields.map { it.toInt() }
        if(parts.any { it>255 } || parts[0] !in 1..223 || parts[0]==127)return null
        return parts.joinToString(".").takeUnless { it==DNS_ADDRESS || it==TUN_ADDRESS }
    }

    /** DNS endpoints are explicit; optional port supports the Rebecca SmartDNS
     * service without confusing its DNS-only mode with a full VPN. */
    fun parseResolver(value: String?): String? {
        val input=value?.trim()?:return null
        if(input.length !in 1..259 || input.any(Char::isWhitespace))return null
        val parts=input.split(':')
        if(parts.size>2)return null
        val port=if(parts.size==2) parts[1].toIntOrNull()?.takeIf { it in 1..65535 } ?: return null else 53
        val host=parts[0]
        val normalized=ipv4(host) ?: host.takeIf {
            it.length<=253 && it.contains('.') && !it.matches(Regex("[0-9.]+")) &&
                !it.endsWith(".local",true) && it.split('.').all { part ->
                part.matches(Regex("[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"))
            }
        }?.lowercase() ?: return null
        return normalized+if(port==53)"" else ":$port"
    }

    fun redirectTarget(context:Context,input:String):String? {
        val resolver=parseResolver(input)?:return null
        val host=resolver.substringBefore(':')
        val port=resolver.substringAfter(':',"53")
        val ip=ipv4(host) ?: runCatching {
            val cm=context.getSystemService(ConnectivityManager::class.java)
            val network=cm.activeNetwork ?: return null
            val caps=cm.getNetworkCapabilities(network)?:return null
            if(caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))return null
            network.getAllByName(host).mapNotNull{ipv4(it.hostAddress.orEmpty())}.firstOrNull()
        }.getOrNull() ?: return null
        return "$ip:$port"
    }

    fun conflict(context: Context): String? {
        val conn = context.getSystemService(ConnectivityManager::class.java)
        @Suppress("DEPRECATION")
        if (conn.allNetworks.any { conn.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true }) return "busy"
        val mode = runCatching { Settings.Global.getString(context.contentResolver, "private_dns_mode") }.getOrNull()
        if (mode == "hostname") return "private"
        return null
    }

    fun config(fd: Int, resolver: String): JSONObject = JSONObject()
        .put("env", JSONObject().put("xray.tun.fd", fd.toString()))
        .put("log", JSONObject().put("loglevel", "none").put("access", "none").put("error", "none"))
        .put("inbounds", JSONArray().put(JSONObject().put("protocol", "tun").put("tag", "dns-in")
            .put("settings", JSONObject().put("name", "avaDns").put("mtu", 1500))))
        // Block by default. Only DNS to the virtual resolver can go to the selected upstream.
        .put("outbounds", JSONArray()
            .put(JSONObject().put("protocol", "blackhole").put("tag", "blocked"))
            .put(JSONObject().put("protocol", "freedom").put("tag", "dns-direct")
                .put("settings", JSONObject().put("redirect", if(resolver.contains(':'))resolver else "$resolver:53"))))
        .put("routing", JSONObject().put("rules", JSONArray().put(JSONObject()
            .put("type", "field").put("inboundTag", JSONArray().put("dns-in"))
            .put("ip", JSONArray().put("$DNS_ADDRESS/32")).put("port", "53")
            .put("network", "tcp,udp").put("outboundTag", "dns-direct"))))
}

class JustDnsVpnService : VpnService() {
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var tun: ParcelFileDescriptor? = null // worker owns TUN and core
    private var coreAttempted = false
    @Volatile private var stopping = false
    companion object {
        const val NOTIFICATION_ID = 28179
        @Volatile var phase = "disconnected"
            private set
        @Volatile var resolver: String? = null
            private set
        @Volatile var failure: String? = null
            private set
        @Volatile private var protector: JustDnsVpnService? = null
        private var controllerRegistered = false
        private val controller = DialerController { fd ->
            val owner = protector
            owner != null && !owner.stopping && fd in 0L..Int.MAX_VALUE.toLong() && owner.protect(fd.toInt())
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            JustDnsVpn.STOP -> stop()
            JustDnsVpn.START -> {
                if (phase == "connected" || phase == "connecting" || stopping) return START_NOT_STICKY
                val upstream = JustDnsVpn.parseResolver(intent.getStringExtra(JustDnsVpn.RESOLVER))
                if (upstream == null) { stopSelf(); return START_NOT_STICKY }
                failure = null
                resolver = upstream
                phase = "connecting"
                try {
                    startForeground(NOTIFICATION_ID, notification(false))
                    worker.execute {
                        val failed = try {
                            check(!stopping && prepare(this) == null)
                            JustDnsVpn.conflict(this)?.let { throw Conflict(it) }
                            val target=JustDnsVpn.redirectTarget(this,upstream) ?: error("DNS resolver unavailable")
                            protector = this
                            if (!controllerRegistered) {
                                LibXray.registerDialerController(controller)
                                controllerRegistered = true
                            }
                            // No default route. IPv6 and all non-DNS destinations remain on the device network.
                            val device = Builder().setSession("AvaRoute Just DNS").setMtu(1500)
                                .addAddress(JustDnsVpn.TUN_ADDRESS, 32)
                                .addDnsServer(JustDnsVpn.DNS_ADDRESS)
                                .addRoute(JustDnsVpn.DNS_ADDRESS, 32)
                                .allowFamily(android.system.OsConstants.AF_INET6)
                                .establish() ?: error("VPN consent unavailable")
                            tun = device
                            coreAttempted = true
                            check(invoke("runXray", JSONObject().put("xrayJson", JustDnsVpn.config(device.fd, target).toString())))
                            null
                        } catch (e: Conflict) { e.reason }
                        catch (_: Exception) { "start" }
                        catch (_: LinkageError) { "start" }
                        if (failed != null || stopping) close()
                        main.post {
                            if (!stopping) {
                                if (failed != null) {
                                    failure = failed
                                    phase = "failed"
                                    stopSelf()
                                } else {
                                    phase = "connected"
                                    runCatching { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(true)) }
                                }
                            }
                        }
                    }
                } catch (_: Exception) {
                    failure = "start"
                    phase = "failed"
                    stopSelf()
                }
            }
            else -> if (phase != "connected" && phase != "connecting") stopSelf()
        }
        return START_NOT_STICKY
    }

    private class Conflict(val reason: String) : Exception()

    private fun invoke(method: String, payload: JSONObject = JSONObject()): Boolean =
        JSONObject(LibXray.invoke(JSONObject().put("apiVersion", 3).put("method", method).put("payload", payload).toString())).optBoolean("success")

    private fun notification(connected: Boolean): Notification {
        val id = "ava_just_dns"
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(NotificationChannel(id, "Just DNS", NotificationManager.IMPORTANCE_LOW))
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, id) else Notification.Builder(this)
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val off = PendingIntent.getService(this, 0, Intent(this, JustDnsVpnService::class.java).setAction(JustDnsVpn.STOP), PendingIntent.FLAG_IMMUTABLE)
        val strings = AvaAppLanguage.read(this)
        return builder.setSmallIcon(R.drawable.ic_notice_just_dns).setContentTitle("AvaRoute · Just DNS")
            .setContentText(if (connected) resolver else strings.connecting)
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .addAction(Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this, android.R.drawable.ic_menu_close_clear_cancel), strings.disconnect, off).build()).build()
    }

    private fun close() {
        if (coreAttempted) runCatching { invoke("stopXray") }
        coreAttempted = false
        tun?.let { runCatching { it.close() } }
        tun = null
        if (protector === this) protector = null
    }

    private fun stop() {
        if (stopping) return
        stopping = true
        phase = "stopping"
        worker.execute {
            close()
            main.post {
                resolver = null
                failure = null
                phase = "disconnected"
                stopSelf()
            }
        }
    }

    override fun onRevoke() { main.post { stop() } }

    override fun onDestroy() {
        stopping = true
        resolver = null
        if (phase != "failed") phase = "disconnected"
        worker.execute { close() }
        worker.shutdown()
        super.onDestroy()
    }
}
