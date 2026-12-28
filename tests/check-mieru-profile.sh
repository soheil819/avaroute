#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
g=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
k=$(find "$g/org.jetbrains.kotlin/kotlin-stdlib/2.1.20" -name '*.jar' | head -1)
j=$(find "$g/org.json/json/20230227" -name '*.jar' | head -1)
classes=${AVA_TEST_CLASSES:-$PWD/android/app/build/tmp/kotlin-classes/debug}
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
mkdir -p "$d/android/util"
cat > "$d/android/util/Base64.java" <<'JAVA'
package android.util;
public class Base64 {
 public static final int URL_SAFE=8;
 public static byte[] decode(String value,int flags){return java.util.Base64.getUrlDecoder().decode(value);}
}
JAVA
cat > "$d/Check.java" <<'JAVA'
import com.avatun.mobile.AvaSingProfile;
import org.json.*;
public class Check {
 static void need(boolean b,String why){if(!b)throw new AssertionError(why);}
 public static void main(String[] args) {
  String compact="mierus://example:p%2Bass@vpn.example.test:443?transport=TCP";
  String simple="mierus://example:p%2Bass@vpn.example.test?protocol=UDP&port=443";
  for(String raw:new String[]{compact,simple}){
   var p=AvaSingProfile.INSTANCE.parse(raw);
   need(p!=null,"Mieru link accepted");
   JSONObject out=p.forIP("192.0.2.1").getJSONObject(0);
   need(out.getString("type").equals("mieru")&&out.getString("password").equals("p+ass")&&out.getInt("server_port")==443,"unmodified URI semantics");
  }
  var mtu=AvaSingProfile.INSTANCE.parse(compact+"&mtu=1280");
  need(mtu!=null && mtu.forIP("192.0.2.1").getJSONObject(0).getInt("mtu")==1280,"RB Mieru MTU preserved");
  need(AvaSingProfile.INSTANCE.parse(compact+"&mtu=1199")==null,"reject invalid MTU");
  need(AvaSingProfile.INSTANCE.parse(compact+"&mtu=invalid")==null,"reject malformed MTU");
  for(String raw:new String[]{compact.replace(":p%2Bass",""),compact+"&port=444",compact+"&insecure=1",compact.replace("TCP","INVALID"),compact.replace("vpn.example.test","127.0.0.1"),simple.replace("443","0")}){
    need(AvaSingProfile.INSTANCE.parse(raw)==null,"reject incomplete and unsafe profiles");
  }
  for(String raw:new String[]{"tt://fixture:synthetic@vpn.example.test:443?sni=front.example.test",
    "trusttunnel://fixture:synthetic@vpn.example.test:443?quic=1&alpn=h3",
    "naive+https://fixture:synthetic@vpn.example.test:443?sni=front.example.test&alpn=h2",
    "naive+quic://fixture:synthetic@vpn.example.test:443?alpn=h3"}){
    var p=AvaSingProfile.INSTANCE.parse(raw);
    need(p!=null,"TrustTunnel or Naive profile");
    JSONObject out=p.forIP("192.0.2.1").getJSONObject(0);
    need(out.getJSONObject("tls").getBoolean("enabled")&&!out.getJSONObject("tls").getBoolean("insecure"),"verified TLS");
    need(AvaSingProfile.INSTANCE.parse(raw.replace(":synthetic",""))==null,"missing password rejected");
  }
  String rbTT="tt://fixture:synthetic@vpn.example.test:443?sni=front.example.test&h3=1";
  var rbH3=AvaSingProfile.INSTANCE.parse(rbTT);
  need(rbH3!=null && rbH3.forIP("192.0.2.1").getJSONObject(0).getBoolean("quic"),"RB TrustTunnel h3 mapped to QUIC");
  need(AvaSingProfile.INSTANCE.parse(rbTT+"&quic=0")==null,"conflicting QUIC flags rejected");
  need(AvaSingProfile.INSTANCE.parse(rbTT.replace("h3=1","h3=unknown"))==null,"invalid h3 flag rejected");
  String sq="shadowquic://fixture:synthetic@vpn.example.test:443?sni=front.example.test&alpn=h3";
  need(AvaSingProfile.INSTANCE.parse(sq)!=null,"ShadowQUIC link");
  need(AvaSingProfile.INSTANCE.parse(sq+"&zero_rtt=1")!=null,"RB ShadowQUIC early data capability accepted with authenticated handshake");
  need(AvaSingProfile.INSTANCE.parse(sq+"&zero_rtt=wrong")==null,"invalid early data flag rejected");
  need(AvaSingProfile.INSTANCE.parse(sq.replace(":synthetic",""))==null,"ShadowQUIC missing password");
  String sudoku="sudoku://vpn.example.test:443?key=synthetic&aead=chacha20-poly1305&ascii=prefer_entropy&httpmask=off";
  var sd=AvaSingProfile.INSTANCE.parse(sudoku);
  need(sd!=null && sd.forIP("192.0.2.1").getJSONObject(0).getString("key").equals("synthetic"),"Sudoku compact link");
  need(AvaSingProfile.INSTANCE.parse(sudoku.replace("key=synthetic&",""))==null,"Sudoku missing key");
  String rbSudoku="sudoku://vpn.example.test:443?key="+"01".repeat(32)+"&aead=chacha20-poly1305&ascii=prefer_entropy&mask=1";
  var rbSd=AvaSingProfile.INSTANCE.parse(rbSudoku);
  need(rbSd!=null && rbSd.forIP("192.0.2.1").getJSONObject(0).getString("httpmask").equals("legacy"),"Rebecca mask enabled");
  var rbSdOff=AvaSingProfile.INSTANCE.parse(rbSudoku.replace("mask=1","mask=0"));
  need(rbSdOff!=null && rbSdOff.forIP("192.0.2.1").getJSONObject(0).getString("httpmask").equals("off"),"Rebecca mask disabled");
  need(AvaSingProfile.INSTANCE.parse(rbSudoku+"&httpmask=off")==null,"reject conflicting mask values");
  need(AvaSingProfile.INSTANCE.parse(rbSudoku.replace("mask=1","mask=invalid"))==null,"reject malformed mask");

  String encoded=java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(new JSONObject().put("h","vpn.example.test").put("p",443).put("k","synthetic").put("a","ascii").put("hd",true).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
  need(AvaSingProfile.INSTANCE.parse("sudoku://"+encoded)!=null,"Sudoku official short link");
  System.out.println("Mieru, TrustTunnel, Naive, ShadowQUIC and Sudoku URI/rejection fixtures passed.");
 }
}
JAVA
javac -cp "$classes:$k:$j" "$d/android/util/Base64.java" "$d/Check.java"
java -cp "$d:$classes:$k:$j" Check
