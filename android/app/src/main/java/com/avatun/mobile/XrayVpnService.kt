package com.avatun.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.net.ConnectivityManager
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
import android.text.BidiFormatter
import android.text.TextDirectionHeuristics
import libXray.DialerController
import libXray.LibXray
import org.json.JSONArray
import org.json.JSONObject
import java.text.NumberFormat
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import java.util.Locale
import java.util.concurrent.Executors

open class XrayVpnService : VpnService() {
    protected open val probeOnly = false
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var state = "disconnected"
    @Volatile private var revoked = false
    @Volatile private var activeProfile: String? = null // only in the running service's memory
    @Volatile private var activeWireGuard = false
    private var generation = 0L // main thread
    private var cancelActiveProbe: (() -> Unit)? = null
    private var singBridge: AvaSingBridge? = null
    private var tun: ParcelFileDescriptor? = null // owned by Android; Xray duplicates it
    private companion object {
        @Volatile private var activeProtector: XrayVpnService? = null
        private var controllerRegistered = false
        private val isolatedProtector = DialerController { fd ->
            val owner = activeProtector
            owner != null && !owner.revoked && fd in 0L..Int.MAX_VALUE.toLong() && owner.protect(fd.toInt())
        }
        private val protector = DialerController { fd ->
            val owner = activeProtector
            owner == null || (!owner.revoked && fd in 0L..Int.MAX_VALUE.toLong() && owner.protect(fd.toInt()))
        }
    }
    private var dnsConfigured = false
    private var foregroundStarted = false // main thread only
    private var trafficTicker: Runnable? = null // main thread only
    @Volatile private var homeRates: Bundle? = null
    @Volatile private var trafficSession = ""
    private var lastTrafficText: String? = null // main thread only
    private var trafficBaseline: TrafficSample? = null // worker thread only

    private data class TrafficSample(val atMs: Long, val up: Long, val down: Long)

