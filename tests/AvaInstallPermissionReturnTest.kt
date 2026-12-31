package com.avatun.mobile

fun main() {
    // Normal result can arrive before host resume. Never install while paused.
    val result = AvaInstallPermissionReturn()
    check(!result.consume(true))
    result.onPause()
    result.onResult()
    check(!result.consume(false))
    result.onResume()
    check(result.consume(true))
    check(!result.consume(true))
    // OEM returns via lifecycle only; late result cannot launch a duplicate installer.
    val resumed = AvaInstallPermissionReturn()
    resumed.onResume()
    check(!resumed.consume(true))
    resumed.onPause()
    resumed.onResume()
    check(resumed.consume(true))
    resumed.onResult()
    check(!resumed.consume(true))
    // Multi-window Settings may not pause the host; a genuine matching result suffices.
    val multi = AvaInstallPermissionReturn()
    multi.onResult()
    check(multi.consume(true))
    // A fresh Activity/module must not automatically resume a prior permission request.
    val fresh = AvaInstallPermissionReturn()
    fresh.onResume()
    check(!fresh.consume(true))
    println("AvaInstallPermissionReturn foreground, result ordering, OEM resume fallback, single-consumption and fresh-state cases passed.")
}
