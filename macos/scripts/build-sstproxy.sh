#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
go_bin="${1:?Usage: scripts/build-sstproxy.sh /absolute/path/to/go output-directory}"
out="${2:?Missing output directory}"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
scratch="$(mktemp -d "$out/source-build.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT
export GOTOOLCHAIN=local CGO_ENABLED=0
cd "$root/native/sstproxy"
mod=github.com/xen0bit/veepin
dir="$("$go_bin" mod download -json "$mod@v1.0.0" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["Sum"]=="h1:ChTxqXF52gRkn0979P4yghKD0zdyvDoDm8KrBo2dxBI="; print(d["Dir"])')"
ditto "$dir" "$scratch/veepin"
chmod -R u+w "$scratch/veepin"
patch -d "$scratch/veepin" -p1 < "$root/native/sstproxy/userspace.patch"
mkdir "$scratch/sstproxy"
cp "$root/native/sstproxy/"*.go "$root/native/sstproxy/go."* "$root/native/sstproxy/userspace.patch" "$scratch/sstproxy/"
cp "$root/scripts/build-sstproxy.sh" "$scratch/sstproxy/"
cd "$scratch/sstproxy"
"$go_bin" mod edit -replace "$mod=../veepin"
for arch in arm64 amd64; do
  GOOS=darwin GOARCH=$arch "$go_bin" build -trimpath -mod=readonly -o "$out/ava-sstproxy-$arch" .
done
xcrun lipo -create "$out/ava-sstproxy-arm64" "$out/ava-sstproxy-amd64" -output "$out/ava-sstproxy"
xcrun lipo "$out/ava-sstproxy" -verify_arch arm64 x86_64
mkdir -p "$out/sstp-notices"
"$go_bin" version -m "$out/ava-sstproxy-arm64" > "$out/sstp-notices/build.txt"
while read -r module; do
  dir="$("$go_bin" list -m -f '{{.Dir}}' "$module")"
  target="$out/sstp-notices/${module//\//_}"
  mkdir -p "$target"
  for file in LICENSE LICENSE.md LICENSE.txt NOTICE NOTICE.txt PATENTS; do
    if [ -f "$dir/$file" ]; then cp "$dir/$file" "$target/"; fi
  done
done < <(awk '$1=="dep" {print $2}' "$out/sstp-notices/build.txt")
cat > "$out/sstp-notices/SOURCE.txt" <<'NOTICE'
SSTP and PPP engine: veepin v1.0.0, MIT, commit 9a7c1624b3e0e753f0247827c7f60f9bac311be9.
https://github.com/xen0bit/veepin/tree/v1.0.0
Uses the platform trust store with certificate and hostname verification, TLS 1.2+, and a userspace IPv4 packet device. The fixture optionally specifies a test trust root; the app never sends such a field.
The patched and helper sources and Go dependency metadata accompany the binary.
NOTICE
tar -czf "$out/sstp-notices/ava-sstproxy-source.tar.gz" -C "$scratch" sstproxy veepin
