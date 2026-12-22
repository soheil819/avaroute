#!/bin/bash
# Compile the actual standalone tunnel rate meter with the project's Kotlin toolchain.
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
cat > "$out/Check.kt" <<'KT'
package com.avatun.mobile
fun main() {
    val meter = DailyTrafficAccumulator()
    val d1="2026-12-21"; val d2="2026-12-22"
    fun sum(rows:List<DailyTrafficAccumulator.Bucket>)=rows.sumOf{it.up+it.down}
    val rows=mutableListOf<DailyTrafficAccumulator.Bucket>()
    rows+=meter.sample("A",1000,d1,0,0)
    rows+=meter.sample("A",3000,d1,10,20)
    rows+=meter.sample("A",5000,d1,20,40)
    check(sum(rows)==0L) // the 10-second persistence buffer is deliberate
    rows+=meter.sample("A",9000,d2,30,60)
    check(rows.filter{it.day==d1}.sumOf{it.up+it.down}==60L)
    rows+=meter.sample("A",12000,d2,50,100)
    check(sum(rows)==150L)
    rows+=meter.sample("A",13000,d2,1,1) // reset: never invent traffic
    rows+=meter.sample("A",14000,d2,6,9,true)
    check(sum(rows)==163L)
    check(rows.sumOf{it.gaps}==1L)
    rows+=meter.sample("A",14000,d2,6,9,true) // duplicate snapshot
    check(sum(rows)==163L)
    rows+=meter.sample("B",15000,d2,999,999) // unexpected session: baseline, not addition
    check(sum(rows)==163L)
    check(rows.sumOf{it.gaps}==2L)
    rows+=meter.sample("B",16000,d2,1004,1009)
    rows+=meter.flush()
    check(sum(rows)==178L)
    check(meter.flush().isEmpty())
    println("Daily cumulative traffic: batching, local date rollover, reset, duplicates, session change and final flush PASS")
    val compare=DailyComparisonAccumulator()
    fun point(day:String,at:Long,up:Long,down:Long,server:Long)=DailyComparisonAccumulator.Point(day,at,up,down,server)
    check(compare.sample(point(d1,1000,0,0,100))==null)
    check(compare.sample(point(d1,61000,100,200,500))==DailyComparisonAccumulator.Bucket(d1,300,400,1,0))
    check(compare.sample(point(d1,121000,150,250,550))==DailyComparisonAccumulator.Bucket(d1,100,50,1,0))
    check(compare.sample(point(d1,181000,150,250,550))==DailyComparisonAccumulator.Bucket(d1,0,0,1,0))
    check(compare.sample(point(d2,241000,180,280,610))==DailyComparisonAccumulator.Bucket(d2,0,0,0,1))
    check(compare.sample(point(d2,301000,181,281,10))==DailyComparisonAccumulator.Bucket(d2,0,0,0,1))
    check(compare.gap(d2)==DailyComparisonAccumulator.Bucket(d2,0,0,0,1))
    check(compare.sample(point(d2,361000,200,300,40))==null)
    check(compare.sample(point(d2,601000,300,400,240))==DailyComparisonAccumulator.Bucket(d2,0,0,0,1))
    check(compare.sample(point(d2,661000,1,1,250))==DailyComparisonAccumulator.Bucket(d2,0,0,0,1))
    check(compare.sample(point(d2,721000,2,3,253))==DailyComparisonAccumulator.Bucket(d2,3,3,1,0))
    println("Daily comparison: positive, negative, zero, midnight, reset, missing observation, stale sample and recovery PASS")
}
KT
"$j" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect \
  -classpath "$std" -d "$out/classes" \
  android/app/src/main/java/com/avatun/mobile/DailyTrafficAccumulator.kt android/app/src/main/java/com/avatun/mobile/DailyComparisonAccumulator.kt "$out/Check.kt"
"$j" -cp "$std:$out/classes" com.avatun.mobile.CheckKt
