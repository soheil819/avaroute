import Foundation

@main struct AdaptiveMTUChecks {
    static func main() throws {
        if CommandLine.arguments.count==2 {
            let start=Date()
            let measured=TunnelMTUProbe.measure(.init(host:CommandLine.arguments[1],v4:0,v6:0))
            print("Configured gateway probe:",measured.map(String.init) ?? "no confirmed lower ceiling; keep 1380",
                  "elapsed",String(format:"%.2f",Date().timeIntervalSince(start)))
            return
        }
        let measured=TunnelMTUProbe.estimate(ceiling:1380,overhead:80) { $0>1410 ? .tooLarge : .delivered }
        precondition((1320...1330).contains(measured ?? 0))
        precondition(TunnelMTUProbe.estimate(ceiling:1380,overhead:0){_ in .inconclusive}==nil)
        precondition(TunnelMTUProbe.estimate(ceiling:1380,overhead:0){_ in .delivered}==nil)
        precondition(TunnelMTUProbe.estimate(ceiling:1380,overhead:0){$0==1380 ? .tooLarge : .inconclusive}==nil)
        precondition(TunnelMTUProbe.estimate(ceiling:1380,overhead:0){$0>1280 ? .tooLarge : .delivered}==1280)
        precondition(TunnelMTUProbe.classify(status:1,output:"ping: sendto: Message too long") == .tooLarge)
        precondition(TunnelMTUProbe.classify(status:2,output:"0 packets received") == .inconclusive)
        let creds=OpenVPNCredentials(user:"fixture",password:"synthetic-pass")
        for (scheme,sstp) in [("openconnect",false),("sstp",true)] {
            let profile=try OpenConnectProfile(link:"\(scheme)://fixture@vpn.example.org:2083",isSSTP:sstp)
            let config=try profile.helperInput(port:43000,credentials:creds,mtuLimit:1312)
            let json=try JSONSerialization.jsonObject(with:config) as? [String:Any]
            precondition(json?["MTU"] as? Int == 1312)
        }
        let ike=try IKEv2Profile(link:"ikev2://fixture@vpn.example.org")
        let config=try ike.helperInput(port:43000,credentials:creds,mtuLimit:1303)
        let ikeJSON=try JSONSerialization.jsonObject(with:config) as? [String:Any]
        precondition(ikeJSON?["MTU"] as? Int == 1303)
        let priv=Data(repeating:1,count:32).base64EncodedString()
        let pub=Data(repeating:2,count:32).base64EncodedString()
        let raw="[Interface]\nPrivateKey = \(priv)\nAddress = 10.77.66.2/32\n[Peer]\nPublicKey = \(pub)\nEndpoint = 192.0.2.6:51820\nAllowedIPs = 0.0.0.0/0\n"
        let wg=try WireGuardProfile(link:raw)
        precondition((wg.outbound(mtuLimit:1300)["settings"] as? [String:Any])?["mtu"] as? Int == 1300)
        let awg=try WireGuardProfile(link:raw.replacingOccurrences(of:"[Peer]",with:"Jc=3\n[Peer]"),amnezia:true)
        let awgConfig=try awg.amneziaHelperInput(listen:43000,mtuLimit:1300)
        let a=try JSONSerialization.jsonObject(with:awgConfig) as? [String:Any]
        precondition(a?["MTU"] as? Int == 1300)
        let vpn=try OpenVPNProfile(text:"client\ndev tun\nproto udp\nremote vpn.example.org 1194\nremote-cert-tls server\npeer-fingerprint "+Array(repeating:"AB",count:32).joined(separator:":")+"\nauth-user-pass\ntun-mtu 1290\n")
        let ovpn=String(decoding:try vpn.runtimeDocument(creds,mtuLimit:1320),as:UTF8.self)
        precondition(ovpn.contains("tun-mtu 1290\n") && ovpn.contains("setenv AVA_OVPN_MTU 1290\n"))
        print("PASS: verified-size selection, blocked/ambiguous probes, IPv6-safe floor and per-protocol input wiring")
    }
}
