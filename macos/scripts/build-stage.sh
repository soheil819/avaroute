#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
workspace="$(cd "$root/.." && pwd)"
baseline="$workspace/baseline/AvaClient.app"
build="$workspace/build"
outputName="${AVA_STAGE_OUTPUT:-AvaRoute Stage.app}"
case "$outputName" in "AvaRoute Stage.app"|"AvaRoute Stage Next.app") ;; *) echo "Invalid stage output" >&2; exit 1 ;; esac
output="$build/$outputName"
version="${AVA_STAGE_VERSION:-0.13.0}"
buildVersion="${AVA_STAGE_BUILD_VERSION:-28}"
mkdir -p "$build"
stage="$(mktemp -d "$build/.candidate.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
app="$stage/AvaRoute Stage.app"
ditto "$root/Sources" "$stage/source-snapshot"
codesign --verify --deep --strict "$baseline"
ditto "$baseline" "$app"
optimization="${AVA_STAGE_OPT:--O}"
case "$optimization" in -O|-Onone) ;; *) echo "Invalid stage optimization" >&2; exit 1 ;; esac
for arch in arm64 x86_64; do
  xcrun swiftc -D AVA_STAGE -swift-version 5 -parse-as-library -target "$arch-apple-macos13.0" "$optimization" -whole-module-optimization "$stage"/source-snapshot/*.swift -o "$stage/AvaRoute-$arch"
done
xcrun lipo -create "$stage/AvaRoute-arm64" "$stage/AvaRoute-x86_64" -output "$app/Contents/MacOS/AvaRoute"
rm "$app/Contents/MacOS/AvaClient"
ditto "$root/Resources" "$app/Contents/Resources"
if [[ -x "$build/mmdssh/ava-mmdssh" ]]; then
  xcrun lipo "$build/mmdssh/ava-mmdssh" -verify_arch arm64 x86_64
  install -m755 "$build/mmdssh/ava-mmdssh" "$app/Contents/MacOS/ava-mmdssh"
  ditto "$build/mmdssh/mmdssh-notices" "$app/Contents/Resources/MMDSSH-Notices"
  codesign --force --sign - "$app/Contents/MacOS/ava-mmdssh"
else
  echo 'Missing universal MMD SSH stage helper; build it before packaging.' >&2; exit 1
fi
# Local DNS relay, standard library + pinned x/net DNS parser.
dnsrelay="$build/dnsrelay"
test -x "$dnsrelay/ava-dnsrelay"
xcrun lipo "$dnsrelay/ava-dnsrelay" -verify_arch arm64 x86_64
install -m 755 "$dnsrelay/ava-dnsrelay" "$app/Contents/MacOS/ava-dnsrelay"
ditto "$dnsrelay/notices" "$app/Contents/Resources/DNSRelay-Notices"
codesign --force --sign - "$app/Contents/MacOS/ava-dnsrelay"
# L2TP/IPsec is a local-stage experiment only; the bundled JRE is not cleared for public redistribution.
l2tp="$workspace/l2tp-experiment-ready"
test -x "$l2tp/ava-l2tpproxy"
xcrun lipo "$l2tp/ava-l2tpproxy" -verify_arch arm64 x86_64
ditto "$l2tp/l2tp-runtime" "$app/Contents/Resources/l2tp-runtime"
ditto "$l2tp/l2tp-notices" "$app/Contents/Resources/L2TP-Notices"
install -m 755 "$l2tp/ava-l2tpproxy" "$app/Contents/MacOS/ava-l2tpproxy"
while IFS= read -r -d '' f; do
  if file -b "$f" | grep -q '^Mach-O'; then
    codesign --force --sign - "$f"
    codesign --verify --strict "$f"
  fi
done < <(find "$app/Contents/Resources/l2tp-runtime" -type f -print0)
codesign --force --sign - "$app/Contents/MacOS/ava-l2tpproxy"
plist="$app/Contents/Info.plist"
pb=/usr/libexec/PlistBuddy
"$pb" -c 'Set :CFBundleName AvaRoute Stage' "$plist"
"$pb" -c 'Set :CFBundleDisplayName AvaRoute Stage' "$plist"
"$pb" -c 'Set :CFBundleIdentifier ir.hostava.avaroute.mac.stage' "$plist"
"$pb" -c 'Set :CFBundleExecutable AvaRoute' "$plist"
"$pb" -c "Set :CFBundleShortVersionString $version" "$plist"
"$pb" -c "Set :CFBundleVersion $buildVersion" "$plist"
plutil -lint "$plist"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
xcrun lipo -archs "$app/Contents/MacOS/AvaRoute"
if [[ -e "$output" ]]; then mv "$output" "$build/AvaRoute Stage.previous.$(date +%Y%m%d-%H%M%S).app"; fi
mv "$app" "$output"
( cd "$stage/source-snapshot" && shasum -a 256 ./*.swift ) > "$build/$outputName.sources.sha256"
printf 'Staging build: %s\n' "$output"
