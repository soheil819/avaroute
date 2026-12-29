#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source_dir=android/app/src/main/java/com/avatun/mobile
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
if command -v "${KOTLINC:-kotlinc}" >/dev/null 2>&1; then
  "${KOTLINC:-kotlinc}" -include-runtime -d "$out/local-proxy.jar" "$source_dir/LocalProxyRuntime.kt" "$source_dir/LocalProxyVpnRoutes.kt" "$source_dir/LanProxySecurity.kt" "$source_dir/LanProxyDiscovery.kt" tests/local-proxy-fixture/*.kt
  java -cp "$out/local-proxy.jar" com.avatun.mobile.LocalProxyFixtureKt
else
  # Reuse the compiler already cached by this project's Gradle build.
  cache=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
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
  java -cp "$cp" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -classpath "$stdlib" -d "$out/local-proxy.jar" "$source_dir/LocalProxyRuntime.kt" "$source_dir/LocalProxyVpnRoutes.kt" "$source_dir/LanProxySecurity.kt" "$source_dir/LanProxyDiscovery.kt" tests/local-proxy-fixture/*.kt
  java -cp "$out/local-proxy.jar:$stdlib" com.avatun.mobile.LocalProxyFixtureKt
fi
