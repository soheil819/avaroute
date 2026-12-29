#!/bin/bash
# Run after compileReleaseKotlin, against the actual Android fetch() adapter.
set -euo pipefail
cd "$(dirname "$0")/.."
j=${JAVA_HOME:?}/bin
gradle=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
arr=()
for spec in 'com.squareup.okhttp3/okhttp/4.9.2:okhttp-4.9.2.jar' 'com.squareup.okio/okio/2.9.0:okio-jvm-2.9.0.jar' 'org.jetbrains.kotlin/kotlin-stdlib/2.1.20:kotlin-stdlib-2.1.20.jar' 'org.json/json/20230227:json-20230227.jar'; do
  f=$(find "$gradle/${spec%:*}" -name "${spec#*:}")
  test -n "$f"
  arr+=("$f")
done
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
classes="${AVA_TEST_CLASSES:-$PWD/android/app/build/tmp/kotlin-classes/release}"
cp="$d:$classes:$(IFS=:;echo "${arr[*]}"):${ANDROID_HOME:?}/platforms/android-36/android.jar"
wireguard=$(find "$PWD/android/vendor-maven/com/wireguard" -name 'tunnel-*.aar' -print | head -1)
if [ -n "$wireguard" ]; then
  unzip -p "$wireguard" classes.jar > "$d/wireguard.jar"
  cp="$cp:$d/wireguard.jar"
else
  wgJar=$(find "${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches" -name 'tunnel-1.0.20260102-runtime.jar' -print | sed -n '1p')
  test -n "$wgJar"
  cp="$cp:$wgJar"
fi
mkdir -p "$d/android/net" "$d/android/util"
cat > "$d/android/net/Uri.java" <<'JAVA'
package android.net;
public final class Uri {
  private final java.net.URI value;
  private Uri(String text){value=java.net.URI.create(text);}
  public static Uri parse(String s){return new Uri(s);}
  public String getFragment(){return value.getFragment();}
  public String getQueryParameter(String key){
    String q=value.getQuery(); if(q==null)return null;
    for(String p:q.split("&"))if(p.startsWith(key+"="))return p.substring(key.length()+1);
    return null;
  }
}
JAVA
cat > "$d/android/util/Base64.java" <<'JAVA'
package android.util;
public final class Base64{
  public static byte[] decode(String s,int flags){
    return (flags==8?java.util.Base64.getUrlDecoder():java.util.Base64.getDecoder()).decode(s);
  }
}
JAVA
cat > "$d/android/util/Log.java" <<'JAVA'
package android.util;
public final class Log {
  public static int i(String tag,String message){return 0;}
}
JAVA
cat > "$d/MixedCheck.java" <<'JAVA'
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import javax.net.ssl.*;
import com.sun.net.httpserver.*;
import com.avatun.mobile.XraySubscription;

