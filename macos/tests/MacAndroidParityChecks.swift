import Foundation

private final class TestVault:ProfileVault {
    var blob:Data?
    func read()throws->Data?{blob}
    func write(_ data:Data)throws{blob=data}
}
@main struct MacAndroidParityChecks {
    @MainActor static func main() async throws {
        let host="test.example.invalid",key=String(repeating:"1",count:64)
        let links=[
            "anytls://fixture@\(host):443?sni=\(host)",
            "tuic://11111111-2222-4333-8444-555555555555:fixture+secret@\(host):443?sni=\(host)",
            "shadowtls://outer@\(host):443?sni=\(host)&method=aes-128-gcm&ss_password=inner",
            "mieru://fixture:secret@\(host):443?transport=TCP",
            "tt://fixture:secret@\(host):443?sni=\(host)&h3=1",
            "sq://fixture:secret@\(host):443?sni=\(host)",
            "sudoku://fixture@\(host):443?packed=1",
            "wss://\(host):443?prefix=fixture&target=127.0.0.1%3A1080",
            "naive+https://fixture:secret@\(host):443?sni=\(host)"
        ]
        for link in links {
            let profile=try ClientProfile(link:link)
            precondition(profile.kind == .sing)
            let config=try profile.configuration(listenPort:10081,httpPort:10082,statsPort:10083,sshLocalToken:String(repeating:"a",count:43),amneziaPort:10084)
            let doc=try JSONSerialization.jsonObject(with:config) as! [String:Any]
            let out=doc["outbounds"] as! [[String:Any]]
            precondition(out.count==1 && out[0]["protocol"] as? String=="socks")
        }
        let pin=String(repeating:"1",count:64)
        let native=try ClientProfile(link:"hy2://fixture@"+host+":443?pinsha256="+pin+"&insecure=1")
        precondition(native.protocolName=="Hysteria2 Native")
        precondition((try? ClientProfile(link:"hy2-native://fixture@"+host+":443?insecure=1"))==nil)
        let invalid=[
            "anytls://s@\(host):443?insecure=1",
            "tuic://x:password@\(host):443",
            "wss://\(host):443?prefix=fixture&target=192.168.1.1%3A1080",
            "naive+https://abc%3Adef:secret@\(host):443",
            "mieru://fixture:secret@\(host):443?transport=TCP&protocol=UDP"
        ]
        for link in invalid {precondition((try? ClientProfile(link:link))==nil)}
        let certURL=ProcessInfo.processInfo.environment["AVA_FIXTURE_CERT"]
        guard let certURL,let der=try? Data(contentsOf:URL(fileURLWithPath:certURL)) else{fatalError("set AVA_FIXTURE_CERT")}
        let slip=String(decoding:try JSONSerialization.data(withJSONObject:["type":"slipstream","domain":"tunnel.example.invalid","cert":der.base64EncodedString(),"resolvers":["192.0.2.1"]]),as:UTF8.self)
        let dnsLinks=[
            "dnst://tunnel.example.invalid/dnstt/socks?pubkey=\(key)",
            "dnst://tunnel.example.invalid/vaydns/socks?pubkey=\(key)",
            "cottendns://tunnel.example.invalid:53?key=fixture&mode=SOCKS5&tunnel_mode=cottenmax",
            #"{ "type":"masterdns","domain":"tunnel.example.invalid","mkey":"fixture","encryption":5,"resolvers":["192.0.2.1"] }"#,
            #"{ "type":"stormdns","domain":"tunnel.example.invalid","mkey":"fixture","encryption":5,"resolvers":["192.0.2.1"] }"#,
            #"{ "type":"soar","domain":"tunnel.example.invalid","pubkey":"ERERERERERERERERERERERERERERERERERERERERERE=","resolvers":["192.0.2.1"] }"#,
            slip
        ]
        for link in dnsLinks {
            guard case let .dnsCarrier(p)=try ClientProfile(link:link) else{fatalError("carrier")}
            let edited=try p.withResolvers(["192.0.2.53","2001:db8::53"])
            let round=try MacDNSCarrierProfile.parse(edited.canonicalLink())
            precondition(round.resolvers==["192.0.2.53:53","[2001:db8::53]:53"])
        }
        precondition(MacDNSCarrierProfile.resolver("127.0.0.1")==nil)
        precondition(MacDNSCarrierProfile.resolver("0.0.0.0")==nil)
        precondition(MacLANProxy.privateAddress("192.168.1.1") && !MacLANProxy.privateAddress("0.0.0.0"))
        let rows=try FeedSupport.decode(Data(links.joined(separator:"\n").utf8))
        precondition(rows.links.count==links.count)
        let library=ProfileLibrary(vault:TestVault())
        let contents=FeedContents(links:[dnsLinks[2]],ignored:0)
        let ok=await library.importFeed("https://example.invalid/sub"){_ in contents}
        precondition(ok && library.data.profiles.count==1)
        let row=library.data.profiles[0]
        precondition(library.editProfile(row.id,name:"Synthetic",link:row.link,dnsResolvers:["192.0.2.53"]))
        let refresh=await library.importFeed("https://example.invalid/sub",refreshID:row.origin){_ in contents}
        precondition(refresh && library.data.profiles.count==1)
        guard case let .dnsCarrier(p)?=library.data.profiles[0].parsed else{fatalError("refresh")}
        precondition(p.resolvers==["192.0.2.53:53"])
        let encrypted="mlkem768x25519plus.native.1rtt."+String(repeating:"A",count:43)
        _=try ClientProfile(link:"vless://11111111-2222-4333-8444-555555555555@\(host):443?security=none&type=tcp&path=&encryption="+encrypted)
        precondition((try? ClientProfile(link:"vless://11111111-2222-4333-8444-555555555555@\(host):443?security=none&encryption=none"))==nil)
        _=try ClientProfile(link:"stunnel+tls://\(host):443?sni=\(host)&inner=socks5")
        precondition((try? ClientProfile(link:"stunnel+tls://\(host):443?sni=\(host)"))==nil)
        let initial=try ProxyProfile(link:"socks5://fixture:password@127.0.0.1:12345")
        let full=try MacFullXrayProfile.parse(MacFullXrayProfile.prefix+initial.editableJSON())
        let fullProfile=try ClientProfile(link:MacFullXrayProfile.prefix+full.text)
        let fullConfig=try fullProfile.configuration(listenPort:12346,httpPort:12347,statsPort:12348,ipv4Only:true)
        let xray=ProcessInfo.processInfo.environment["AVA_FIXTURE_XRAY"]
        if let xray {
            let p=Process(),pipe=Pipe();p.executableURL=URL(fileURLWithPath:xray);p.arguments=["run","-test","-config","stdin:"]
            p.standardInput=pipe;p.standardOutput=FileHandle.nullDevice;p.standardError=FileHandle.nullDevice
            try p.run();try pipe.fileHandleForWriting.write(contentsOf:fullConfig);try pipe.fileHandleForWriting.close()
            p.waitUntilExit();precondition(p.terminationStatus==0,"advanced Xray construction")
        }
        precondition((try? MacFullXrayProfile.parse(MacFullXrayProfile.prefix+#"{"outbounds":[{"protocol":"freedom","tag":"proxy"}]}"#))==nil)
        precondition((try? MacFullXrayProfile.parse(MacFullXrayProfile.prefix+#"{"outbounds":[],"inbounds":[]}"#))==nil)
        precondition(PanelFeedSupport.share("ssh://fixture:synthetic@example.invalid:22#SSH-test")?.credentials != nil)
        let soft=PanelFeedSupport.share("softether://fixture:synthetic@example.invalid:443/HUB?sstp=1&sni=example.invalid#SoftEther-test")
        precondition(soft?.credentials?.user=="fixture@HUB" && soft?.link.hasPrefix("softether-sstp:")==true)
        precondition(PanelFeedSupport.share("softether://fixture:synthetic@example.invalid:443/HUB?sstp=0")==nil)
        precondition(PanelFeedSupport.share("hy2://fixture@127.0.0.1:443")==nil)
        let quota="vless://11111111-2222-4333-8444-555555555555@a.a:17846?security=tls#"+("12 GB - 5 Day  مانده حجم و تاریخ".addingPercentEncoding(withAllowedCharacters:.urlFragmentAllowed) ?? "")
        precondition(PanelFeedSupport.quotaBannerLink(quota) != nil && PanelFeedSupport.share(quota)==nil)
        print("Mac parity fixtures: 9 AvaSing, 7 DNS profiles, negative validation, mixed feed, resolver persistence, native encryption, Stunnel, LAN scope PASS")
    }
}
