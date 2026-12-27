import Foundation

@main struct WGChecks {
    static func main() throws {
        let v=CommandLine.arguments
        let config=try String(contentsOfFile:v[1],encoding:.utf8)
        let p=try WireGuardProfile(link:config)
        precondition(p.settings["noKernelTun"] as? Bool == true)
        precondition((p.settings["remoteDNS"] as? [String])==["10.40.1.1"])
        for bad in [config+"\n[Peer]\nEndpoint=x:33",config.replacingOccurrences(of:"[Interface]",with:"[Interface]\nPostUp=echo nope"),
                    config.replacingOccurrences(of:"[Interface]",with:"[Interface]\nJc=4"),
                    config.replacingOccurrences(of:"10.40.1.2/32",with:"10.40.1.2/258"),
                    config.replacingOccurrences(of:"0.0.0.0/0",with:"0.0.0.0/44")] {
            precondition((try? WireGuardProfile(link:bad)) == nil)
        }
        let doc=try renderProxyConfiguration(outbound:p.outbound,listenPort:Int(v[3])!,httpPort:Int(v[4])!,statsPort:nil)
        try doc.write(to:URL(fileURLWithPath:v[2]),options:.atomic)
    }
}
