#!/bin/bash
# Compile the production adapter against JVM. An optional private Rebecca /info
# snapshot is parsed without printing credentials, endpoints, or tokens.
set -euo pipefail
cd "$(dirname "$0")/.."
j=${JAVA_HOME:?}/bin
gradle=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
arr=()
for f in kotlin-stdlib-2.1.20.jar kotlin-compiler-embeddable-2.1.20.jar kotlin-daemon-embeddable-2.1.20.jar kotlin-reflect-2.1.20.jar kotlinx-coroutines-core-jvm-1.8.0.jar annotations-13.0.jar trove4j-1.0.20200330.jar; do
  jar=$(find "$gradle" -name "$f" -print -quit); test -n "$jar"; arr+=("$jar")
done
cp="$(IFS=:;echo "${arr[*]}")"
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cat >"$d/Check.kt" <<'KOTLIN'
package com.avatun.mobile
import java.io.File

fun main(args: Array<String>) {
    fun parse(link: String) = SoftEtherSstpProfile.parse(link)
    val raw = "softether://se_fixture:pass%2B+word@vpn.example.test:28450/REBECCA_Hub?sstp=1&sni=vpn.example.test#SoftEther-IR"
    val result = checkNotNull(parse(raw))
    check(result.endpoint == "https://vpn.example.test:28450/")
    check(result.username == "se_fixture@REBECCA_Hub")
    check(result.password == "pass+ word")
    check(result.title == "SoftEther-IR")
    check(SoftEtherSstpProfile.validArgs(result.endpoint,result.username,result.password))
    check(!SoftEtherSstpProfile.validArgs(result.endpoint+"?insecure=1",result.username,result.password))
    check(!SoftEtherSstpProfile.validArgs(result.endpoint,"se_fixture@bad@hub",result.password))
    check(!SoftEtherSstpProfile.validArgs(result.endpoint,result.username,""))
    check(parse(raw.replace("#SoftEther-IR", "#se_fixture"))?.title == "SoftEther")
    for (invalid in listOf(
        raw.replace("sstp=1","sstp=0"), raw.replace("sstp=1","sstp=1&sstp=1"),
        raw.replace("sni=vpn.example.test","sni=foreign.example.test"),
        raw.replace("/REBECCA_Hub","/REBECCA%2FHub"), raw.replace("/REBECCA_Hub","/"),
        raw.replace(":pass%2B+word",""), raw.replace("pass%2B+word","%00"),
        raw.replace("vpn.example.test:28450","127.0.0.1:28450"),
        raw.replace("?sstp=1","?insecure=1&sstp=1"),raw.replace("28450","0"),
        raw.replace("se_fixture","se_fixture%40different-hub")
    )) check(parse(invalid)==null){"Unsafe or unsupported profile accepted"}
    if (args.isNotEmpty()) {
        val link = File(args[0]).readText().trim()
        val p = checkNotNull(parse(link)) {"Actual SoftEther profile rejected"}
        check(p.username.contains('@') && p.password.isNotBlank())
        println("Actual Rebecca SoftEther/SSTP profile imported; TLS/auth not tested by parser")
    }
    println("SoftEther SSTP authenticated URI contract and rejection fixtures passed")
}
KOTLIN
"$j/java" -cp "$cp" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -classpath "${arr[0]}" -d "$d/compiled" \
 android/app/src/main/java/com/avatun/mobile/SoftEtherSstpProfile.kt "$d/Check.kt"
if [[ $# == 1 ]]; then
    umask 077
    python3 - "$1" "$d/link" <<'PY'
import json,sys
from pathlib import Path
src=json.loads(Path(sys.argv[1]).read_text())
links=[v for v in src['user']['links'] if v.startswith('softether://')]
assert len(links)==1
Path(sys.argv[2]).write_text(links[0])
PY
    "$j/java" -cp "$d/compiled:${arr[0]}" com.avatun.mobile.CheckKt "$d/link"
else
    "$j/java" -cp "$d/compiled:${arr[0]}" com.avatun.mobile.CheckKt
fi
