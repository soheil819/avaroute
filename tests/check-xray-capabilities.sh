#!/bin/bash
# Compile the production Xray capability policy with the Kotlin toolchain.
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
    for (abi in listOf("armeabi-v7a", "arm64-v8a", "x86", "x86_64")) {
        check(XrayCapabilities.supported(24, arrayOf(abi)))
        check(XrayCapabilities.supported(27, arrayOf(abi)))
        check(!XrayCapabilities.supported(23, arrayOf(abi)))
    }
    check(XrayCapabilities.supported(27, arrayOf("armeabi-v7a", "armeabi")))
    check(!XrayCapabilities.supported(27, arrayOf("armeabi")))
    check(!XrayCapabilities.supported(36, emptyArray()))
    println("Xray ABI and SDK checks passed")
}
KT
"$j" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect \
  -classpath "$std" -d "$out/classes" android/app/src/main/java/com/avatun/mobile/XrayCapabilities.kt "$out/Check.kt"
"$j" -cp "$std:$out/classes" com.avatun.mobile.CheckKt
