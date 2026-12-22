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
internal data class LiveTrafficSnapshot(
    val status:String,val phoneAt:Long,val serverAt:Long,val duration:Long,
    val up:Long,val down:Long,val matchedPhone:Long,val matchedServer:Long,
    val intervals:Long,val gaps:Long,val localGaps:Long
)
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
        var accumulator=DailyComparisonAccumulator()
        var started=latest.at
        var epoch:Long?=null
        var epochChecked=-10_000L
        var epochCheckPending=false
        var initializing=true
        var status="checking"
        var phoneAt=System.currentTimeMillis()-(SystemClock.elapsedRealtime()-latest.at).coerceAtLeast(0)
        var serverAt=0L
        var lastPublished=-10_000L
        var up=0L
        var down=0L
        var matchedPhone=0L
        var matchedServer=0L
        var intervals=0L
        var gaps=0L
        var localGaps=0L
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
                val epoch=AvaTrafficHistory.comparisonEpoch(app)
                val url=AvaTrafficHistory.claimComparison(app,engine,point.at)
                synchronized(this){
                    if(sessions[engine]!==fresh)return@synchronized
                    fresh.epoch=epoch
                    fresh.initializing=false
                    fresh.epochChecked=SystemClock.elapsedRealtime()
                    fresh.url=url
                    fresh.checking=false
                    if(url!=null&&fresh.epoch!=null) poll(app,engine,fresh)
                    else {fresh.status="no-account";publish(app,engine,fresh,true)}
                }
            }
            return
        }
        if(at<=s.latest.at)return
        if(up<s.latest.up||down<s.latest.down){
            s.localGaps++
            s.generation++
            if(s.url!=null){
                s.status="missing"
                record(app,engine,s,s.accumulator.gap(point.day))
            }
        }else{
            val du=up-s.latest.up;val dd=down-s.latest.down
            if(du<=MAX-s.up&&dd<=MAX-s.down&&s.up+du<=MAX-s.down-dd){
                s.up+=du;s.down+=dd
            }else s.localGaps++
        }
        s.latest=point
        s.phoneAt=System.currentTimeMillis()-(SystemClock.elapsedRealtime()-point.at).coerceAtLeast(0)
        checkEpoch(app,engine,s)
        publish(app,engine,s)
        if(s.url!=null&&!s.checking&&s.epoch!=null&&SystemClock.elapsedRealtime()>=s.next)poll(app,engine,s)
    }
    /** An in-process monitor never crosses a durable reset generation. Read asynchronously
     * on the existing SQLite writer; do not block TUN sampling. */
    private fun checkEpoch(context:Context,engine:String,s:State){
        val now=SystemClock.elapsedRealtime()
        if(s.initializing||s.epochCheckPending||now-s.epochChecked<3_000)return
        s.epochChecked=now;s.epochCheckPending=true
        AvaTrafficHistory.readComparisonEpoch(context){value->
            synchronized(this){
                if(sessions[engine]!==s)return@synchronized
                s.epochCheckPending=false
                if(value==null||value==s.epoch)return@synchronized
                s.epoch=value;s.generation++;s.accumulator=DailyComparisonAccumulator()
                s.started=s.latest.at;s.up=0;s.down=0;s.matchedPhone=0;s.matchedServer=0
                s.intervals=0;s.gaps=0;s.localGaps=0;s.serverAt=0;s.next=0
                s.status=if(s.url==null)"no-account" else "waiting"
                publish(context,engine,s,true)
                if(s.url!=null&&!s.checking)poll(context,engine,s)
            }
        }
    }
    /** Called under the monitor lock. Never block a packet/rate sampler with network I/O. */
    private fun poll(context:Context,engine:String,s:State){
        val url=s.url?:return
        s.checking=true
        s.status="checking"
        publish(context,engine,s,true)
        s.next=SystemClock.elapsedRealtime()+PERIOD
        val generation=s.generation
        worker.execute {
            if(synchronized(this){sessions[engine]!==s})return@execute
            val server=runCatching { read(url) }.getOrNull()
            synchronized(this){
                if(sessions[engine]!==s)return@synchronized
                s.checking=false
                if(s.generation!=generation){
                    if(s.next==0L&&s.epoch!=null)poll(context,engine,s)
                    else {s.status="missing";publish(context,engine,s,true)}
                    return@synchronized
                }
                val p=s.latest
                val age=SystemClock.elapsedRealtime()-p.at
                val bucket=if(server==null||age !in 0..15_000){
                    s.status="missing"
                    s.accumulator.gap(AvaTrafficHistory.today())
                }else{
                    s.serverAt=System.currentTimeMillis()
                    val b=s.accumulator.sample(DailyComparisonAccumulator.Point(p.day,p.at,p.up,p.down,server))
                    s.status=if(b!=null&&b.intervals>0)"matched" else "waiting"
                    b
                }
                bucket?.let { record(context,engine,s,it) }
                publish(context,engine,s,true)
            }
        }
    }
    private fun record(context:Context,engine:String,s:State,b:DailyComparisonAccumulator.Bucket){
        s.epoch?.let{AvaTrafficHistory.writeComparison(context,engine,b,it)}
        if(b.phone<=MAX-s.matchedPhone&&b.server<=MAX-s.matchedServer){
            s.matchedPhone+=b.phone;s.matchedServer+=b.server;s.intervals+=b.intervals
        }else s.gaps++
        s.gaps+=b.gaps
    }
    /** Bounded private local writes; no additional account requests. */
    private fun publish(context:Context,engine:String,s:State,force:Boolean=false){
        val now=SystemClock.elapsedRealtime()
        if(!force&&now-s.lastPublished<3_000)return
        s.lastPublished=now
        val epoch=s.epoch?:return
        AvaTrafficHistory.writeLive(context,engine,LiveTrafficSnapshot(
            s.status,s.phoneAt,s.serverAt,(s.latest.at-s.started).coerceAtLeast(0),
            s.up,s.down,s.matchedPhone,s.matchedServer,s.intervals,s.gaps,s.localGaps
        ),epoch)
    }
    @Synchronized fun finish(context:Context,engine:String){
        sessions.remove(engine)?.let{
            retired[engine]=it.session;it.status="closed";publish(context.applicationContext,engine,it,true)
        }
    }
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
