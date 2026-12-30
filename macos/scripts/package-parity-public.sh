#!/bin/bash
# Package a source-matched, previously verified preview with current JDK
# runtimes and exact corresponding-source notices. Does not change local apps.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
baseline="${1:?verified local 0.14.1 app}"
l2tp="${2:?verified L2TP stage with current matching Temurin runtimes}"
notices="${3:?dependency notices directory}"
cronet="${4:?exact Cronet Chromium notice zip}"
out="${5:?fresh public output directory}"
test ! -e "$out"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
codesign --verify --deep --strict "$baseline"
test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$baseline/Contents/Info.plist")" = "0.14.1"
app="$out/AvaRoute.app"
ditto "$baseline" "$app"
# Modify the newly copied bundle only.
rm -rf "$app/Contents/Resources/l2tp-runtime" "$app/Contents/Resources/L2TP-Notices"
ditto "$l2tp/l2tp-runtime" "$app/Contents/Resources/l2tp-runtime"
ditto "$l2tp/l2tp-notices" "$app/Contents/Resources/L2TP-Notices"
install -m755 "$l2tp/ava-l2tpproxy" "$app/Contents/MacOS/ava-l2tpproxy"
while IFS= read -r -d '' f; do
 if file -b "$f" | grep -q '^Mach-O'; then
   codesign --force --sign - "$f"
   codesign --verify --strict "$f"
 fi
done < <(find "$app/Contents/Resources/l2tp-runtime" -type f -print0)
codesign --force --sign - "$app/Contents/MacOS/ava-l2tpproxy"
mkdir -p "$app/Contents/Resources/Parity-Notices"
ditto "$notices" "$app/Contents/Resources/Parity-Notices/Dependency-Notices"
cp "$cronet" "$app/Contents/Resources/Parity-Notices/Cronet-Chromium-Notices.zip"
cp "$root/THIRD-PARTY-0.14.1.md" "$app/Contents/Resources/Parity-Notices/README.md"
cp "$root/../LICENSE" "$app/Contents/Resources/Parity-Notices/AvaRoute-LICENSE.txt"
cat > "$app/Contents/Resources/Parity-Notices/README.txt" <<'NOTICE'
Separate macOS public preview. Source, build and license notices:
https://github.com/soheil819/avaroute/tree/macos-v0.14.1/macos
Corresponding sources and exact dependency archives are freely available from
the macos-v0.14.1 release. See README.md and the supplied dependency notices.
This is a local/application proxy, not a device-wide VPN.
NOTICE
cat > "$app/Contents/Resources/L2TP-Notices/KOTLIN.txt" <<'NOTICE'
The separate JVM worker embeds kotlin-stdlib 2.1.20 under Apache-2.0.
https://github.com/JetBrains/kotlin/tree/v2.1.20
Both linked java.base runtimes use Eclipse Temurin 17.0.21.1+2 under GPLv2
with Classpath Exception; complete source archive is included in release assets.
L2TP/IPsec remains experimental. No certification of remote gateways is implied.
NOTICE
plist="$app/Contents/Info.plist"
pb=/usr/libexec/PlistBuddy
"$pb" -c 'Set :CFBundleName AvaRoute' "$plist"
"$pb" -c 'Set :CFBundleDisplayName AvaRoute' "$plist"
# Retain isolated parity bundle identifier and Keychain service of tested preview.
plutil -lint "$plist"
for f in "$app"/Contents/MacOS/*; do xcrun lipo "$f" -verify_arch arm64 x86_64; done
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
mkdir "$out/disk"
ditto "$app" "$out/disk/AvaRoute.app"
ln -s /Applications "$out/disk/Applications"
hdiutil create -volname 'AvaRoute 0.14.1 Preview' -format UDZO -srcfolder "$out/disk" "$out/AvaRoute-0.14.1-macOS-universal-preview.dmg"
hdiutil verify "$out/AvaRoute-0.14.1-macOS-universal-preview.dmg"
rm -rf "$out/disk"
