import Foundation

@main struct L2tpImportChecks {
    static func main() throws {
        let profile = L2tpProfile.validated(host: "host.invalid", user: "fixture-user", password: "p test", psk: "fixture-psk")
        precondition(profile != nil)
        for host in ["", "http://host", "[::1]", "1.2.3.256", "001.2.3.4", "-host", "host.", "host..invalid", "host:1701", "bad_host"] {
            precondition(L2tpProfile.validated(host: host, user: "u", password: "p", psk: "k") == nil)
        }
        for password in ["", " ", "x\ny", "a\u{202E}b", String(repeating:"x", count:1025)] {
            precondition(L2tpProfile.validated(host: "host.invalid", user: "u", password: password, psk: "k") == nil)
        }
        let row: [String: Any] = ["server": "host.invalid", "address":"host.invalid", "username":"u", "password":"p", "ipsec_psk":"k", "port":1701, "ike_port":500, "natt_port":4500, "tunnel_port":1702]
        precondition(L2tpProfile.validatedRebecca(row) != nil)
        for (key,bad) in [("port", 1702 as Any), ("port","1701"), ("ike_port",1), ("natt_port",500), ("ipsec_enable",false), ("ipsecEnable",1), ("protocol","l2tp/clear"), ("auth_mode","certificate"), ("address","other.invalid"), ("ipsec_psk","")] {
            var copy = row; copy[key] = bad
            precondition(L2tpProfile.validatedRebecca(copy) == nil)
        }
        let rendered = String(describing: profile!) + String(reflecting: profile!) + String(reflecting: Mirror(reflecting: profile!).children)
        for secret in ["fixture-user","p test","fixture-psk"] { precondition(!rendered.contains(secret)) }
        let data = try profile!.helperInput(listenPort: 10810)
        precondition(data.last == 10)
        let json = try JSONSerialization.jsonObject(with: Data(data.dropLast())) as! [String: Any]
        precondition(json["password"] as? String == "p test")
        precondition(json["psk"] as? String == "fixture-psk")
        let link = profile!.storageLinkForEncryptedProfile()!
        let round = L2tpProfile.parseStorageLink(link)
        precondition(round != nil)
        precondition(try! round!.helperInput(listenPort: 10810) == data)
        let tricky = L2tpProfile.validated(host: "host.invalid", user: "comma&,username", password: "p+%?= /", psk: "fixture-psk=+؟")!
        precondition(try! L2tpProfile.parseStorageLink(tricky.storageLinkForEncryptedProfile()!)!.helperInput(listenPort:10810) == tricky.helperInput(listenPort:10810))
        for bad in ["l2tp://host.invalid?username=u&password=p&psk=k",
                    "l2tp-ipsec://host.invalid:1701?username=u&password=p&psk=k",
                    "l2tp-ipsec://host.invalid?username=u&password=p&password=x",
                    "l2tp-ipsec://host.invalid?username=u&password=p&psk=k&insecure=true",
                    "l2tp-ipsec://host.invalid?username=u&password=p&psk=k#hi",
                    "l2tp-ipsec://host.invalid?username=u&password=p&psk="] {
            precondition(L2tpProfile.parseStorageLink(bad) == nil)
        }
        print("PASS: L2TP input, Rebecca standard ports, secret redaction, IPC preservation")
    }
}
