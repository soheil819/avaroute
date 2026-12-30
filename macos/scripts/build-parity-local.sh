#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
baseline="${1:?verified stage app required}"
engines="${2:?engine binary directory required}"
out="${3:?new output directory required}"
test ! -e "$out"
mkdir -p "$out"
mkdir "$out/source-snapshot"
ditto "$root/Sources" "$out/source-snapshot"
app="$out/AvaRoute Parity.app"
codesign --verify --deep --strict "$baseline"
ditto "$baseline" "$app"
for arch in arm64 x86_64; do
  xcrun swiftc -D AVA_STAGE -D AVA_PARITY -swift-version 5 -parse-as-library -target "$arch-apple-macos13.0" -Onone -whole-module-optimization "$out"/source-snapshot/*.swift -o "$out/AvaRoute-$arch"
done
xcrun lipo -create "$out/AvaRoute-arm64" "$out/AvaRoute-x86_64" -output "$app/Contents/MacOS/AvaRoute"
rm "$out/AvaRoute-arm64" "$out/AvaRoute-x86_64"
for name in sing dnstun cottendns masterdns soar slipstream hysteria; do
 if [[ "$name" == sing ]]; then
   xcrun lipo -create "$engines/ava-sing-naive-13-arm64" "$engines/ava-sing-naive-13-x86_64" -output "$app/Contents/MacOS/ava-sing"
   chmod 755 "$app/Contents/MacOS/ava-sing"
   codesign --force --sign - "$app/Contents/MacOS/ava-sing"
   xcrun lipo "$app/Contents/MacOS/ava-sing" -verify_arch arm64 x86_64
   continue
 fi
 xcrun lipo -create "$engines/ava-$name-arm64" "$engines/ava-$name-x86_64" -output "$app/Contents/MacOS/ava-$name"
 chmod 755 "$app/Contents/MacOS/ava-$name"
 codesign --force --sign - "$app/Contents/MacOS/ava-$name"
 xcrun lipo "$app/Contents/MacOS/ava-$name" -verify_arch arm64 x86_64
done
if [[ -x "$engines/slipstream-client-arm64" && -x "$engines/slipstream-client-x86_64" ]]; then
  xcrun lipo -create "$engines/slipstream-client-arm64" "$engines/slipstream-client-x86_64" -output "$app/Contents/MacOS/slipstream-client"
  chmod 755 "$app/Contents/MacOS/slipstream-client"
  codesign --force --sign - "$app/Contents/MacOS/slipstream-client"
else
  echo "Missing Intel SlipStream; desktop package cannot claim full Universal support." >&2
  exit 1
fi
plist="$app/Contents/Info.plist"
pb=/usr/libexec/PlistBuddy
"$pb" -c 'Set :CFBundleName AvaRoute Parity' "$plist"
"$pb" -c 'Set :CFBundleDisplayName AvaRoute Parity' "$plist"
"$pb" -c 'Set :CFBundleIdentifier ir.hostava.avaroute.mac.parity' "$plist"
"$pb" -c 'Set :CFBundleShortVersionString 0.14.1' "$plist"
"$pb" -c 'Set :CFBundleVersion 35' "$plist"
mkdir -p "$app/Contents/Resources/Parity-Notices"
cp "$root/../native/avahysteria/LICENSE.md" "$app/Contents/Resources/Parity-Notices/Hysteria-LICENSE.md"
cp "$root/../native/avasing/LICENSE" "$app/Contents/Resources/Parity-Notices/AvaSing-LICENSE"
cp "$root/../native/avadns/dnstun/UPSTREAM-COPYING" "$app/Contents/Resources/Parity-Notices/DNSTT-UPSTREAM-COPYING"
cp "$root/../native/avadns/cottendns/LICENSE" "$app/Contents/Resources/Parity-Notices/CottenDNS-LICENSE"
cp "$root/../native/avadns/cottendns/THIRD_PARTY_NOTICES.md" "$app/Contents/Resources/Parity-Notices/CottenDNS-THIRD-PARTY.md"
ditto "$root/../native/avadns/soar/licenses" "$app/Contents/Resources/Parity-Notices/Soar"
cat > "$app/Contents/Resources/Parity-Notices/README.txt" <<'NOTICE'
Local development preview only. Not for external redistribution until full
corresponding source and license notices for each independent engine are packaged.
Build sources: native/avasing and native/avadns in the development checkout.
NOTICE
plutil -lint "$plist"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
xcrun lipo "$app/Contents/MacOS/AvaRoute" -verify_arch arm64 x86_64