    private fun probeActive(reply: Messenger?, options: String?) {
        val profile = activeProfile
        if (state != "connected" || revoked || profile == null || options == null) {
            send(reply, "E_XRAY_PROBE"); return
        }
        if (cancelActiveProbe != null) { send(reply, "E_XRAY_PROBE_BUSY"); return }
        val parsed = runCatching { XrayClientOptions.parse(options) }.getOrNull()
        if (parsed == null) { send(reply, "E_XRAY_OPTIONS"); return }
        if(activeWireGuard){probeActiveWireGuard(reply,parsed);return}
        val stamp = generation
        var bound = false
        var done = false
        lateinit var connection: ServiceConnection
        lateinit var timeout: Runnable
        fun finish(error: String?, value: Int = -1) {
            if (done) return
            done = true
            main.removeCallbacks(timeout)
            cancelActiveProbe = null
            if (bound) runCatching { unbindService(connection) }
            if (error != null || value < 0 || state != "connected" || revoked || generation != stamp) {
                send(reply, error ?: "E_XRAY_PROBE")
            } else send(reply, delay = value)
        }
        timeout = Runnable { finish("E_XRAY_PROBE") }
        val recipient = Messenger(Handler(Looper.getMainLooper()) { message ->
            if (message.sendingUid == applicationInfo.uid) {
                val data = message.data
                finish(data.getString("error"), data.getInt("delay", -1))
            }
            true
        })
        connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, binder: IBinder) {
                if (done) return
                try {
                    Messenger(binder).send(Message.obtain(null, XrayIpc.PROBE).apply {
                        replyTo = recipient
                        data = Bundle().apply {
                            putString("profile", profile)
                            putString("options", options)
                        }
                    })
                } catch (_: Exception) { finish("E_XRAY_PROBE") }
            }
            override fun onServiceDisconnected(name: ComponentName) { finish("E_XRAY_PROBE") }
            override fun onNullBinding(name: ComponentName) { finish("E_XRAY_PROBE") }
            override fun onBindingDied(name: ComponentName) { finish("E_XRAY_PROBE") }
        }
        cancelActiveProbe = { finish("E_XRAY_PROBE") }
        try {
            bound = bindService(Intent(this, XrayProbeService::class.java).setAction(XrayIpc.PROBE_ACTION), connection, Context.BIND_AUTO_CREATE)
            if (bound) main.postDelayed(timeout, 21_000L) else finish("E_XRAY_PROBE")
        } catch (_: Exception) { finish("E_XRAY_PROBE") }
    }

    /** A WireGuard server has one endpoint per public key. Starting a second
     * Xray instance for the connected latency probe roams that peer to the
     * probe's socket and starves the actual VPN. Test the live verified VPN
     * network itself, with no second WireGuard peer and no physical fallback. */
    private fun probeActiveWireGuard(reply:Messenger?, options:XrayClientOptions) {
        val stamp=generation
        val cancelled=AtomicBoolean(false)
        val connection=AtomicReference<HttpURLConnection?>()
        var done=false
        lateinit var timeout:Runnable
        fun finish(error:String?, delay:Int=-1) {
            if(done)return
            done=true
            cancelled.set(true)
            main.removeCallbacks(timeout)
            cancelActiveProbe=null
            connection.getAndSet(null)?.let { c -> Thread({runCatching{c.disconnect()}},"ava-wg-probe-close").apply{isDaemon=true}.start() }
            if(error!=null || delay<0 || state!="connected" || revoked || generation!=stamp) send(reply,error?:"E_XRAY_PROBE")
            else send(reply,delay=delay)
        }
        timeout=Runnable{finish("E_XRAY_PROBE")}
        cancelActiveProbe={finish("E_XRAY_PROBE")}
        main.postDelayed(timeout,21_000L)
        Thread({
            var delay=-1
            try {
                val deadline=SystemClock.elapsedRealtime()+2_000
                var network=ExitNetwork.vpn(this)
                while(network==null && !cancelled.get() && SystemClock.elapsedRealtime()<deadline){Thread.sleep(100);network=ExitNetwork.vpn(this)}
                val chosen=requireNotNull(network)
                check(!cancelled.get() && chosen==ExitNetwork.vpn(this))
                if(BuildConfig.DEBUG)android.util.Log.i("AvaWireGuardXray","active-probe-reuse-tun")
                val c=chosen.openConnection(URL(options.probeUrl),Proxy.NO_PROXY) as HttpURLConnection
                connection.set(c)
                try {
                    check(!cancelled.get() && chosen==ExitNetwork.vpn(this))
                    c.connectTimeout=options.probeTimeout*1000;c.readTimeout=options.probeTimeout*1000
                    c.instanceFollowRedirects=false;c.useCaches=false;c.requestMethod=options.probeMethod
                    val t=SystemClock.elapsedRealtime();val status=c.responseCode
                    check(status in 200..399 && !cancelled.get() && chosen==ExitNetwork.vpn(this))
                    delay=(SystemClock.elapsedRealtime()-t).toInt()
                } finally { connection.compareAndSet(c,null);c.disconnect() }
            }catch(_:Exception){}
            main.post{finish(if(delay>=0)null else "E_XRAY_PROBE",delay)}
        },"ava-wg-live-probe").apply{isDaemon=true}.start()
    }

    private val operations = Messenger(Handler(Looper.getMainLooper()) { message ->
        if (message.sendingUid != applicationInfo.uid) return@Handler true
        val replyTo = message.replyTo
        if (probeOnly && message.what != XrayIpc.PROBE) return@Handler true
        if (revoked) { send(replyTo, "E_XRAY_RUNTIME"); return@Handler true }
        when (message.what) {
            XrayIpc.PROBE_CONNECTED -> probeActive(replyTo, message.data.getString("options"))
            XrayIpc.STATUS -> send(replyTo)
            XrayIpc.RATES -> send(replyTo, metrics = homeRates?.takeIf { state == "connected" && !revoked && SystemClock.elapsedRealtime() - it.getLong("at") <= 5000 })
            XrayIpc.TRAFFIC_SNAPSHOT -> {
                val stamp = generation
                val session = trafficSession
                if (state != "connected" || revoked || session.isEmpty()) send(replyTo)
                else worker.execute {
                    val snapshot = readTrafficSnapshot(session)
                    main.post {
                        send(replyTo, metrics = snapshot?.takeIf { state == "connected" && !revoked && generation == stamp && trafficSession == session })
                    }
                }
            }
            XrayIpc.START -> {
                val profile = message.data.getString("profile")
                val options = message.data.getString("options")
                if (state == "connecting" || state == "connected") {
                    send(replyTo, "E_BUSY")
                } else {
                    generation++
                    state = "connecting"
                    worker.execute {
                        val error = open(profile, options)
                        if (error != null) {
                            close()
                            state = "failed"
                            main.post { if (state == "failed") stopSelf() }
                        }
                        send(replyTo, error)
                    }
                }
            }
            XrayIpc.PROBE, XrayIpc.PROBE_BATCH -> {
                val single = message.what == XrayIpc.PROBE
                val profiles: List<String?> = if (single) listOf(message.data.getString("profile"))
                    else message.data.getStringArrayList("profiles") ?: emptyList()
                val opts = message.data.getString("options")
                if (state == "connected" || state == "connecting") send(replyTo, "E_XRAY_PROBE_BUSY")
                else worker.execute {
                    val bridges=mutableListOf<AvaSingBridge>()
                    var error:String? = "E_XRAY_PROBE"
                    var delay=-1
                    var batchDelays:IntArray?=null
                    try {
                        check(!revoked)
                        require(profiles.size in 1..5)
                        if (probeOnly) {
                            check(!revoked && prepare(this) == null)
                            synchronized(XrayVpnService::class.java) {
                                activeProtector = this
                                if (!controllerRegistered) {
                                    LibXray.registerDialerController(isolatedProtector)
                                    controllerRegistered = true
                                }
                            }
                        }
                        val options = XrayClientOptions.parse(opts)
                        val delays = IntArray(profiles.size) { -1 }
                        val positions = mutableListOf<Int>()
                        val configs = JSONArray()
                        profiles.forEachIndexed { index, profile ->
                            check(!revoked)
                            val full=profile?.takeIf{it.startsWith(XrayFullProfile.PREFIX)}?.let{runCatching{XrayFullProfile.parse(it)}.getOrNull()}
                            if(full!=null){
                                runCatching { wireGuardRuntimeConfig(JSONObject(full.probe().toString())) }.getOrNull()?.let { runtime ->
                                    positions.add(index)
                                    configs.put(JSONObject().put("xrayJson",runtime.toString()).put("outboundTag","proxy"))
                                }
                                return@forEachIndexed
                            }
                            val outbound = runCatching {
                                val sing=profile?.let(AvaSingProfile::parse)
                                val hy=profile?.let(AvaHysteriaProfile::parse)?.takeIf{AvaSingSupport.hysteriaAvailable()}
                                val dns=profile?.let { DnsCarrierProfile.parse(it) }?.takeIf{AvaDnsSupport.available(it.kind)}
                                val projected=when{
                                    dns!=null->AvaSingBridge.openDns(this,dns){!revoked}.also(bridges::add).outbound
                                    hy!=null->AvaSingBridge.openHysteria(this,hy){!revoked}.also(bridges::add).outbound
                                    sing!=null->AvaSingBridge.open(this,sing){!revoked}.also(bridges::add).outbound
                                    else->wireGuardRuntime(project(profile))
                                }
                                projected.put("tag", "test")
                            }.getOrNull()
                            if (outbound != null) {
                                positions.add(index)
                                val core = JSONObject().put("outbounds", JSONArray().put(outbound))
                                configs.put(JSONObject().put("xrayJson", core.toString()).put("outboundTag", "test"))
                            }
                        }
                        check(!revoked)
                        if (configs.length() > 0) {
                            val response = invoke("pingBatch", JSONObject().put("configs", configs)
                                .put("url", options.probeUrl).put("timeout", options.probeTimeout)
                                .put("method", options.probeMethod).put("mode", options.probeMode))
                            val results = response.getJSONObject("data").getJSONArray("results")
                            check(results.length() == positions.size)
                            positions.forEachIndexed { i, index ->
                                val result = results.getJSONObject(i)
                                if (result.optBoolean("success")) delays[index] = result.optInt("delay", -1)
                            }
                        }
                        if (single) {
                            if (delays[0] >= 0) { error=null; delay=delays[0] }
                        } else { error=null; batchDelays=delays }
                    } catch (_: Exception) { error="E_XRAY_PROBE" }
                    catch (_: LinkageError) { error="E_XRAY_PROBE" }
                    finally {
                        bridges.asReversed().forEach { runCatching { it.close() } }
                        if (probeOnly) synchronized(XrayVpnService::class.java) {
                            if (activeProtector === this) activeProtector = null
                        }
                    }
                    // The client unbinds immediately upon the reply. Never
                    // publish probe results while bridge bindings are alive.
                    if(revoked)send(replyTo,"E_XRAY_PROBE")
                    else send(replyTo,error,delay,batchDelays)
                }
            }
            XrayIpc.STOP -> {
                generation++
                activeProfile = null
                cancelActiveProbe?.invoke()
                stopTrafficUpdates()
                worker.execute {
                    close()
                    state = "disconnected"
                    send(replyTo)
                    main.post { if (state == "disconnected") stopSelf() }
                }
            }
        }
        true
    })

    override fun onBind(intent: Intent?): IBinder? =
        if (probeOnly) operations.binder.takeIf { intent?.action == XrayIpc.PROBE_ACTION }
        else if (intent?.action == XrayIpc.ACTION) operations.binder else super.onBind(intent)

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (probeOnly || intent?.action != XrayIpc.ACTION) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        startForeground(28174, notification())
        foregroundStarted = true
        lastTrafficText = null
        homeRates = null
        if (state == "connected") startTrafficUpdates()
        main.postDelayed({
            if (state == "disconnected" || state == "failed") stopSelf(startId)
        }, 12000)
        return START_NOT_STICKY
    }

    private fun notification(text: String = AvaAppLanguage.read(this).connecting): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(NotificationChannel("ava_xray", "avaTUN VPN", NotificationManager.IMPORTANCE_LOW))
        }
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "ava_xray") else Notification.Builder(this)
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return builder.setSmallIcon(R.drawable.ic_notice_xray)
            .setContentTitle("AvaRoute · Xray")
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setOnlyAlertOnce(true).setShowWhen(false)
            .setContentIntent(open).setOngoing(true).build()
    }

    private fun startTrafficUpdates() {
        if (!foregroundStarted || revoked || state != "connected" || trafficTicker != null) return
        trafficSession = java.util.UUID.randomUUID().toString()
        AvaTrafficHistory.observe(this,"xray",trafficSession,0,0)
        val ticker = object : Runnable {
            override fun run() {
                if (trafficTicker !== this || revoked || state != "connected") return
                worker.execute {
                    val text = trafficText()
                    main.post {
                        if (trafficTicker === this && foregroundStarted && !revoked && state == "connected") {
                            if (lastTrafficText != text) {
                                runCatching { getSystemService(NotificationManager::class.java).notify(28174, notification(text)) }
                                lastTrafficText = text
                            }
                            main.postDelayed(this, 2000L)
                        }
                    }
                }
            }
        }
        trafficTicker = ticker
        main.post(ticker)
    }

    private fun stopTrafficUpdates() {
        trafficTicker?.let(main::removeCallbacks)
        trafficTicker = null
        lastTrafficText = null
        homeRates = null
    }

    private fun readTrafficSnapshot(session: String): Bundle? = try {
        val data = invoke("getVpnTraffic").getJSONObject("data")
        val up = data.getLong("uplinkBytes")
        val down = data.getLong("downlinkBytes")
        check(up >= 0L && down >= 0L)
        Bundle().apply {
            putLong("upBytes", up)
            putLong("downBytes", down)
            putLong("at", SystemClock.elapsedRealtime())
            putString("session", session)
        }
    } catch (_: Exception) { null } catch (_: LinkageError) { null }

    private fun trafficText(): String {
        val strings = AvaAppLanguage.read(this)
        val sample = try {
            val data = invoke("getVpnTraffic").getJSONObject("data")
            val up = data.getLong("uplinkBytes")
            val down = data.getLong("downlinkBytes")
            check(up >= 0L && down >= 0L)
            TrafficSample(SystemClock.elapsedRealtime(), up, down)
        } catch (_: Exception) {
            trafficBaseline = null
            homeRates = null
            return strings.unavailable
        } catch (_: LinkageError) {
            trafficBaseline = null
            homeRates = null
            return strings.unavailable
        }
        AvaTrafficHistory.observe(this,"xray",trafficSession,sample.up,sample.down,sample.atMs)
        val previous = trafficBaseline
        trafficBaseline = sample
        if (previous == null || sample.atMs <= previous.atMs || sample.up < previous.up || sample.down < previous.down) {
            homeRates = null
            return strings.measuring
        }
        val elapsedSeconds = (sample.atMs - previous.atMs) / 1000.0
        val down = (sample.down - previous.down) / elapsedSeconds
        val up = (sample.up - previous.up) / elapsedSeconds
        homeRates = Bundle().apply {
            putDouble("up", up)
            putDouble("down", down)
            putLong("at", sample.atMs)
            putString("session", trafficSession)
        }
        val downRate = formattedRate(down, strings.rtl)
        val upRate = formattedRate(up, strings.rtl)
        return "↓ ${strings.download} $downRate  ·  ↑ ${strings.upload} $upRate"
    }

    private fun formattedRate(bytesPerSecond: Double, rtl: Boolean): String {
        val units = arrayOf("B/s", "KB/s", "MB/s", "GB/s")
        var cursor = bytesPerSecond
        var unit = 0
        while (cursor >= 1000.0 && unit < units.lastIndex) {
            cursor /= 1000.0
            unit++
        }
        val number = NumberFormat.getNumberInstance(Locale.US).apply {
            isGroupingUsed = false
            maximumFractionDigits = if (unit == 0) 0 else 1
        }.format(cursor)
        return BidiFormatter.getInstance(rtl).unicodeWrap("$number " + units[unit], TextDirectionHeuristics.LTR)
    }

    private fun send(recipient: Messenger?, error: String? = null, delay: Int = -1, delays: IntArray? = null, metrics: Bundle? = null) {
        runCatching {
            recipient?.send(Message.obtain().apply {
                data = Bundle().apply {
                    putString("state", state)
                    putInt("delay", delay)
                    if (delays != null) putIntArray("delays", delays)
                    if (metrics != null) putBundle("metrics", metrics)
                    if (error != null) putString("error", error)
                }
            })
        }
    }

    private fun invoke(method: String, payload: JSONObject = JSONObject()): JSONObject {
        val response = JSONObject(LibXray.invoke(JSONObject()
            .put("apiVersion", 3).put("method", method).put("payload", payload).toString()))
        check(response.optBoolean("success"))
        return response
    }

    private class ProfileException(val code: String) : Exception()

    private fun project(profile: String?): JSONObject {
        require(profile != null && profile.length in 10..XrayIpc.MAX_CONFIG)
        return try { XrayFullProfile.project(profile) }
            catch (_: IllegalArgumentException) { throw ProfileException("E_XRAY_SETTINGS") }
            catch (_: Exception) { throw ProfileException("E_XRAY_LINK") }
    }

    /** Only the WireGuard transport endpoint needs this bootstrap resolution.
     * Never ask the active VPN's resolver to reach its own peer. */
    private fun wireGuardRuntime(outbound:JSONObject):JSONObject =
        WireGuardXrayProfile.runtimeOutbound(outbound) { host ->
            val cm=getSystemService(ConnectivityManager::class.java)
            fun physical(n:android.net.Network)=cm.getNetworkCapabilities(n)?.let {
                it.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    it.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            }==true
            val network=cm.activeNetwork?.takeIf(::physical)
                ?:cm.allNetworks.firstOrNull(::physical)?:error("no physical underlay")
            network.getAllByName(host).toList().also {
                if(BuildConfig.DEBUG) android.util.Log.i("AvaWireGuardXray","underlay-endpoint-resolved")
            }
        }

    private fun wireGuardRuntimeConfig(core:JSONObject):JSONObject {
        val outbounds=core.getJSONArray("outbounds")
        for(i in 0 until outbounds.length()) {
            val outbound=outbounds.getJSONObject(i)
            if(outbound.optString("protocol")=="wireguard") outbounds.put(i,wireGuardRuntime(outbound))
        }
        return core
    }

    private fun open(profile: String?, opts: String?): String? {
        val sing=profile?.let(AvaSingProfile::parse)
        val hy=profile?.let(AvaHysteriaProfile::parse)?.takeIf{AvaSingSupport.hysteriaAvailable()}
        val dnsCarrier=profile?.let { DnsCarrierProfile.parse(it) }?.takeIf{AvaDnsSupport.available(it.kind)}
        val full=try{profile?.takeIf{it.startsWith(XrayFullProfile.PREFIX)}?.let(XrayFullProfile::parse)}catch(_:Exception){return "E_XRAY_PROFILE"}
        val standardOutbound = try { if(full==null&&sing==null&&hy==null&&dnsCarrier==null) wireGuardRuntime(project(profile)) else null } catch (e: ProfileException) { return e.code }
        catch (_: Exception) { return "E_XRAY_PROFILE" }
        catch (_: LinkageError) { return "E_NOT_SUPPORTED" }
        val options = try { XrayClientOptions.parse(opts).let{if(full!=null)it.copy(mtu=full.mtu) else it} } catch (_: Exception) { return "E_XRAY_OPTIONS" }
        var stage = "vpn_permission"
        return try {
            if (revoked || prepare(this) != null) return "E_XRAY_CONSENT"
            stage = "local_ports"
            try { if(full!=null)full.checkPorts(options.localProxy) else options.localProxy?.checkPorts() }
            catch (_: java.net.BindException) { return "E_XRAY_PROXY_PORT" }
            stage = "underlying_network"
            val conn = getSystemService(ConnectivityManager::class.java)
            val underlying = conn.activeNetwork
            val dns = underlying?.let { conn.getLinkProperties(it)?.dnsServers }
                ?.firstOrNull { it.address.size == 4 }?.hostAddress
            stage = "socket_protection"
            synchronized(XrayVpnService::class.java) {
                check(activeProtector == null || activeProtector === this)
                activeProtector = this
                if (!controllerRegistered) {
                    LibXray.registerDialerController(protector)
                    controllerRegistered = true
                }
            }
            if (dns != null) {
                LibXray.setDNS(protector, "$dns:53")
                dnsConfigured = true
            }
            stage = "outbound_config"
            val outbound = if(full!=null)null else standardOutbound ?: (when {
                dnsCarrier!=null -> AvaSingBridge.openDns(this,dnsCarrier){!revoked}
                hy!=null -> AvaSingBridge.openHysteria(this,hy){!revoked}
                else -> AvaSingBridge.open(this,requireNotNull(sing)){!revoked}
            }).also { singBridge=it }.outbound
            // Resolve full editor WireGuard peers before the TUN takes over
            // system DNS. The original user JSON remains unchanged.
            val runtimeFull=full?.let{wireGuardRuntimeConfig(it.runtimeLocalProxy(options.localProxy))}
            val primary=runtimeFull?.getJSONArray("outbounds")?.getJSONObject(0)?:requireNotNull(outbound)
            // A v4-only WireGuard peer cannot route IPv6. Advertising ::/0
            // makes Android prefer unreachable AAAA endpoints (and fail TLS
            // before Happy Eyeballs can try IPv4). Omit the unsupported
            // family entirely; Android blocks it, with no underlay fallback.
            val effectiveOptions=if(options.ipv6&&!WireGuardXrayProfile.supportsIpv6(primary)){
                val dns4=options.dns.filterNot{':' in it}
                if(dns4.isEmpty())return "E_XRAY_OPTIONS"
                if(BuildConfig.DEBUG)android.util.Log.i("AvaWireGuardXray","ipv4-only-tun")
                options.copy(ipv6=false,dns=dns4)
            }else options
            stage = "tun_establish"
            val device = try { effectiveOptions.apply(Builder().setSession("AvaRoute Xray")).establish() }
                catch (_: android.content.pm.PackageManager.NameNotFoundException) { return "E_XRAY_OPTIONS" }
            if (device == null) return "E_XRAY_CONSENT"
            tun = device
            stage = "core_configuration"
            val core=runtimeFull?.put("env",JSONObject().put("xray.tun.fd",device.fd.toString()))?:XrayFullProfile.ordinary(requireNotNull(outbound),effectiveOptions)
                .put("env",JSONObject().put("xray.tun.fd",device.fd.toString()))
            val outbounds=core.getJSONArray("outbounds")
            // The Naive HTTPS outbound does not negotiate UDP-over-TCP in
            // Rebecca's share contract. Resolve DNS through the same tunneled
            // TCP path and deny other UDP, rather than allowing underlay DNS.
            // CottenDNS legacy has a tested authenticated generic UDP association.
            // CottenMax uses a different authenticated wire engine and rejects
            // UDP ASSOCIATE, as do the other TCP-only DNS carriers.
            val dnsTcpOnly = dnsCarrier?.let {
                it.kind != "cottendns" || it.config.optJSONObject("options")?.optString("TUNNEL_MODE") == "cottenmax"
            } == true
            if (dnsTcpOnly || profile?.let(StunnelProfile::isLink) == true ||
                sing?.kind in setOf("wstunnel", "naive"))
                StunnelProfile.applyTcpOnly(core, outbounds, options.dns)
            stage = "core_start"
            invoke("runXray", JSONObject().put("xrayJson", core.toString()))
            check(!revoked)
            activeWireGuard=(0 until outbounds.length()).any { outbounds.getJSONObject(it).optString("protocol")=="wireguard" }
            activeProfile = profile
            state = "connected" // Android TUN and local core running; not a remote connectivity test.
            main.post { startTrafficUpdates() }
            null
        } catch (e: Exception) {
            // No config, host, token or exception message in production logs.
            android.util.Log.w("AvaCoreLifecycle", "Xray start failed: $stage (${e.javaClass.simpleName})")
            "E_XRAY_RUNTIME"
        } catch (_: LinkageError) { "E_NOT_SUPPORTED" }
    }

    private fun close() {
        activeProfile = null
        activeWireGuard = false
        trafficBaseline = null
        if (tun != null) {
            readTrafficSnapshot(trafficSession)?.let { sample ->
                AvaTrafficHistory.observe(this,"xray",trafficSession,sample.getLong("upBytes"),sample.getLong("downBytes"),sample.getLong("at"),true)
            }
            AvaTrafficHistory.finish(this,"xray")
            runCatching { invoke("stopXray") }
        }
        tun?.let { runCatching { it.close() } }
        tun = null
        singBridge?.let { runCatching { it.close() } }; singBridge=null
        if (dnsConfigured) runCatching { LibXray.resetDNS() }
        dnsConfigured = false
        synchronized(XrayVpnService::class.java) {
            if (activeProtector === this) activeProtector = null
        }
    }

    override fun onRevoke() {
        revoked = true
        main.post { generation++; cancelActiveProbe?.invoke(); stopTrafficUpdates() }
        worker.execute {
            close()
            state = "disconnected"
            main.post { stopSelf() }
        }
    }

    override fun onDestroy() {
        revoked = true
        foregroundStarted = false
        generation++
        cancelActiveProbe?.invoke()
        stopTrafficUpdates()
        worker.execute { close() }
        worker.shutdown()
        super.onDestroy()
    }
}

/** Separate native core for latency tests while the main VPN session stays connected. */
class XrayProbeService : XrayVpnService() {
    override val probeOnly = true
}
