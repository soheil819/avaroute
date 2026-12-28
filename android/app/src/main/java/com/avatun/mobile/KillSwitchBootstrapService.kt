package com.avatun.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper

/** Android, not this service, enforces the always-on/lockdown policy. This coordinator
 * never creates a fake tunnel and never toggles a connected engine off. */
class KillSwitchBootstrapService : VpnService() {
    private val main = Handler(Looper.getMainLooper())
    private var attempted = false
    private val watch = object : Runnable {
        override fun run() {
            val on = Build.VERSION.SDK_INT >= 29 && runCatching { isAlwaysOn }.getOrDefault(false)
            if (!on || QuickVpnTileState.isRunning(this@KillSwitchBootstrapService)) {
                stopSelf(); return
            }
            if (!attempted) {
                attempted = true
                QuickVpnActions.connectAlwaysOn(applicationContext)
            }
            main.postDelayed(this, 2500)
        }
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action != SERVICE_INTERFACE || Build.VERSION.SDK_INT < 29 || !runCatching { isAlwaysOn }.getOrDefault(false)) {
            stopSelf(startId); return START_NOT_STICKY
        }
        val nm = getSystemService(NotificationManager::class.java)
        val channel = "ava_lockdown_wait"
        nm.createNotificationChannel(NotificationChannel(channel, "AvaRoute Kill Switch", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 28651, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val text = AvaAppLanguage.read(this).quickSetup
        startForeground(28651, Notification.Builder(this,channel).setSmallIcon(R.drawable.ic_quick_vpn)
            .setContentTitle("AvaRoute · Kill Switch").setContentText(text).setContentIntent(open).setOngoing(true).build())
        main.removeCallbacks(watch)
        main.post(watch)
        return START_NOT_STICKY
    }
    override fun onDestroy() {
        main.removeCallbacks(watch)
        super.onDestroy()
    }
}
