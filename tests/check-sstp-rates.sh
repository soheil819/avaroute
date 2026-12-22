#!/bin/bash
# Offline SSTP byte-rate fixture against the production meter.
set -euo pipefail
cd "$(dirname "$0")/.."
j=${JAVA_HOME:?}/bin
gradle=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
arr=()
for f in kotlin-stdlib-2.1.20.jar kotlin-compiler-embeddable-2.1.20.jar kotlin-daemon-embeddable-2.1.20.jar kotlin-reflect-2.1.20.jar kotlinx-coroutines-core-jvm-1.8.0.jar annotations-13.0.jar trove4j-1.0.20200330.jar; do
  jar=$(find "$gradle" -name "$f" -print -quit); test -n "$jar"; arr+=("$jar")
done
cp="$(IFS=:;echo "${arr[*]}")"
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
cat >"$d/Fixture.kt" <<'KOTLIN'
package kittoku.osc.terminal

fun main() {
    val meter = SstpTrafficMeter("first")
    check(meter.sample(5000) == null)
    // Exercise independent tunnel read/write workers.
    val tx = Thread { repeat(40) { meter.uploaded(50) } }
    val rx = Thread { repeat(20) { meter.downloaded(200) } }
    tx.start(); rx.start(); tx.join(); rx.join()
    check(meter.sample(5100) == null)
    check(meter.sample(5500) == SstpRates(4000.0, 8000.0, 5500, "first", 2000, 4000))
    check(meter.sample(5501) == SstpRates(4000.0, 8000.0, 5500, "first", 2000, 4000))
    check(meter.sample(6500) == SstpRates(0.0, 0.0, 6500, "first", 2000, 4000))
    meter.uploaded(500)
    check(meter.sample(13000) == null)
    meter.downloaded(10)
    check(meter.sample(14000) == SstpRates(0.0, 10.0, 14000, "first", 2500, 4010))
    val next = SstpTrafficMeter("second")
    check(next.sample(14500) == null)
    check(next.sample(15000) == SstpRates(0.0, 0.0, 15000, "second", 0, 0))
    println("SSTP byte-rate fixture passed")
}
KOTLIN
"$j/java" -cp "$cp" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -classpath "$cp" -d "$d/fixture.jar" \
  android/app/src/main/java/kittoku/osc/terminal/SstpTrafficMeter.kt "$d/Fixture.kt"
"$j/java" -cp "$cp:$d/fixture.jar" kittoku.osc.terminal.FixtureKt
