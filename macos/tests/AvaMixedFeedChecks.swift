import Foundation

@main struct AvaMixedFeedChecks {
    @MainActor static func main() async throws {
        let token=String(repeating:"A",count:43)
        let url=URL(string:"https://fixture.invalid:8765/sub/"+token)!
        let path=url.path, item=path+"/configs/wgc-5-0"
        let template="""
        <template id="subscription-data" data-sid="\(token)" data-sub-url="\(url)"></template>
        """
        let html=template+"""
        <a class="sub-config-btn" href="\(item)" download="wgc-5-0.conf">WireGuard</a>
        <a class="sub-config-btn" href="\(item)" download="wgc-5-0.conf">Duplicate</a>
        <a class="sub-config-btn" href="https://other.invalid\(item)" download="bad">Cross origin</a>
        <a class="sub-config-btn" href="\(path)/configs/%2e%2e" download="bad">Traversal</a>
        <a class="sub-config-btn" href="\(path)/configs/ovpn-7-udp?foreign=1" download="bad">Query</a>
        """
        let targets=try PanelFeedSupport.mmdDownloads(url,Data(html.utf8))
        precondition(targets?.map(\.path)==[item])
        let forged=try PanelFeedSupport.mmdDownloads(url,Data(html.replacingOccurrences(of:"fixture.invalid",with:"other.invalid").utf8))
        precondition(forged==nil)
        let wrapper="https://fixture.invalid/ava/mmd/sub/"+token
        do {_=try FeedSupport.checkedURL(wrapper);fatalError("legacy wrapper accepted")}
        catch let e as ProfileError {precondition(e.code=="feed-legacy-wrapper")}
        do {_=try FeedSupport.checkedURL("http://fixture.invalid/sub/"+token);fatalError("HTTP without opt-in")}
        catch let e as ProfileError {precondition(e.code=="feed-insecure")}
        let http=try FeedSupport.checkedURL("http://fixture.invalid/sub/"+token,allowHTTP:true)
        let https=URL(string:"https://fixture.invalid/sub/"+token)!
        precondition(SubscriptionIdentity.allowed(http,https))
        precondition(!SubscriptionIdentity.allowed(https,http))
        precondition(!SubscriptionIdentity.allowed(https,URL(string:"https://other.invalid/sub/"+token)!))
        precondition(!SubscriptionIdentity.allowed(https,URL(string:"https://fixture.invalid:9443/sub/"+token)!))
        let seed=Data(repeating:1,count:32)
        let id=SubscriptionIdentity.identifier(seed:seed,origin:http)!
        precondition(id.count==64 && id==SubscriptionIdentity.identifier(seed:seed,origin:https))
        precondition(id==SubscriptionIdentity.identifier(seed:seed,origin:URL(string:"https://fixture.invalid/sub/other")!))
        precondition(id != SubscriptionIdentity.identifier(seed:seed,origin:url))
        precondition(id != SubscriptionIdentity.identifier(seed:Data(repeating:2,count:32),origin:https))
        precondition(id != SubscriptionIdentity.identifier(seed:seed,origin:URL(string:"https://other.invalid")!))
        precondition(FeedUsage.parse("upload=0; download=1; total=100;expire=0")?.used==1)
        precondition(FeedUsage.parse("upload=0; total=100")?.used==nil)
        precondition(FeedUsage.parse("upload=x;upload=2;total=100")==nil)
        precondition(FeedUsage.parse("upload=9007199254740991;download=1;total=100")?.used==nil)
        let denial=HTTPURLResponse(url:https,statusCode:200,httpVersion:nil,headerFields:["X-Hwid-Max-Devices-Reached":"1"])!
        precondition(FeedSupport.hwidError(denial)=="feed-hwid-limit")
        let detail=HTTPURLResponse(url:https,statusCode:403,httpVersion:nil,headerFields:["Content-Type":"application/json"])!
        precondition(FeedSupport.hwidError(detail,body:Data(#"{"detail":"HWID header required"}"#.utf8))=="feed-hwid-required")
        let generic=HTTPURLResponse(url:https,statusCode:403,httpVersion:nil,headerFields:nil)!
        precondition(FeedSupport.hwidError(generic)==nil)

        let keyA=Data(repeating:1,count:32).base64EncodedString()
        let keyB=Data(repeating:2,count:32).base64EncodedString()
        let wg="""
        [Interface]
        PrivateKey = \(keyA)
        Address = 10.1.0.2/32
        [Peer]
        PublicKey = \(keyB)
        Endpoint = fixture.invalid:51820
        AllowedIPs = 0.0.0.0/0
        """
        var wc=URLComponents();wc.scheme="wireguard";wc.user=keyA;wc.host="fixture.invalid";wc.port=51820
        wc.queryItems=[URLQueryItem(name:"publickey",value:keyB),URLQueryItem(name:"address",value:"10.1.0.2/32"),
                       URLQueryItem(name:"allowedips",value:"0.0.0.0/0"),URLQueryItem(name:"reserved",value:"0,0,0")]
        wc.fragment="WG panel name"
        let wireguard=wc.string!
        precondition(PanelFeedSupport.wireguardLink(wireguard)?.title=="WG panel name")
        wc.queryItems?.append(URLQueryItem(name:"reserved",value:"1,0,0"))
        precondition(PanelFeedSupport.wireguardLink(wc.string!)==nil)
        let card="trojan://syntheticPass@fixture.invalid:587#SSTP%20user=test-account%20pass=syntheticPass"
        let v="vless://11111111-2222-4333-8444-555555555555@a.invalid:443?security=tls#A"
        let mixedBody=Data((v+"\n"+wireguard+"\n"+card).utf8)
        var requests=[URL]()
        let mixed=try await PanelFeedSupport.mmd(base:url,body:mixedBody){ target,accept,_ in
            requests.append(target)
            if accept=="text/html"{return Data(html.utf8)}
            return target.path==item ? Data(wg.utf8):nil
        }
        precondition(requests.count==2)
        precondition(mixed?.links.count==3)
        let sstp=mixed!.links.first{$0.hasPrefix("sstp://")}!
        precondition(!sstp.contains("syntheticPass"))
        precondition(mixed?.details[sstp]?.credentials?.user=="test-account")
        precondition(mixed?.details[sstp]?.credentials?.password=="syntheticPass")
        precondition(!mixed!.links.contains(where:{$0.hasPrefix("trojan://")}))
        do{
            _=try await PanelFeedSupport.mmd(base:url,body:mixedBody){ _,_,_ in nil}
            fatalError("unverified MMD accepted")
        } catch let e as ProfileError {precondition(e.code=="feed-download")}
        do{
            _=try await PanelFeedSupport.mmd(base:url,body:mixedBody){ _,accept,_ in accept=="text/html" ? Data(html.utf8):nil}
            fatalError("failed artifact accepted")
        } catch let e as ProfileError {precondition(e.code=="feed-download")}

        let ovpn="""
        client
        dev tun
        remote fixture.invalid 443
        remote fallback.invalid 8080
        proto tcp
        remote-cert-tls server
        auth-user-pass
        block-outside-dns
        pull-filter ignore "ping"
        setenv CLIENT_CERT 0
        setenv opt data-ciphers AES-256-GCM:AES-256-CBC:DES-EDE3-CBC
        cipher AES-256-CBC
        auth SHA256
        <ca>
        fixture
        </ca>
        <auth-user-pass>
        fixture-user
        fixture-password
        </auth-user-pass>
        """
        let ov=PanelFeedSupport.openVPN(ovpn,title:"Cake fixture")
        precondition(ov?.credentials?.password=="fixture-password" && ov?.title=="Cake fixture")
        precondition(ov?.link.contains("fixture-password")==false)
        let compatible=try OpenVPNProfile(text:ov!.link)
        precondition(compatible.document.contains("data-ciphers AES-256-GCM:AES-256-CBC"))
        precondition(compatible.document.contains("remote fallback.invalid 8080 tcp-client"))
        precondition(!compatible.document.contains("DES-EDE3-CBC"))
        precondition((try? OpenVPNProfile(text:ov!.link.replacingOccurrences(of:"SHA256",with:"SHA1")))==nil)
        precondition(PanelFeedSupport.openVPN(ovpn.replacingOccurrences(of:"remote-cert-tls server",with:""),title:nil)==nil)

        let info:[String:Any]=[
            "user":["username":"synthetic"],
            "openvpn":["profiles":[["body":ovpn,"remark":"Rebecca VPN"]]],
            "wireguard":["profiles":[["link":wireguard,"remark":"Unnamed WG"],["body":wg,"remark":"Same WG"]]],
            "ikev2":[["server":"fixture.invalid","port":500,"protocol":"ikev2","auth_mode":"password","username":"u","password":"p"]],
            "anyconnect":[["server":"fixture.invalid:443","port":443,"protocol":"anyconnect","auth_mode":"password","username":"u","password":"p","remark":"AnyConnect label"]],
            "l2tp":[["server":"fixture.invalid","port":1701,"password":"omitted"]],
            "pptp":[["server":"fixture.invalid"]]
        ]
        let json=try JSONSerialization.data(withJSONObject:info)
        let infoURL=PanelFeedSupport.rebeccaInfoURL(url)!
        precondition(infoURL.path==path+"/info")
        precondition(PanelFeedSupport.rebeccaDownloadURL(url,"https://other.invalid"+path+"/wg/a.conf",folder:"wg",suffix:".conf")==nil)
        precondition(PanelFeedSupport.rebeccaDownloadURL(url,path+"/wg/%2e%2e.conf",folder:"wg",suffix:".conf")==nil)
        precondition(PanelFeedSupport.rebeccaDownloadURL(url,path+"/wg/a.conf",folder:"wg",suffix:".conf") != nil)
        let rebecca=try await PanelFeedSupport.rebecca(base:url,body:Data((v+"\n"+wireguard).utf8)){ target,_,_ in target==infoURL ? json:nil}
        precondition(rebecca?.links.count==5)
        precondition(rebecca?.ignored==2)
        precondition(rebecca?.links.filter{(try? ClientProfile(link:$0))?.kind == .wireguard}.count==1)
        let any=rebecca!.links.first{$0.hasPrefix("openconnect://")}!
        precondition(rebecca?.details[any]?.title=="AnyConnect label")
        precondition(rebecca?.details[any]?.credentials?.password=="p")

        let pin=String(repeating:"ab",count:32)
        let hy="hysteria2://fixture@server.example.test:8443/?sni=front.example.test&obfs=salamander&obfs-password=synthetic&insecure=1&alpn=h3&fp=chrome&pinSHA256="+pin+"#Pinned"
        let wrong=hy.replacingOccurrences(of:pin,with:String(repeating:"bc",count:32))
        let export=Data("""
        [{"outbounds":[{"protocol":"hysteria","settings":{"version":2,"address":"server.example.test","port":8443},
        "streamSettings":{"network":"hysteria","security":"tls","hysteriaSettings":{"version":2,"auth":"fixture"},
        "tlsSettings":{"serverName":"front.example.test","alpn":["h3"],"fingerprint":"chrome","show":false,"pinnedPeerCertSha256":"\(pin)"},
        "finalmask":{"udp":[{"type":"salamander","settings":{"password":"synthetic"}}]}}}]}]
        """.utf8)
        let pinned=try await PanelFeedSupport.rebecca(base:url,body:Data((v+"\n"+hy+"\n"+wrong+"\n"+hy.replacingOccurrences(of:"fp=chrome",with:"fp=firefox")).utf8)){ target,_,_ in
            if target==infoURL{return json}
            if target.path==path+"/v2ray-json"{return export}
            return nil
        }
        let pinnedRows=pinned!.links.filter { $0.hasPrefix("ava-outbound:") }
        precondition(pinnedRows.count==1 && pinnedRows[0].contains(pin) && !pinnedRows[0].contains(String(repeating:"bc",count:32)))
        print("PASS  Rebecca Hysteria pinned export identity match; wrong pin not imported")
        let genericInfo:[String:Any]=[
            "anyconnect":[["server":"fixture.invalid","port":"443","username":"fixture","password":"testing"]],
            "sstp":[],"ikev2":[["address":"fixture.invalid","port":500,"username":"fixture","password":"testing"]]
        ]
        let genericJSON=try JSONSerialization.data(withJSONObject:genericInfo)
        let genericPage=Data("""
        <a href="ov/Native.ovpn?foreign=1">Rejected query</a>
        <a href="https://elsewhere.invalid\(path)/wg/foreign.conf">Rejected host</a>
        <a href="ov/Native.ovpn">Native</a><a href="wg/native.conf">WireGuard</a>
        """.utf8)
        var genericRequests=[URL]()
        let directPanel=try await PanelFeedSupport.rebecca(base:url,body:mixedBody){ target,accept,_ in
            genericRequests.append(target)
            if target==infoURL{return genericJSON}
            if accept=="text/html"{return genericPage}
            if target.path==path+"/ov/Native.ovpn"{return Data(ovpn.utf8)}
            if target.path==path+"/wg/native.conf"{return Data(wg.utf8)}
            return nil
        }
        precondition(genericRequests.count==4)
        precondition(directPanel?.links.count==6)
        precondition(genericRequests.allSatisfy{FeedSupport.sameOrigin(url,$0) && $0.query==nil})

        let wgMate=try await PanelFeedSupport.wgMate(base:url,body:Data(wireguard.utf8)){ target,accept,_ in
            if accept=="text/html"{return Data("<script>const a='wg-mate-sub-locale',b='wg-mate-locale';</script>".utf8)}
            if target.path=="/api/sub/"+token+"/openvpn.ovpn",target.query==nil{return Data(ovpn.utf8)}
            return nil
        }
        precondition(wgMate?.links.count==2)
        print("PASS  direct multi-protocol VPN files and WG-Mate isolated file import")
        #if AVA_STAGE
        var experimentalInfo=info
        experimentalInfo["l2tp"]=[
            ["server":"fixture.invalid","address":"fixture.invalid","port":1701,"ike_port":500,"natt_port":4500,"tunnel_port":1702,
             "username":"test user","password":" literal password ","ipsec_psk":" literal PSK ","remark":"literal PSK"],
            ["server":"fixture.invalid","address":"other.invalid","port":1701,"ike_port":500,"natt_port":4500,
             "username":"u","password":"password","ipsec_psk":"secret"],
            ["server":"fixture.invalid","port":1701,"ike_port":500,"natt_port":4600,
             "username":"u","password":"password","ipsec_psk":"secret"],
            ["server":"fixture.invalid","port":1701,"ike_port":500,"natt_port":4500,"ipsec_enable":false,
             "username":"u","password":"password","ipsec_psk":"secret"]
        ]
        let experimentalInfoJSON=try JSONSerialization.data(withJSONObject:experimentalInfo)
        let experimental=try await PanelFeedSupport.rebecca(base:url,body:Data(v.utf8),l2tpEnabled:true){ target,_,_ in
            return target==infoURL ? experimentalInfoJSON:nil
        }
        let privateLinks=experimental!.links.filter{$0.lowercased().hasPrefix("l2tp-ipsec:")}
        precondition(privateLinks.count==1 && experimental?.details[privateLinks[0]]?.title=="L2TP/IPsec · Experimental")
        guard let privateProfile=L2tpProfile.parseStorageLink(privateLinks[0]) else{fatalError("L2TP profile validation")}
        precondition(privateProfile.host=="fixture.invalid")
        precondition((try? ClientProfile(link:privateLinks[0]))?.kind == .l2tp)
        let saved=SavedProfile(id:UUID(),link:privateLinks[0],origin:UUID(),title:experimental?.details[privateLinks[0]]?.title)
        precondition(saved.isSensitiveInternalLink && !saved.displayLabel.contains("literal"))
        precondition(PanelFeedSupport.share(privateLinks[0])==nil)
        let disabled=try await PanelFeedSupport.rebecca(base:url,body:Data(v.utf8),l2tpEnabled:false){ target,_,_ in
            return target==infoURL ? experimentalInfoJSON:nil
        }
        precondition(disabled?.links.contains(where:{$0.hasPrefix("l2tp-ipsec:")})==false)
        let validCarrier="trojan://p%2Ba%20ss@l2tp.invalid:1701#panel-fixture-L2TP%2FIPsec%20user=fixture%20pass=p%2Ba%20ss%20psk=Ab12Cd34Ef56Gh78-12.5%20GB%F0%9F%93%8A-8D%2C4H%E2%8F%B3"
        let conflict1="trojan://bad@conflict.invalid:1701#L2TP%2FIPsec%20user=fixture%20pass=bad%20psk=k1"
        let conflict2=conflict1.replacingOccurrences(of:"k1",with:"k2")
        let ambiguous="trojan://test@other.invalid:1701#L2TP%2FIPsec%20user=fixture%20pass=test%20psk=key%20psk=ambiguous"
        let wrongPort=validCarrier.replacingOccurrences(of:":1701",with:":2095")
        let l2tpMmdBody=Data(([v,validCarrier,wrongPort,conflict1,conflict2,ambiguous].joined(separator:"\n")).utf8)
        let l2tpMmd=try await PanelFeedSupport.mmd(base:url,body:l2tpMmdBody,l2tpEnabled:true){ _,accept,_ in
            if accept=="text/html"{return Data(template.utf8)}
            return nil
        }
        let l2tpMmdLinks=l2tpMmd!.links.filter{$0.hasPrefix("l2tp-ipsec:")}
        precondition(l2tpMmdLinks.count==1)
        precondition((try? ClientProfile(link:l2tpMmdLinks[0]))?.kind == .l2tp)
        let mmdProfile=L2tpProfile.parseStorageLink(l2tpMmdLinks[0])!
        precondition(mmdProfile.host=="l2tp.invalid")
        let helper=try JSONSerialization.jsonObject(with:mmdProfile.helperInput(listenPort:20001)) as? [String:Any]
        precondition(helper?["password"] as? String=="p+a ss" && helper?["psk"] as? String=="Ab12Cd34Ef56Gh78")
        precondition(l2tpMmd?.details[l2tpMmdLinks[0]]?.title=="L2TP/IPsec · Experimental")
        print("PASS  experimental L2TP stage gate, Rebecca strict ports/PSK and verified MMD carrier consistency")
        #endif
        let extendedAWG=wg.replacingOccurrences(of:"[Peer]",with:"""
        Jc = 4
        Jmin = 40
        Jmax = 80
        S1 = 10
        S2 = 20
        S3 = 30
        S4 = 40
        H1 = 123456789
        H2 = 123456790
        H3 = 123456791
        H4 = 123456792
        HeaderProtectionKey = \(keyB)
        ContentPaddingAddition = 4-16
        RekeyAfterTime = 110-120
        RekeyTimeout = 4-5
        RejectAfterTime = 170-180
        KeepaliveTimeout = 8-12
        MaxHandshakeAttempts = 12-15
        RandomTrailers = on
        [Peer]
        """)
        precondition(WireGuardProfile.usesAmnezia(extendedAWG))
        let extended=try WireGuardProfile(link:extendedAWG,amnezia:true)
        let fields=try JSONSerialization.jsonObject(with:extended.amneziaHelperInput(listen:19991)) as! [String:Any]
        let ipc=fields["IPC"] as! String
        precondition(ipc.contains("header_protection_key="+String(repeating:"02",count:32)))
        precondition(ipc.contains("content_padding_addition=4-16") && ipc.contains("rekey_after_time=110-120") &&
                     ipc.contains("rekey_timeout=4-5") && ipc.contains("reject_after_time=170-180") &&
                     ipc.contains("keepalive_timeout=8-12") && ipc.contains("max_handshake_attempts=12-15") &&
                     ipc.contains("random_trailers=1"))
        precondition((try? WireGuardProfile(link:extendedAWG.replacingOccurrences(of:"RekeyTimeout = 4-5",with:"RekeyTimeout = 99999"),amnezia:true))==nil)
        precondition((try? WireGuardProfile(link:extendedAWG.replacingOccurrences(of:"ContentPaddingAddition = 4-16",with:"ContentPaddingAddition = 16-4"),amnezia:true))==nil)
        print("PASS  advanced AmneziaWG options mapped to bundled engine UAPI")
        var incomplete=URLComponents(string:wireguard)!
        incomplete.queryItems=incomplete.queryItems?.filter{$0.name != "allowedips"}
        let duplicateMmd=try await PanelFeedSupport.mmd(base:url,body:Data((v+"\n"+incomplete.string!).utf8)){ target,accept,_ in
            if accept=="text/html"{return Data(html.utf8)}
            return target.path==item ? Data(wg.utf8):nil
        }
        precondition(duplicateMmd?.links.count==2 && duplicateMmd?.ignored==0)
        incomplete.port=51821
        let separateMmd=try await PanelFeedSupport.mmd(base:url,body:Data((v+"\n"+incomplete.string!).utf8)){ target,accept,_ in
            if accept=="text/html"{return Data(html.utf8)}
            return target.path==item ? Data(wg.utf8):nil
        }
        precondition(separateMmd?.links.count==2 && separateMmd?.ignored==1)
        print("PASS  incomplete MMD WG carriers counted as duplicate only on exact key pair and endpoint")
        print("PASS  MMD direct page, native downloads and encrypted-library credential metadata")
        print("PASS  Rebecca info, WireGuard deduplication, OpenVPN inline auth, IKEv2 and AnyConnect")
        print("PASS  explicit unsupported PPTP/L2TP count, same-origin files, no AvaMesh wrapper")
        print("PASS  stable scoped HWID derivation, header rejection policy, ordinary quota parsing")
    }
}
