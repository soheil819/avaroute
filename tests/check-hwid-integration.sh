#!/bin/bash
# Run against actual compiled Android subscription adapter (offline loopback fixtures).
set -euo pipefail
cd "$(dirname "$0")/.."
j=${JAVA_HOME:?}/bin
gradle=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
arr=()
for spec in 'com.squareup.okhttp3/okhttp/4.9.2:okhttp-4.9.2.jar' 'com.squareup.okio/okio/2.9.0:okio-jvm-2.9.0.jar' 'org.jetbrains.kotlin/kotlin-stdlib/2.1.20:kotlin-stdlib-2.1.20.jar' 'org.json/json/20230227:json-20230227.jar'; do
  f=$(find "$gradle/${spec%:*}" -name "${spec#*:}")
  test -n "$f";arr+=("$f")
done
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
classes="$PWD/android/app/build/tmp/kotlin-classes/release"
cp="$d:$classes:$(IFS=:;echo "${arr[*]}"):${ANDROID_HOME:?}/platforms/android-36/android.jar"
cat > "$d/HwidCheck.java" <<'JAVA'
import com.avatun.mobile.AvaSubscriptionIdentity;
import com.avatun.mobile.XraySubscription;
import okhttp3.HttpUrl;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import com.sun.net.httpserver.*;
public class HwidCheck {
  static HttpUrl url(String s){return HttpUrl.get(s);}
  static void need(boolean b,String why){if(!b)throw new AssertionError(why);}
  static String id(String original,String target){return AvaSubscriptionIdentity.INSTANCE.headers(url(original),url(target)).get("X-HWID");}
  static void expect(String url,String code){
    try{XraySubscription.INSTANCE.ordinaryUsage(url);throw new AssertionError("Expected "+code);}
    catch(Throwable e){need(e instanceof XraySubscription.ImportError failure&&failure.getCode().equals(code),"Expected "+code+", got "+e);}
  }
  static void response(HttpExchange e,int status,String body)throws IOException{
    byte[] bytes=body.getBytes(StandardCharsets.UTF_8);
    e.sendResponseHeaders(status,bytes.length);
    e.getResponseBody().write(bytes);e.close();
  }
  public static void main(String[] args)throws Exception{
    File root=new File(args[0],"install"),other=new File(args[0],"other");
    need(root.mkdir()&&other.mkdir(),"Fixture directories");
    AvaSubscriptionIdentity.INSTANCE.initialize(root,"14","Fixture Model");
    String a="https://panel.example/sub/one",b="https://panel.example/sub/two";
    String first=id(a,a);
    need(first.matches("[a-zA-Z0-9=-]{10,64}"),"Remnawave-compatible format");
    need(first.equals(id(a,b))&&first.equals(id(b,b)),"Same provider and installation");
    need(!first.equals(id("https://second.example/sub/one","https://second.example/sub/one")),"No cross-provider correlation");
    need(id(a,"https://second.example/sub/one")==null&&id(a,"http://panel.example/sub/one")==null,"Foreign target and TLS downgrade forbidden");
    need(first.equals(id("http://panel.example/sub/one","https://panel.example/sub/one")),"Stable on HTTP-to-HTTPS upgrade");
    String custom="https://panel.example:8443/sub/one";
    need(!first.equals(id(custom,custom)),"Custom port isolated");
    AvaSubscriptionIdentity.INSTANCE.initialize(other,"14","Other device");
    need(!first.equals(id(a,a)),"Separate install gets separate ID");
    AvaSubscriptionIdentity.INSTANCE.initialize(root,"15","DM-B70104");
    need(first.equals(id(a,a)),"Returning to existing private seed retains ID across process/update");
    need(AvaSubscriptionIdentity.INSTANCE.headers(url(a),url(b)).get("X-Device-OS").equals("Android"),"Standard device headers");
    AtomicInteger foreignRequests=new AtomicInteger(0),requests=new AtomicInteger(0);
    HttpServer foreign=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    foreign.createContext("/",e->{foreignRequests.incrementAndGet();response(e,200,"");});foreign.start();
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    String base="http://127.0.0.1:"+server.getAddress().getPort();
    String expected=id(base+"/usage",base+"/usage");
    server.createContext("/",e->{
      requests.incrementAndGet();
      need(expected.equals(e.getRequestHeaders().getFirst("X-HWID")),"Identical scoped ID on actual request");
      need("Android".equals(e.getRequestHeaders().getFirst("X-Device-OS")),"OS metadata");
      need("15".equals(e.getRequestHeaders().getFirst("X-Ver-OS")),"OS version");
      need("DM-B70104".equals(e.getRequestHeaders().getFirst("X-Device-Model")),"Preserve standard Android Build.MODEL verbatim for server-side model mapping");
      String p=e.getRequestURI().getPath();
      if(p.equals("/redirect")||p.equals("/foreign")){
        e.getResponseHeaders().set("Location",p.equals("/redirect")?"/usage":"http://127.0.0.1:"+foreign.getAddress().getPort()+"/");
        e.sendResponseHeaders(302,-1);e.close();return;
      }
      if(p.equals("/limit")){e.getResponseHeaders().set("X-Hwid-Max-Devices-Reached","true");response(e,404,"");return;}
      if(p.equals("/blocked")){e.getResponseHeaders().set("X-Hwid-Blocked","true");response(e,200,"");return;}
      if(p.equals("/missing")){e.getResponseHeaders().set("X-Hwid-Not-Supported","true");response(e,404,"");return;}
      if(p.startsWith("/pasar")){
        e.getResponseHeaders().set("Content-Type","application/json");
        String message=p.endsWith("limit")?"Device limit reached":p.endsWith("required")?"HWID header required":"unrelated forbidden reason";
        response(e,403,"{\"detail\":\""+message+"\"}");return;
      }
      e.getResponseHeaders().set("X-Hwid-Active","true");
      e.getResponseHeaders().set("X-Hwid-Limit","3");
      e.getResponseHeaders().set("subscription-userinfo","upload=11;download=22;total=100;expire=0");
      response(e,200,"vless://00000000-0000-4000-8000-000000000001@example.test:443?security=tls#Fixture");
    });
    server.start();
    try{
      need("upload=11;download=22;total=100;expire=0".equals(XraySubscription.INSTANCE.ordinaryUsage(base+"/usage")),"Live usage includes HWID");
      need("upload=11;download=22;total=100;expire=0".equals(XraySubscription.INSTANCE.ordinaryUsage(base+"/redirect")),"Same-origin redirect preserves HWID");
      expect(base+"/foreign","E_SUB_REDIRECT");need(foreignRequests.get()==0,"No cross-origin transmission");
      int before=requests.get();
      expect(base+"/limit","E_HWID_LIMIT");expect(base+"/blocked","E_HWID_BLOCKED");expect(base+"/missing","E_HWID_REQUIRED");
      expect(base+"/pasar-limit","E_HWID_LIMIT");expect(base+"/pasar-required","E_HWID_REQUIRED");expect(base+"/pasar-other","E_SUB_HTTP");
      need(requests.get()==before+6,"No retries or fallback on explicit HWID denial");
      AvaSubscriptionIdentity.INSTANCE.initialize(other,"14","Other");
      Path seed=root.toPath().resolve("ava-subscription-hwid.key");
      Files.write(seed,new byte[]{1,2,3});
      AvaSubscriptionIdentity.INSTANCE.initialize(root,"15","DM-B70104");
      before=requests.get();
      expect(base+"/usage","E_HWID_STORAGE");
      need(requests.get()==before&&Files.size(seed)==3,"Damaged seed never silently rotates or sends a new identity");
      System.out.println("HWID integration: stable per-provider ID, real HTTP headers, redirect guard, standard denial flags, PasarGuard details, damaged-seed fail closed, no retry PASS");
    }finally{server.stop(0);foreign.stop(0);}
  }
}
JAVA
"$j/javac" --add-modules jdk.httpserver -d "$d" -cp "$cp" "$d/HwidCheck.java"
"$j/java" --add-modules jdk.httpserver -cp "$cp" HwidCheck "$d"
