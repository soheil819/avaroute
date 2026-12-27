import Foundation

@main struct IKEv2Checks {
    static func main() throws {
        let link = try IKEv2Profile.profileLink(address: "[2001:db8::1]:4500", username: "test@example.org", identity: "Gateway.Example.ORG")
        precondition(!link.contains("secret"))
        let p = try IKEv2Profile(link: link)
        precondition(p.port == 4500 && p.identity == "gateway.example.org" && p.address == "2001:db8::1")
        let data = try p.helperInput(port: 40000, credentials: OpenVPNCredentials(user: p.username, password: "fixture-password"))
        let cfg = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        precondition(cfg["Server"] as? String == "[2001:db8::1]:4500" && cfg["Identity"] as? String == p.identity)
        precondition(data.last == 10)
        let d = try IKEv2Profile(link: "ikev2://test@vpn.example.org")
        precondition(d.port == 500 && d.identity == d.address)
        for bad in ["ikev2://test:secret@vpn.example.org", "ikev2://test@vpn.example.org?insecure=true",
                    "ikev2://test@vpn.example.org?remote-id=*.example.org", "ikev2://test@vpn.example.org:0",
                    "ikev2://test@vpn.example.org/sub", "ikev2://test@vpn.example.org?remote-id=x.org&remote-id=y.org"] {
            precondition((try? ClientProfile(link: bad)) == nil)
        }
        precondition((try? d.helperInput(port: 40000, credentials: nil)) == nil)
        let cp = try ClientProfile(link: link)
        precondition(cp.kind == .ikev2)
        precondition((try? cp.configuration(listenPort: 40001, httpPort: nil, statsPort: nil)) == nil)
        let proxy = try cp.configuration(listenPort: 40001, httpPort: nil, statsPort: nil, amneziaPort: 40000)
        let json = String(decoding: proxy, as: UTF8.self)
        precondition(json.contains("127.0.0.1") && json.contains("40000") && !json.contains("gateway.example.org"))
        print("IKEv2 profile, identity, login pipe data and proxy routing: OK")
    }
}
