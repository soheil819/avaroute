import Foundation
@main struct XrayParityChecks {
    static func main() throws {
        let dir=URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true)
        let id="11111111-2222-4333-8444-555555555555"
        let vmess:[String:Any]=["v":"2","ps":"fixture vmess","add":"127.0.0.1","port":"443","id":id,"aid":"0","scy":"auto","net":"tcp","type":"none","tls":"tls","sni":"fixture.invalid"]
        let vmess64=try JSONSerialization.data(withJSONObject:vmess).base64EncodedString()
        let ss64=Data("aes-128-gcm:synthetic".utf8).base64EncodedString()
        let pin=String(repeating:"ab",count:32)
        let key=Data(repeating:1,count:32).base64EncodedString().replacingOccurrences(of:"+",with:"-").replacingOccurrences(of:"/",with:"_").replacingOccurrences(of:"=",with:"")
        let download:[String:Any]=["address":"fixture-down.invalid","port":8443,"network":"xhttp","security":"reality","realitySettings":["serverName":"fixture.invalid","fingerprint":"chrome","publicKey":key,"shortId":"1234567890abcdef"],"xhttpSettings":["mode":"auto","path":"/download"]]
        let extra=String(data:try JSONSerialization.data(withJSONObject:["downloadSettings":download]),encoding:.utf8)!
        var split=URLComponents(string:"vless://"+id+"@fixture-up.invalid:443")!
        split.queryItems=[URLQueryItem(name:"type",value:"xhttp"),URLQueryItem(name:"security",value:"reality"),URLQueryItem(name:"sni",value:"fixture.invalid"),URLQueryItem(name:"pbk",value:key),URLQueryItem(name:"sid",value:"1234567890abcdef"),URLQueryItem(name:"path",value:"/upload"),URLQueryItem(name:"extra",value:extra)]
        let splitLink=split.string!
        let samples:[(String,String)]=[
            ("xhttp-split",splitLink),
            ("vmess","vmess://"+vmess64), ("ss","ss://"+ss64+"@127.0.0.1:443#fixture"),
            ("ss-old","ss://"+Data("aes-128-gcm:synthetic@127.0.0.1:443".utf8).base64EncodedString()),
            ("socks","socks5://fixture:synthetic@127.0.0.1:1080#Socks"),
            ("hy2","hy2://synthetic@127.0.0.1:443?sni=fixture.invalid"),
            ("hy2-hopping","HY2://fixture@example.test:443,5000-5010/?sni=server.example&obfs=salamander&obfs-password=synthetic&hop-interval=5#Node"),
            ("hy2-salamander","hysteria2://synthetic@127.0.0.1:443?obfs=salamander&obfs-password=synthetic&sni=fixture.invalid"),
            ("masque","masque://fixture:synthetic@127.0.0.1:443?security=tls&sni=fixture.invalid&alpn=h3,h2&path=%2Fa&pcs="+pin),
            ("masque-pinned-legacy","masque://fixture:synthetic@127.0.0.1:443?insecure=1&pcs="+pin),
            ("kcp","vless://"+id+"@127.0.0.1:443?security=tls&sni=fixture.invalid&type=kcp&headerType=srtp&seed=synthetic"),
            ("socks-base64","socks://"+Data("fixture:synthetic".utf8).base64EncodedString()+"@127.0.0.1:1080"),
            ("grpc","vless://"+id+"@127.0.0.1:443?security=tls&sni=fixture.invalid&type=grpc&serviceName=fixture"),
            ("httpupgrade","trojan://synthetic@127.0.0.1:443?security=tls&type=httpupgrade&host=fixture.invalid&path=%2Fedge"),
            ("json",#"ava-outbound:{"protocol":"vless","settings":{"vnext":[{"address":"127.0.0.1","port":443,"users":[{"id":"11111111-2222-4333-8444-555555555555","encryption":"none"}]}]},"streamSettings":{"network":"ws","security":"tls","tlsSettings":{"serverName":"fixture.invalid"},"wsSettings":{"path":"/fixture"}}}"#),
            ("json-hy2-mask",#"{"outbounds":[{"protocol":"hysteria","settings":{"address":"example.test","port":443,"version":2},"streamSettings":{"finalmask":{"quicParams":{"brutalDown":"30Mbps","brutalUp":"20Mbps","congestion":"brutal"},"udp":[{"settings":{"packetSize":"0","password":"synthetic"},"type":"salamander"},{"settings":{"interval":"5","mode":"intervalLocal,intervalRemote","remoteIPs":null,"remotePorts":"443,5000-5010"},"type":"udphop"}]},"hysteriaSettings":{"auth":"fixture","version":2},"network":"hysteria","security":"tls","tlsSettings":{"serverName":"server.example"}},"tag":"Node"}]}"#),
            ("json-hy2",#"ava-outbound:{"protocol":"hysteria","settings":{"address":"127.0.0.1","port":443,"version":2},"streamSettings":{"network":"hysteria","security":"tls","tlsSettings":{"serverName":"fixture.invalid","pinnedPeerCertSha256":"\#(pin)"},"hysteriaSettings":{"version":2,"auth":"fixture"}}}"#)
        ]
        for (name,link) in samples {
            do {
                let p=try ProxyProfile(link:link)
                for ipv4 in [false,true] {
                    let data=try p.configuration(listenPort:17808,httpPort:17809,statsPort:17810,ipv4Only:ipv4)
                    try data.write(to:dir.appendingPathComponent(name+(ipv4 ? "-ipv4":"")+".json"))
                }
            } catch {print("Fixture rejected: \(name)");throw error}
        }
        var injected=download; injected["sockopt"]=["dialerProxy":"bypass"]
        var malicious=split
        malicious.queryItems=split.queryItems!.map{item in
            if item.name != "extra" {return item}
            return URLQueryItem(name:"extra",value:String(data:try! JSONSerialization.data(withJSONObject:["downloadSettings":injected]),encoding:.utf8))
        }
        let rejected=[
            malicious.string!,
            "hy2://synthetic@fixture.invalid:443?insecure=1",
            "hy2://synthetic@fixture.invalid:443?pinsha256="+pin,
            "hy2://synthetic@fixture.invalid:443?obfs=arbitrary",
            "masque://fixture:synthetic@fixture.invalid:443?insecure=1",
            "masque://fixture:synthetic@fixture.invalid:443?path=%2F%2Fmalicious.invalid",
            "socks5://fixture:synthetic@fixture.invalid:1080?insecure=1",
            "ss://"+ss64+"@fixture.invalid:443?plugin=evil",
            #"ava-outbound:{"protocol":"socks","settings":{"servers":[{"address":"fixture.invalid","port":1080}]},"streamSettings":{"network":"raw","security":"none","sockopt":{"dialerProxy":"bypass"}}}"#,
            #"ava-outbound:{"protocol":"trojan","settings":{"servers":[{"address":"fixture.invalid","port":443,"password":"synthetic"}]},"streamSettings":{"network":"raw","security":"tls","tlsSettings":{"allowInsecure":true}}}"#,
            #"ava-outbound:{"protocol":"trojan","settings":{"servers":[{"address":"fixture.invalid","port":443,"password":"synthetic"}]},"streamSettings":{"network":"raw","security":"tls","tlsSettings":{"certificates":[{"certificateFile":"/tmp/key"}]}}}"#,
            #"ava-outbound:{"protocol":"socks","settings":{"servers":[{"address":"fixture.invalid","port":1080}]},"proxySettings":{"tag":"bypass"}}"#
        ]
        for link in rejected {precondition((try? ProxyProfile(link:link))==nil,"Rejected unsafe input")}
        print("Passed \(samples.count) fixture families, \(rejected.count) unsafe rejections.")
    }
}
