package kittoku.osc.terminal

import java.util.concurrent.atomic.AtomicLong

internal data class SstpRates(val up: Double, val down: Double, val at: Long, val session: String, val upBytes: Long, val downBytes: Long)

/** Counts inner IP bytes only. Writers are tunnel workers; sampling is main-looper only. */
internal class SstpTrafficMeter(private val session: String) {
    private val up = AtomicLong()
    private val down = AtomicLong()
    private data class Snapshot(val up: Long, val down: Long, val at: Long)
    private var prior: Snapshot? = null
    private var latest: SstpRates? = null

    fun totals():Pair<Long,Long> = up.get() to down.get()

    fun uploaded(bytes: Int) { up.addAndGet(bytes.toLong()) }
    fun downloaded(bytes: Int) { down.addAndGet(bytes.toLong()) }

    fun sample(at: Long): SstpRates? {
        val old = prior
        val window = if (old == null) 0 else at - old.at
        if (old != null && window < 250) return latest
        val now = Snapshot(up.get(), down.get(), at)
        prior = now
        // Do not average traffic over an arbitrarily long pause in UI polling.
        latest = if (old == null || window > 5000) null
        else SstpRates((now.up - old.up) * 1000.0 / window, (now.down - old.down) * 1000.0 / window, at, session, now.up, now.down)
        return latest
    }
}
