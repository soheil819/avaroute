package kittoku.osc.control

import android.util.Log
import kittoku.osc.ControlMessage
import kittoku.osc.Result
import kittoku.osc.SharedBridge
import kittoku.osc.Where
import kittoku.osc.client.SstpClient
import kittoku.osc.client.ppp.IpcpClient
import kittoku.osc.client.ppp.LCPClient
import kittoku.osc.client.ppp.PPPClient
import kittoku.osc.client.ppp.auth.ChapMSCHAPV2Client
import kittoku.osc.io.OutgoingManager
import kittoku.osc.io.incoming.IncomingManager
import kittoku.osc.preference.AUTH_PROTOCOL_MSCHAPv2
import kittoku.osc.terminal.IPTerminal
import kittoku.osc.terminal.SSLTerminal
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.net.SocketTimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLException

internal class Controller(private val bridge: SharedBridge) {
    private val stopped = AtomicBoolean(false)
    private var mainJob: Job? = null
    private var incoming: IncomingManager? = null
    private var outgoing: OutgoingManager? = null
    private var sstp: SstpClient? = null
    private var ppp: PPPClient? = null
    private var lcp: LCPClient? = null
    private var chap: ChapMSCHAPV2Client? = null
    private var ipcp: IpcpClient? = null
    @Volatile private var progress = "START"
    private fun phase(value: String) {
        progress = value
        Log.i("AvaSstp", "phase=$value")
    }

    internal fun trafficTotals() = bridge.traffic.totals()
    internal fun trafficRates(at: Long) = if (stopped.get()) null else bridge.traffic.sample(at)

    internal fun start() {
        bridge.handler = CoroutineExceptionHandler { _, error ->
            // No exception text: addresses and credentials must never enter logs.
            if (!stopped.get()) Log.w("AvaSstp", "phase=$progress exception=${error.javaClass.simpleName}")
            close(when (error) {
                is SSLException -> "E_SSTP_TLS"
                is SocketTimeoutException -> "E_SSTP_TIMEOUT"
                is java.io.IOException -> "E_SSTP_NETWORK"
                else -> "E_SSTP_PROTOCOL"
            })
        }
        mainJob = bridge.service.scope.launch(bridge.handler) {
            if (stopped.get()) return@launch
            val ssl = SSLTerminal(bridge)
            bridge.sslTerminal = ssl
            if (stopped.get()) { ssl.close(); return@launch }
            phase("TLS_HTTP")
            ssl.initialize()
            phase("TLS_HTTP_ACCEPTED")

            val rx = IncomingManager(bridge).also { incoming = it }
            val control = SstpClient(bridge).also { sstp = it; rx.registerMailbox(it) }
            rx.launchJobMain()
            control.launchJobRequest()
            if (!expect(Where.SSTP_REQUEST, 10_000)) return@launch
            control.launchJobControl()

            PPPClient(bridge).also { ppp = it; rx.registerMailbox(it); it.launchJobControl() }
            // Some peers pipeline their CHAP challenge behind the last LCP ACK.
            val authenticator = ChapMSCHAPV2Client(bridge).also { chap = it; rx.registerMailbox(it) }
            val link = LCPClient(bridge).also { lcp = it; rx.registerMailbox(it); it.launchJobNegotiation() }
            if (!expect(Where.LCP, 10_000)) return@launch
            rx.unregisterMailbox(link)
            link.cancel()

            if (bridge.currentAuth != AUTH_PROTOCOL_MSCHAPv2) {
                close("E_SSTP_AUTH")
                return@launch
            }
            authenticator.launchJobAuth()
            if (!expect(Where.CHAP, 10_000)) return@launch
            rx.unregisterMailbox(authenticator)
            authenticator.cancel()
            bridge.HOME_USERNAME = ""
            bridge.HOME_PASSWORD = ""
            val protocol = IpcpClient(bridge).also { ipcp = it; rx.registerMailbox(it) }
            control.sendCallConnected()
            protocol.launchJobNegotiation()
            if (!expect(Where.IPCP, 10_000)) return@launch
            rx.unregisterMailbox(protocol)
            protocol.cancel()

            phase("TUN_SETUP")
            val tun = IPTerminal(bridge)
            bridge.ipTerminal = tun
            if (stopped.get()) { tun.close(); return@launch }
            if (!tun.initialize()) {
                close("E_SSTP_ROUTES")
                return@launch
            }
            if (stopped.get()) { tun.close(); return@launch }
            OutgoingManager(bridge).also { outgoing = it; it.launchJobMain() }
            phase("CONNECTED")
            bridge.service.engineConnected(this@Controller)
            // While connected, only an error/stop message should reach this mailbox.
            expect(Where.SSTP_CONTROL, null)
            close("E_SSTP_NETWORK")
        }
    }

    private suspend fun expect(where: Where, ms: Long?): Boolean {
        phase(where.name)
        val message = if (ms == null) bridge.controlMailbox.receive()
        else withTimeoutOrNull(ms) { bridge.controlMailbox.receive() }
            ?: ControlMessage(where, Result.ERR_TIMEOUT)
        Log.i("AvaSstp", "phase=${where.name} received=${message.from.name} result=${message.result.name}")
        if (message.result == Result.PROCEEDED && message.from == where) return true
        close(when (message.result) {
            Result.ERR_AUTHENTICATION_FAILED -> "E_SSTP_AUTH"
            Result.ERR_VERIFICATION_FAILED -> if (message.from == Where.MSCHAPV2) "E_SSTP_AUTH" else "E_SSTP_TLS"
            Result.ERR_TIMEOUT -> if (message.from == Where.CHAP || message.from == Where.LCP_AUTH) "E_SSTP_AUTH" else "E_SSTP_TIMEOUT"
            Result.ERR_DISCONNECT_REQUESTED, Result.ERR_TERMINATE_REQUESTED -> "E_SSTP_NETWORK"
            else -> if (message.from == Where.MSCHAPV2 || message.from == Where.CHAP || message.from == Where.LCP_AUTH) "E_SSTP_AUTH"
                else "E_SSTP_PROTOCOL"
        })
        return false
    }

    internal fun close(error: String? = null) {
        if (!stopped.compareAndSet(false, true)) return
        Log.i("AvaSstp", "phase=$progress ended=${error ?: "NONE"}")
        bridge.HOME_USERNAME = ""
        bridge.HOME_PASSWORD = ""
        bridge.hlak?.fill(0)
        bridge.hlak = null
        // Stop the underlying file descriptors before cancelling their blocking workers.
        bridge.sslTerminal?.close()
        bridge.ipTerminal?.close()
        mainJob?.cancel()
        incoming?.cancel()
        outgoing?.cancel()
        sstp?.cancel()
        ppp?.cancel()
        lcp?.cancel()
        chap?.cancel()
        ipcp?.cancel()
        bridge.controlMailbox.close()
        bridge.service.engineEnded(this, error)
    }
}
