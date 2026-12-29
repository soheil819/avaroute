package com.avatun.mobile

import android.net.Network
import android.os.SystemClock
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/** Never fall back to a physical route. Both the preparation and completion
 * of each request must still identify the same app-owned VPN network. */
internal object AvaLiveHttpProbe {
    fun measure(
        options: XrayClientOptions,
        network: Network,
        stillOwned: () -> Boolean,
        cancelled: AtomicBoolean,
        connection: AtomicReference<HttpURLConnection?>,
    ): Int {
        val deadline = SystemClock.elapsedRealtime() + options.probeTimeout * 1000L
        var best = -1
        val url = URL(options.probeUrl)
        repeat(if (options.probeMode == "single") 1 else 2) {
            if (cancelled.get() || !stillOwned()) return -1
            val remaining = (deadline - SystemClock.elapsedRealtime()).coerceAtMost(Int.MAX_VALUE.toLong())
            if (remaining <= 0) return best
            var c: HttpURLConnection? = null
            try {
                c = network.openConnection(url, Proxy.NO_PROXY) as HttpURLConnection
                connection.set(c)
                check(!cancelled.get() && stillOwned())
                c.connectTimeout = remaining.toInt()
                c.readTimeout = remaining.toInt()
                c.instanceFollowRedirects = false
                c.useCaches = false
                c.requestMethod = options.probeMethod
                if (options.probeMode != "keepalive") c.setRequestProperty("Connection", "close")
                val started = SystemClock.elapsedRealtime()
                val status = c.responseCode
                val delay = (SystemClock.elapsedRealtime() - started).toInt()
                if (AvaProbePolicy.acceptsStatus(url.path, status) && !cancelled.get() &&
                    stillOwned() && SystemClock.elapsedRealtime() <= deadline) {
                    if (best < 0 || delay < best) best = delay
                }
            } catch (_: Exception) {
                if (cancelled.get() || !stillOwned()) return -1
            } finally {
                c?.let { active ->
                    connection.compareAndSet(active, null)
                    runCatching { active.disconnect() }
                }
            }
        }
        return if (!cancelled.get() && stillOwned()) best else -1
    }
}
