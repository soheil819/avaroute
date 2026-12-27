#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
g=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
k=$(find "$g/org.jetbrains.kotlin/kotlin-stdlib/2.1.20" -name '*.jar'|head -1)
j=$(find "$g/org.json/json/20230227" -name '*.jar'|head -1)
o=$(find "$g/com.squareup.okhttp3/okhttp/4.9.2" -name '*.jar'|head -1)
classes=${AVA_TEST_CLASSES:-"$PWD/android/app/build/tmp/kotlin-classes/debug"}
d=$(mktemp -d);trap 'rm -rf "$d"' EXIT
cat >"$d/HyProfileCheck.java" <<'JAVA'
import com.avatun.mobile.AvaHysteriaProfile;
public class HyProfileCheck{
 static void need(boolean v,String m){if(!v)throw new AssertionError(m);}
 public static void main(String[]args){
  var parser=AvaHysteriaProfile.INSTANCE;
  String base="hysteria2://synthetic%2Bsecret@vpn.example.test:443?sni=front.example.test&alpn=h3&fp=chrome";
  String pinned=base+"&pinSHA256="+"ab".repeat(32)+"&insecure=1&obfs=salamander&obfs-password=pass";
  var p=parser.parse(pinned);need(p!=null,"valid leaf pin");need(p.getPinOnly(),"pin-only enabled explicitly");need(p.getAuth().equals("synthetic+secret"),"auth preserved");need(p.getObfs().equals("pass"),"salamander preserved");
  need(p.forIP("192.0.2.1").getString("sni").equals("front.example.test"),"SNI preserved");
  need(parser.parse(base)!=null,"normal verified TLS");
  for(String bad:new String[]{base+"&insecure=1",pinned.replace("vpn.example.test","127.0.0.1"),pinned.replace("obfs=salamander","obfs=unknown"),pinned.replace("ab".repeat(32),"broken"),pinned+"&sni=other.example.test",base+"&port-hopping=1234"}){
   need(parser.parse(bad)==null,"unsafe/unsupported URI accepted");
  }
  System.out.println("Official Hysteria URI: pinned and normal TLS accepted; six unsafe variants rejected");
 }
}
JAVA
javac -cp "$classes:$k:$j:$o" -d "$d" "$d/HyProfileCheck.java"
java -cp "$d:$classes:$k:$j:$o" HyProfileCheck
