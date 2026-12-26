#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
core="${1:?Usage: scripts/build-local.sh XrayUniversalBinary XrayLicense AmneziaHelper AmneziaNotices OpenVPNUniversal OpenVPNNotices OpenConnectHelper OpenConnectNotices SSTPHelper SSTPNotices IKEv2Helper IKEv2Notices}"
license="${2:?Missing upstream Xray LICENSE}"
helper="${3:?Missing universal AmneziaWG bridge}"
notices="${4:?Missing AmneziaWG notices}"
openvpn="${5:?Missing universal OpenVPN}"
openvpn_notices="${6:?Missing OpenVPN notices}"
openconnect="${7:?Missing universal OpenConnect proxy helper}"
openconnect_notices="${8:?Missing OpenConnect notices}"
sstp="${9:?Missing universal SSTP proxy helper}"
sstp_notices="${10:?Missing SSTP notices}"
ike="${11:?Missing universal IKEv2 proxy helper}"
ike_notices="${12:?Missing IKEv2 notices}"
test -f "$ike_notices/ava-ikeproxy-source.tar.gz"
xcrun lipo "$ike" -verify_arch arm64 x86_64
test -f "$sstp_notices/ava-sstproxy-source.tar.gz"
xcrun lipo "$sstp" -verify_arch arm64 x86_64
test -f "$openconnect_notices/ava-ocproxy-source.tar.gz"
xcrun lipo "$openconnect" -verify_arch arm64 x86_64
test -f "$openvpn_notices/openvpn-2.7.10.tar.gz"
xcrun lipo "$openvpn" -verify_arch arm64 x86_64
test -x "$helper"
test -f "$notices/SOURCE.txt"
xcrun lipo "$helper" -verify_arch arm64 x86_64
test -x "$core"
test -f "$license"
xcrun lipo "$core" -verify_arch arm64 x86_64
build="$root/build"
stage="$(mktemp -d "$build.staging.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
app="$stage/AvaClient.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$build"
for arch in arm64 x86_64; do
  xcrun swiftc -swift-version 5 -parse-as-library -target "$arch-apple-macos13.0" -O -whole-module-optimization "$root"/Sources/*.swift -o "$stage/AvaClient-$arch"
done
xcrun lipo -create "$stage/AvaClient-arm64" "$stage/AvaClient-x86_64" -output "$app/Contents/MacOS/AvaClient"
install -m 755 "$core" "$app/Contents/MacOS/xray"
install -m 755 "$helper" "$app/Contents/MacOS/ava-awproxy"
ditto "$notices" "$app/Contents/Resources/AmneziaWG-Notices"
install -m 755 "$openvpn" "$app/Contents/MacOS/ava-openvpn"
ditto "$openvpn_notices" "$app/Contents/Resources/OpenVPN-Notices"
install -m 755 "$openconnect" "$app/Contents/MacOS/ava-ocproxy"
ditto "$openconnect_notices" "$app/Contents/Resources/OpenConnect-Notices"
install -m 755 "$sstp" "$app/Contents/MacOS/ava-sstproxy"
ditto "$sstp_notices" "$app/Contents/Resources/SSTP-Notices"
install -m 755 "$ike" "$app/Contents/MacOS/ava-ikeproxy"
ditto "$ike_notices" "$app/Contents/Resources/IKEv2-Notices"
install -m 644 "$license" "$app/Contents/Resources/Xray-LICENSE.txt"
if [ -d "$root/Resources" ]; then ditto "$root/Resources" "$app/Contents/Resources"; fi
cat > "$app/Contents/Resources/Xray-SOURCE.txt" <<'NOTICE'
This build includes unmodified upstream Xray-core 26.11.9 arm64 and amd64 executables bundled as a Mach-O universal binary. Xray-core is licensed under MPL-2.0; see Xray-LICENSE.txt. Corresponding source and release:
https://github.com/XTLS/Xray-core/tree/v26.11.9
https://github.com/XTLS/Xray-core/releases/tag/v26.11.9
NOTICE
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>AvaClient</string>
<key>CFBundleDisplayName</key><string>AvaClient</string>
<key>CFBundleIdentifier</key><string>ir.hostava.avaclient.mac.preview</string>
<key>CFBundleExecutable</key><string>AvaClient</string>
<key>CFBundleIconFile</key><string>AvaClient.icns</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.12.15</string>
<key>CFBundleVersion</key><string>27</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.utilities</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app/Contents/MacOS/xray"
codesign --force --sign - "$app/Contents/MacOS/ava-awproxy"
codesign --force --sign - "$app/Contents/MacOS/ava-openvpn"
codesign --force --sign - "$app/Contents/MacOS/ava-ocproxy"
codesign --force --sign - "$app/Contents/MacOS/ava-sstproxy"
codesign --force --sign - "$app/Contents/MacOS/ava-ikeproxy"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
mkdir -p "$stage/disk"
ditto "$app" "$stage/disk/AvaClient.app"
ln -s /Applications "$stage/disk/Applications"
hdiutil create -volname 'AvaClient Preview 0.12.15' -format UDZO -srcfolder "$stage/disk" "$stage/AvaClient-0.12.15-macOS-universal-preview.dmg"
if [ -e "$build/AvaClient.app" ]; then
  mv "$build/AvaClient.app" "$build/AvaClient.previous.$(date +%s).app"
fi
mv "$app" "$build/AvaClient.app"
mv "$stage/AvaClient-0.12.15-macOS-universal-preview.dmg" "$build/"
xcrun lipo -archs "$build/AvaClient.app/Contents/MacOS/AvaClient"
xcrun lipo -archs "$build/AvaClient.app/Contents/MacOS/xray"
xcrun lipo -archs "$build/AvaClient.app/Contents/MacOS/ava-awproxy"
xcrun lipo -archs "$build/AvaClient.app/Contents/MacOS/ava-openvpn"
xcrun lipo -archs "$build/AvaClient.app/Contents/MacOS/ava-ocproxy"
xcrun lipo -archs "$build/AvaClient.app/Contents/MacOS/ava-sstproxy"
shasum -a 256 "$build/AvaClient-0.12.15-macOS-universal-preview.dmg"
