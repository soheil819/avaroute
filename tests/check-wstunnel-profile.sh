#!/bin/bash
# Compile the production WSTunnel adapter and AvaSing profile parser without
# Android runtime; credentials/prefixes in these fixtures are synthetic.
set -euo pipefail
cd "$(dirname "$0")/.."
gradle=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
jar() { find "$gradle" -name "$1" -print -quit; }
stdlib=$(jar kotlin-stdlib-2.1.20.jar)
json=$(jar json-20230227.jar)
compiler="$(jar kotlin-compiler-embeddable-2.1.20.jar):$stdlib:$(jar kotlin-script-runtime-2.1.20.jar):$(jar trove4j-1.0.20200330.jar):$(jar annotations-13.0.jar):$(jar kotlinx-coroutines-core-jvm-1.8.0.jar)"
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
cat > "$d/TestWstunnel.kt" <<'KOTLIN'
package com.avatun.mobile
fun main() {
    val host="vpn.example.test"
    val legacy="wss://$host:443?prefix=fixture-prefix&target=127.0.0.1%3A48468#Fixture"
    val canonical=checkNotNull(WstunnelProfile.canonical(legacy))
    check(canonical.contains("inner=socks5") && WstunnelProfile.canonical(canonical)==canonical)
    val profile=checkNotNull(AvaSingProfile.parse(legacy))
    val outbound=profile.forIP("192.0.2.1").getJSONObject(0)
    check(profile.kind=="wstunnel" && profile.host==host && profile.port==443)
    check(outbound.getString("server")=="192.0.2.1" && outbound.getString("authority")==host)
    check(outbound.getInt("bridge_port")==48468 && !outbound.toString().contains("127.0.0.1"))
    check(outbound.getJSONObject("tls").getString("server_name")==host && !outbound.getJSONObject("tls").getBoolean("insecure"))
    for (bad in listOf(
        legacy.replace("wss://","ws://"), "wss://vpn.example.test:443", legacy.replace("fixture-prefix","../escape"),
        legacy.replace("127.0.0.1","127.0.0.2"), legacy.replace("127.0.0.1%3A48468","203.0.113.1%3A443"),
        legacy.replace("48468","65536"), legacy.replace(host,"localhost"), legacy.replace(host,"127.0.0.1"),
        legacy.replace(host,"192.168.1.2"), legacy.replace(host,"[fc00::1]"),
        legacy.replace("#Fixture","&insecure=1#Fixture"), legacy.replace("#Fixture","&prefix=again#Fixture"),
        legacy.replace("#Fixture","&inner=openvpn#Fixture"),legacy.replace("//$host","//fixture@$host"),
        legacy.replace("#Fixture","&sni=bad%0d%0aexample.test#Fixture")
    ))check(WstunnelProfile.canonical(bad)==null && AvaSingProfile.parse(bad)==null)
    println("WSTunnel standalone/canonical parser, remote target isolation and TLS guards passed")
}
KOTLIN
"${JAVA_HOME:?}/bin/java" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
 -no-stdlib -no-reflect -classpath "$stdlib:$json:${ANDROID_HOME:?}/platforms/android-36/android.jar" -d "$d/test.jar" \
 android/app/src/main/java/com/avatun/mobile/{AvaSingProfile,WstunnelProfile}.kt "$d/TestWstunnel.kt"
"${JAVA_HOME:?}/bin/java" -cp "$d/test.jar:$stdlib:$json:${ANDROID_HOME}/platforms/android-36/android.jar" com.avatun.mobile.TestWstunnelKt
