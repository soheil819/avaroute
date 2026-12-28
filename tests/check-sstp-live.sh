#!/bin/bash
# With an authorized test subscription, read host, port, user, password on four
# private stdin lines. The production TLS/SSTP/PPP controller talks to the real
# remote gateway; the Android service and TUN are replaced by test-only memory
# stubs, so no host routing/VPN changes. DNS request + matching response prove
# data flow through PPP; no credentials or private endpoint are logged.
set -euo pipefail
cd "$(dirname "$0")/.."
j=${JAVA_HOME:?}/bin/java
cache=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
arr=()
for f in kotlin-stdlib-2.1.20.jar kotlin-compiler-embeddable-2.1.20.jar kotlin-daemon-embeddable-2.1.20.jar kotlin-reflect-2.1.20.jar kotlinx-coroutines-core-jvm-1.8.0.jar annotations-13.0.jar trove4j-1.0.20200330.jar;do
    jar=$(find "$cache" -name "$f" -print -quit);test -n "$jar";arr+=("$jar")
done
cp="$(IFS=:;echo "${arr[*]}")"
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
src=android/app/src/main/java/kittoku/osc
find "$src" -name '*.kt' ! -path '*/terminal/IPTerminal.kt' -print > "$d/sources"
"$j" -cp "$cp" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -jvm-target 17 -classpath "${arr[0]}:${arr[4]}" -d "$d/compiled" @"$d/sources" tests/sstp/*.kt
"$j" -cp "$d/compiled:${arr[0]}:${arr[4]}" com.avatun.mobile.LiveServiceKt android/app/src/main/assets
