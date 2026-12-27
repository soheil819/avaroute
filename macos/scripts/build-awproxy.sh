#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
go_bin="${1:?Usage: scripts/build-awproxy.sh /absolute/path/to/go output-directory}"
out="${2:?Missing output directory}"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
mkdir -p "$out/awproxy-notices"
export GOTOOLCHAIN=local CGO_ENABLED=0
cd "$root/native/awproxy"
for arch in arm64 amd64; do
    GOOS=darwin GOARCH=$arch "$go_bin" build -trimpath -mod=readonly -o "$out/ava-awproxy-$arch" .
done
xcrun lipo -create "$out/ava-awproxy-arm64" "$out/ava-awproxy-amd64" -output "$out/ava-awproxy"
xcrun lipo "$out/ava-awproxy" -verify_arch arm64 x86_64
"$go_bin" version -m "$out/ava-awproxy-arm64" > "$out/awproxy-notices/build.txt"
while read -r module; do
    dir="$("$go_bin" list -m -f '{{.Dir}}' "$module")"
    target="$out/awproxy-notices/${module//\//_}"
    mkdir -p "$target"
    for file in LICENSE LICENSE.md LICENSE.txt NOTICE NOTICE.txt PATENTS; do
        if [ -f "$dir/$file" ]; then cp "$dir/$file" "$target/"; fi
    done
    test -n "$(ls -A "$target")"
done < <(awk '$1=="dep" {print $2}' "$out/awproxy-notices/build.txt")
goroot="$("$go_bin" env GOROOT)"
mkdir -p "$out/awproxy-notices/go-runtime"
cp "$goroot/LICENSE" "$goroot/PATENTS" "$out/awproxy-notices/go-runtime/"
cat > "$out/awproxy-notices/SOURCE.txt" <<'NOTICE'
The AmneziaWG netstack comes from amneziawg-go/v3 v3.1.20260814.
https://github.com/amnezia-vpn/amneziawg-go/tree/v3.1.20260814
See build.txt for exact dependency versions and checksums.
AvaClient's local bridge is separate source under native/awproxy.
NOTICE
