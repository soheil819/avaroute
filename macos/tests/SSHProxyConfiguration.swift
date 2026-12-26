import Foundation

@main struct SSHProxyConfiguration {
    static func main() throws {
        let v=CommandLine.arguments
        let p=try ClientProfile(link:v[1])
        precondition(p.kind == .ssh)
        let data=try p.configuration(listenPort:Int(v[2])!,httpPort:Int(v[3])!,statsPort:nil,sshPort:Int(v[4])!)
        FileHandle.standardOutput.write(data)
    }
}
