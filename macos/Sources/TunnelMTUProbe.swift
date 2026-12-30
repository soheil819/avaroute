import Darwin
import Foundation

/// A route hint from the configured gateway, not an assertion about all destinations inside a VPN.
enum TunnelMTUProbe {
    enum Reply { case delivered, tooLarge, inconclusive }

    static func estimate(ceiling: Int, overhead: Int, ping: (Int) -> Reply) -> Int? {
        let first = ceiling + overhead
        // Preserve the IPv6 minimum and do not send jumbo diagnostic traffic.
        let floor = 1280 + overhead
        guard first <= 1500, first >= floor else { return nil }
        guard ping(first) == .tooLarge else { return nil }
        var high = first - 1
        switch ping(floor) {
        case .delivered: break
        default: return nil
        }
        var low = floor
        // Only a positively received size can lower the existing ceiling.
        for _ in 0..<4 where low < high {
            let mid = (low + high + 1) / 2
            switch ping(mid) {
            case .delivered: low = mid
            case .tooLarge: high = mid - 1
            case .inconclusive: return low - overhead
            }
        }
        return low - overhead
    }

    static func classify(status: Int32, output: String) -> Reply {
        if status == 0 { return .delivered }
        let text=output.lowercased()
        if text.contains("message too long") || text.contains("frag needed") ||
            text.contains("need to frag") || text.contains("packet too big") { return .tooLarge }
        return .inconclusive
    }

    struct Target {
        let host:String
        let v4:Int
        let v6:Int
    }

    static func target(_ profile:ClientProfile) -> Target? {
        switch profile {
        case .dnsCarrier,.sing,.xray,.ssh,.l2tp: return nil
        case .openconnect,.sstp: return Target(host:profile.address,v4:0,v6:0)
        case .wireguard: return Target(host:profile.address,v4:80,v6:100)
        case let .amnezia(p):
            let extra=p.awgOptions["s4"].flatMap(Int.init) ?? 0
            return Target(host:p.address,v4:80+extra,v6:100+extra)
        case .ikev2: return Target(host:profile.address,v4:108,v6:116)
        case let .openvpn(p):
            guard p.hasSingleRemote else { return nil }
            let overhead=p.network=="UDP" ? 116 : 0
            return Target(host:p.address,v4:overhead,v6:overhead)
        }
    }

    static func measure(_ target:Target) -> Int? {
        let stop=ProcessInfo.processInfo.systemUptime+2.8
        func remaining() -> Double { max(0,stop-ProcessInfo.processInfo.systemUptime) }
        func family(_ address:String) -> Int? {
            var a=in_addr(), b=in6_addr()
            if address.withCString({inet_pton(AF_INET,$0,&a)})==1 { return 4 }
            if address.withCString({inet_pton(AF_INET6,$0,&b)})==1 { return 6 }
            return nil
        }
        let address:String
        if family(target.host) != nil { address=target.host }
        else {
            guard !target.host.hasPrefix("-"), target.host.utf8.count<=253,
                  let reply=run("/usr/bin/dscacheutil",["-q","host","-a","name",target.host],timeout:min(0.7,remaining())),
                  reply.0==0 else {return nil}
            let addresses=Set(reply.1.split(whereSeparator:\.isNewline).compactMap { line -> String? in
                let field=line.split(separator:":",maxSplits:1).map{String($0).trimmingCharacters(in:.whitespaces)}
                guard field.count==2, ["ip_address","ipv6_address"].contains(field[0]),family(field[1]) != nil else {return nil}
                return field[1]
            })
            // If transport can choose among multiple addresses, don't tune it to the wrong one.
            guard addresses.count==1,let first=addresses.first else {return nil}
            address=first
        }
        guard let ip=family(address) else {return nil}
        return estimate(ceiling:avaTunnelMTU,overhead:ip==4 ? target.v4 : target.v6) { total in
            let time=min(0.65,remaining())
            guard time>0.08 && !Task.isCancelled else {return .inconclusive}
            let args=["-n","-D","-c","1","-s",String(total-(ip==4 ? 28 : 48)),address]
            guard let reply=run(ip==4 ? "/sbin/ping" : "/sbin/ping6",args,timeout:time) else{return .inconclusive}
            return classify(status:reply.0,output:reply.1)
        }
    }

    private static func run(_ path:String,_ args:[String],timeout:Double) -> (Int32,String)? {
        guard timeout>0 else {return nil}
        let p=Process(), output=Pipe()
        p.executableURL=URL(fileURLWithPath:path);p.arguments=args
        p.environment=["LANG":"C","LC_ALL":"C","PATH":"/usr/bin:/bin:/sbin"]
        p.standardOutput=output;p.standardError=output;p.standardInput=FileHandle.nullDevice
        do {try p.run()} catch {return nil}
        try? output.fileHandleForWriting.close()
        let deadline=ProcessInfo.processInfo.systemUptime+timeout
        while p.isRunning && ProcessInfo.processInfo.systemUptime<deadline && !Task.isCancelled {
            Thread.sleep(forTimeInterval:0.012)
        }
        if p.isRunning { p.terminate();return nil }
        let data=output.fileHandleForReading.readDataToEndOfFile()
        return (p.terminationStatus,String(decoding:data,as:UTF8.self))
    }
}
