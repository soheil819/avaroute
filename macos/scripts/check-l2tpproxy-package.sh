#!/bin/bash
# Stage-only package verification. Copies an explicit reference app to a fresh folder.
# No install, launch of UI, user profile writes, or network connection.
set -euo pipefail
baseline="${1:?Usage: check-l2tpproxy-package.sh baseline-app built-helper-dir output-dir}"
build="${2:?Missing stage path}"
out="${3:?Missing output directory}"
test ! -e "$out" || { echo "Use a fresh output directory" >&2; exit 1; }
mkdir -p "$out"
out="$(cd "$out" && pwd)"
app="$out/AvaClient.app"
ditto "$baseline" "$app"
test ! -e "$app/Contents/Resources/l2tp-runtime"
ditto "$build/l2tp-runtime" "$app/Contents/Resources/l2tp-runtime"
ditto "$build/l2tp-notices" "$app/Contents/Resources/L2TP-Notices"
install -m 755 "$build/ava-l2tpproxy" "$app/Contents/MacOS/ava-l2tpproxy"
# Sign copied native binaries from the inside out. Runtime data and JAR go under
# Resources; MacOS contains the helper only, so the app's contents are sealed.
while IFS= read -r -d '' f; do
  if file -b "$f" | grep -q '^Mach-O'; then
    codesign --force --sign - "$f"
    codesign --verify --strict "$f"
  fi
done < <(find "$app/Contents/Resources/l2tp-runtime" -type f -print0)
codesign --force --sign - "$app/Contents/MacOS/ava-l2tpproxy"
codesign --force --sign - "$app"
codesign --verify --deep --strict --verbose=2 "$app"
xcrun lipo "$app/Contents/MacOS/ava-l2tpproxy" -verify_arch arm64 x86_64
python3 - "$app/Contents/MacOS/ava-l2tpproxy" <<'PY'
import json,socket,subprocess,sys
helper=sys.argv[1]
# This malformed credential causes the **worker** to fail before DNS, IKE, or any
# CONNECT listener. Distinguishes finding & launching the packaged JVM from a
# missing-runtime failure.
for arch in ('arm64','x86_64'):
    with socket.socket() as reserve:
        reserve.bind(('127.0.0.1',0))
        port=reserve.getsockname()[1]
    proc=subprocess.Popen(['/usr/bin/arch','-'+arch,helper],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    payload=json.dumps(dict(server='gateway.invalid',username='fixture\ninvalid',password='fixture',psk='fixture',listen=port)).encode()+b'\n'
    proc.stdin.write(payload);proc.stdin.flush()
    try:
        # Keep stdin open until the worker rejection, ensuring this isn't just EOF.
        proc.wait(timeout=15)
        assert proc.returncode != 0
        error=proc.stderr.read().decode().strip()
        assert error == 'authenticated L2TP unavailable', error
        assert proc.stdout.read() == b'', 'unexpected readiness marker on rejected profile'
        with socket.socket() as s:
            s.settimeout(.1)
            assert s.connect_ex(('127.0.0.1',port))!=0
        print('PASS: packaged '+arch+' helper found and launched nested runtime; invalid credentials rejected before listener')
    finally:
        if proc.poll() is None:proc.kill()
        proc.stdin.close();proc.stdout.close();proc.stderr.close()
PY
echo 'PASS: isolated app copy nested runtime signatures and launch; NOT installed, notarized or released.'
