import Foundation

@main struct OpenVPNProxyConfiguration {
    static func main() throws {
        let v=CommandLine.arguments
        let config=try String(contentsOfFile:v[1],encoding:.utf8)
        let profile=try ClientProfile(link:config)
        guard case let .openvpn(p)=profile else {exit(1)}
        for unsafe in ["up /bin/false","setenv AVA_OVPN_HTTP 1234","script-security 2","ca /tmp/ca",
                       "management 0.0.0.0 1234","tls-verify /bin/false","compress lzo","auth-user-pass /tmp/secret"] {
            precondition((try? OpenVPNProfile(text:config+"\n"+unsafe))==nil)
        }
        let auth:OpenVPNCredentials? = p.requiresCredentials
            ? OpenVPNCredentials(user:"local-fixture",password:v.count>8 ? v[8] : "local-fixture-pass") : nil
        let runtime=try p.runtimeDocument(auth)
        let tested=try JSONSerialization.data(withJSONObject:[
            "args":p.arguments(bridgePath:v[2],port:Int(v[3])!),
            "config":String(decoding:runtime,as:UTF8.self)
        ])
        try tested.write(to:URL(fileURLWithPath:v[6]),options:.atomic)
        let xray=try profile.configuration(listenPort:Int(v[4])!,httpPort:Int(v[5])!,statsPort:nil,amneziaPort:Int(v[3])!)
        try xray.write(to:URL(fileURLWithPath:v[7]),options:.atomic)
    }
}
