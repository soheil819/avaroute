#!/bin/bash
# Every DNS family has its own Go module/dependency graph and Android worker.
# No remote toolchain/install action is performed by this script.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
: "${ANDROID_NDK_HOME:?Point to a verified Android NDK}"
family=${1:?usage: build-avadns.sh FAMILY ABI OUTPUT_SO}
abi=${2:?ABI}
output=${3:?OUTPUT_SO}
case "$output" in /*) ;; *) output="$PWD/$output";; esac
case "$family" in dnstun|slipstream|masterdns|cottendns|soar) ;; *) echo "Unsupported family" >&2; exit 2;; esac
module="$root/native/avadns/$family"
[[ -s "$module/go.mod" ]] || { echo "Missing native engine module $family" >&2; exit 1; }
import=$(awk '$1 == "module" {print $2; exit}' "$module/go.mod")
[[ "$import" =~ ^[A-Za-z0-9._/-]+$ ]] || exit 1
case "$abi" in
 arm64-v8a) triple=aarch64-linux-android; garch=arm64;;
 armeabi-v7a) triple=armv7a-linux-androideabi; garch=arm; export GOARM=7;;
 x86_64) triple=x86_64-linux-android; garch=amd64;;
 x86) triple=i686-linux-android; garch=386;;
 *) echo "Unsupported ABI" >&2; exit 2;;
esac
host_os=$(uname -s | tr '[:upper:]' '[:lower:]')
tool="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/$host_os-x86_64"
cc="$tool/bin/${triple}24-clang"
[[ -x "$cc" ]] || { echo "Missing NDK compiler" >&2; exit 1; }
export GOTOOLCHAIN="${GOTOOLCHAIN:-go1.27.4}" GOMAXPROCS="${GOMAXPROCS:-2}"
go version | grep -q 'go1.27.4 '
start='engine.Start(ctx, payload, protectPath, int(port), username, password)'
if [[ "$family" == slipstream ]]; then
    start='engine.StartWithRuntime(ctx, payload, protectPath, int(port), username, password, C.GoString(executable), C.GoString(privateDir))'
fi
tmp=$(mktemp -d "$module/avadns-jni-XXXXXX")
trap 'rm -rf "$tmp"' EXIT
sed -e "s|__ENGINE_IMPORT__|$import|" -e "s|__ENGINE_START__|$start|" "$root/native/avadns/jni/android.go.tmpl" > "$tmp/android.go"
version=1
case "$family" in cottendns) version=3;; masterdns|soar) version=2;; esac
sed -e "s|__FAMILY__|$family|" -e "s|__CORE_VERSION__|$version|" "$root/native/avadns/jni/android.c.tmpl" > "$tmp/android.c"
mkdir -p "$(dirname "$output")"
(cd "$module" && CC="$cc" CGO_ENABLED=1 GOOS=android GOARCH="$garch" go build -mod=readonly -buildmode=c-shared -trimpath -ldflags '-s -w -extldflags=-Wl,-z,max-page-size=16384' -o "$output" "./$(basename "$tmp")")
"$tool/bin/llvm-strings" "$output" | grep -F "avadns/$family/$version"
"$tool/bin/llvm-readelf" -h -d -l "$output" | grep -E 'Machine:|NEEDED|SONAME|LOAD'
shasum -a 256 "$output"
