import Foundation
import Darwin

/// Explicitly scoped private IPv4 address. A separate authenticated pair of
/// listeners; never expose the unauthenticated loopback or bind wildcard.
struct MacLANProxy:Equatable {
    let address:String
    let socks:Int,http:Int
    let username:String,password:String
    static func availableAddresses()->[String] {
        var list:UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list)==0 else{return []}
        defer{freeifaddrs(list)}
        var result=[String](),cursor=list
        while let item=cursor {
            defer{cursor=item.pointee.ifa_next}
            guard let addr=item.pointee.ifa_addr,addr.pointee.sa_family==UInt8(AF_INET),let name=item.pointee.ifa_name,
                  String(cString:name).hasPrefix("en"),item.pointee.ifa_flags & UInt32(IFF_UP|IFF_RUNNING)==UInt32(IFF_UP|IFF_RUNNING) else{continue}
            var buffer=[CChar](repeating:0,count:Int(INET_ADDRSTRLEN))
            let converted=addr.withMemoryRebound(to:sockaddr_in.self,capacity:1){a in
                var ip=a.pointee.sin_addr
                return inet_ntop(AF_INET,&ip,&buffer,socklen_t(buffer.count)) != nil
            }
            if converted {let ip=String(cString:buffer);if privateAddress(ip) && !result.contains(ip){result.append(ip)}}
        }
        return result.sorted()
    }
    static func privateAddress(_ ip:String)->Bool {
        let p=ip.split(separator:".").compactMap{Int($0)}
        return p.count==4 && p.allSatisfy{(0...255).contains($0)} && (p[0]==10 || p[0]==172 && (16...31).contains(p[1]) || p[0]==192 && p[1]==168)
    }
    init(address:String,socks:String,http:String)throws {
        guard Self.availableAddresses().contains(address),let s=LocalProxyPorts.parsePort(socks),let h=LocalProxyPorts.parsePort(http),s != h else{throw ProfileError("lan-proxy")}
        self.address=address;self.socks=Int(s);self.http=Int(h);self.username="ava";self.password=try SSHProfile.localToken()
    }
    func apply(to data:Data)throws->Data {
        guard Self.availableAddresses().contains(address),
              var doc=try JSONSerialization.jsonObject(with:data) as? [String:Any],
              var inbounds=doc["inbounds"] as? [[String:Any]],
              !inbounds.contains(where:{["lan-socks","lan-http"].contains($0["tag"] as? String ?? "")}) else{throw ProfileError("lan-proxy")}
        let account=["user":username,"pass":password]
        inbounds.append(["tag":"lan-socks","protocol":"socks","listen":address,"port":socks,"settings":["auth":"password","accounts":[account],"udp":false]])
        inbounds.append(["tag":"lan-http","protocol":"http","listen":address,"port":http,"settings":["accounts":[account],"allowTransparent":false]])
        doc["inbounds"]=inbounds
        // Keep existing IPv4 guards and user routing rules in their original
        // order. With no matching rule the primary proxy remains the default.
        return try JSONSerialization.data(withJSONObject:doc,options:.sortedKeys)
    }
}
