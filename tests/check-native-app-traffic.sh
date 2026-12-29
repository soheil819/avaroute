#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
src=android/app/src/main/java/com/avatun/mobile
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
# AAR is vendored at build time; a worktree may point at the same verified artifact.
aar=${WIREGUARD_AAR:-android/vendor-maven/com/wireguard/android/tunnel/1.0.20260102/tunnel-1.0.20260102.aar}
test -r "$aar"
unzip -p "$aar" classes.jar > "$out/wireguard.jar"
cache=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
json=${JSON_JAR:-$(find "$cache/org.json/json/20230227" -name 'json-20230227.jar' -print -quit)}
test -r "$json"

if command -v "${KOTLINC:-kotlinc}" >/dev/null 2>&1; then
  "${KOTLINC:-kotlinc}" -classpath "$out/wireguard.jar:$json" -include-runtime -d "$out/test.jar" "$src/WireGuardAppTrafficPolicy.kt" "$src/XrayAppTrafficOptions.kt" tests/wireguard-app-traffic-fixture/*.kt tests/xray-app-traffic-fixture/*.kt
  java -cp "$out/test.jar:$out/wireguard.jar" com.avatun.mobile.WireGuardAppTrafficFixtureKt
  java -cp "$out/test.jar:$json" com.avatun.mobile.XrayAppTrafficOptionsFixtureKt
else
  findjar() { find "$cache/$1" -name "$2" -print -quit; }
  compiler=$(findjar org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20 'kotlin-compiler-embeddable-2.1.20.jar')
  stdlib=$(findjar org.jetbrains.kotlin/kotlin-stdlib/2.1.20 'kotlin-stdlib-2.1.20.jar')
  reflect=$(findjar org.jetbrains.kotlin/kotlin-reflect 'kotlin-reflect-*.jar')
  script=$(findjar org.jetbrains.kotlin/kotlin-script-runtime/2.1.20 'kotlin-script-runtime-2.1.20.jar')
  daemon=$(findjar org.jetbrains.kotlin/kotlin-daemon-embeddable/2.1.20 'kotlin-daemon-embeddable-2.1.20.jar')
  trove=$(findjar org.jetbrains.intellij.deps/trove4j 'trove4j-*.jar')
  coroutines=$(findjar org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm 'kotlinx-coroutines-core-jvm-*.jar')
  annotations=$(findjar org.jetbrains/annotations 'annotations-*.jar')
  cp="$compiler:$stdlib:$reflect:$script:$daemon:$trove:$coroutines:$annotations"
  java -cp "$cp" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -classpath "$stdlib:$out/wireguard.jar:$json" -d "$out/test.jar" "$src/WireGuardAppTrafficPolicy.kt" "$src/XrayAppTrafficOptions.kt" tests/wireguard-app-traffic-fixture/*.kt tests/xray-app-traffic-fixture/*.kt
  java -cp "$out/test.jar:$stdlib:$out/wireguard.jar" com.avatun.mobile.WireGuardAppTrafficFixtureKt
  java -cp "$out/test.jar:$stdlib:$json" com.avatun.mobile.XrayAppTrafficOptionsFixtureKt
fi
node tests/check-native-app-traffic-wiring.cjs
