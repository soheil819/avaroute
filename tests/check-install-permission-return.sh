#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${KOTLINC:=kotlinc}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
"$KOTLINC" -include-runtime -d "$tmp/permission.jar" android/app/src/main/java/com/avatun/mobile/AvaInstallPermissionReturn.kt tests/AvaInstallPermissionReturnTest.kt
java -jar "$tmp/permission.jar"
