#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
g=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
k=$(find "$g/org.jetbrains.kotlin/kotlin-stdlib/2.1.20" -name '*.jar' | head -1)
j=$(find "$g/org.json/json/20230227" -name '*.jar' | head -1)
classes=${AVA_TEST_CLASSES:-$PWD/android/app/build/tmp/kotlin-classes/debug}
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cat > "$d/Check.java" <<'JAVA'
import com.avatun.mobile.JustDnsVpn;
import org.json.*;
public class Check {
 static void need(boolean b,String why){if(!b)throw new AssertionError(why);}
 public static void main(String[] args) {
  var d=JustDnsVpn.INSTANCE;
  need("1.1.1.1".equals(d.parseResolver("1.1.1.1")),"old IPv4 resolver");
  need("vpn.example.test:5353".equals(d.parseResolver("VPN.example.test:5353")),"explicit hostname/port");
  need("192.0.2.1:5353".equals(d.parseResolver("192.0.2.1:5353")),"nondefault port");
  for(String raw:new String[]{"127.0.0.1","0.0.0.0","999.1.2.3","vpn.example.test:0","vpn.example.test:65536","http://vpn.example.test","vpn.example.test/path","foo.local","198.18.53.53"})need(d.parseResolver(raw)==null,"reject invalid resolver");
  String target=d.config(42,"192.0.2.1:5353").getJSONArray("outbounds").getJSONObject(1).getJSONObject("settings").getString("redirect");
  need(target.equals("192.0.2.1:5353"),"port preserved");
  need(d.config(42,"192.0.2.1").getJSONArray("outbounds").getJSONObject(1).getJSONObject("settings").getString("redirect").equals("192.0.2.1:53"),"default port retained");
  System.out.println("SmartDNS endpoint validation and DNS-only redirect passed.");
 }
}
JAVA
cp="$classes:$k:$j:$ANDROID_HOME/platforms/android-36/android.jar"
javac -cp "$cp" "$d/Check.java"
java -cp "$d:$cp" Check
