package com.avatun.mobile

internal object AppTrafficPolicy {
    data class Snapshot(val mode: String, val packages: List<String>)
}
