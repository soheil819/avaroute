#!/bin/bash
# Build the native Finder/Dock asset from the same shipped Android mark.
set -euo pipefail
source_png="${1:?Supply the original transparent AvaClient PNG}"
output_icns="${2:?Supply the .icns destination}"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/ava-icon.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
iconset="$tmp/AvaClient.iconset"
mkdir "$iconset"
render(){
  local px="$1" out="$2"
  /usr/bin/sips -z "$px" "$px" "$source_png" --out "$iconset/$out.png" >/dev/null
}
render 16 icon_16x16
render 32 icon_16x16@2x
render 32 icon_32x32
render 64 icon_32x32@2x
render 128 icon_128x128
render 256 icon_128x128@2x
render 256 icon_256x256
render 512 icon_256x256@2x
render 512 icon_512x512
render 1024 icon_512x512@2x
/usr/bin/iconutil -c icns "$iconset" -o "$output_icns"
