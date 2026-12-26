import Foundation

@main struct SSHChecks {
    static func main() throws {
        let args=Array(CommandLine.arguments.dropFirst())
        if args.count==3,args[0]=="launch" {
            let launch=try SSHProfile(link:args[2]).stage(dynamicPort:Int(args[1])!)
            defer{launch.cleanup()}
            let p=Process()
            p.executableURL=URL(fileURLWithPath:"/usr/bin/ssh")
            p.arguments=launch.arguments; p.environment=launch.environment
            p.standardInput=FileHandle.nullDevice
            try p.run()
            let term=DispatchSource.makeSignalSource(signal:SIGTERM,queue:.global())
            signal(SIGTERM,SIG_IGN)
            term.setEventHandler {if p.isRunning {p.terminate()}}
            term.resume()
            p.waitUntilExit()
            term.cancel()
            let status=p.terminationStatus
            launch.cleanup()
            exit(status)
        }
        let pub=args[0].split(separator:" ").prefix(2).joined(separator:" ")
        var fixture=URLComponents()
        fixture.scheme="ssh"; fixture.user="synthetic"; fixture.host="example.invalid"; fixture.port=2022
        fixture.queryItems=[URLQueryItem(name:"hostKey",value:pub)]; fixture.fragment="Test fixture"
        let positive=fixture.string!
        let profile=try SSHProfile(link:positive)
        precondition(profile.address=="example.invalid" && profile.port==2022 && profile.label=="Test fixture")
        for bad in [
            "ssh://synthetic@example.invalid", "ssh://synthetic:secret@example.invalid"+positive.components(separatedBy:"?")[1],
            positive.replacingOccurrences(of:"synthetic@",with:"-oProxyCommand@"),
            positive.replacingOccurrences(of:"example.invalid",with:"-oProxyCommand"),
            positive.replacingOccurrences(of:"hostKey=",with:"hostKey=garbage&hostKey="),
            positive.replacingOccurrences(of:"#",with:"&proxyCommand=id#"),
            positive.replacingOccurrences(of:":2022",with:":0"),
            positive.replacingOccurrences(of:":2022?",with:":2022/wrong?"),
            positive.replacingOccurrences(of:"%20",with:"%0A"),
            positive.replacingOccurrences(of:"ssh-ed25519",with:"ssh-dss")
        ] {precondition((try? SSHProfile(link:bad))==nil,"Rejected unsafe or ambiguous profile")}
        let launch=try profile.stage(dynamicPort:45678)
        defer {launch.cleanup()}
        let path=launch.arguments.first{$0.hasPrefix("UserKnownHostsFile=")}!.components(separatedBy:"=").last!
        let expected="[example.invalid]:2022 "+pub+"\n"
        let saved=try String(contentsOfFile:path,encoding:.utf8)
        precondition(saved==expected)
        let permissions=try FileManager.default.attributesOfItem(atPath:path)[.posixPermissions] as? NSNumber
        precondition(permissions?.intValue==0o600)
        let p=Process()
        p.executableURL=URL(fileURLWithPath:"/usr/bin/ssh")
        p.arguments=["-G"]+launch.arguments; p.environment=launch.environment
        let stdout=Pipe()
        p.standardOutput=stdout; p.standardError=FileHandle.nullDevice
        try p.run()
        let effective=String(decoding:stdout.fileHandleForReading.readDataToEndOfFile(),as:UTF8.self).lowercased()
        p.waitUntilExit()
        precondition(p.terminationStatus==0 && effective.contains("dynamicforward [127.0.0.1]:45678") &&
            effective.contains("stricthostkeychecking true") && effective.contains("batchmode yes"))
        print("SSH profile, strict host-key options and loopback binding verified.")
    }
}
