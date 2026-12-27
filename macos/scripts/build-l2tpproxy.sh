#!/bin/bash
# Stage-only build of the experimental L2TP/IPsec engine. No network downloads.
# Use local JDK 17+ (arm64 and x86_64), Kotlin 2.1.20 caches, and the pinned Go cache.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
go_bin="${1:?Usage: build-l2tpproxy.sh go-bin output-dir arm64-jdk-home x86_64-jdk-home}"
out="${2:?Missing output directory}"
arm_jdk="${3:?Missing arm64 JDK}"
x86_jdk="${4:?Missing x86_64 JDK}"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
runtime="$out/l2tp-runtime"
test ! -e "$runtime" || { echo "Use a fresh output directory" >&2; exit 1; }
mkdir -p "$runtime"
cache=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
lookup() { find "$cache/$1" -name "$2" -print -quit; }
v=2.1.20
std=$(lookup "org.jetbrains.kotlin/kotlin-stdlib/$v" "kotlin-stdlib-$v.jar"); test -f "$std"
compiler="$std"
for n in kotlin-compiler-embeddable kotlin-script-runtime kotlin-daemon-embeddable; do
  file="$(lookup "org.jetbrains.kotlin/$n/$v" "$n-$v.jar")"; test -f "$file"; compiler="$compiler:$file"
done
for item in "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0 kotlinx-coroutines-core-jvm-1.8.0.jar" "org.jetbrains/annotations/13.0 annotations-13.0.jar" "org.jetbrains.intellij.deps/trove4j trove4j-1.0.20200330.jar"; do
  read -r dir name <<< "$item"
  file="$(lookup "$dir" "$name")"; test -f "$file"; compiler="$compiler:$file"
done
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/classes" "$tmp/fat"
"$arm_jdk/bin/java" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -jvm-target 17 -classpath "$std" -d "$tmp/classes" "$root/native/l2tpproxy/kotlin/core" "$root/native/l2tpproxy/kotlin/MacWorker.kt"
(cd "$tmp/fat"; "$arm_jdk/bin/jar" xf "$std")
cp -R "$tmp/classes/." "$tmp/fat/"
rm -f "$tmp/fat/META-INF/MANIFEST.MF" "$tmp/fat/META-INF/"*.SF "$tmp/fat/META-INF/"*.RSA "$tmp/fat/META-INF/"*.DSA
"$arm_jdk/bin/jar" cfe "$runtime/l2tp-worker.jar" ir.hostava.l2tpproxy.MacWorkerKt -C "$tmp/fat" .
export CGO_ENABLED=0 GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off
cd "$root/native/l2tpproxy"
for arch in arm64 amd64; do
  GOOS=darwin GOARCH=$arch "$go_bin" build -trimpath -mod=readonly -o "$tmp/helper-$arch" .
done
xcrun lipo -create "$tmp/helper-arm64" "$tmp/helper-amd64" -output "$out/ava-l2tpproxy"
xcrun lipo "$out/ava-l2tpproxy" -verify_arch arm64 x86_64
# The linked runtime and legal notices remain separate from the Kotlin app code.
"$arm_jdk/bin/jlink" --add-modules java.base --strip-debug --no-header-files --no-man-pages --output "$runtime/arm64"
"$x86_jdk/bin/jlink" --add-modules java.base --strip-debug --no-header-files --no-man-pages --output "$runtime/amd64"
file "$runtime/arm64/bin/java" "$runtime/amd64/bin/java"
xcrun lipo "$runtime/arm64/bin/java" -verify_arch arm64
xcrun lipo "$runtime/amd64/bin/java" -verify_arch x86_64
# Stage builds; app bundling will need nested code identification/signing QA.
"$runtime/arm64/bin/java" -version
"$runtime/amd64/bin/java" -version
mkdir -p "$out/l2tp-notices"
cp "$root/native/l2tpproxy/notices/"* "$out/l2tp-notices/"
cp "$arm_jdk/release" "$out/l2tp-notices/arm64-jdk-release.txt"
cp "$x86_jdk/release" "$out/l2tp-notices/amd64-jdk-release.txt"
shasum -a 256 "$arm_jdk/lib/src.zip" "$x86_jdk/lib/src.zip" | awk '{print $1}' > "$out/l2tp-notices/jdk-src-zip-sha256.txt"
# Record runtime dependencies with their upstream legal files (including JRE legal directories).
"$go_bin" version -m "$tmp/helper-arm64" > "$out/l2tp-notices/go-build.txt"
while read -r module; do
  dir="$("$go_bin" list -m -f '{{.Dir}}' "$module")"
  target="$out/l2tp-notices/${module//\//_}"
  mkdir -p "$target"
  for file in LICENSE LICENSE.md LICENSE.txt NOTICE NOTICE.txt PATENTS; do
    if [ -f "$dir/$file" ]; then cp "$dir/$file" "$target/"; fi
  done
  test -n "$(ls -A "$target")"
done < <(awk '$1=="dep" {print $2}' "$out/l2tp-notices/go-build.txt")
goroot="$("$go_bin" env GOROOT)"
mkdir "$out/l2tp-notices/go-runtime"
cp "$goroot/LICENSE" "$goroot/PATENTS" "$out/l2tp-notices/go-runtime/"
cp "$(lookup org.jetbrains.kotlin/kotlin-stdlib/$v kotlin-stdlib-$v.pom)" "$out/l2tp-notices/kotlin-stdlib-$v.pom"
cp "$out/l2tp-notices/gvisor.dev_gvisor/LICENSE" "$out/l2tp-notices/LICENSE-APACHE-2.0.txt"
cat > "$out/l2tp-notices/KOTLIN.txt" <<'NOTICE'
The separate JVM worker embeds kotlin-stdlib 2.1.20, known Apache-2.0 dependency.
https://github.com/JetBrains/kotlin/tree/v2.1.20
The local stage toolchain builds Java runtimes using jlink. Do not redistribute
without independently verifying source/notice obligations and application signing.
NOTICE
echo "Experimental L2TP stage created; not installed or enabled."
