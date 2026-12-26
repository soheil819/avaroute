#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
go_bin="${1:?Usage: scripts/build-mmdssh.sh /absolute/path/to/go output-directory}"
out="${2:?Missing output directory}"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
mkdir -p "$out/mmdssh-notices"
export GOROOT="$(dirname "$(dirname "$go_bin")")" GOTOOLCHAIN=local CGO_ENABLED=0 GOPROXY=off GOSUMDB=off
cd "$root/native/mmdssh"
for arch in arm64 amd64; do
    GOOS=darwin GOARCH=$arch "$go_bin" build -trimpath -mod=readonly -o "$out/ava-mmdssh-$arch" ./cmd/mac
done
xcrun lipo -create "$out/ava-mmdssh-arm64" "$out/ava-mmdssh-amd64" -output "$out/ava-mmdssh"
xcrun lipo "$out/ava-mmdssh" -verify_arch arm64 x86_64
"$go_bin" version -m "$out/ava-mmdssh-arm64" > "$out/mmdssh-notices/build.txt"
while read -r module; do
    dir="$("$go_bin" list -m -f '{{.Dir}}' "$module")"
    target="$out/mmdssh-notices/${module//\//_}"
    mkdir -p "$target"
    for file in LICENSE LICENSE.md LICENSE.txt NOTICE NOTICE.txt PATENTS; do
        if [ -f "$dir/$file" ]; then cp -f "$dir/$file" "$target/"; fi
    done
    test -n "$(ls -A "$target")"
done < <(awk '$1=="dep" {print $2}' "$out/mmdssh-notices/build.txt")
mkdir -p "$out/mmdssh-notices/go-runtime"
cp -f "$GOROOT/LICENSE" "$GOROOT/PATENTS" "$out/mmdssh-notices/go-runtime/"
cat > "$out/mmdssh-notices/SOURCE.txt" <<'NOTICE'
The MMD SSH transport is derived from AvaRoute Android's native/mmdssh at
d005037, with the macOS supervisor separately supplied under cmd/mac.
See build.txt for exact pinned dependency versions. The upstream SSH
library is golang.org/x/crypto/ssh, not OpenSSH or an SSH bypass.
NOTICE
tar -czf "$out/mmdssh-notices/ava-mmdssh-source.tar.gz" -C "$root/native" mmdssh
