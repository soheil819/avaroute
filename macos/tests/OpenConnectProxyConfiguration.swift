import Foundation

@main struct OpenConnectProxyConfiguration {
    static func main() throws {
        let v=CommandLine.arguments
        let saved=try OpenConnectProfile.profileLink(address:v[1],username:"local-fixture")
        let p=try ClientProfile(link:saved)
        guard case let .openconnect(server)=p,server.endpoint==v[1] else {exit(1)}
        for rejected in [
            "http://example.invalid","https://user:pass@example.invalid",
            "https://example.invalid/path?secret=hidden","https://example.invalid/%2fgroup"
        ] {
            precondition((try? OpenConnectProfile.profileLink(address:rejected,username:"local-fixture"))==nil)
        }
        let doc=try p.configuration(listenPort:Int(v[2])!,httpPort:Int(v[3])!,statsPort:nil,amneziaPort:Int(v[4])!)
        FileHandle.standardOutput.write(doc)
    }
}
