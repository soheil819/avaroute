#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
go_bin="${1:?Usage: scripts/build-ikeproxy.sh /absolute/path/to/go output-directory}"
out="${2:?Missing output directory}"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
export CGO_ENABLED=0 GOTOOLCHAIN=local
cd "$root/native/ikeproxy"
"$go_bin" test -mod=readonly ./...
for arch in arm64 amd64; do
  GOOS=darwin GOARCH=$arch "$go_bin" build -trimpath -mod=readonly -o "$out/ava-ikeproxy-$arch" .
done
xcrun lipo -create "$out/ava-ikeproxy-arm64" "$out/ava-ikeproxy-amd64" -output "$out/ava-ikeproxy"
xcrun lipo "$out/ava-ikeproxy" -verify_arch arm64 x86_64
mkdir -p "$out/ike-notices"
"$go_bin" version -m "$out/ava-ikeproxy-arm64" > "$out/ike-notices/build.txt"
while read -r module; do
  dir="$("$go_bin" list -m -f '{{.Dir}}' "$module")"
  target="$out/ike-notices/${module//\//_}"
  mkdir -p "$target"
  for file in LICENSE LICENSE.md LICENSE.txt NOTICE NOTICE.txt PATENTS; do
    if [ -f "$dir/$file" ]; then cp "$dir/$file" "$target/"; fi
  done
done < <(awk '$1=="dep" {print $2}' "$out/ike-notices/build.txt")
cat > "$out/ike-notices/SOURCE.txt" <<'NOTICE'
Uses go-ipsec revision 96f638aa680f4e69cc5d4f55256abccff18665b1 (MIT) for userspace IKEv2/ESP.
https://github.com/n0madic/go-ipsec/tree/96f638aa680f4e69cc5d4f55256abccff18665b1
AvaClient uses certificate-authenticated EAP-MSCHAPv2 with an explicit gateway identity.
NOTICE
tar -czf "$out/ike-notices/ava-ikeproxy-source.tar.gz" go.mod go.sum main.go main_test.go
