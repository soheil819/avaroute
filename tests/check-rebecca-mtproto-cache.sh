#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
g=${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1
k=$(find "$g/org.jetbrains.kotlin/kotlin-stdlib/2.1.20" -name '*.jar'|head -1)
j=$(find "$g/org.json/json/20230227" -name '*.jar'|head -1)
o=$(find "$g/com.squareup.okhttp3/okhttp/4.9.2" -name '*.jar'|head -1)
classes=${AVA_TEST_CLASSES:-"$PWD/android/app/build/tmp/kotlin-classes/debug"}
d=$(mktemp -d);trap 'rm -rf "$d"' EXIT
mkdir -p "$d/android/net"
cat >"$d/android/net/Uri.java" <<'JAVA'
package android.net;
import java.net.*;import java.util.*;
public final class Uri{
 final URI u; Uri(String s){u=URI.create(s);} public static Uri parse(String s){return new Uri(s);}
 public String getScheme(){return u.getScheme();} public String getHost(){return u.getHost();}
 public String getPath(){return u.getPath();}public String getFragment(){return u.getFragment();}
 public Set<String> getQueryParameterNames(){Set<String> s=new LinkedHashSet<>();for(String p:u.getRawQuery().split("&"))s.add(p.split("=",2)[0]);return s;}
 public List<String> getQueryParameters(String k){List<String> s=new ArrayList<>();for(String p:u.getRawQuery().split("&")){String[] a=p.split("=",2);if(a[0].equals(k)&&a.length==2)s.add(URLDecoder.decode(a[1],java.nio.charset.StandardCharsets.UTF_8));}return s;}
 public String getQueryParameter(String k){var l=getQueryParameters(k);return l.isEmpty()?null:l.get(0);}
}
JAVA
cat >"$d/CacheCheck.java" <<'JAVA'
import com.avatun.mobile.XraySelectionRowsKt;
import org.json.*;
public class CacheCheck{
 static JSONArray row(String s){return new JSONArray().put(new JSONObject().put("name","MTProto").put("kind","MTProto").put("profile",JSONObject.NULL).put("nativeConfig",new JSONArray().put(s).toString()));}
 public static void main(String[]a){
  String link="tg://proxy?server=example.test&port=443&secret="+"ab".repeat(16);
  XraySelectionRowsKt.validateCachedSubscriptionRows(row(link));
  for(String bad:new String[]{link.replace("tg://proxy","https://proxy"),link.replace("port=443","port=0"),link+"&server=another.test",link.replace("ab".repeat(16),"bad")}){
   try{XraySelectionRowsKt.validateCachedSubscriptionRows(row(bad));throw new AssertionError("accepted unsafe Telegram link");}catch(IllegalArgumentException expected){}
  }
  System.out.println("MTProto encrypted selection row: accepted; 4 invalid links rejected");
 }
}
JAVA
javac -cp "$classes:$k:$j:$o" -d "$d" "$d/android/net/Uri.java" "$d/CacheCheck.java"
java -cp "$d:$classes:$k:$j:$o" CacheCheck
