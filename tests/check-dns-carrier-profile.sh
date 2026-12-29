#!/bin/bash
# Strict DNST URL/WhiteDNS/SlipNet and real XraySubscription importer fixtures.
# No live DNS queries, credentials or Android service changes.
set -euo pipefail
cd "$(dirname "$0")/.."
gradle=${GRADLE_USER_HOME:-"$HOME/.gradle"}/caches/modules-2/files-2.1
jar() { find "$gradle" -name "$1" -print -quit; }
stdlib=$(jar kotlin-stdlib-2.1.20.jar)
json=$(jar json-20230227.jar)
compiler="$(jar kotlin-compiler-embeddable-2.1.20.jar):$stdlib:$(jar kotlin-script-runtime-2.1.20.jar):$(jar trove4j-1.0.20200330.jar):$(jar annotations-13.0.jar):$(jar kotlinx-coroutines-core-jvm-1.8.0.jar)"
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
classes="${AVA_TEST_CLASSES:-$PWD/android/app/build/tmp/kotlin-classes/debug}"
cp="$classes:$stdlib:$json:$(jar okhttp-4.9.2.jar):$(jar okio-jvm-2.9.0.jar):${ANDROID_HOME:?}/platforms/android-36/android.jar"
wireguard=$(find "$PWD/android/vendor-maven/com/wireguard" -name 'tunnel-*.aar' -print | head -1)
if [ -n "$wireguard" ]; then unzip -p "$wireguard" classes.jar > "$d/wireguard.jar"; cp="$cp:$d/wireguard.jar"; fi
# Use generated test-only trust pin (never the production key).
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=fixture.example.test' -keyout "$d/key.pem" -out "$d/cert.pem" >/dev/null 2>&1
cat > "$d/AvaDnsSupport.kt" <<'KOTLIN'
package com.avatun.mobile
internal object AvaDnsSupport {
    var enabled = true
    fun available(kind: String): Boolean = enabled && kind != "absent"
}
KOTLIN
cat > "$d/AvaSingSupport.kt" <<'KOTLIN'
package com.avatun.mobile
internal object AvaSingSupport {
    fun available() = false
    fun hysteriaAvailable() = false
}
internal object BuildConfig { const val AVA_NAIVE = true }
KOTLIN
mkdir -p "$d/android/net" "$d/android/util"
cat > "$d/android/net/Uri.java" <<'JAVA'
package android.net;
public final class Uri {
  private final java.net.URI value;
  private Uri(String text){value=java.net.URI.create(text);}
  public static Uri parse(String s){return new Uri(s);}
  public String getFragment(){return value.getFragment();}
  public static String decode(String s){return java.net.URLDecoder.decode(s,java.nio.charset.StandardCharsets.UTF_8);}
  public java.util.Set<String> getQueryParameterNames(){
    java.util.Set<String> result=new java.util.HashSet<>();
    if(value.getQuery()!=null) for(String p:value.getQuery().split("&"))result.add(p.split("=",2)[0]);
    return result;
  }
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
  public static final int DEFAULT=0, URL_SAFE=8;
  public static byte[] decode(String s,int flags){
    return (flags==8?java.util.Base64.getUrlDecoder():java.util.Base64.getDecoder()).decode(s);
  }
}
JAVA
"${JAVA_HOME:?}/bin/javac" -d "$d" "$d/android/net/Uri.java" "$d/android/util/Base64.java"
cat > "$d/TestDns.kt" <<'KOTLIN'
package com.avatun.mobile
import org.json.JSONObject
import org.json.JSONArray
import java.util.Base64
import java.io.File
fun main(args:Array<String>) {
    val key="ab".repeat(32)
    fun parse(link:String)=checkNotNull(DnsCarrierProfile.parse(link)) { "fixture import failed" }
    fun share(obj:JSONObject, scheme:String="dnst")="$scheme://"+Base64.getUrlEncoder().withoutPadding().encodeToString(obj.toString().toByteArray())
    fun envelope(kind:String, vararg fields:Pair<String,Any>):JSONObject=JSONObject().put("tag","Fixture").put("transport",
        JSONObject().put("type",kind).put("domain","dns.example.test").apply { fields.forEach {put(it.first,it.second)} })
        .put("resolvers",JSONArray(listOf("192.0.2.53:5353")))
    fun white(kind:String, server:JSONObject, extra:JSONObject=JSONObject()):String=share(
        JSONObject().put("schema","whitedns.profile").put("version",1).put("import_type",kind)
            .put("profile",extra.put("name","Fixture").put("server",server).put("resolvers",JSONArray(listOf("192.0.2.53:5353")))),kind)
    val dnst = "dnst://dns.example.test/dnstt/socks?pubkey=$key&user=fixture&password=p%2Bss#Fixture"
    val p=parse(dnst);check(p.kind=="dnstt"&&p.config.getJSONArray("resolvers").length()==0)
    check(p.config.getJSONObject("backend").getString("password")=="p+ss")
    val cert=File(args[0]).readText()
    val soarKey=Base64.getEncoder().encodeToString(ByteArray(32){(it+1).toByte()})
    val fixtures=listOf(
        dnst,
        share(envelope("vaydns","pubkey" to key,"clientid_size" to 2,"record_type" to "cname").put("backend",JSONObject().put("type","socks"))),
        share(envelope("slipstream","cert" to cert,"authoritative" to true).put("backend",JSONObject().put("type","socks"))),
        "dnst://dns.example.test/masterdns/socks?mkey=fixture-key&encryption=5#Fixture",
        white("stormdns",JSONObject().put("domain","dns.example.test").put("encryption_key","fixture-key").put("encryption_method",4)),
        white("cottendns",JSONObject().put("domain","dns.example.test").put("encryption_key","fixture-key").put("encryption_method",3),
            JSONObject().put("cottenSettings",JSONObject().put("transportMode","udp").put("deliveryMode","txt"))),
        white("soar",JSONObject().put("domain","dns.example.test").put("public_key",soarKey),
            JSONObject().put("soarSettings",JSONObject().put("transport","auto").put("discovery",false)))
    )
    val expected=listOf("DNSTT","VayDNS","SlipStream","MasterDNS","StormDNS","CottenDNS","Soar")
    fixtures.forEachIndexed { i, link ->
        val profile=parse(link);check(profile.displayKind==expected[i])
        check(parse(profile.canonicalLink()).config.toString()==profile.config.toString())
    }
    fun nestedWhite(kind:String, server:JSONObject, name:String, extra:JSONObject=JSONObject()):JSONObject=
        JSONObject().put("schema","whitedns.profile").put("version",1).put("profile",
            extra.put("id","Fixture:$kind").put("name",name).put("server",server).apply{if(kind!="soar")put("engine",kind)})
    val cottenWhite=nestedWhite("cottendns",JSONObject().put("domain","c.example.test").put("encryption_key","fixture-key").put("encryption_method",3),"CottenMax-IR",
        JSONObject().put("resolvers",JSONArray(listOf("192.0.2.53:53"))))
    val masterWhite=nestedWhite("masterdns",JSONObject().put("domain","m.example.test").put("encryption_key","fixture-key").put("encryption_method",1),"MasterDnsVPN-IR")
    val soarWhite=nestedWhite("soar",JSONObject().put("domain","account.s.example.test").put("public_key",soarKey),"Soar-IR",
        JSONObject().put("resolvers",JSONArray(listOf("192.0.2.53"))).put("soarSettings",JSONObject().put("transport","auto").put("discovery",true)
            .put("discoveryWant",2).put("discoveryConcurrency",2).put("discoveryPaceMs",1000).put("country","IR").put("safeQName",101).put("maxQName",253)
            .put("maxAnswer",1232).put("holdMs",500).put("maxInflight",128).put("maxPathWindow",32).put("maxStreams",128)
            .put("streamWindowKiB",256).put("sendBufferKiB",64).put("sessionIdleSeconds",90).put("dialTimeoutSeconds",90)))
    val whiteLinks=listOf(share(cottenWhite,"cottendns"),share(masterWhite,"masterdns"),share(soarWhite,"soar"))
    val whiteRows=XraySubscription.parse(whiteLinks.joinToString("\n"))
    check(whiteRows.size==3&&whiteRows.all{it.profile!=null})
    check(XraySubscription.parse(Base64.getEncoder().encodeToString(whiteLinks.joinToString("\n").toByteArray())).size==3)
    check(parse(whiteLinks[0]).config.getJSONObject("options").getString("TUNNEL_MODE")=="cottenmax")
    check(parse(whiteLinks[1]).config.getInt("encryption")==1)
    check(!parse(whiteLinks[1]).config.getJSONObject("options").getBoolean("MICRO_BURST_TEST_ENABLED"))
    check(parse(whiteLinks[1]).config.getJSONArray("resolvers").length()==0)
    check(parse(whiteLinks[2]).config.getJSONObject("soar").getBoolean("discovery"))
    check(parse(whiteLinks[2]).config.getJSONObject("soar").getString("country")=="IR")
    check(DnsCarrierProfile.parseJson(soarWhite)?.kind=="soar")
    check(DnsCarrierProfile.parseJson(masterWhite)?.kind=="masterdns")
    val contradict=JSONObject(masterWhite.toString());contradict.getJSONObject("profile").put("engine","cottendns")
    check(DnsCarrierProfile.parse(share(contradict,"masterdns"))==null)
    val explicitLegacy=JSONObject(cottenWhite.toString());explicitLegacy.getJSONObject("profile").getJSONObject("server").put("tunnel_mode","legacy")
    check(parse(share(explicitLegacy,"cottendns")).config.optJSONObject("options")?.optString("TUNNEL_MODE")!="cottenmax")
    whiteLinks.forEach{val p=parse(it);check(parse(p.canonicalLink()).config.toString()==p.config.toString())}
    // A caller may supply authorized private raw and /info feeds. Do not
    // print profile contents or credentials; verify only counts and kinds.
    System.getenv("AVA_WHITEDNS_RAW")?.let{path->
        val live=XraySubscription.parse(File(path).readText()).filter{it.kind in setOf("CottenDNS","MasterDNS","Soar")}
        check(live.size==3&&live.all{it.profile!=null})
        println("Actual raw WhiteDNS: 3 selectable native rows")
    }
    System.getenv("AVA_WHITEDNS_INFO")?.let{path->
        val canonical=checkNotNull(RebeccaSubscription.canonicalLinks(File(path).readText()))
        val live=XraySubscription.parse(canonical).filter{it.kind in setOf("CottenDNS","MasterDNS","Soar")}
        check(live.size==3&&live.all{it.profile!=null})
        println("Actual /info WhiteDNS: 3 selectable native rows")
    }
    val provider=parse(whiteLinks[0])
    val override=DnsCarrierProfile.withResolverPreference(provider,JSONObject().put("resolvers",JSONArray(listOf("198.51.100.53:53"))))
    check(DnsCarrierProfile.resolverIdentity(provider)==DnsCarrierProfile.resolverIdentity(override))
    check(DnsCarrierProfile.restoreDefaultResolvers(override).config.getJSONArray("resolvers").toString()==provider.config.getJSONArray("resolvers").toString())
    val changedName=JSONObject(cottenWhite.toString());changedName.getJSONObject("profile").put("name","CottenMax-Renamed")
    check(DnsCarrierProfile.resolverIdentity(parse(share(changedName,"cottendns")))==DnsCarrierProfile.resolverIdentity(provider))
    val encrypted=share(envelope("vaydns","pubkey" to key).put("resolvers",JSONArray(listOf(
        "https://resolver.example.test/dns-query","tls://resolver.example.test:853","192.0.2.53:53"))))
    val encryptedProfile=parse(encrypted)
    check(encryptedProfile.config.getJSONArray("resolvers").getString(0)=="https://resolver.example.test/dns-query")
    check(encryptedProfile.config.getJSONArray("resolvers").getString(1)=="tls://resolver.example.test:853")
    check(!encryptedProfile.config.has("resolver_ips"))
    check(DnsCarrierProfile.encryptedResolverHost("https://resolver.example.test:443/dns-query")=="resolver.example.test")
    for(uri in listOf("https://user@resolver.example.test/dns-query","https://resolver.example.test/other",
        "https://resolver.example.test/dns-query?x=1","https://resolver.example.test/dns-query#fragment",
        "tls://resolver.example.test/","tls://resolver.example.test:65536","http://resolver.example.test/dns-query",
        "https://127.0.0.1/dns-query"))check(DnsCarrierProfile.encryptedResolverHost(uri)==null)
    check(DnsCarrierProfile.parse(share(envelope("dnstt","pubkey" to key,"resolver_ips" to JSONObject().put("https://resolver.example.test/dns-query","192.0.2.53"))))==null)
    check(DnsCarrierProfile.parse(share(envelope("masterdns","mkey" to "fixture","encryption" to 5)
        .put("resolvers",JSONArray(listOf("https://resolver.example.test/dns-query")))))==null)
    // Current rb readable CottenMax contract; all credentials here are synthetic.
    val maxKey="ab01cd23ef45ab67"
    val maxLink="cottendns://max.example.test:53?key=$maxKey&mode=SOCKS5&tunnel_mode=cottenmax#MaxFixture"
    val max=parse(maxLink)
    check(max.kind=="cottendns" && max.title=="MaxFixture" && max.domain=="max.example.test")
    check(max.config.getString("mkey")==maxKey && !max.config.has("encryption"))
    check(max.config.getJSONObject("options").getString("TUNNEL_MODE")=="cottenmax")
    check(max.config.getJSONArray("resolvers").length()==0 && !max.config.has("system_resolvers"))
    check(parse(max.canonicalLink()).config.similar(max.config))
    check(parse(maxLink.replace(":53","")).config.similar(max.config))
    val maxRow=XraySubscription.parse(maxLink).single()
    check(maxRow.kind=="CottenDNS" && maxRow.name=="MaxFixture" && maxRow.nativeConfig==null)
    check(parse(maxRow.profile!!).config.similar(max.config))
    check(XraySubscription.isShareLink(maxLink))
    check(parse(maxLink.replace("#MaxFixture","#$maxKey")).title=="CottenDNS")
    val maxHints=checkNotNull(DnsCarrierProfile.parse(maxLink,listOf("192.0.2.53:53")))
    check(maxHints.config.getJSONArray("resolvers").getString(0)=="192.0.2.53:53")
    for(bad in listOf(
        maxLink.replace(":53",":5353"), maxLink.replace("max.example.test","127.0.0.1"),
        maxLink.replace("max.example.test","fixture@max.example.test"),
        maxLink.replace("tunnel_mode=cottenmax","tunnel_mode=legacy"),
        maxLink.replace("mode=SOCKS5","mode=TCP"),
        maxLink.replace("key=$maxKey","key="),
        maxLink.replace("key=$maxKey","key=a%0Ab"),
        maxLink.replace("#MaxFixture","&key=duplicate#MaxFixture"),
        maxLink.replace("#MaxFixture","&resolver_ips=192.0.2.53#MaxFixture"),
        maxLink.replace("#MaxFixture","&encryption=1#MaxFixture"),
        maxLink.replace("#MaxFixture","&insecure=true#MaxFixture"),
        maxLink.replace(":53?",":53/extra?"),
        share(envelope("cottendns","mkey" to maxKey)),
        share(envelope("cottendns","mkey" to maxKey,"options" to JSONObject().put("TUNNEL_MODE","legacy"))),
        share(envelope("cottendns","mkey" to maxKey,"options" to JSONObject().put("TUNNEL_MODE","cottenmax").put("RESOLVER_TRANSPORT","doh"))),
        share(envelope("cottendns","mkey" to maxKey,"options" to JSONObject().put("TUNNEL_MODE","cottenmax"),"encryption" to 0))
    )) check(DnsCarrierProfile.parse(bad)==null)
    val lines=fixtures.joinToString("\n")
    val rows=XraySubscription.parse(lines)
    check(rows.map {it.kind}==expected);check(rows.all { it.profile?.startsWith("dnst://")==true && it.nativeConfig==null })
    val jsonRow=XraySubscription.parse(envelope("dnstt","pubkey" to key).toString()).single()
    check(jsonRow.profile!=null&&jsonRow.kind=="DNSTT")
    val withHints=XraySubscription.parse("$dnst\n192.0.2.1:5353\n[2001:db8::1]:53\n").single()
    check(parse(withHints.profile!!).config.getJSONArray("resolvers").length()==2)
    val slipnet= "slipnet://"+Base64.getEncoder().encodeToString(listOf("28","dnstt","Home","dns.example.test","192.0.2.53:53:0","0","5000","bbr","1080","127.0.0.1","0",key,"","").joinToString("|").toByteArray())
    check(parse(slipnet).config.getJSONArray("resolvers").getString(0)=="192.0.2.53:53")
    for(bad in listOf(
        dnst.replace("pubkey=$key","pubkey=bad"),
        dnst.replace("/socks?","/ssh?"),
        dnst.replace("user=fixture&password=p%2Bss","user=fixture"),
        dnst.replace("#Fixture","&system_resolvers=1.1.1.1#Fixture"),
        dnst.replace("#Fixture","&insecure=true#Fixture"),
        dnst.replace("#Fixture","&pubkey=$key#Fixture"),
        "dnst://dns.example.test/masterdns/socks?mkey=fixture-key&encryption=2",
        share(envelope("slipstream","cert" to "MIIBkTCB")),
        share(envelope("dnstt","pubkey" to key).put("resolvers",JSONArray(listOf("resolver.example.test")))),
        share(envelope("dnstt","pubkey" to key).put("resolvers",JSONArray(listOf("8.8.8.8:65536")))),
        share(envelope("soar","pubkey" to soarKey,"soar" to JSONObject().put("discovery",true).put("discoveryWant",999))),
        share(envelope("cottendns","mkey" to "fixture","encryption" to 5,"options" to JSONObject().put("LISTEN_ADDRESS","0.0.0.0")))
    )) check(DnsCarrierProfile.parse(bad)==null)
    check(listOf("127.0.0.1","0.0.0.0","999.1.1.1","::1","ff00::1","https://dns.example.test","host.local").all { DnsCarrierProfile.resolver(it)==null })
    val badName=dnst.replace("#Fixture","#p%2Bss")
    check(parse(badName).title=="DNSTT")
    check(XraySubscription.isShareLink(dnst))
    AvaDnsSupport.enabled=false
    check(!XraySubscription.isShareLink(dnst))
    check(!XraySubscription.isShareLink(maxLink) && XraySubscription.parse(maxLink).single().profile==null)
    check(XraySubscription.parse(lines).all { it.profile==null && it.nativeConfig==null })
    println("DNS carrier strict standalone, canonical config, subscription rows, resolver hints, metadata-only gating passed")
}
KOTLIN
"${JAVA_HOME:?}/bin/java" -cp "$compiler" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
 -no-stdlib -no-reflect -Xfriend-paths="$classes" -classpath "$d:$cp" -d "$d/test.jar" \
 android/app/src/main/java/com/avatun/mobile/{DnsCarrierProfile,XraySubscription,XraySelectionRows}.kt "$d/"*.kt
"${JAVA_HOME:?}/bin/java" -cp "$d/test.jar:$d:$cp" com.avatun.mobile.TestDnsKt "$d/cert.pem"

# Exercise a real HTTPS synthetic Rebecca /info negotiation, with production
# fetch code from the compiled test jar and pre-existing application classes.
AVA_TEST_CLASSES="$d/test.jar:$classes" bash tests/check-mmd-import.sh
