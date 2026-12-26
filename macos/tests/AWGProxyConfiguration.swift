import Foundation

@main struct AWGProxyConfiguration {
    static func main() throws {
        let v=CommandLine.arguments
        let config=try String(contentsOfFile:v[1],encoding:.utf8)
        let profile=try ClientProfile(link:config)
        let standard=ProcessInfo.processInfo.environment["AVA_STD_WG"]=="1"
        let wg:WireGuardProfile
        switch profile {
        case .amnezia(let p) where !standard:wg=p
        case .wireguard(let p) where standard:wg=p
        default:exit(1)
        }
        let helper=try wg.amneziaHelperInput(listen:Int(v[2])!,allowStandard:standard)
        try helper.write(to:URL(fileURLWithPath:v[3]),options:.atomic)
        let xray=try profile.configuration(listenPort:Int(v[4])!,httpPort:Int(v[5])!,statsPort:nil,amneziaPort:Int(v[2])!)
        try xray.write(to:URL(fileURLWithPath:v[6]),options:.atomic)
        if !standard {precondition((try? ClientProfile(link:config.replacingOccurrences(of:"S1 = 36",with:"S1 = 60000"))) == nil)}
    }
}
