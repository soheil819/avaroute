package com.avatun.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import libXray.LibXray
import org.json.JSONObject
import org.json.JSONArray
import java.security.SecureRandom
import android.util.Base64
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

internal object MmdSshIpc {
    const val ACTION = "com.avatun.mobile.MMD_SSH_CONTROL"
    const val START = 1
    const val STOP = 2
    const val STATUS = 3
    const val RATES = 4
    const val CONSENT = 6758
}

class MmdSshVpnService : VpnService() {
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val generation = AtomicInteger()
    @Volatile private var revoked = false
    @Volatile private var state = "disconnected"
    @Volatile private var openingSocket: Socket? = null
    @Volatile private var transport: MmdSshTransport? = null
    private var connectedSocket: Socket? = null // worker thread only
    private var connectedDescriptor: ParcelFileDescriptor? = null // worker thread only
    private var tun: ParcelFileDescriptor? = null // worker thread only
    private var failure: String? = null // main thread only
    private var homeRates: Bundle? = null // main thread only
    @Volatile private var trafficSession = ""
    private val traffic = MmdSshTrafficMeter() // worker thread only
    private val knownErrors = setOf("E_MMD_SSH_PROFILE", "E_MMD_SSH_NETWORK", "E_MMD_SSH_HOST_KEY",
        "E_MMD_SSH_AUTH", "E_MMD_SSH_HANDSHAKE", "E_MMD_SSH_RUNTIME")
    private val watch = object : Runnable {
        override fun run() {
            if (state != "connected") return
            val stamp = generation.get()
            worker.execute {
                val live = runCatching {
                    transport?.request(MmdSshTransport.RUNNING, seconds = 2)?.getBoolean("running") == true
                }.getOrDefault(false)
                val rates = if (live && valid(stamp)) readRates() else null
                main.post {
                    if (state != "connected" || !valid(stamp)) return@post
                    homeRates = rates
                    if (live) main.postDelayed(this, 1500L) else {
                        failure = "E_MMD_SSH_TUN_CLOSED"
                        stopTunnel(null, failed = true)
                    }
                }
            }
        }
    }

    private val operations = Messenger(Handler(Looper.getMainLooper()) { message ->
        if (message.sendingUid != applicationInfo.uid) return@Handler true
        val reply = message.replyTo
        when (message.what) {
            MmdSshIpc.STATUS -> send(reply, state)
            MmdSshIpc.RATES -> send(reply, state, rates = if (state == "connected" && !revoked) homeRates else null)
            MmdSshIpc.START -> {
                if (state == "connecting" || state == "connected" || state == "disconnecting") {
                    send(reply, state, "E_MMD_SSH_BUSY")
                } else {
                    val config = MmdSshProfile.read(message.data)
                    val token = generation.incrementAndGet()
                    failure = null
                    state = "connecting"
                    worker.execute {
                        val error = try { if (config == null) "E_MMD_SSH_PROFILE" else open(config, token) } catch (_: Exception) { "E_MMD_SSH_RUNTIME" }
                        catch (_: LinkageError) { "E_MMD_SSH_UNSUPPORTED" }
                        if (error != null) clearTunnel()
                        main.post {
                            if (generation.get() != token || revoked) send(reply, "disconnected", "E_MMD_SSH_CANCELLED")
                            else if (error == null) {
                                state = "connected" // The authenticated SSH session and Android TUN are both running.
                                trafficSession = java.util.UUID.randomUUID().toString()
                                AvaTrafficHistory.observe(this,"mmdssh",trafficSession,0,0)
                                main.post(watch)
                                send(reply, state)
                            } else {
                                state = "failed"
                                failure = error
                                send(reply, state, error)
                                stopSelf()
                            }
                        }
                    }
                }
            }
            MmdSshIpc.STOP -> stopTunnel(reply)
        }
        true
    })

    private fun send(recipient: Messenger?, value: String, error: String? = null, rates: Bundle? = null) {
        runCatching {
            recipient?.send(Message.obtain().apply {
                data = Bundle().apply {
                    putString("state", value)
                    if (error != null) putString("error", error)
                    if (rates != null) putBundle("rates", rates)
                }
            })
        }
    }

