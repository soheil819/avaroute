package com.avatun.mobile

import android.app.ActivityManager
import android.content.Context

/** Own-app services remain visible to ActivityManager on Android 8+. A status read
 * must not start a private native process. Only explicit foreground starts/probes
 * may create services; read-only queries bind without BIND_AUTO_CREATE. */
internal object AvaStartedService {
    @Suppress("DEPRECATION")
    fun started(context: Context, className: String): Boolean? = query(context, className, true)
    fun exists(context: Context, className: String): Boolean? = query(context, className, false)
    @Suppress("DEPRECATION")
    private fun query(context: Context, className: String, startedOnly: Boolean): Boolean? = try {
        val manager = context.getSystemService(ActivityManager::class.java)
        manager?.getRunningServices(Int.MAX_VALUE)?.any {
            it.service.packageName == context.packageName && it.service.className == className && (!startedOnly || it.started)
        }
    } catch (_: Exception) { null }
}
