package com.avatun.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import java.util.UUID

/** A user-initiated, one-shot notification lets the pairing dialog stay open.
 * The temporary port and code stay on the phone and are never logged or persisted. */
internal object ZonePairingNotification {
    private const val ID = 28645
    private const val CHANNEL = "ava_zone_pairing"
    private const val INPUT = "ava_pair_values"
    private const val ACTION = "com.avatun.mobile.ZONE_PAIR_REPLY"
    private var nonce: String? = null
    private var expiry = 0L
    private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)!!
    private fun fa(c: Context) = AvaAppLanguage.read(c).rtl
    private fun title(c: Context) = if (fa(c)) "جفت‌سازی منطقهٔ زمانی آواروت" else "AvaRoute time-zone pairing"
    private fun base(c: Context): Notification.Builder {
        manager(c).createNotificationChannel(NotificationChannel(CHANNEL,title(c),NotificationManager.IMPORTANCE_HIGH))
        val show = PendingIntent.getActivity(c, ID, Intent(c,MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(c,CHANNEL).setSmallIcon(R.drawable.ic_quick_vpn).setContentTitle(title(c)).setContentIntent(show).setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_SECRET)
    }
    @Synchronized fun begin(c: Context): Boolean {
        if (Build.VERSION.SDK_INT < 30 || !manager(c).areNotificationsEnabled()) return false
        val token = UUID.randomUUID().toString()
        nonce = token
        expiry = SystemClock.elapsedRealtime() + 300_000
        val reply = Intent(c,ZonePairingReceiver::class.java).setAction(ACTION).putExtra("nonce",token)
        val pending = PendingIntent.getBroadcast(c,ID,reply,PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_MUTABLE)
        val input = RemoteInput.Builder(INPUT).setLabel(if(fa(c)) "درگاه فاصله کد شش‌رقمی" else "Pairing port, space, six-digit code").build()
        val actionBuilder = Notification.Action.Builder(null,if(fa(c)) "وارد کردن درگاه و کد" else "Enter port and code",pending).addRemoteInput(input).setAllowGeneratedReplies(false)
        if (Build.VERSION.SDK_INT >= 31) actionBuilder.setAuthenticationRequired(true)
        val action = actionBuilder.build()
        val body = if(fa(c)) "پنجره Pair with device را باز نگه دارید؛ در اعلان، شماره درگاه و کد را با فاصله وارد کنید." else "Keep the Pair with device dialog open. Reply here with its port and six-digit code."
        manager(c).notify(ID,base(c).setContentText(body).setStyle(Notification.BigTextStyle().bigText(body)).addAction(action).setTimeoutAfter(300_000).build())
        return true
    }
    @Synchronized private fun claim(token: String?): Boolean {
        if (token == null || token != nonce || SystemClock.elapsedRealtime() > expiry) return false
        nonce = null
        return true
    }
    private fun normalized(s:String) = buildString { s.forEach { ch -> append(if(ch.isDigit()) Character.digit(ch,10).toString() else ch) } }
    internal fun accept(c: Context, intent: Intent, done: () -> Unit) {
        if (intent.action != ACTION || !claim(intent.getStringExtra("nonce"))) { done();return }
        val input=RemoteInput.getResultsFromIntent(intent)?.getCharSequence(INPUT)?.toString().orEmpty()
        val parsed=Regex("^\\s*([0-9]{4,5})\\s+([0-9]{6})\\s*$").matchEntire(normalized(input))
        val port=parsed?.groupValues?.get(1)?.toIntOrNull()
        if (port == null || port !in 1024..65535) {
            result(c,if(fa(c)) "قالب ورود: درگاه فاصله کد. دوباره از آواروت شروع کنید." else "Enter the pairing port followed by a space and the code. Start again in AvaRoute.")
            done();return
        }
        result(c,if(fa(c)) "در حال جفت‌سازی…" else "Pairing…")
        ZoneSync.queue.execute {
            try {
                LocalZoneAccess.pair(c,port,parsed.groupValues[2])
                ZoneSync.save(c,ZoneSync.data(c).put("paired",true))
                result(c,if(fa(c)) "جفت‌سازی موفق. در آواروت درگاه اتصال اصلی را وارد کنید." else "Paired. Enter the normal connection port in AvaRoute.")
            } catch (e: Exception) {
                val types=generateSequence<Throwable>(e) { it.cause }.take(8).map { it.javaClass.simpleName }.joinToString("/")
                android.util.Log.w("AvaExitZone","notification pair failed: $types")
                result(c,if(fa(c)) "جفت‌سازی ناموفق. پنجره Pair باید باز باشد. دوباره از آواروت شروع کنید." else "Pairing failed. Keep the Pair dialog open and start again in AvaRoute.")
            } finally { done() }
        }
    }
    private fun result(c: Context, text: String) {
        manager(c).notify(ID,base(c).setContentText(text).setStyle(Notification.BigTextStyle().bigText(text)).setAutoCancel(true).build())
    }
}

class ZonePairingReceiver: BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending=goAsync()
        ZonePairingNotification.accept(context.applicationContext,intent) { pending.finish() }
    }
}
