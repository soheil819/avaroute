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
import com.avatun.mobile.AvaSingProfile;
import org.json.*;
public class Check {
 static void need(boolean b,String why){if(!b)throw new AssertionError(why);}
 public static void main(String[] args) {
  var valid="naive+https://sb_naive_42:fixture%3Apass@vpn.example.test:443?sni=front.example.test";
  var p=AvaSingProfile.INSTANCE.parse(valid);
  need(p!=null,"colon-free username accepted");
  var out=p.forIP("192.0.2.1").getJSONObject(0);
  need(out.getString("username").equals("sb_naive_42"),"preserve username");
  need(out.getString("password").equals("fixture:pass"),"colon in password is allowed by HTTP Basic");
  need(!out.getJSONObject("tls").getBoolean("insecure"),"TLS verification retained");
  need(AvaSingProfile.INSTANCE.parse(valid.replace("sb_naive_42","sb%3Anaive%3A42"))==null,"reject colon in decoded username");
  need(AvaSingProfile.INSTANCE.parse(valid.replace("?sni=front.example.test","?sni=front.example.test&alpn=h2"))!=null,"correct optional H2 ALPN");
  System.out.println("Naive HTTP Basic parser fixtures passed.");
 }
}
JAVA
javac -cp "$classes:$k:$j" "$d/Check.java"
java -cp "$d:$classes:$k:$j" Check
