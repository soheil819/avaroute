#!/bin/bash
# Compile the production profile/routing adapter against org.json (no Android or live credentials).
set -euo pipefail
cd "$(dirname "$0")/.."
gradle=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
jar() { find "$gradle" -name "$1" -print -quit; }
stdlib=$(jar kotlin-stdlib-2.1.20.jar)
json=$(jar json-20230227.jar)
compiler="$(jar kotlin-compiler-embeddable-2.1.20.jar):$stdlib:$(jar kotlin-script-runtime-2.1.20.jar):$(jar trove4j-1.0.20200330.jar):$(jar annotations-13.0.jar):$(jar kotlinx-coroutines-core-jvm-1.8.0.jar)"
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
cat > "$d/TestStunnel.kt" <<'KOTLIN'
package com.avatun.mobile
import org.json.JSONArray
import org.json.JSONObject
fun main() {
    val host = "server.example.test"
    val legacy = "stunnel+tls://$host:443?sni=$host&target=127.0.0.1%3A48469#Fixture"
    check(StunnelProfile.canonical(legacy) == null)
    val canonical = checkNotNull(StunnelProfile.canonical(legacy, true))
    check(canonical == "stunnel+tls://$host:443?sni=$host&inner=socks5#Fixture")
    check(StunnelProfile.canonical(canonical) == canonical)
    val outbound = checkNotNull(StunnelProfile.outbound(canonical))
    val server = outbound.getJSONObject("settings").getJSONArray("servers").getJSONObject(0)
    check(server.getString("address") == host && server.getInt("port") == 443)
    check(!outbound.toString().contains("127.0.0.1"))
    val tls = outbound.getJSONObject("streamSettings").getJSONObject("tlsSettings")
    check(tls.getString("serverName") == host && !tls.getBoolean("allowInsecure"))
    for (bad in listOf(
        canonical.replace(host,"localhost"), canonical.replace("inner=socks5","inner=openvpn"),
        canonical.replace("inner=socks5","inner=socks5&insecure=1"), canonical.replace("inner=socks5","inner=socks5&sni=other.example.test"),
        canonical.replace("inner=socks5","inner=socks5&target=203.0.113.1:53"), canonical.replace(":443",":0"),
        canonical.replace("sni=$host","sni=::1"), canonical.replace("sni=$host","sni=127.0.0.1"), canonical.replace("//$host","//fixture@$host"),
        legacy.replace("127.0.0.1%3A48469","127.0.0.1%3A99999")
    )) check(StunnelProfile.canonical(bad,true) == null)
    val prior = JSONObject().put("type","field").put("outboundTag","direct")
    val core = JSONObject().put("routing",JSONObject().put("rules",JSONArray().put(prior)))
    val outbounds = JSONArray().put(outbound.put("tag","proxy"))
    StunnelProfile.applyTcpOnly(core,outbounds,listOf("1.1.1.1","2606:4700:4700::1111"))
    val dns = core.getJSONObject("dns").getJSONArray("servers")
    check(dns.getString(0)=="tcp://1.1.1.1:53" && dns.getString(1)=="tcp://[2606:4700:4700::1111]:53")
    val rules = core.getJSONObject("routing").getJSONArray("rules")
    check(rules.getJSONObject(0).getString("outboundTag")=="proxy")
    check(rules.getJSONObject(1).getInt("port")==53 && rules.getJSONObject(1).getString("outboundTag")=="ava-stunnel-dns")
    check(rules.getJSONObject(2).getString("network")=="udp" && rules.getJSONObject(2).getString("outboundTag")=="ava-stunnel-no-udp")
    check(rules.getJSONObject(3).getString("outboundTag")=="direct")
    check(outbounds.getJSONObject(2).getString("protocol")=="blackhole")
    println("Stunnel profile, TLS, remote DNS and fail-closed UDP checks passed")
}
KOTLIN
"${JAVA_HOME:?}/bin/java" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
 -no-stdlib -no-reflect -classpath "$stdlib:$json" -d "$d/test.jar" \
 android/app/src/main/java/com/avatun/mobile/StunnelProfile.kt "$d/TestStunnel.kt"
"${JAVA_HOME:?}/bin/java" -cp "$d/test.jar:$stdlib:$json" com.avatun.mobile.TestStunnelKt
