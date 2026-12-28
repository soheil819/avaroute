#!/bin/bash
# Build just AvaSing without rebuilding unrelated native engines. The optional
# Cronet build remains explicit; never download or install toolchains here.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
: "${ANDROID_NDK_HOME:?Point to a verified Android NDK}"
abi=${1:?usage: build-avasing.sh ABI OUTPUT_SO}
output=${2:?usage: build-avasing.sh ABI OUTPUT_SO}
case "$output" in /*) ;; *) output="$PWD/$output";; esac
host_os=$(uname -s | tr '[:upper:]' '[:lower:]')
tool="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/$host_os-x86_64"
case "$abi" in
 arm64-v8a) triple=aarch64-linux-android; garch=arm64;;
 armeabi-v7a) triple=armv7a-linux-androideabi; garch=arm; export GOARM=7;;
 x86_64) triple=x86_64-linux-android; garch=amd64;;
 x86) triple=i686-linux-android; garch=386;;
 *) echo "Unsupported ABI: $abi" >&2; exit 2;;
esac
cc="$tool/bin/${triple}24-clang"
[[ -x "$cc" ]] || { echo "Missing NDK compiler: $cc" >&2; exit 1; }
export GOTOOLCHAIN="${GOTOOLCHAIN:-go1.27.4}" GOMAXPROCS="${GOMAXPROCS:-2}"
go version | grep -q 'go1.27.4 '
tags=with_quic,with_utls
if [[ ${AVA_NAIVE:-0} == 1 ]]; then
 tags+=,with_naive_outbound
 # Latest Cronet archive requires GOTPCREL32, which NDK r27.1's LLD
 # cannot link. Prefer a verified modern NDK; a separately verified LLD
 # is supported to retain the application's pinned Android sysroot.
 if [[ -n ${AVA_LLD:-} ]]; then
  [[ -x "$AVA_LLD" ]] || { echo "AVA_LLD is not executable" >&2; exit 1; }
  case "$AVA_LLD" in /*) ;; *) echo "AVA_LLD must be an absolute path" >&2; exit 1;; esac
  # cgo passes CGO_LDFLAGS to its link steps as well as the final Android link.
  export CGO_LDFLAGS="${CGO_LDFLAGS:-} --ld-path=$AVA_LLD"
 else
  rev=$(sed -n 's/^Pkg.Revision[[:space:]]*=[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$ANDROID_NDK_HOME/source.properties")
  [[ ${rev:-0} -ge 29 ]] || { echo 'Cronet requires NDK r29+ or a separately verified AVA_LLD.' >&2; exit 1; }
 fi
fi
mkdir -p "$(dirname "$output")"
(cd "$root/native/avasing" && CC="$cc" CGO_ENABLED=1 GOOS=android GOARCH="$garch" go build -tags "$tags" -buildmode=c-shared -trimpath -ldflags '-s -w -extldflags=-Wl,-z,max-page-size=16384' -o "$output" ./cmd/android)
if [[ ${AVA_NAIVE:-0} == 1 ]]; then
 "$tool/bin/llvm-strings" "$output" | grep -E '^avasing/.+-naive$'
fi
"$tool/bin/llvm-readelf" -h -d -l "$output" | grep -E 'Machine:|NEEDED|SONAME|LOAD'
shasum -a 256 "$output"
