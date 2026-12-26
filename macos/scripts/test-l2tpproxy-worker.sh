#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
android="${1:?Usage: test-l2tpproxy-worker.sh android-source-root}"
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
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
base="$android/tests/l2tp/core"
"${JAVA_HOME:?}/bin/java" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -jvm-target 17 -classpath "$std" -d "$tmp" \
  "$root/native/l2tpproxy/kotlin/core" "$root/native/l2tpproxy/kotlin/MacWorker.kt" "$root/native/l2tpproxy/kotlin/MacWorkerChecks.kt" \
  "$base/tunnel/FakeVpnServer.kt" "$base/ike/FakeIkeResponder.kt" "$base/ppp/PppTestPeer.kt" "$base/ike/FakeIkeTransport.kt"
"$JAVA_HOME/bin/java" -Djava.net.preferIPv4Stack=true -cp "$tmp:$std" ir.hostava.l2tpproxy.MacWorkerChecksKt
