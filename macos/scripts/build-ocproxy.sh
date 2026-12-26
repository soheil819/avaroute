#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
go_bin="${1:?Usage: scripts/build-ocproxy.sh /absolute/path/to/go output-directory}"
out="${2:?Missing output directory}"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
mkdir -p "$out/openconnect-notices"
export GOTOOLCHAIN=local CGO_ENABLED=0
cd "$root/native/ocproxy"
mod=github.com/sagernet/sing-openconnect
dir="$("$go_bin" mod download -json "$mod@v0.1.0" | python3 -c 'import json,sys; print(json.load(sys.stdin)["Dir"])')"
scratch="$(mktemp -d "$out/source-build.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT
ditto "$dir" "$scratch/sing-openconnect"
chmod -R u+w "$scratch/sing-openconnect"
patch -d "$scratch/sing-openconnect" -p1 < "$root/native/ocproxy/no-hostscan.patch"
patch -d "$scratch/sing-openconnect" -p1 < "$root/native/ocproxy/cstp-only-mtu.patch"
mkdir "$scratch/ocproxy"
cp "$root/native/ocproxy/"*.go "$root/native/ocproxy/"go.mod "$root/native/ocproxy/"go.sum "$root/native/ocproxy/"no-hostscan.patch "$root/native/ocproxy/cstp-only-mtu.patch" "$scratch/ocproxy/"
cd "$scratch/ocproxy"
"$go_bin" mod edit -replace "$mod=../sing-openconnect"
for arch in arm64 amd64; do
  GOOS=darwin GOARCH=$arch "$go_bin" build -trimpath -mod=readonly -o "$out/ava-ocproxy-$arch" .
done
xcrun lipo -create "$out/ava-ocproxy-arm64" "$out/ava-ocproxy-amd64" -output "$out/ava-ocproxy"
xcrun lipo "$out/ava-ocproxy" -verify_arch arm64 x86_64
cp "$scratch/sing-openconnect/LICENSE" "$out/openconnect-notices/Sing-OpenConnect-LICENSE"
cp "$root/scripts/build-ocproxy.sh" "$scratch/ocproxy/"
tar -czf "$out/openconnect-notices/ava-ocproxy-source.tar.gz" -C "$scratch" ocproxy sing-openconnect
"$go_bin" version -m "$out/ava-ocproxy-arm64" > "$out/openconnect-notices/build.txt"
while read -r module; do
  dir="$("$go_bin" list -m -f '{{.Dir}}' "$module")"
  target="$out/openconnect-notices/${module//\//_}"
  mkdir -p "$target"
  for file in LICENSE LICENSE.md LICENSE.txt NOTICE NOTICE.txt PATENTS; do
    if [ -f "$dir/$file" ]; then cp "$dir/$file" "$target/"; fi
  done
done < <(awk '$1=="dep" {print $2}' "$out/openconnect-notices/build.txt")
cat > "$out/openconnect-notices/SOURCE.txt" <<'NOTICE'
The separate ava-ocproxy process is offered under GPLv3-or-later.
System-facing TLS and CSTP implementation: sing-openconnect v0.1.0.
https://github.com/SagerNet/sing-openconnect/releases/tag/v0.1.0
Patched source, helper source, exact Go dependencies and build recipe accompany the binary.
Local patches disable hostscan without a wrapper and ignore DTLS MTU headers in TCP-only mode.
NOTICE
