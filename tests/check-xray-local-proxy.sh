#!/usr/bin/env bash
# Isolated full-JSON local inbound port/tag tests; no sockets or Xray traffic.
set -euo pipefail
cd "$(dirname "$0")/.."
cache=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
lookup() { find "$cache/$1" -name "$2" -print -quit; }
v=2.1.20
std=$(lookup "org.jetbrains.kotlin/kotlin-stdlib/$v" "kotlin-stdlib-$v.jar")
compiler="$std"
for n in kotlin-compiler-embeddable kotlin-script-runtime kotlin-daemon-embeddable; do
  compiler="$compiler:$(lookup "org.jetbrains.kotlin/$n/$v" "$n-$v.jar")"
done
compiler="$compiler:$(lookup org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0 kotlinx-coroutines-core-jvm-1.8.0.jar)"
compiler="$compiler:$(lookup org.jetbrains/annotations/13.0 annotations-13.0.jar)"
compiler="$compiler:$(lookup org.jetbrains.intellij.deps/trove4j 'trove4j-*.jar')"
json=$(lookup org.json/json/20230227 json-20230227.jar)
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
java -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -jvm-target 17 -classpath "$std:$json" -d "$out" android/app/src/main/java/com/avatun/mobile/XrayLocalProxy.kt tests/xray-local-proxy-fixture/FullProxyFixture.kt
java -cp "$out:$std:$json" com.avatun.mobile.FullProxyFixtureKt
