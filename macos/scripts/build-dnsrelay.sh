#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
go_bin="${1:?Go binary path}"
out="${2:?Output directory}"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
export GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off CGO_ENABLED=0
cd "$root/native/dnsrelay"
for arch in arm64 amd64; do GOOS=darwin GOARCH=$arch "$go_bin" build -trimpath -mod=readonly -o "$out/ava-dnsrelay-$arch" .; done
xcrun lipo -create "$out/ava-dnsrelay-arm64" "$out/ava-dnsrelay-amd64" -output "$out/ava-dnsrelay"
xcrun lipo "$out/ava-dnsrelay" -verify_arch arm64 x86_64
mkdir -p "$out/notices/go-runtime" "$out/notices/golang.org_x_net"
cp -f "$(dirname "$(dirname "$go_bin")")"/{LICENSE,PATENTS} "$out/notices/go-runtime/"
module="$("$go_bin" list -m -f '{{.Dir}}' golang.org/x/net)"
cp -f "$module"/{LICENSE,PATENTS} "$out/notices/golang.org_x_net/"
"$go_bin" version -m "$out/ava-dnsrelay-arm64" > "$out/notices/build.txt"
tar -czf "$out/notices/ava-dnsrelay-source.tar.gz" -C "$root/native" dnsrelay
