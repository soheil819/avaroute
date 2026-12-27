#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
engine="${1:?Usage: build-public-preview.sh verified-engine.app fresh-output-directory}"
out="${2:?Missing output directory}"
test ! -e "$out"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
tmp="$(mktemp -d "$out/.pack.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
app="$tmp/AvaRoute.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
codesign --verify --deep --strict "$engine"
for arch in arm64 x86_64; do
  xcrun swiftc -D AVA_PUBLIC -swift-version 5 -parse-as-library -target "$arch-apple-macos13.0" -O -whole-module-optimization "$root"/Sources/*.swift -o "$tmp/AvaRoute-$arch"
done
xcrun lipo -create "$tmp/AvaRoute-arm64" "$tmp/AvaRoute-x86_64" -output "$app/Contents/MacOS/AvaRoute"
ditto "$root/Resources" "$app/Contents/Resources"
for name in xray ava-awproxy ava-openvpn ava-ocproxy ava-sstproxy ava-ikeproxy ava-mmdssh ava-dnsrelay; do
  xcrun lipo "$engine/Contents/MacOS/$name" -verify_arch arm64 x86_64
  install -m755 "$engine/Contents/MacOS/$name" "$app/Contents/MacOS/$name"
  codesign --force --sign - "$app/Contents/MacOS/$name"
done
for name in Xray-SOURCE.txt Xray-LICENSE.txt OpenVPN-Notices AmneziaWG-Notices SSTP-Notices OpenConnect-Notices IKEv2-Notices MMDSSH-Notices DNSRelay-Notices; do
  ditto "$engine/Contents/Resources/$name" "$app/Contents/Resources/$name"
done
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>AvaRoute</string>
<key>CFBundleDisplayName</key><string>AvaRoute</string>
<key>CFBundleIdentifier</key><string>ir.hostava.avaroute.mac</string>
<key>CFBundleExecutable</key><string>AvaRoute</string>
<key>CFBundleIconFile</key><string>AvaClient.icns</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.13.5</string>
<key>CFBundleVersion</key><string>33</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.utilities</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
test ! -e "$app/Contents/MacOS/ava-l2tpproxy"
test ! -e "$app/Contents/Resources/l2tp-runtime"
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
xcrun lipo "$app/Contents/MacOS/AvaRoute" -verify_arch arm64 x86_64
mkdir "$tmp/disk"
ditto "$app" "$tmp/disk/AvaRoute.app"
ln -s /Applications "$tmp/disk/Applications"
hdiutil create -volname 'AvaRoute 0.13.5 Preview' -format UDZO -srcfolder "$tmp/disk" "$out/AvaRoute-0.13.5-macOS-universal-preview.dmg"
mv "$app" "$out/"
hdiutil verify "$out/AvaRoute-0.13.5-macOS-universal-preview.dmg"
