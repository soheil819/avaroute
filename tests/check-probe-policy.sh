#!/bin/bash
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
androidJar="${ANDROID_HOME:?}/platforms/android-36/android.jar"
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
cat > "$out/Check.kt" <<'KT'
package com.avatun.mobile
fun main() {
    check(AvaProbePolicy.coldBudgetMs(7,listOf("vless://a","ss://b"))==19000L)
    check(AvaProbePolicy.coldBudgetMs(7,listOf("dnst://a"))>=100000L)
    check(AvaProbePolicy.httpTimeoutSeconds(7,listOf("dnst://a"))==30)
    check(AvaProbePolicy.httpTimeoutSeconds(7,listOf("vless://a"))==7)
    check(AvaProbePolicy.coldBudgetMs(15,listOf("anytls://a"))>=45000L)
    check(AvaProbePolicy.NATIVE_READY_MS==45000L)
    check(AvaProbePolicy.acceptsStatus("/generate_204",204))
    check(!AvaProbePolicy.acceptsStatus("/generate_204",200))
    check(!AvaProbePolicy.acceptsStatus("/generate_204",302))
    check(!AvaProbePolicy.acceptsStatus("/custom",403))
    check(!AvaProbePolicy.acceptsStatus("/custom",500))
    check(AvaProbePolicy.acceptsStatus("/custom",200))
    println("Probe deadlines and HTTP status policy pass")
}
KT
"$j" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect \
  -classpath "$std:$androidJar" -d "$out/classes" android/app/src/main/java/com/avatun/mobile/AvaProbePolicy.kt "$out/Check.kt"
"$j" -cp "$std:$out/classes" com.avatun.mobile.CheckKt
