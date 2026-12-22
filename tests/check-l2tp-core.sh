#!/bin/bash
# Compile the pinned production core with its upstream hermetic JUnit tests; no Android or network gateway needed.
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
junit=$(lookup "junit/junit/4.13.2" "junit-4.13.2.jar")
hamcrest=$(lookup "org.hamcrest/hamcrest-core/1.3" "hamcrest-core-1.3.jar")
reflect=$(lookup "org.jetbrains.kotlin/kotlin-reflect/$v" "kotlin-reflect-$v.jar")
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
p=android/app/src/main/java/com/arcansecurity/vpn/l2tpipsec/core
"$j" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -jvm-target 17 -classpath "$std:$junit:$hamcrest:$reflect" -d "$out" "$p" tests/l2tp/core tests/l2tp/TestPlatform.kt tests/l2tp/IcmpEcho.kt
classes=()
while IFS= read -r file; do
    pkg=$(sed -n 's/^package //p' "$file" | head -1)
    name=$(basename "$file" .kt)
    classes+=("$pkg.$name")
done < <(find tests/l2tp/core -name '*Test.kt' -print | sort)
if [ $# -gt 0 ]; then classes=("$@"); fi
"$j" -Djava.net.preferIPv4Stack=true -cp "$out:$std:$junit:$hamcrest:$reflect" org.junit.runner.JUnitCore "${classes[@]}"
