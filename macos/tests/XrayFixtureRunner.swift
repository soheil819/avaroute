import Foundation

@main struct XrayFixtureRunner {
    static func main() throws {
        let args=CommandLine.arguments
        let config=try ProxyProfile(link:args[1]).configuration(listenPort:Int(args[2])!, httpPort:Int(args[3])!,statsPort:Int(args[4])!)
        FileHandle.standardOutput.write(config)
    }
}
