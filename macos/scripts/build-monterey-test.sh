#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
core="${1:?Usage: scripts/build-monterey-test.sh xray-intel Xray-License awproxy-intel Awproxy-Notices}"
license="${2:?Missing Xray license}"
helper="${3:?Missing Intel AmneziaWG helper}"
notices="${4:?Missing AmneziaWG notices}"
for binary in "$core" "$helper"; do
  test -x "$binary"
  xcrun lipo "$binary" -verify_arch x86_64
  test "$(xcrun vtool -arch x86_64 -show-build "$binary" | awk '$1=="minos"{print $2}')" = "12.0"
done
test -f "$license"
test -f "$notices/SOURCE.txt"
version="$(arch -x86_64 "$core" version | sed -n '1s/^Xray \([^ ]*\).*/\1/p')"
case "$version" in 26.7.28|26.11.9) ;; *) echo "Unexpected engine version" >&2; exit 1 ;; esac
build="$root/build/monterey"
stage="$(mktemp -d "$root/build.monterey-staging.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
app="$stage/AvaClient Monterey Test.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$build" "$stage/disk"
xcrun swiftc -swift-version 5 -parse-as-library -target x86_64-apple-macos12.0 -DAVA_MONTEREY -O "$root"/Sources/*.swift -o "$app/Contents/MacOS/AvaClient"
install -m 755 "$core" "$app/Contents/MacOS/xray"
install -m 755 "$helper" "$app/Contents/MacOS/ava-awproxy"
install -m 644 "$license" "$app/Contents/Resources/Xray-LICENSE.txt"
ditto "$root/Resources" "$app/Contents/Resources"
ditto "$notices" "$app/Contents/Resources/AmneziaWG-Notices"
cat > "$app/Contents/Resources/Xray-SOURCE.txt" <<TXT
AvaClient Monterey test preview includes Xray-core $version (MPL-2.0).
https://github.com/XTLS/Xray-core/tree/v$version
This release is for testing only, not for regular use or public distribution.
TXT
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>AvaClient Monterey Test</string>
<key>CFBundleDisplayName</key><string>AvaClient Monterey Test</string>
<key>CFBundleIdentifier</key><string>ir.hostava.avaclient.mac.monterey-test</string>
<key>CFBundleExecutable</key><string>AvaClient</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.6.1</string>
<key>CFBundleVersion</key><string>61</string>
<key>LSMinimumSystemVersion</key><string>12.0</string>
<key>LSApplicationCategoryType</key><string>public.app-category.utilities</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
for name in xray ava-awproxy; do codesign --force --sign - "$app/Contents/MacOS/$name"; done
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
ditto "$app" "$stage/disk/AvaClient Monterey Test.app"
ln -s /Applications "$stage/disk/Applications"
name="AvaClient-0.6.1-Monterey-Intel-Test.dmg"
hdiutil create -quiet -volname 'AvaClient Monterey Test' -format UDZO -srcfolder "$stage/disk" "$stage/$name"
ditto "$app" "$build/AvaClient Monterey Test.app"
mv "$stage/$name" "$build/"
shasum -a256 "$build/$name"
