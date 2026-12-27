#!/bin/bash
# Test-only fixture jar: real Go helper + real Kotlin worker with synthetic IKE/ESP peer.
# The production jar is never modified. The test packet harness only uses loopback.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
android="${1:?Usage: test-l2tpproxy-chain.sh android-source-root go-bin staged-runtime-dir}"
go_bin="${2:?Missing go binary}"
build="${3:?Missing stage path}"
cache=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
lookup() { find "$cache/$1" -name "$2" -print -quit; }
v=2.1.20
std=$(lookup "org.jetbrains.kotlin/kotlin-stdlib/$v" "kotlin-stdlib-$v.jar")
compiler="$std"
for n in kotlin-compiler-embeddable kotlin-script-runtime kotlin-daemon-embeddable; do
  compiler="$compiler:$(lookup "org.jetbrains.kotlin/$n/$v" "$n-$v.jar")"
done
compiler="$compiler:$(lookup org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0 kotlinx-coroutines-core-jvm-1.8.0.jar)"
compiler="$compiler:$(lookup org.jetbrains/annotations/13.0 annotations-13.0.jar)"
compiler="$compiler:$(lookup org.jetbrains.intellij.deps/trove4j trove4j-1.0.20200330.jar)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
base="$android/tests/l2tp/core"
# Only augment a private fixture copy to carry its already-authenticated raw packets
# to a second independent userspace netstack. Never alter the vendored protocol core.
python3 - "$base/tunnel/FakeVpnServer.kt" "$tmp/FakeVpnServer.kt" <<'PY'
from pathlib import Path
import sys
s=Path(sys.argv[1]).read_text()
assert s.count('private val lock = Any()')==1
s=s.replace('private val lock = Any()', '''private val lock = Any()
    var testPacketSink: ((ByteArray)->Unit)? = null
    fun injectTestPacket(packet: ByteArray) = synchronized(lock) { current?.sendTestPacket(packet); Unit }
''')
assert s.count('sendPpp(PppProtocol.IPV4, payload)')==1
s=s.replace('sendPpp(PppProtocol.IPV4, payload)', 'testPacketSink?.invoke(payload) ?: sendPpp(PppProtocol.IPV4, payload)')
s=s.replace('        private fun sendPpp(', '        fun sendTestPacket(payload:ByteArray) = sendPpp(PppProtocol.IPV4,payload)\n\n        private fun sendPpp(')
Path(sys.argv[2]).write_text(s)
PY
mkdir "$tmp/classes" "$tmp/fat"
"${JAVA_HOME:?}/bin/java" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -jvm-target 17 -classpath "$std" -d "$tmp/classes" \
  "$root/native/l2tpproxy/kotlin/core" "$root/native/l2tpproxy/kotlin/MacWorker.kt" "$root/native/l2tpproxy/kotlin/MacChainedFixture.kt" \
  "$tmp/FakeVpnServer.kt" "$base/ike/FakeIkeResponder.kt" "$base/ppp/PppTestPeer.kt" "$base/ike/FakeIkeTransport.kt"
(cd "$tmp/fat"; "$JAVA_HOME/bin/jar" xf "$std")
cp -R "$tmp/classes/." "$tmp/fat/"
rm -f "$tmp/fat/META-INF/MANIFEST.MF" "$tmp/fat/META-INF/"*.SF "$tmp/fat/META-INF/"*.RSA "$tmp/fat/META-INF/"*.DSA
"$JAVA_HOME/bin/jar" cfe "$tmp/fixture.jar" ir.hostava.l2tpproxy.MacChainedFixtureKt -C "$tmp/fat" .
export AVA_L2TP_STAGE="$build" AVA_L2TP_FIXTURE="$tmp/fixture.jar"
cd "$root/native/l2tpproxy"
GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off CGO_ENABLED=0 "$go_bin" test -mod=readonly -v -count=1 -timeout 80s -run TestChainedHelper .
