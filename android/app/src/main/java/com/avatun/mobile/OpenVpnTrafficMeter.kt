package com.avatun.mobile

internal data class OpenVpnRates(val up: Double, val down: Double, val at: Long, val session: String, val upBytes: Long, val downBytes: Long)

internal class OpenVpnTrafficMeter {
    private data class Snapshot(val up: Long, val down: Long, val at: Long, val session: String)
    private var prior: Snapshot? = null

    fun clear() { prior = null }

    fun read(up: Long, down: Long, at: Long, session: String): OpenVpnRates? {
        val old = prior
        if (up < 0 || down < 0) {
            clear()
            return null
        }
        val elapsed = if (old != null) at - old.at else 0L
        if (old != null && old.session == session && elapsed <= 0) return null
        prior = Snapshot(up, down, at, session)
        if (old == null || old.session != session || elapsed > 5000 || old.up > up || old.down > down) return null
        return OpenVpnRates((up - old.up) * 1000.0 / elapsed, (down - old.down) * 1000.0 / elapsed, at, session, up, down)
    }
}
