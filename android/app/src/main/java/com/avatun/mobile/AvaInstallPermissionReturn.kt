package com.avatun.mobile

/** One permission Settings trip; consume at most once and only in the foreground. */
internal class AvaInstallPermissionReturn {
    private var leftApp = false
    private var returned = false
    private var consumed = false

    fun onPause() { leftApp = true }
    fun onResume() { if (leftApp) returned = true }
    fun onResult() { returned = true }

    fun consume(isForeground: Boolean): Boolean {
        if (!returned || consumed || !isForeground) return false
        consumed = true
        return true
    }
}
