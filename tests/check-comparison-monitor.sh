#!/bin/bash
# Exercise the real background monitor with an isolated fake clock/account transport.
set -euo pipefail
cd "$(dirname "$0")/.."
j=${JAVA_HOME:?}/bin/java
cache=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
lookup() { find "$cache/$1" -name "$2" -print -quit; }
v=2.1.20
std=$(lookup "org.jetbrains.kotlin/kotlin-stdlib/$v" "kotlin-stdlib-$v.jar")
compiler="$std"
for n in kotlin-compiler-embeddable kotlin-script-runtime kotlin-daemon-embeddable; do
  compiler="$compiler:$(lookup "org.jetbrains.kotlin/$n/$v" "$n-$v.jar")"
done
compiler="$compiler:$(lookup org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0 kotlinx-coroutines-core-jvm-1.8.0.jar)"
compiler="$compiler:$(lookup org.jetbrains/annotations/13.0 annotations-13.0.jar)"
compiler="$compiler:$(lookup org.jetbrains.intellij.deps/trove4j trove4j-1.0.20200330.jar)"
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
cat > "$out/Context.kt" <<'KT'
package android.content
class Context{val applicationContext get()=this}
KT
cat > "$out/Clock.kt" <<'KT'
package android.os
object SystemClock{@Volatile var now=1000L;fun elapsedRealtime()=now}
KT
cat > "$out/Json.kt" <<'KT'
package org.json
class JSONObject(s:String){fun opt(key:String):Any?=null}
KT
cat > "$out/Check.kt" <<'KT'
package com.avatun.mobile
import android.content.Context
import android.os.SystemClock
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.system.exitProcess
internal object AvaTrafficHistory {
    @Volatile var link:String?="https://example.test/fixture"
    val rows=LinkedBlockingQueue<DailyComparisonAccumulator.Bucket>()
    @Volatile var latest:LiveTrafficSnapshot?=null
    @Volatile var epoch=0L
    @Synchronized fun reset(){epoch++;rows.clear();latest=null}
    fun comparisonEpoch(c:Context):Long?=epoch
    fun readComparisonEpoch(c:Context,callback:(Long?)->Unit)=callback(epoch)
    @Synchronized fun writeLive(c:Context,e:String,s:LiveTrafficSnapshot,g:Long){if(g==epoch)latest=s}
    fun today()="2026-12-22"
    fun claimComparison(c:Context,e:String,t:Long):String?=link.also{link=null}
    @Synchronized fun writeComparison(c:Context,e:String,b:DailyComparisonAccumulator.Bucket,g:Long){if(g==epoch)rows.add(b)}
}
object XraySubscription {
    val responses=LinkedBlockingQueue<String>()
    val queries=LinkedBlockingQueue<String>()
    val returning=LinkedBlockingQueue<Unit>()
    fun ordinaryUsage(url:String):String? {
        queries.add(url)
        val v=responses.poll(2,TimeUnit.SECONDS)?:error("Unexpected read")
        returning.add(Unit)
        if(v=="failed")error("Network unavailable")
        return v
    }
    fun avaService(url:String):String=error("Unexpected wrapper")
}
fun checkMonitor(){
    val c=Context()
    fun sample(t:Long,up:Long,down:Long,session:String="a"){
        SystemClock.now=t;AvaComparisonMonitor.observe(c,"xray",session,up,down,t)
    }
    fun next(value:String){
        check(XraySubscription.queries.poll(2,TimeUnit.SECONDS)=="https://example.test/fixture")
        XraySubscription.responses.add(value)
        check(XraySubscription.returning.poll(2,TimeUnit.SECONDS)!=null)
        // Let the worker complete the observation under the monitor lock.
        Thread.sleep(100)
    }
    fun row()=AvaTrafficHistory.rows.poll(2,TimeUnit.SECONDS)?:error("Missing comparison")
    sample(1000,0,0)
    next("upload=100;download=200")
    check(AvaTrafficHistory.rows.isEmpty())
    sample(30_000,20,30)
    check(XraySubscription.queries.poll(100,TimeUnit.MILLISECONDS)==null)
    sample(61_000,40,60)
    next("upload=180;download=250")
    check(row()==DailyComparisonAccumulator.Bucket("2026-12-22",100,130,1,0))
    check(AvaTrafficHistory.latest?.let{it.status=="matched"&&it.up==40L&&it.down==60L&&it.matchedPhone==100L&&it.matchedServer==130L&&it.intervals==1L}==true)
    sample(121_000,80,120)
    next("failed")
    check(row().gaps==1L)
    check(AvaTrafficHistory.latest?.let{it.status=="missing"&&it.intervals==1L&&it.gaps==1L}==true)
    sample(181_000,120,180)
    next("upload=300;download=400")
    check(AvaTrafficHistory.rows.isEmpty())
    sample(241_000,140,200)
    next("upload=310;download=420")
    check(row()==DailyComparisonAccumulator.Bucket("2026-12-22",40,30,1,0))
    AvaComparisonMonitor.finish(c,"xray")
    check(AvaTrafficHistory.latest?.let{it.status=="closed"&&it.matchedPhone==140L&&it.matchedServer==160L&&it.intervals==2L&&it.up==140L&&it.down==200L}==true)
    sample(301_000,150,210) // late observation from retired session
    sample(302_000,0,0,"b") // new unassociated session
    check(XraySubscription.queries.poll(300,TimeUnit.MILLISECONDS)==null)
    AvaComparisonMonitor.finish(c,"xray")
    // Reset while a server request is outstanding. The old response must not be matched.
    AvaTrafficHistory.link="https://example.test/fixture"
    sample(303_000,200,300,"c")
    next("upload=1000;download=2000")
    sample(363_000,240,360,"c")
    check(XraySubscription.queries.poll(2,TimeUnit.SECONDS)!=null)
    AvaTrafficHistory.reset()
    sample(367_000,250,375,"c")
    check(AvaTrafficHistory.latest?.let{it.up==0L&&it.down==0L&&it.intervals==0L}==true)
    XraySubscription.responses.add("upload=1040;download=2060") // in-flight pre-reset reply
    check(XraySubscription.returning.poll(2,TimeUnit.SECONDS)!=null)
    next("upload=1050;download=2075") // new baseline, not a match
    check(AvaTrafficHistory.rows.isEmpty())
    sample(427_000,260,390,"c")
    next("upload=1060;download=2090")
    check(row()==DailyComparisonAccumulator.Bucket("2026-12-22",25,25,1,0))
    check(AvaTrafficHistory.latest?.let{it.intervals==1L&&it.matchedPhone==25L&&it.matchedServer==25L}==true)
    println("Native background comparison: cadence, matching, failure, baseline recovery, finish, unknown account and active reset PASS")
}
fun main(){try{checkMonitor();exitProcess(0)}catch(e:Throwable){e.printStackTrace();exitProcess(1)}}
KT
"$j" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect \
  -classpath "$std" -d "$out/classes" \
  android/app/src/main/java/com/avatun/mobile/DailyComparisonAccumulator.kt android/app/src/main/java/com/avatun/mobile/AvaComparisonMonitor.kt "$out/"*.kt
"$j" -cp "$std:$out/classes" com.avatun.mobile.CheckKt
