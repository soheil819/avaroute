import Foundation

@main struct ProfileChecks {
    static func main() throws {
        let p=CommandLine.arguments
        let dir=URL(fileURLWithPath:p[1],isDirectory:true)
        let base="vless://11111111-2222-4333-8444-555555555555@127.0.0.1:"+p[2]
        let normal=try ProxyProfile(link:base+"?type=tcp&security=tls&sni=ava-fixture.invalid#Synthetic")
        precondition(normal.label=="Synthetic" && normal.network=="raw")
        let xhttp=try ProxyProfile(link:base+"?type=xhttp&security=reality&sni=ava-fixture.invalid&fp=chrome&pbk="+p[4]+"&sid=12345678&path=%2Fedge&mode=auto")
        precondition(xhttp.network=="xhttp")
        let websocket=try ProxyProfile(link:base+"?type=ws&security=tls&sni=ava-fixture.invalid&host=ava-fixture.invalid&path=%2Fsocket")
        precondition(websocket.security=="tls")
        let ipv6=try ProxyProfile(link:"vless://11111111-2222-4333-8444-555555555555@[::1]:443?security=tls")
        precondition(ipv6.address=="::1")
        for raw in [
            base+"?security=none", base+"?security=tls&allowInsecure=1",
            base+"?security=tls&sni=a.invalid&sni=b.invalid",
            base+"?security=reality&pbk=short&sni=host.invalid",
            base+"?security=tls&type=xhttp&extra=%7B%7D",
            base+"?security=tls&type=grpc", base+"?security=tls&type=ws&flow=xtls-rprx-vision",
            base+"?security=tls&sni=example%0A.invalid",
            "https://example.invalid", "vless://bad@host.invalid:443?security=tls"
        ] {
            precondition((try? ProxyProfile(link:raw))==nil,"Rejected unsafe or unsupported input")
        }
        let trojan=try ProxyProfile(link:"trojan://synthetic-test-secret@127.0.0.1:"+p[5]+"?security=tls&sni=ava-fixture.invalid#Test")
        precondition(trojan.protocolName=="trojan")
        let port=Int(p[3])!
        for (name,profile) in [("client",normal),("reality",xhttp),("websocket",websocket),("trojan",trojan)] {
            let data=try profile.configuration(listenPort:port,httpPort:Int(p[6]),statsPort:Int(p[7]))
            try data.write(to: dir.appendingPathComponent(name+".json"))
        }
        print("Profile parser, secure defaults, IPv6 and invalid-input checks passed.")
    }
}
