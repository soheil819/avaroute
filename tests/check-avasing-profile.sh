#!/usr/bin/env bash
# Run after :app:compileDebugKotlin. No live credentials required.
set -euo pipefail
cd "$(dirname "$0")/.."
g=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
k=$(find "$g/org.jetbrains.kotlin/kotlin-stdlib/2.1.20" -name '*.jar' | head -1)
j=$(find "$g/org.json/json/20230227" -name '*.jar' | head -1)
classes=${AVA_TEST_CLASSES:-"$PWD/android/app/build/tmp/kotlin-classes/debug"}
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cat > "$d/Check.java" <<'JAVA'
import com.avatun.mobile.AvaSingProfile;
import java.nio.file.*;
import java.util.Base64;
import org.json.*;

public class Check {
 static void need(boolean value,String desc){if(!value)throw new AssertionError(desc);}
 public static void main(String[] args)throws Exception{
  String any="anytls://synthetic@vpn.example.test:443?sni=front.example.test&alpn=h2&fp=chrome#AnyTLS";
  String tuic="tuic://12345678-1234-4234-8234-123456789abc:pass@vpn.example.test:443?congestion_control=bbr&alpn=h3&udp_relay_mode=native&sni=front.example.test#TUIC";
  String sha="shadowtls://password@vpn.example.test:443?version=3&sni=front.example.test&handshake_port=443&method=2022-blake3-aes-128-gcm&ss_password=AQEBAQEBAQEBAQEBAQEBAQ%3D%3D&strict_mode=1&wildcard_sni=off#Shadow";
  for(String s:new String[]{any,tuic,sha}) {
   var p=AvaSingProfile.INSTANCE.parse(s);
   need(p!=null,"valid profile");
   JSONArray json=p.forIP("192.0.2.1");
   need(json.getJSONObject(0).getString("tag").equals("proxy"),"fixed route");
   need(json.getJSONObject(0).getString("server").equals("192.0.2.1"),"protected resolved endpoint");
  }
  var tuicDefault=AvaSingProfile.INSTANCE.parse(tuic.replace("&alpn=h3","")).getEntries().getJSONObject(0);
  need(AvaSingProfile.INSTANCE.parse(tuic.replace(":pass@",":p+ass%2B@" )).getEntries().getJSONObject(0).getString("password").equals("p+ass+"),"preserve TUIC URI userinfo literal plus");
  need(tuicDefault.getString("heartbeat").equals("10s") && !tuicDefault.getBoolean("zero_rtt_handshake"),"match Rebecca TUIC defaults");
  need(tuicDefault.getJSONObject("tls").getJSONArray("alpn").getString(0).equals("h3"),"TUIC defaults to h3");
  var tuicCustom=AvaSingProfile.INSTANCE.parse(tuic.replace("#TUIC","&heartbeat=15s&zero_rtt_handshake=1#TUIC")).getEntries().getJSONObject(0);
  need(tuicCustom.getString("heartbeat").equals("15s")&&tuicCustom.getBoolean("zero_rtt_handshake"),"explicit TUIC heartbeat and early data");
  need(AvaSingProfile.INSTANCE.parse(tuic.replace("#TUIC","&heartbeat=0s#TUIC"))==null,"reject invalid TUIC heartbeat");
  need(AvaSingProfile.INSTANCE.parse(tuic.replace("#TUIC","&zero_rtt_handshake=maybe#TUIC"))==null,"reject invalid TUIC early data flag");
  var sh=AvaSingProfile.INSTANCE.parse(sha).getEntries();
  need(sh.length()==2&&sh.getJSONObject(0).getString("type").equals("shadowsocks")&&sh.getJSONObject(0).getString("detour").equals("carrier")&&sh.getJSONObject(0).getString("network").equals("tcp")&&sh.getJSONObject(1).getString("type").equals("shadowtls")&&sh.getJSONObject(1).getString("tag").equals("carrier"),"exact authenticated ShadowTLS chain");
  for(String s:new String[]{any.replace("vpn.example.test","127.0.0.1"),any.replace("&fp=chrome","&insecure=1"),any.replace("&fp=chrome","&sni=other.example.test"),tuic.replace("12345678-1234-4234-8234-123456789abc","invalid"),sha.replace("&method=2022-blake3-aes-128-gcm",""),sha.replace("&ss_password=AQEBAQEBAQEBAQEBAQEBAQ%3D%3D","")}){
   need(AvaSingProfile.INSTANCE.parse(s)==null,"reject invalid profile");
  }
  if(args.length==1){
   String content=Files.readString(Path.of(args[0])).trim();if(!content.contains("://"))content=new String(Base64.getDecoder().decode(content));
   int n=0;for(String line:content.split("\\R"))if(AvaSingProfile.INSTANCE.isLink(line)){need(AvaSingProfile.INSTANCE.parse(line)!=null,"actual profile rejected");n++;}
   need(n==3,"actual profile count");System.out.println("Actual Rebecca share profiles parsed: "+n);
  }
  System.out.println("Three protocol parsers, TUIC transport settings, ShadowTLS chain, and rejection fixtures passed");
 }
}
JAVA
javac -cp "$classes:$k:$j" "$d/Check.java"
java -cp "$d:$classes:$k:$j" Check "$@"
