package com.avatun.mobile

import android.content.Context
import android.os.SystemClock
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Runs in the existing VPN engine's process, driven by its native samples.
 * No React timer or new persistent service. The subscription link is claimed
 * once from a short-lived encrypted handoff and retained only in memory.
 */
internal object AvaComparisonMonitor {
    private const val PERIOD=60_000L
    private const val MAX=9007199254740991L
    private val worker=Executors.newSingleThreadExecutor()
    private data class Local(val day:String,val at:Long,val up:Long,val down:Long)
    private class State(val session:String,var latest:Local) {
        var url:String?=null
        var checking=true
        var next=0L
        var generation=0L
        val accumulator=DailyComparisonAccumulator()
    }
    private val sessions=mutableMapOf<String,State>()
    private val retired=mutableMapOf<String,String>()

    @Synchronized fun observe(context:Context,engine:String,session:String,up:Long,down:Long,at:Long){
        if(session.isBlank()||up<0||down<0||at<0||retired[engine]==session)return
        val app=context.applicationContext
        val point=Local(AvaTrafficHistory.today(),at,up,down)
        var s=sessions[engine]
        if(s==null||s.session!=session){
            val fresh=State(session,point)
            sessions[engine]=fresh
            worker.execute {
                if(synchronized(this){sessions[engine]!==fresh})return@execute
                val url=AvaTrafficHistory.claimComparison(app,engine,point.at)
                synchronized(this){
                    if(sessions[engine]!==fresh)return@synchronized
                    fresh.url=url
                    fresh.checking=false
                    if(url!=null) poll(app,engine,fresh)
                }
            }
            return
        }
        if(at<=s.latest.at)return
        if(up<s.latest.up||down<s.latest.down){
            s.generation++
            if(s.url!=null) AvaTrafficHistory.writeComparison(app,engine,s.accumulator.gap(point.day))
        }
        s.latest=point
        if(s.url!=null&&!s.checking&&SystemClock.elapsedRealtime()>=s.next)poll(app,engine,s)
    }
    /** Called under the monitor lock. Never block a packet/rate sampler with network I/O. */
    private fun poll(context:Context,engine:String,s:State){
        val url=s.url?:return
        s.checking=true
        s.next=SystemClock.elapsedRealtime()+PERIOD
        val generation=s.generation
        worker.execute {
            val server=runCatching { read(url) }.getOrNull()
            synchronized(this){
                if(sessions[engine]!==s)return@synchronized
                s.checking=false
                if(s.generation!=generation)return@synchronized
                val p=s.latest
                val age=SystemClock.elapsedRealtime()-p.at
                val bucket=if(server==null||age !in 0..15_000)
                    s.accumulator.gap(AvaTrafficHistory.today())
                else s.accumulator.sample(DailyComparisonAccumulator.Point(p.day,p.at,p.up,p.down,server))
                bucket?.let { AvaTrafficHistory.writeComparison(context,engine,it) }
            }
        }
    }
    @Synchronized fun finish(engine:String){sessions.remove(engine)?.let{retired[engine]=it.session}}
    private fun read(url:String):Long?{
        if(Regex("^https://[^/@?#\\s]+/ava/(?:mmd/)?sub/[A-Za-z0-9_-]{43}$").matches(url)){
            val raw=JSONObject(XraySubscription.avaService(url)).opt("used_bytes")
            return (raw as? Number)?.toDouble()?.takeIf{it.isFinite()&&it>=0&&it<=MAX&&it%1==0.0}?.toLong()
        }
        val fields=XraySubscription.ordinaryUsage(url)?.split(';')?.associate{it.substringBefore('=') to it.substringAfter('=')}?:return null
        val up=fields["upload"]?.toLongOrNull()?:return null
        val down=fields["download"]?.toLongOrNull()?:return null
        return if(up in 0..MAX && down in 0..MAX-up)up+down else null
    }
}
