package com.avatun.mobile

import android.app.Service
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.SystemClock
import org.amnezia.awg.backend.GoBackend
import org.amnezia.awg.backend.Tunnel
import org.amnezia.awg.config.Config
import java.util.UUID
import java.util.concurrent.Executors

internal object AmneziaIpc {
    const val CAPABILITY = 1
    const val START = 2
    const val STATUS = 3
    const val STOP = 4
    const val METRICS = 5
    const val RATES = 6
    const val MAX_CONFIG = 262144
}

/** Native runtime boundary. This service and the vendor's VpnService live only in :amnezia. */
class AmneziaWireGuardWorker : Service() {
    private val worker = Executors.newSingleThreadScheduledExecutor()
    private var engine: GoBackend? = null
    private fun backend(): GoBackend = engine ?: GoBackend(applicationContext).also { engine = it }
    private var started = 0L
    private var rateSession: String? = null // worker thread only
    private var historyTask:java.util.concurrent.ScheduledFuture<*>?=null
    private fun historySample(force:Boolean=false):Boolean{
        val b=engine?:return false
        val session=rateSession?:return false
        if(b.getState(tunnel)!=Tunnel.State.UP)return false
        val s=b.getStatistics(tunnel)
        AvaTrafficHistory.observe(this,"amneziawg",session,s.totalTx(),s.totalRx(),force=force)
        return true
    }
    private fun startHistory(){
        historyTask?.cancel(false)
        rateSession?.let{AvaTrafficHistory.observe(this,"amneziawg",it,0,0)}
        historyTask=worker.scheduleWithFixedDelay({
            if(runCatching{historySample()}.getOrNull()==false){
                historyTask?.cancel(false);historyTask=null;AvaTrafficHistory.finish(this,"amneziawg")
            }
        },0L,2L,java.util.concurrent.TimeUnit.SECONDS)
    }
    private val rates = AmneziaTrafficMeter() // worker thread only
    private val tunnel = object : Tunnel {
        override fun getName() = "avaAmnezia"
        override fun onStateChange(newState: Tunnel.State) = Unit
    }

    private val handler = Messenger(Handler(Looper.getMainLooper()) { message ->
        val target = message.replyTo
        val operation = message.what
        val configText = if (operation == AmneziaIpc.START) message.data.getString("config") else null
        if (target != null && !worker.isShutdown) worker.execute {
            val result = Bundle()
            try {
                when (operation) {
                    AmneziaIpc.CAPABILITY -> result.putBoolean("available", backend().version.isNotBlank())
                    AmneziaIpc.START -> {
                        if (backend().getState(tunnel) == Tunnel.State.UP) throw AmneziaFailure("E_AWG_BUSY")
                        val config = parse(configText)
                        started = System.currentTimeMillis()
                        if (backend().setState(tunnel, Tunnel.State.UP, config) != Tunnel.State.UP) throw AmneziaFailure("E_AWG_RUNTIME")
                        rates.reset()
                        rateSession = UUID.randomUUID().toString()
                        startHistory()
                        result.putString("state", "connecting")
                    }
                    AmneziaIpc.STATUS, AmneziaIpc.METRICS, AmneziaIpc.RATES -> {
                        val backend = backend()
                        if (backend.getState(tunnel) != Tunnel.State.UP) {
                            rates.reset()
                            rateSession = null
                            result.putString("state", "disconnected")
                        } else {
                            val stats = backend.getStatistics(tunnel)
                            val time = stats.peers().maxOfOrNull { key -> stats.peer(key)?.latestHandshakeEpochMillis() ?: 0L } ?: 0L
                            val handshaken = time > 0L && time >= started - 2_000L
                            result.putString("state", if (handshaken) "connected" else "connecting")
                            result.putDouble("latestHandshakeMs", if (handshaken) time.toDouble() else 0.0)
                            result.putDouble("rxBytes", stats.totalRx().toDouble())
                            result.putDouble("txBytes", stats.totalTx().toDouble())
                            result.putString("session", rateSession)
                            result.putLong("at", SystemClock.elapsedRealtime())
                            if (operation == AmneziaIpc.RATES) {
                                if (!handshaken) rates.reset()
                                else {
                                    val session = rateSession ?: UUID.randomUUID().toString().also { rateSession = it }
                                    val rate = rates.sample(SystemClock.elapsedRealtime(), stats.totalTx(), stats.totalRx())
                                    if (rate != null) {
                                        result.putBundle("rates", Bundle().apply {
                                            putDouble("up", rate.up)
                                            putDouble("down", rate.down)
                                            putLong("at", rate.at)
                                            putString("session", session)
                                        })
                                    }
                                }
                            }
                        }
                    }
                    AmneziaIpc.STOP -> {
                        stopTunnel()
                        result.putString("state", "disconnected")
                    }
                    else -> throw AmneziaFailure("E_AWG_RUNTIME")
                }
            } catch (e: AmneziaFailure) {
                result.putString("error", e.code)
            } catch (_: LinkageError) {
                result.putString("error", "E_AWG_UNSUPPORTED")
            } catch (_: Exception) {
                result.putString("error", "E_AWG_RUNTIME")
            }
            if (operation == AmneziaIpc.RATES && result.containsKey("error")) rates.reset()
            runCatching { target.send(Message.obtain(null, operation).apply { data = result }) }
        }
        true
    })

    private fun parse(text: String?): Config = try {
        require(!text.isNullOrBlank() && text.length <= AmneziaIpc.MAX_CONFIG)
        text.trimStart('\uFEFF').reader().buffered().use { Config.parse(it) }.also { require(it.peers.isNotEmpty()) }
    } catch (_: Exception) { throw AmneziaFailure("E_AWG_CONFIG") }

    private fun stopTunnel() {
        historyTask?.cancel(false);historyTask=null
        runCatching{historySample(true)}
        AvaTrafficHistory.finish(this,"amneziawg")
        val backend = engine
        if (backend != null && backend.getState(tunnel) == Tunnel.State.UP) backend.setState(tunnel, Tunnel.State.DOWN, null)
        started = 0L
        rates.reset()
        rateSession = null
    }

    override fun onBind(intent: Intent?): IBinder = handler.binder

    override fun onDestroy() {
        worker.execute { runCatching { stopTunnel() } }
        worker.shutdown()
        super.onDestroy()
    }

    private class AmneziaFailure(val code: String) : Exception()
}