    override fun onBind(intent: Intent?): IBinder? =
        if (intent?.action == MmdSshIpc.ACTION) operations.binder else super.onBind(intent)

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action != MmdSshIpc.ACTION) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val channel = "ava_mmd_ssh_vpn"
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26)
            nm.createNotificationChannel(NotificationChannel(channel, "AvaRoute MMD SSH VPN", NotificationManager.IMPORTANCE_LOW))
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, channel) else Notification.Builder(this)
        val pending = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        startForeground(28188, builder.setSmallIcon(R.drawable.ic_notice_ssh)
            .setContentTitle("AvaRoute · MMD SSH").setContentText(AvaAppLanguage.read(this).ssh)
            .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(pending).build())
        main.postDelayed({ if (state == "disconnected") stopSelf(startId) }, 8000L)
        return START_NOT_STICKY
    }

    private fun valid(token: Int) = !revoked && generation.get() == token

    private fun open(p: MmdSshProfile, token: Int): String? {
        if (!valid(token) || prepare(this) != null) return "E_MMD_SSH_CONSENT"
        val manager = getSystemService(ConnectivityManager::class.java)
        fun usable(n: Network): Boolean =
            manager.getNetworkCapabilities(n)?.let {
                it.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) &&
                    it.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            } == true
        val network = manager.activeNetwork?.takeIf(::usable) ?: manager.allNetworks.firstOrNull(::usable)
            ?: return "E_MMD_SSH_NETWORK"
        val addresses = try { network.getAllByName(p.host).take(4) } catch (_: Exception) { return "E_MMD_SSH_NETWORK" }
        val deadline = SystemClock.elapsedRealtime() + 8000L
        val localToken = ByteArray(32).let { bytes ->
            SecureRandom().nextBytes(bytes)
            Base64.encodeToString(bytes, Base64.NO_WRAP or Base64.NO_PADDING).also { bytes.fill(0) }
        }
        var port = -1
        for (addr in addresses) {
            if (!valid(token)) return "E_MMD_SSH_CANCELLED"
            val remaining = deadline - SystemClock.elapsedRealtime()
            if (remaining <= 0L) break
            val socket = Socket()
            openingSocket = socket
            try {
                // Android's Socket() creates the fd lazily. Set the options
                // first to initialize it, without connecting before protect().
                socket.keepAlive = true
                socket.tcpNoDelay = true
                if (!protect(socket)) return "E_MMD_SSH_SOCKET"
                network.bindSocket(socket)
                try { socket.connect(InetSocketAddress(addr, p.port), remaining.toInt().coerceAtMost(4000)) }
                catch (_: Exception) { continue }
                if (!valid(token)) return "E_MMD_SSH_CANCELLED"
                // The native bridge duplicates the already protected fd and
                // owns its duplicate. Keep the platform socket and wrapper until cleanup.
                val descriptor = ParcelFileDescriptor.fromSocket(socket)
                connectedDescriptor = descriptor
                val ctrl = MmdSshTransport(this)
                transport = ctrl
                port = ctrl.request(MmdSshTransport.OPEN, Bundle().apply {
                    putParcelable("socket", descriptor)
                    putString("host", p.host)
                    putString("user", p.username)
                    putString("secret", p.password)
                    putString("pin", p.fingerprint)
                    putString("token", localToken)
                }).getInt("port", -1)
                connectedSocket = socket
                break
            } catch (e: Exception) {
                val code = e.message.orEmpty()
                return if (code in knownErrors) code else "E_MMD_SSH_RUNTIME"
            } catch (_: LinkageError) {
                return "E_MMD_SSH_UNSUPPORTED"
            } finally {
                openingSocket = null
                if (connectedSocket !== socket) runCatching { socket.close() }
            }
        }
        if (port !in 1..65535) return "E_MMD_SSH_NETWORK"
        if (!valid(token)) return "E_MMD_SSH_CANCELLED"
        return try {
            val builder = Builder().setSession("AvaRoute MMD SSH").setMtu(1400).setBlocking(false)
                .setUnderlyingNetworks(arrayOf(network))
                .addAddress("172.29.231.1", 30).addRoute("0.0.0.0", 0)
                .addAddress("fd93:b042:79dd::1", 126).addRoute("::", 0)
                // No DNS exception: these requests traverse SOCKS/UDPGW like any other UDP.
                .addDnsServer("1.1.1.1").addDnsServer("8.8.8.8")
            AppTrafficPolicy.apply(this, builder)
            val device = builder.establish() ?: return "E_MMD_SSH_CONSENT"
            tun = device
            val inbound = JSONObject().put("protocol", "tun").put("tag", "vpn")
                .put("settings", JSONObject().put("name", "avaMmdSsh").put("mtu", 1400))
            val user = JSONObject().put("user", "ava").put("pass", localToken)
            val loopback = JSONObject().put("address", "127.0.0.1").put("port", port)
                .put("users", JSONArray().put(user))
            val outbound = JSONObject().put("protocol", "socks").put("tag", "mmd-forward")
                .put("settings", JSONObject().put("servers", JSONArray().put(loopback)))
            val core = JSONObject().put("env", JSONObject().put("xray.tun.fd", device.fd.toString()))
                .put("log", JSONObject().put("loglevel", "none").put("access", "none").put("error", "none"))
                .put("inbounds", JSONArray().put(inbound)).put("outbounds", JSONArray().put(outbound))
                .put("stats", JSONObject())
                .put("policy", JSONObject().put("system", JSONObject()
                    .put("statsInboundUplink", true).put("statsInboundDownlink", true)))
            runCore("runXray", JSONObject().put("xrayJson", core.toString()))
            if (!valid(token)) "E_MMD_SSH_CANCELLED" else null
        } catch (_: Exception) { "E_MMD_SSH_TUN_START" }
        catch (_: LinkageError) { "E_MMD_SSH_UNSUPPORTED" }
    }

    private fun runCore(method: String, payload: JSONObject = JSONObject()): JSONObject {
        val response = JSONObject(LibXray.invoke(JSONObject()
            .put("apiVersion", 3).put("method", method).put("payload", payload).toString()))
        check(response.optBoolean("success"))
        return response
    }

    private fun readRates(): Bundle? {
        val data = try {
            runCore("getVpnTraffic").getJSONObject("data")
        } catch (_: Exception) {
            traffic.reset()
            return null
        } catch (_: LinkageError) {
            traffic.reset()
            return null
        }
        val up = data.optLong("uplinkBytes", -1L)
        val down = data.optLong("downlinkBytes", -1L)
        val at = SystemClock.elapsedRealtime()
        AvaTrafficHistory.observe(this,"mmdssh",trafficSession,up,down,at)
        val rate = traffic.sample(at, up, down) ?: return null
        return Bundle().apply {
            putDouble("up", rate.up)
            putDouble("down", rate.down)
            putLong("at", rate.at)
            putString("session", trafficSession)
            putLong("upBytes", up)
            putLong("downBytes", down)
        }
    }

    private fun clearTunnel() {
        traffic.reset()
        if(tun != null) {
            runCatching { runCore("getVpnTraffic").getJSONObject("data") }.getOrNull()?.let { data ->
                AvaTrafficHistory.observe(this,"mmdssh",trafficSession,data.optLong("uplinkBytes",-1),data.optLong("downlinkBytes",-1),force=true)
            }
            AvaTrafficHistory.finish(this,"mmdssh")
            runCatching { runCore("stopXray") }
        }
        transport?.let {
            runCatching { it.request(MmdSshTransport.STOP, seconds = 2) }
            it.close()
        }
        transport = null
        connectedDescriptor?.let { runCatching { it.close() } }
        connectedDescriptor = null
        connectedSocket?.let { runCatching { it.close() } }
        connectedSocket = null
        tun?.let { runCatching { it.close() } }
        tun = null
    }

    private fun stopTunnel(reply: Messenger?, failed: Boolean = false) {
        main.removeCallbacks(watch)
        homeRates = null
        val token = generation.incrementAndGet()
        state = "disconnecting"
        openingSocket?.let { runCatching { it.close() } }
        worker.execute {
            clearTunnel()
            main.post {
                if (generation.get() == token) {
                    state = if (failed) "failed" else "disconnected"
                    send(reply, state, if (failed) failure else null)
                    stopSelf()
                } else send(reply, "disconnected")
            }
        }
    }

    override fun onRevoke() {
        revoked = true
        main.post { if (!worker.isShutdown) stopTunnel(null) }
    }

    override fun onDestroy() {
        revoked = true
        generation.incrementAndGet()
        main.removeCallbacks(watch)
        openingSocket?.let { runCatching { it.close() } }
        worker.execute { clearTunnel() }
        worker.shutdown()
        super.onDestroy()
    }
}