public class MixedCheck {
  static String path="/sub/synthetic";
  static final String rebecca="/sub/rebecca-test-00001";
  static final String rebeccaMas="masque://fixture:synthetic@node.example.test:8443?security=tls&sni=front.example.test&alpn=h3%2Ch2#MAS";
  static final String rebeccaPin="ab".repeat(32);
  static final String rebeccaHy="hysteria2://fixture@server.example.test:8443/?sni=front.example.test&obfs=salamander&obfs-password=synthetic&insecure=1&pinSHA256="+rebeccaPin+"#Pinned";
  static final String wgUri="wireguard://AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE%3D@vpn.example.test:51820?publickey=AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI%3D&address=10.77.0.2%2F32&allowedips=0.0.0.0%2F0#Rebecca%20WG";
  static final String host="vpn.example.test";
  static final String open="ovpn.synthetic";
  static final String wg="[Interface]\nPrivateKey = PRIVATE\nAddress = 10.77.0.2/32\nDNS = 192.0.2.1\n";
  static final String peer="[Peer]\nPublicKey = PUBLIC\nAllowedIPs = 0.0.0.0/0\nEndpoint = "+host+":2222\nPersistentKeepalive = 25\n";
  static final String awg="Jc = 4\nH1 = 1\nH2 = 2\nH3 = 3\nH4 = 4\n";
  static boolean broken=false;
  static boolean foreign=false;
  static int blocked=0;
  static int used=10;
  static String expectedHwid=null;
  static void need(boolean b,String why){if(!b)throw new AssertionError(why);}
  static String card(String kind,int p){
    return "trojan://synthetic-password@"+host+":"+p+"#fixture-"+kind.replace("/","%2F")+"%20user=synthetic%20pass=synthetic-password";
  }
  static String data64(String value){return Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8));}
  static void send(HttpExchange e,int status,String data)throws IOException{
    byte[] b=data.getBytes(StandardCharsets.UTF_8);
    e.sendResponseHeaders(status,b.length);e.getResponseBody().write(b);e.close();
  }
  static void handler(HttpExchange e)throws IOException{
    String base="https://"+e.getRequestHeaders().getFirst("Host");
    if(expectedHwid!=null){
      need(expectedHwid.equals(e.getRequestHeaders().getFirst("X-HWID")),"Same scoped HWID on TLS import, usage, native file and wrapper requests");
      need("Android".equals(e.getRequestHeaders().getFirst("X-Device-OS")),"Standard OS header");
    }
    String route=e.getRequestURI().getPath(), accept=e.getRequestHeaders().getFirst("Accept");
    if(route.equals("/cross-host")||route.equals("/downgrade")){
      e.getResponseHeaders().set("Location",route.equals("/cross-host")
        ? base.replace("127.0.0.1","localhost")+path : base.replace("https:","http:")+path);
      send(e,302,"");
    }else if(route.equals(rebecca+"-masquejson")){
      send(e,200,"""
       [{"outbounds":[{"protocol":"masque","settings":{"address":"node.example.test","port":8443},"streamSettings":{"network":"masque","security":"tls","masqueSettings":{"user":"fixture","pass":"synthetic"},"tlsSettings":{"serverName":"front.example.test","alpn":["h3","h2"],"show":false}}}]}]
       """);
    }else if(route.equals(rebecca+"-masquejson/info")){
      send(e,200,"""
       {"user":{},"openvpn":{"profiles":[]},"wireguard":{"profiles":[]},"ikev2":[],"l2tp":[],"anyconnect":[]}
       """);
    }else if(route.equals(rebecca+"-dnscarrier")){
      // The Xray export and /info list have equal row counts; DNS links must
      // still supplement the Xray-only negotiated feed.
      send(e,200,"[{\"protocol\":\"vless\",\"settings\":{}},{\"protocol\":\"trojan\",\"settings\":{}},{\"protocol\":\"vmess\",\"settings\":{}}]");
    }else if(route.equals(rebecca+"-dnscarrier/info")){
      var doc=new org.json.JSONObject("{\"user\":{},\"openvpn\":{\"profiles\":[]},\"wireguard\":{\"profiles\":[]},\"ikev2\":[],\"l2tp\":[],\"anyconnect\":[]}");
      doc.getJSONObject("user").put("links",new org.json.JSONArray(List.of(
        "dnst://dns.example.test/dnstt/socks?pubkey="+"ab".repeat(32)+"#Fixture",
        "dnst://dns.example.test/masterdns/socks?mkey=fixture-key&encryption=2#Legacy",
        "cottendns://max.example.test:53?key=ab01cd23ef45ab67&mode=SOCKS5&tunnel_mode=cottenmax#MaxFixture")));
      send(e,200,doc.toString());
    }else if(route.equals(rebecca+"-json")){
      send(e,200,"[]");
    }else if(route.equals(rebecca+"-json/info")){
      var doc=new org.json.JSONObject("{\"user\":{},\"openvpn\":{\"profiles\":[]},\"wireguard\":{\"profiles\":[]},\"ikev2\":[],\"l2tp\":[],\"anyconnect\":[]}");
      doc.getJSONObject("user").put("links",new org.json.JSONArray(List.of("vless://fixture@server.example.test:443#VPN","mierus://fixture:@vpn.example.test:443?transport=TCP#Mieru","tt://vpn.example.test:443#TT","sudoku://vpn.example.test:443?ascii=prefer_entropy#Sudoku","stunnel+tls://vpn.example.test:443?sni=vpn.example.test&target=127.0.0.1%3A48469#Stunnel","wss://vpn.example.test:443?prefix=fixture&target=127.0.0.1%3A48468#WSTunnel",rebeccaMas)));
      send(e,200,doc.toString());
    }else if(route.equals(rebecca)){
      e.getResponseHeaders().set("Subscription-Userinfo","total=100");
      send(e,200,data64(String.join("\n",wgUri,"vless://fixture@server.example.test:443#VPN",rebeccaMas,
        rebeccaHy,rebeccaHy.replace(rebeccaPin,"bc".repeat(32)).replace("#Pinned","#Wrong%20pin"))));
    }else if(route.equals(rebecca+"/v2ray-json")){
      send(e,200,"""
        [{"outbounds":[{"protocol":"hysteria","settings":{"version":2,"address":"server.example.test","port":8443},
        "streamSettings":{"network":"hysteria","security":"tls","hysteriaSettings":{"version":2,"auth":"fixture"},
        "tlsSettings":{"serverName":"front.example.test","alpn":["h3"],"show":false,"pinnedPeerCertSha256":"PIN"},
        "finalmask":{"udp":[{"type":"salamander","settings":{"password":"synthetic"}}]}}}]}]
        """.replace("PIN",rebeccaPin));
    }else if(route.equals(rebecca+"/info")){
      var doc=new org.json.JSONObject("""
        {"user":{},"openvpn":{"profiles":[{"host_tag":"OV-4","remark":"Rebecca OpenVPN"},
          {"host_tag":"bad","remark":"Rejected foreign URL"}]},
          "wireguard":{"profiles":[{"remark":"Rebecca WG"}]},
          "ikev2":[{"protocol":"ikev2","auth_mode":"password","server":"vpn.example.test","port":500,"username":"fixture","password":"testing","remark":"Rebecca IKE"}],
          "l2tp":[{"server":"vpn.example.test","address":"vpn.example.test","port":1701,"ike_port":500,"natt_port":4500,"tunnel_port":1702,"username":"fixture user","password":" literal + pass ","ipsec_psk":" literal psK ","remark":"Rebecca L2TP"},
                    {"remark":"Rebecca L2TP incomplete","password":"no-store"},
                    {"server":"vpn.example.test","address":"other.example.test","port":1701,"ike_port":500,"natt_port":4500,"username":"fixture","password":"testing","ipsec_psk":"secret","remark":"Rebecca L2TP ambiguous"},
                    {"server":"vpn.example.test","port":1701,"ike_port":500,"natt_port":4600,"username":"fixture","password":"testing","ipsec_psk":"secret","remark":"Rebecca L2TP nonstandard port"},
                    {"server":"vpn.example.test","port":1701,"ike_port":500,"natt_port":4500,"username":"fixture","password":"testing","ipsec_psk":"secret","ipsec_enable":false,"remark":"L2TP secret"}],
          "anyconnect":[{"protocol":"anyconnect","auth_mode":"password","server":"vpn.example.test","port":444,"username":"fixture","password":"testing","remark":"Rebecca Cisco"}]}
        """);
      doc.getJSONObject("wireguard").getJSONArray("profiles").getJSONObject(0).put("link",wgUri);
      var ov=doc.getJSONObject("openvpn").getJSONArray("profiles");
      ov.getJSONObject(0).put("download_url",base+rebecca+"/ov/OV-4.ovpn");
      ov.getJSONObject(1).put("download_url",base.replace("127.0.0.1","localhost")+rebecca+"/ov/unsafe.ovpn");
      send(e,200,doc.toString());
    }else if(route.equals(rebecca+"/ov/OV-4.ovpn")){
      send(e,200,"client\ndev tun\nremote vpn.example.test 443 udp4\nremote-cert-tls server\n"+
        "block-outside-dns\nfast-io\npull-filter ignore \"ping\"\n<auth-user-pass>\nfixture\ntesting\n</auth-user-pass>\n<ca>\nSYNTHETIC\n</ca>\n");
    }else if(route.equals("/direct.ovpn")){
      send(e,200,"client\ndev tun\nremote vpn.example.test 443 tcp-client\n<ca>\nSYNTHETIC\n</ca>\n");
    }else if(route.equals("/usage-only")){
      e.getResponseHeaders().set("Subscription-Userinfo","upload="+used+";download=20;total=100;expire=1900000000");
      send(e,200,"intentionally not a subscription profile list");
    }else if(route.equals("/no-usage")){
      send(e,200,"no metadata");
    }else if(route.equals(path)&&accept.contains("text/html")){
      String d="<template id=\"subscription-data\" data-sid=\""+path.substring(path.lastIndexOf('/')+1)+"\" data-sub-url=\""+base+path+"\"></template>";
      for(String key:List.of("ovpn-7-udp","ovpn-7-tcp","wgc-5-0","awg-9-0")){
        d+="<a class=\"ant-btn sub-config-btn\" href=\""+base+path+"/configs/"+key+"\">config</a>";
      }
      d+="<a class=\"sub-config-btn\" href=\"https://elsewhere.invalid"+path+"/configs/awg-10-0\">ignored</a>";
      d+="<a class=\"sub-config-btn\" href=\""+base+"/sub/different/configs/awg-10-0\">ignored</a>";
      send(e,200,d);
    }else if(route.equals(path)){
      e.getResponseHeaders().set("Subscription-Userinfo","upload=10; download=20; total=100; expire=0; unrelated=ignore");
      send(e,200,data64(String.join("\n",card("OpenConnect",2083),card("OpenVPN",2082),card("L2TP/IPsec",2095),
        "trojan://p%2Ba%20ss@"+host+":1701#panel-fixture-L2TP%2FIPsec%20user=fixture%20pass=p%2Ba%20ss%20psk=Ab12Cd34Ef56Gh78-12.5%20GB%F0%9F%93%8A-8D%2C4H%E2%8F%B3",
        "trojan://test@other.example.test:1701#L2TP%2FIPsec%20user=fixture%20pass=test%20psk=key%20psk=ambiguous",
        "trojan://bad@conflict.example.test:1701#L2TP%2FIPsec%20user=fixture%20pass=bad%20psk=k1",
        "trojan://bad@conflict.example.test:1701#L2TP%2FIPsec%20user=fixture%20pass=bad%20psk=k2",
        card("SSTP",587),card("IKEv2",500),card("WireGuard",2222),card("AmneziaWG",2086),card("SSH",2020),"ssh://"+data64("synthetic:synthetic-password@"+host+":2020")+"#ssh",
        "trojan://synthetic-password@"+host+":443?security=tls#Real%20Trojan",
        "trojan://ordinary@"+host+":8443#Ordinary%20Trojan")));
    }else if(route.equals(path+"/configs/wgc-5-0"))send(e,200,wg+peer);
    else if(route.equals(path+"/configs/awg-9-0"))send(e,broken?502:200,wg+awg+peer.replace(":2222",":2086"));
    else if(route.matches(path+"/configs/ovpn-7-(udp|tcp)")){
      String p=route.substring(route.length()-3);
      String second=foreign?"other.example.test":host;
      send(e,200,"client\ndev tun\nproto "+p+"\nremote "+host+" 2082\nremote "+second+" 3345\n"+
        "remote-cert-tls server\nauth-user-pass\nsetenv CLIENT_CERT 0\nsetenv opt data-ciphers AES-256-CBC\ncipher AES-256-CBC\nauth SHA256\nsetenv FRIENDLY_NAME \"Synthetic profile\"\n"+
        (p.equals("udp")?"explicit-exit-notify 3\n":"")+"<ca>\nSYNTHETIC\n</ca>\n<tls-crypt>\nSYNTHETIC\n</tls-crypt>\n");
    }else{blocked++;send(e,404,"");}
  }
  public static void main(String[] args)throws Exception{
    KeyStore ks=KeyStore.getInstance("PKCS12");char[] pass="fixturepass".toCharArray();
    try(InputStream s=new FileInputStream(args[0])){ks.load(s,pass);}
    KeyManagerFactory k=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());k.init(ks,pass);
    SSLContext tls=SSLContext.getInstance("TLS");tls.init(k.getKeyManagers(),null,new SecureRandom());
    HttpsServer s=HttpsServer.create(new InetSocketAddress("127.0.0.1",0),0);
    s.setHttpsConfigurator(new HttpsConfigurator(tls));s.createContext("/",MixedCheck::handler);s.start();
    String live=System.getenv("AVA_TEST_REBECCA_URL");
    if(live!=null){
      try{
        var output=XraySubscription.INSTANCE.fetch(live);
        System.out.println("Total imported rows: "+output.getRows().size());
        for(var row:output.getRows()) {
          System.out.println(row.getKind()+": "+(row.getNativeConfig()!=null||row.getProfile()!=null?"importable":"metadata only"));
          if(row.getKind().equals("MASQUE")&&row.getProfile()!=null&&row.getProfile().startsWith("ava-outbound:")) {
            var cfg=new org.json.JSONObject(row.getProfile().substring("ava-outbound:".length()));
            System.out.println("MASQUE client ALPN: "+cfg.getJSONObject("streamSettings").getJSONObject("tlsSettings").getJSONArray("alpn"));
          }
        }
        return;
      }catch(Throwable failure){
        throw new AssertionError("Live Rebecca import failed: "+(failure instanceof XraySubscription.ImportError err ? err.getCode() : failure.getClass().getSimpleName()));
      }finally{s.stop(0);}
    }
    String link="https://127.0.0.1:"+s.getAddress().getPort()+path;
    File identityDir=new File(new File(args[0]).getParentFile(),"fixture-identity");
    need(identityDir.isDirectory()||identityDir.mkdir(),"Private fixture identity directory");
    com.avatun.mobile.AvaSubscriptionIdentity.INSTANCE.initialize(identityDir,"14","Fixture Test");
    okhttp3.HttpUrl original=okhttp3.HttpUrl.get(link);
    expectedHwid=com.avatun.mobile.AvaSubscriptionIdentity.INSTANCE.headers(original,original).get("X-HWID");
    need(expectedHwid!=null,"Fixture HWID generated");
    try{
      if(args.length>1){
        try{
          XraySubscription.INSTANCE.ordinaryUsage(link);
          throw new AssertionError("Usage refresh must not accept an untrusted certificate");
        }catch(Throwable e){need(e instanceof XraySubscription.ImportError err&&err.getCode().equals("E_SUB_TLS"),"Usage TLS remains verified");}
        try{
          XraySubscription.INSTANCE.fetch(link);
          throw new AssertionError("Import must not accept an untrusted certificate");
        }catch(Throwable e){need(e instanceof XraySubscription.ImportError err&&err.getCode().equals("E_SUB_TLS"),"Import TLS remains verified");}
        try{
          XraySubscription.INSTANCE.fetch(link.replace(path,"/ava/mmd/sub/"+"A".repeat(43)));
          throw new AssertionError("Authenticated wrapper must not accept an untrusted certificate");
        }catch(Throwable e){need(e instanceof XraySubscription.ImportError err&&err.getCode().equals("E_SUB_TLS"),"Wrapper TLS remains verified");}
        need(blocked==0,"No unrelated config requests");
        System.out.println("Ordinary subscription usage and import enforce certificate verification");
        return;
      }
      String usageUrl=link.replace(path,"/usage-only");
      need("upload=10;download=20;total=100;expire=1900000000".equals(XraySubscription.INSTANCE.ordinaryUsage(usageUrl)),"Usage-only refresh needs no parseable profile body");
      used=35;
      need("upload=35;download=20;total=100;expire=1900000000".equals(XraySubscription.INSTANCE.ordinaryUsage(usageUrl)),"Fresh request returns changed counters");
      need(XraySubscription.INSTANCE.ordinaryUsage(link.replace(path,"/no-usage"))==null,"Missing header is unknown");
      for(String route:List.of("cross-host","downgrade")){
        try{XraySubscription.INSTANCE.ordinaryUsage(link.replace(path,"/"+route));throw new AssertionError("Unexpected redirect accepted");}
        catch(Throwable e){need(e instanceof XraySubscription.ImportError err&&err.getCode().equals("E_SUB_REDIRECT"),"Usage redirect rejected: "+route);}
        try{XraySubscription.INSTANCE.fetch(link.replace(path,"/"+route));throw new AssertionError("Unexpected redirect accepted");}
        catch(Throwable e){need(e instanceof XraySubscription.ImportError err&&err.getCode().equals("E_SUB_REDIRECT"),"Import redirect rejected: "+route);}
      }
      String hyGood="HY2://fixture@example.test:443,5000-5010/?sni=server.example&obfs=salamander&obfs-password=synthetic&hop-interval=5#Node";
      String hyBad="hysteria2://fixture@example.test/?skip-cert-verify=true#Insecure";
      var hyRows=XraySubscription.INSTANCE.parse(data64(hyGood+"\n"+hyBad));
      need(hyRows.size()==2 && hyRows.get(0).getProfile()!=null && hyRows.get(1).getProfile()==null,
        "Panel-neutral Hysteria2 subscription keeps valid links and blocks insecure flags");
      need(!XraySubscription.INSTANCE.isShareLink("hy2://fixture@example.test/?insecure=0&%69nsecure=1"),
        "Duplicate security flags rejected");
      need(!XraySubscription.INSTANCE.isShareLink("hy2://fixture@example.test/?obfs=gecko&obfs-password=synthetic"),
        "No downgrade when obfuscation is unsupported");
      // Exact safe output produced by the pinned libXray share converter.
      String converted="""
        {"outbounds":[{"protocol":"hysteria","settings":{"address":"example.test","port":443,"version":2},
        "streamSettings":{"finalmask":{"quicParams":{"brutalDown":"30Mbps","brutalUp":"20Mbps","congestion":"brutal"},
        "udp":[{"settings":{"packetSize":"0","password":"synthetic"},"type":"salamander"},
        {"settings":{"interval":"5","mode":"intervalLocal,intervalRemote","remoteIPs":null,"remotePorts":"443,5000-5010"},"type":"udphop"}]},
        "hysteriaSettings":{"auth":"fixture","version":2},"network":"hysteria","security":"tls","tlsSettings":{"serverName":"server.example"}},"tag":"Node"}]}
        """;
      var projected=XraySubscription.INSTANCE.parse(converted).get(0);
      need(projected.getProfile()!=null && projected.getProfile().contains("udphop") &&
        projected.getProfile().contains("salamander") && projected.getProfile().contains("\"allowInsecure\":false"),
        "Pinned native converter output survives safe app projection");
      for(String invalid:List.of(
        converted.replace("\"type\":\"salamander\"", "\"type\":\"realm\""),
        converted.replace("\"remoteIPs\":null", "\"remoteIPs\":[\"192.0.2.0/24\"]"),
        converted.replace("\"serverName\":\"server.example\"", "\"allowInsecure\":true"),
        converted.replace("\"version\":2", "\"version\":1"))) {
        need(XraySubscription.INSTANCE.parse(invalid).get(0).getProfile()==null,
          "Out-of-scope Hysteria2 stream or security options remain non-connectable");
      }
      String vlessMask=converted.replace("\"protocol\":\"hysteria\"", "\"protocol\":\"vless\"");
      need(XraySubscription.INSTANCE.parse(vlessMask).get(0).getProfile()==null,
         "Hysteria2 UDP mask permission does not apply to other protocols");
      System.out.println("Hysteria2 share, TLS, restricted transport masks and pinned converter projection passed");
      String mas="masque://fixture:p%3Aa%2Bss@node.example.test:8443?security=tls&path=%2F.well-known%2Fmasque%2Fip%2F%2A%2F%2A%2F&sni=front.example.test&alpn=h3%2Ch2";
      String pin="ab".repeat(32);
      var masRows=XraySubscription.INSTANCE.parse(data64(String.join("\n",mas+"#Regular",
        mas+"&insecure=1&pcs="+pin+"#Pinned",mas+"&insecure=1#Unsafe",
        mas+"&insecure=1&pcs=bad#InvalidPin","masque://fixture@node.example.test:8443#NoPass",
        mas+"&security=none#DuplicateSecurity",mas+"&path=%2F%2Felsewhere.example#Authority")));
      need(masRows.size()==7,"All MASQUE rows remain visible");
      need(masRows.get(0).getProfile()!=null&&masRows.get(1).getProfile()!=null,"Verified trust modes import");
      need(masRows.subList(2,7).stream().allMatch(row->row.getProfile()==null),
         "Trust-all, invalid pin, incomplete credentials and ambiguous URL rejected");
      String nativeMas=masRows.get(1).getProfile().substring("ava-outbound:".length());
      var projectedMas=XraySubscription.INSTANCE.checkedOutbound(new org.json.JSONObject(nativeMas));
      var streamMas=projectedMas.getJSONObject("streamSettings");
      var tlsMas=streamMas.getJSONObject("tlsSettings");
      need(!tlsMas.getBoolean("allowInsecure")&&pin.equals(tlsMas.getString("pinnedPeerCertSha256")),
         "Legacy export uses certificate pin, never disables verification");
      need("front.example.test".equals(tlsMas.getString("serverName")) &&
         "h3".equals(tlsMas.getJSONArray("alpn").getString(0)), "SNI and ALPN preserved");
      need("p:a+ss".equals(streamMas.getJSONObject("masqueSettings").getString("pass")), "Exactly one credential decode");
      var unsafeJson = new org.json.JSONObject(nativeMas);
      unsafeJson.getJSONObject("streamSettings").getJSONObject("masqueSettings").put("headers",new org.json.JSONObject());
      need(XraySubscription.INSTANCE.parse(unsafeJson.toString()).get(0).getProfile()==null,"Untrusted HTTP headers are not imported");
      // Rebecca's native generated outbound includes a disabled diagnostics flag.
      // Its import must be equivalent to the canonical share link with strict TLS.
      var exportedMas = new org.json.JSONObject(nativeMas).put("tag","exported");
      var exportTls = exportedMas.getJSONObject("streamSettings").getJSONObject("tlsSettings");
      exportTls.remove("allowInsecure");
      exportTls.put("show",false);
      var importedMas = XraySubscription.INSTANCE.parse(exportedMas.toString()).get(0).getProfile();
      need(importedMas!=null,"Generated Rebecca MASQUE JSON with show=false imports");
      var normalizedMas = new org.json.JSONObject(importedMas.substring("ava-outbound:".length()));
      need(normalizedMas.similar(projectedMas)&&!normalizedMas.getJSONObject("streamSettings").getJSONObject("tlsSettings").has("show"),"Disabled diagnostics stripped, strict share-link equivalent");
      for(Object invalidShow:List.of(true,"false",0,org.json.JSONObject.NULL)) {
        exportTls.put("show",invalidShow);
        need(XraySubscription.INSTANCE.parse(exportedMas.toString()).get(0).getProfile()==null,"Diagnostic field must be explicit false boolean");
      }
      System.out.println("MASQUE subscription, direct link projection, certificate pin and guard tests passed");
      var rbMasJson=XraySubscription.INSTANCE.fetch(link.replace(path,rebecca+"-masquejson")).getRows();
      need(rbMasJson.size()==1&&rbMasJson.get(0).getProfile()!=null,"Rebecca full Xray JSON MASQUE imports");
      var rbMasJsonOut=new org.json.JSONObject(rbMasJson.get(0).getProfile().substring("ava-outbound:".length()));
      need(rbMasJsonOut.getJSONObject("streamSettings").getJSONObject("tlsSettings").getJSONArray("alpn").toString().equals("[\"h2\"]"),"Rebecca full JSON MASQUE also forced to H2");
      var rbJson=XraySubscription.INSTANCE.fetch(link.replace(path,rebecca+"-json")).getRows();
      need(rbJson.stream().map(XraySubscription.Row::getKind).toList().equals(List.of("VLESS","MIERU","TRUSTTUNNEL","SUDOKU","STUNNEL+TLS","WSTUNNEL","MASQUE")),"Rebecca JSON negotiation uses canonical info link feed");
      need(rbJson.subList(1,4).stream().allMatch(row->row.getProfile()==null),"No credentials fabricated for incomplete canonical links");
      var stunnel=rbJson.get(4).getProfile();
      need(stunnel!=null&&stunnel.contains("inner=socks5")&&!stunnel.contains("127.0.0.1"),"Verified Rebecca wrapper keeps only remote TLS/SOCKS endpoint");
      need(rbJson.get(5).getProfile()==null,"WSTunnel engine not initialized in host importer fixture, never a generic WebSocket proxy");
      var canonicalMasOut=new org.json.JSONObject(rbJson.get(6).getProfile().substring("ava-outbound:".length()));
      need(canonicalMasOut.getJSONObject("streamSettings").getJSONObject("tlsSettings").getJSONArray("alpn").toString().equals("[\"h2\"]"),"Canonical Rebecca /info MASQUE share also forced to H2");
      var genericStunnel="stunnel+tls://vpn.example.test:443?sni=vpn.example.test&target=127.0.0.1%3A48469#Stunnel";
      need(XraySubscription.INSTANCE.parse(genericStunnel).get(0).getProfile()==null&&!XraySubscription.INSTANCE.isShareLink(genericStunnel),"Legacy wrapper requires verified Rebecca context");
      need(XraySubscription.INSTANCE.isShareLink(stunnel)&&stunnel.equals(XraySubscription.INSTANCE.parse(stunnel).get(0).getProfile()),"Explicit standalone SOCKS5/TLS profile roundtrips");
      var rbDns=XraySubscription.INSTANCE.fetch(link.replace(path,rebecca+"-dnscarrier")).getRows();
      need(rbDns.size()==6&&rbDns.get(3).getKind().equals("DNSTT")&&rbDns.get(4).getKind().equals("MasterDNS")&&rbDns.get(5).getKind().equals("CottenDNS"),
        "Rebecca equal-count negotiated Xray feed still exposes supplementary DNS carrier links");
      need(rbDns.get(4).getProfile()==null&&rbDns.get(4).getNativeConfig()==null,
        "Legacy unauthenticated encryption remains metadata-only");
      need(rbDns.get(3).getProfile()==null || rbDns.get(3).getProfile().startsWith("dnst://"),
        "DNSTT row uses canonical independent core, never a generic Xray alias");
      need(rbDns.get(5).getName().equals("MaxFixture"),"Rebecca readable CottenMax name retained");
      if(rbDns.get(5).getProfile()!=null){
        var maxOuter=new org.json.JSONObject(new String(Base64.getUrlDecoder().decode(rbDns.get(5).getProfile().substring(7)),StandardCharsets.UTF_8));
        var maxTransport=maxOuter.getJSONObject("transport");
        need(maxTransport.getJSONObject("options").getString("TUNNEL_MODE").equals("cottenmax")&&!maxTransport.has("encryption"),
            "RB readable CottenMax uses derived authenticated core, never invents legacy cipher");
      }
      var rb=XraySubscription.INSTANCE.fetch(link.replace(path,rebecca));
      var rbRows=rb.getRows();
      need("total=100".equals(rb.getUsage()),"Rebecca retains subscription counters");
      need(rbRows.stream().map(XraySubscription.Row::getKind).toList().equals(
        List.of("WIREGUARD_XRAY","VLESS","MASQUE","HYSTERIA2","HYSTERIA2","WireGuard","IKEv2","OpenConnect","L2TP/IPsec","L2TP/IPsec","L2TP/IPsec","L2TP/IPsec","L2TP/IPsec","OpenVPN UDP","OpenVPN")),"Rebecca both WireGuard engines and other feeds: "+rbRows.stream().map(XraySubscription.Row::getKind).toList());
      need(rbRows.get(2).getProfile()!=null&&rbRows.subList(9,13).stream().allMatch(r->r.getNativeConfig()==null)&&!rbRows.get(12).getName().contains("secret"),"Unavailable protocols are metadata only");
      var rebeccaMasOut=new org.json.JSONObject(rbRows.get(2).getProfile().substring("ava-outbound:".length()));
      var rebeccaMasTls=rebeccaMasOut.getJSONObject("streamSettings").getJSONObject("tlsSettings");
      need(rebeccaMasTls.getJSONArray("alpn").length()==1&&rebeccaMasTls.getJSONArray("alpn").getString(0).equals("h2")&&
        !rebeccaMasTls.getBoolean("allowInsecure")&&rebeccaMasTls.getString("serverName").equals("front.example.test"),"Only recognized Rebecca MASQUE is forced to verified H2");
      var standaloneMasOut=new org.json.JSONObject(XraySubscription.INSTANCE.parse(rebeccaMas).get(0).getProfile().substring("ava-outbound:".length()));
      need(standaloneMasOut.getJSONObject("streamSettings").getJSONObject("tlsSettings").getJSONArray("alpn").getString(0).equals("h3"),"Standalone MASQUE retains supplied H3 preference");
      need(rbRows.get(3).getProfile()!=null&&rbRows.get(3).getProfile().contains(rebeccaPin)&&
        rbRows.get(3).getProfile().contains("\"allowInsecure\":false"),"Panel Xray export supplies matched certificate pin");
      need(rbRows.get(4).getProfile()==null,"Different raw pin is not matched");
      need(XraySubscription.INSTANCE.parse(rebeccaHy).get(0).getProfile()==null,
        "An ordinary raw link does not translate Hysteria pin to Xray pin");
      need(rbRows.get(6).getNativeConfig().contains("vpn.example.test"),"IKEv2 keeps verified identity");
      need(rbRows.get(7).getNativeConfig().contains("vpn.example.test:444"),"AnyConnect port honored");
      var rbL2tp=new org.json.JSONArray(rbRows.get(8).getNativeConfig());
      need(rbL2tp.length()==4&&rbL2tp.getString(0).equals("vpn.example.test")&&rbL2tp.getString(1).equals("fixture user")&&rbL2tp.getString(2).equals(" literal + pass ")&&rbL2tp.getString(3).equals(" literal psK "),"Rebecca real L2TP schema preserves literal credentials; no internal port passed to engine");
      need(rbRows.get(13).getNativeConfig().contains("testing")&&!rbRows.get(13).getNativeConfig().contains("<auth-user-pass>"),"OpenVPN separates login and checks imported directives");
      need(rbRows.get(14).getNativeConfig()==null&&blocked==0,"Foreign VPN file not requested");
      var wgOut=XraySubscription.INSTANCE.checkedOutbound(new org.json.JSONObject(rbRows.get(0).getProfile().substring("ava-outbound:".length())));
      var wgSettings=wgOut.getJSONObject("settings");
      need(wgSettings.getBoolean("noKernelTun")&&wgSettings.getJSONArray("peers").getJSONObject(0).getString("endpoint").equals("vpn.example.test:51820"),"Xray WireGuard uses userspace and exact endpoint");
      need(!com.avatun.mobile.WireGuardXrayProfile.INSTANCE.supportsIpv6(wgOut),"IPv4-only WireGuard does not advertise IPv6");
      var dualWg=new org.json.JSONObject(wgOut.toString());
      dualWg.getJSONObject("settings").getJSONArray("address").put("2001:db8::23/128");
      dualWg.getJSONObject("settings").getJSONArray("peers").getJSONObject(0).getJSONArray("allowedIPs").put("::/0");
      need(com.avatun.mobile.WireGuardXrayProfile.INSTANCE.supportsIpv6(dualWg),"Dual-stack WireGuard retains IPv6");

      var runtimeWg=com.avatun.mobile.WireGuardXrayProfile.INSTANCE.runtimeOutbound(wgOut,h->{
        need(h.equals("vpn.example.test"),"resolve only WireGuard endpoint host");
        try{return List.of(java.net.InetAddress.getByName("2001:db8::1"),java.net.InetAddress.getByName("192.0.2.23"));}catch(Exception e){throw new AssertionError(e);}
      });
      need(runtimeWg.getJSONObject("settings").getJSONArray("peers").getJSONObject(0).getString("endpoint").equals("192.0.2.23:51820"),"WireGuard runtime bootstrap chooses numeric IPv4");
      need(wgSettings.getJSONArray("peers").getJSONObject(0).getString("endpoint").equals("vpn.example.test:51820"),"stored WireGuard hostname untouched");
      need(com.avatun.mobile.WireGuardXrayProfile.INSTANCE.runtimeOutbound(runtimeWg,h->{throw new AssertionError("literal endpoint must bypass lookup");}).toString().equals(runtimeWg.toString()),"numeric WireGuard endpoint preserved");
      try{com.avatun.mobile.WireGuardXrayProfile.INSTANCE.runtimeOutbound(wgOut,h->List.of());throw new AssertionError("missing underlay DNS must fail");}catch(IllegalStateException expected){}

      need(rbRows.get(5).getNativeConfig().contains("[Interface]")&&rbRows.get(5).getProfile()==null,"Independent native WireGuard preserved");
      need(XraySubscription.INSTANCE.parse(wgUri).get(0).getKind().equals("WireGuard"),"Generic WG remains native");
      need(XraySubscription.INSTANCE.parse(wgOut.toString()).get(0).getKind().equals("WIREGUARD_XRAY"),"Xray JSON remains independently selectable");
      wgSettings.put("untrustedOption",true);
      need(XraySubscription.INSTANCE.parse(wgOut.toString()).get(0).getProfile()==null,"Untrusted WG outbound fields rejected");
      // Serialize exactly what the RN bridge passes to encrypted selection storage;
      // includes every imported native kind, including the new L2TP row.
      var cacheRows=new org.json.JSONArray();
      for(var row:rbRows){
        var json=new org.json.JSONObject().put("name",row.getName()).put("kind",row.getKind())
          .put("profile",row.getProfile()==null?org.json.JSONObject.NULL:row.getProfile());
        if(row.getNativeConfig()!=null)json.put("nativeConfig",row.getNativeConfig());
        cacheRows.put(json);
      }
      com.avatun.mobile.XraySelectionRowsKt.validateCachedSubscriptionRows(cacheRows);
      var storedL2=new org.json.JSONObject().put("name","Fixture").put("kind","L2TP/IPsec").put("profile",org.json.JSONObject.NULL);
      for(String invalid:List.of("[\"vpn.example.test\",\"alice\",\"fixture\"]","[\"vpn.example.test\",\"alice\",\"fixture\",\"\"]","[\"https://vpn.example.test\",\"alice\",\"fixture\",\"psk\"]")){
        try{
          com.avatun.mobile.XraySelectionRowsKt.validateCachedSubscriptionRows(new org.json.JSONArray().put(storedL2.put("nativeConfig",invalid)));
          throw new AssertionError("Invalid cached L2TP must not persist");
        }catch(IllegalArgumentException expected){}
      }
      System.out.println("Encrypted selection's production validation accepts all imported rows and rejects incomplete L2TP");
      System.out.println("Rebecca both feeds, L2TP/IPsec credential and port guards, independent WireGuard engines and HTTPS host guards passed");
      // Direct file and paste entry share the exact Kotlin importer exposed by AvaOpenVpn.prepareProfile.
      String ca="<ca>\nSYNTHETIC\n</ca>\n";
      String baseVpn="client\ndev tun\nremote vpn.example.test 443 tcp-client\n"+ca;
      String inline=baseVpn+"auth-user-pass [inline]\n<auth-user-pass>\nfixture user\n p@ss+word \n</auth-user-pass>\n";
      var local=com.avatun.mobile.OpenVpnProfileKt.importOpenVpnProfile("\uFEFF"+inline.replace("\n","\r\n"),null,true);
      need(local!=null&&local.getKind().equals("OpenVPN TCP")&&local.getUsername().equals("fixture user")&&local.getPassword().equals(" p@ss+word "),"Inline credentials preserve exact characters and remote-level TCP");
      need(!local.getConfig().contains("p@ss+word")&&local.getConfig().contains("auth-user-pass")&&local.getConfig().contains("remote-cert-tls server"),"Secrets extracted and server-role verification required");
      var same=com.avatun.mobile.OpenVpnProfileKt.importOpenVpnProfile(local.getConfig(),null,true);
      need(same!=null&&same.getConfig().equals(local.getConfig()),"Normalized profile idempotence for encrypted saved slots");
      var plain=XraySubscription.INSTANCE.fetch(link.replace(path,"/direct.ovpn")).getRows();
      need(plain.size()==1&&plain.get(0).getKind().equals("OpenVPN TCP")&&plain.get(0).getNativeConfig()!=null,"Direct OVPN download through actual subscription fetch");
      var embedded=XraySubscription.INSTANCE.parse(data64(inline)).get(0);
      need(new org.json.JSONArray(embedded.getNativeConfig()).getString(2).equals(" p@ss+word "),"Base64 OVPN profile carries exact password");
      String block="client\ndev tun\n<connection>\nremote vpn.example.test 443\nproto tcp-client\n</connection>\nca [inline]\n"+ca;
      var connection=com.avatun.mobile.OpenVpnProfileKt.importOpenVpnProfile(block,null,true);
      need(connection!=null&&connection.getKind().equals("OpenVPN TCP")&&connection.getConfig().contains("remote vpn.example.test 443 tcp-client"),"Simple remote block retains transport and resolves inline CA");
      String implicit="client\ndev tun\nport 1195\nremote vpn.example.test\n"+ca;
      var defaults=com.avatun.mobile.OpenVpnProfileKt.importOpenVpnProfile(implicit,null,true);
      need(defaults!=null&&defaults.getKind().equals("OpenVPN UDP")&&defaults.getRemotes().get(0).getPort()==1195,"Implicit protocol and global port honored");
      for(String invalid:List.of(baseVpn+"script-security 2\nup /tmp/bad\n",baseVpn+"auth-user-pass /tmp/credentials\n",baseVpn+"remote-cert-tls client\n",
        baseVpn+"allow-compression yes\n",baseVpn+"tls-version-min 1.0\n",baseVpn+"auth-user-pass [inline]\n",baseVpn+"ca /tmp/evil.crt\n",baseVpn+"ca [inline]\nca [inline]\n",
        inline+"<auth-user-pass>\nother\nsecret\n</auth-user-pass>\n",baseVpn+"<connection>\nremote other.example.test 1194 udp\nexplicit-exit-notify 1\n</connection>\n"))
        need(com.avatun.mobile.OpenVpnProfileKt.importOpenVpnProfile(invalid,null,true)==null,"Unsafe/ambiguous OVPN rejected");
      need(com.avatun.mobile.OpenVpnProfileKt.importOpenVpnProfile(baseVpn.replace(ca,""),null,true)==null,"Missing trust anchor fails closed");
      System.out.println("Standalone and base64 OVPN, inline credentials, implicit/remote TCP UDP, connection blocks and TLS/script guards passed");
      var direct=XraySubscription.INSTANCE.fetch(link);
      var rows=direct.getRows();
      need("upload=10;download=20;total=100;expire=0".equals(direct.getUsage()),"Only valid numeric account usage survives");
      need(XraySubscription.INSTANCE.sanitizedUsage("total=10; total=11")==null,"Conflicting usage fields are ambiguous");
      need("upload=0;download=1".equals(XraySubscription.INSTANCE.sanitizedUsage("upload=0; download=1; total=-1; expire=9999999999999999")),"Invalid usage fields are ignored");
      var kinds=rows.stream().map(XraySubscription.Row::getKind).toList();
      need(kinds.equals(List.of("OpenConnect","L2TP/IPsec","L2TP/IPsec","L2TP/IPsec","L2TP/IPsec","SSTP","IKEv2","SSH","TROJAN","TROJAN","OpenVPN UDP","OpenVPN TCP","WireGuard","AmneziaWG")),"Mixed profile kinds: "+kinds);
      need(rows.stream().noneMatch(r->r.getName().contains("synthetic-password")),"Credentials cannot become row names");
      need(rows.stream().filter(r->r.getKind().equals("TROJAN")).allMatch(r->r.getProfile()!=null&&r.getNativeConfig()==null),"Genuine Trojan preserved");
      var mmdL2tp=rows.stream().filter(r->r.getKind().equals("L2TP/IPsec")).toList();
      need(mmdL2tp.size()==4&&mmdL2tp.get(0).getNativeConfig()==null&&mmdL2tp.get(2).getNativeConfig()==null&&mmdL2tp.get(3).getNativeConfig()==null&&mmdL2tp.stream().allMatch(r->r.getProfile()==null),"Incomplete/ambiguous L2TP stays metadata; never dial as Trojan");
      var l2tpArgs=new org.json.JSONArray(mmdL2tp.get(1).getNativeConfig());
      need(l2tpArgs.length()==4&&l2tpArgs.getString(0).equals(host)&&l2tpArgs.getString(1).equals("fixture")&&l2tpArgs.getString(2).equals("p+a ss")&&l2tpArgs.getString(3).equals("Ab12Cd34Ef56Gh78"),"Verified MMD decodes literal L2TP PSK and password; strips exact generated-key usage suffix");
      String unverifiedL2tp="trojan://test@vpn.example.test:1701#L2TP%2FIPsec%20user=fixture%20pass=test%20psk=secret";
      var unsafeL2tp=XraySubscription.INSTANCE.parse(unverifiedL2tp).get(0);
      need(unsafeL2tp.getKind().equals("L2TP/IPsec")&&unsafeL2tp.getNativeConfig()==null&&unsafeL2tp.getProfile()==null&&!XraySubscription.INSTANCE.isShareLink(unverifiedL2tp)&&!unsafeL2tp.getName().contains("secret"),"Unverified standalone carrier cannot yield native L2TP credentials or a Trojan runtime profile");
      need(rows.stream().filter(r->r.getKind().equals("SSH")).allMatch(r->r.getNativeConfig().contains("2020")&&r.getProfile()==null),"SSH is a single dedicated native proxy record");
      need(rows.stream().filter(r->r.getKind().startsWith("OpenVPN")).allMatch(r->r.getNativeConfig().contains("synthetic-password")&&r.getNativeConfig().contains("<tls-crypt>")&&!r.getNativeConfig().contains("FRIENDLY_NAME")),"Both authenticated OpenVPN profiles copied after certificate guard");
      need(rows.stream().filter(r->r.getKind().equals("WireGuard")).allMatch(r->r.getNativeConfig().contains("PersistentKeepalive")),"WG complete");
      need(rows.stream().filter(r->r.getKind().equals("AmneziaWG")).allMatch(r->r.getNativeConfig().contains("H4 = 4")&&r.getNativeConfig().contains("DNS")),"AWG complete");
      need(blocked==0,"No unrelated config requests");
      path="/ava/mmd/sub/"+"A".repeat(43);
      String proxy="https://127.0.0.1:"+s.getAddress().getPort()+path;
      need(XraySubscription.INSTANCE.fetch(proxy).getRows().stream().map(XraySubscription.Row::getKind).toList().equals(kinds),"Opaque Ava facade uses identical protocol import");
      link=proxy;
      foreign=true;
      var mismatched=XraySubscription.INSTANCE.fetch(link).getRows();
      need(mismatched.stream().filter(r->r.getKind().startsWith("OpenVPN ")).allMatch(r->!r.getNativeConfig().contains("synthetic-password")),"Credential cannot be sent to a different remote host");
      broken=true;
      try{XraySubscription.INSTANCE.fetch(link);throw new AssertionError("Must not return partial good list");}
      catch(Throwable e){need(e instanceof XraySubscription.ImportError failure&&failure.getCode().equals("E_MMD_DOWNLOAD"),"Partial refresh preserves last verified list");}
      System.out.println("MMD mixed TLS import, L2TP/IPsec PSK verification, full configs, strict hosts, dedupe and refresh tests passed");
    }finally{s.stop(0);}
  }
}
JAVA
"$j/keytool" -genkeypair -alias fixture -keyalg RSA -keysize 2048 -validity 1 -storetype PKCS12 \
  -keystore "$d/fixture.p12" -storepass fixturepass -keypass fixturepass -dname CN=fixture.invalid -ext SAN=ip:127.0.0.1 >/dev/null 2>&1
"$j/javac" --add-modules jdk.httpserver -d "$d" -cp "$cp" "$d/android/net/Uri.java" "$d/android/util/Base64.java" "$d/android/util/Log.java" "$d/MixedCheck.java"
if [ -n "${AVA_TEST_REBECCA_URL:-}" ]; then
  "$j/java" --add-modules jdk.httpserver -cp "$cp" MixedCheck "$d/fixture.p12"
  exit
fi
"$j/java" --add-modules jdk.httpserver -Djavax.net.ssl.trustStore="$d/fixture.p12" -Djavax.net.ssl.trustStorePassword=fixturepass -cp "$cp" MixedCheck "$d/fixture.p12"

"$j/java" --add-modules jdk.httpserver -cp "$cp" MixedCheck "$d/fixture.p12" untrusted
