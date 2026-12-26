import Darwin
import Foundation

/// Translation of a standard, single-peer WireGuard configuration into the user's Xray netstack.
struct WireGuardProfile {
    let label:String
    let address:String
    let port:Int
    let settings:[String:Any]
    let awgOptions:[String:String]
    // These extended fields map exactly to the bundled amneziawg-go/v3
    // v3.1.20260814 device UAPI; no option is silently dropped.
    private static let awgAdvancedUAPI:[String:String]=[
        "headerprotectionkey":"header_protection_key","contentpaddingaddition":"content_padding_addition",
        "rekeyaftertime":"rekey_after_time","rekeytimeout":"rekey_timeout","rejectaftertime":"reject_after_time",
        "keepalivetimeout":"keepalive_timeout","maxhandshakeattempts":"max_handshake_attempts","randomtrailers":"random_trailers"
    ]
    private static let awgKeys:Set<String>=Set(["jc","jmin","jmax","s1","s2","s3","s4","h1","h2","h3","h4","i1","i2","i3","i4","i5"]).union(awgAdvancedUAPI.keys)
    private static let awgRangeLimits:[String:ClosedRange<UInt32>]=[
        "contentpaddingaddition":0...1400,
        "rekeyaftertime":1...900,"rekeytimeout":1...120,"rejectaftertime":1...900,
        "keepalivetimeout":1...300,"maxhandshakeattempts":1...180
    ]
    private static func awgRange(_ value:String,_ limit:ClosedRange<UInt32>)->Bool {
        guard value.range(of:#"^[0-9]{1,10}(?:-[0-9]{1,10})?$"#,options:.regularExpression) != nil else{return false}
        let parts=value.split(separator:"-",omittingEmptySubsequences:false)
        guard (1...2).contains(parts.count),let lo=UInt32(parts.first!),let hi=UInt32(parts.last!),
              limit.contains(lo),limit.contains(hi),lo<=hi else{return false}
        return true
    }

    static func usesAmnezia(_ raw:String)->Bool {
        raw.split(whereSeparator:\.isNewline).contains {
            guard let index=$0.firstIndex(of:"=") else {return false}
            return awgKeys.contains($0[..<index].trimmingCharacters(in:.whitespaces).lowercased())
        }
    }

    init(link:String,amnezia:Bool=false) throws {
        let raw=link.trimmingCharacters(in:.whitespacesAndNewlines)
        guard raw.utf8.count<=16384, !raw.unicodeScalars.contains(where:{
            CharacterSet.controlCharacters.contains($0) && $0 != "\n" && $0 != "\r" && $0 != "\t"
        }) else {throw ProfileError("wireguard-config")}
        var data=[String:[String:String]](), section:String?
        for line in raw.split(whereSeparator:\.isNewline) {
            let item=String(line.prefix(while:{$0 != "#" && $0 != ";"})).trimmingCharacters(in:.whitespaces)
            if item.isEmpty {continue}
            if item.hasPrefix("[") {
                let name=item.lowercased()
                guard ["[interface]","[peer]"].contains(name), data[name]==nil,
                      name != "[peer]" || data["[interface]"] != nil
                else {throw ProfileError("wireguard-config")}
                data[name]=[:]; section=name
                continue
            }
            guard let section, let eq=item.firstIndex(of:"=") else {throw ProfileError("wireguard-config")}
            let key=item[..<eq].trimmingCharacters(in:.whitespaces).lowercased()
            let val=item[item.index(after:eq)...].trimmingCharacters(in:.whitespaces)
            guard !val.isEmpty,data[section]?[key]==nil else {throw ProfileError("wireguard-config")}
            data[section]?[key]=val
        }
        let iface=data["[interface]"] ?? [:], peer=data["[peer]"] ?? [:]
        let interfaceKeys:Set<String>=["privatekey","address","dns","mtu","listenport"]
        let peerKeys:Set<String>=["publickey","presharedkey","allowedips","endpoint","persistentkeepalive"]
        let interfaceAllowed=amnezia ? interfaceKeys.union(Self.awgKeys) : interfaceKeys
        guard Set(iface.keys).isSubset(of:interfaceAllowed),Set(peer.keys).isSubset(of:peerKeys) else {
            // In particular, never strip Amnezia obfuscation parameters or run PostUp/PreDown hooks.
            throw ProfileError("wireguard-options")
        }
        guard let privateKey=Self.key(iface["privatekey"]),let publicKey=Self.key(peer["publickey"]),
              let addresses=Self.list(iface["address"],accept:Self.ipPrefix),
              let routes=Self.list(peer["allowedips"],accept:Self.cidr),
              let endpoint=peer["endpoint"], let (host,p)=Self.endpoint(endpoint)
        else {throw ProfileError("wireguard-config")}
        var dns:[String]?
        if let configured=iface["dns"] {
            guard let parsed=Self.list(configured,accept:{ Self.ipFamily($0) != nil }) else {
                throw ProfileError("wireguard-options")
            }
            dns=parsed
        }
        var mtu=avaTunnelMTU
        if let val=iface["mtu"] {
            guard let n=Int(val),(576...9000).contains(n) else {throw ProfileError("wireguard-config")}
            mtu=min(n,avaTunnelMTU)
        }
        if let listen=iface["listenport"], !(Int(listen).map{(0...65535).contains($0)} ?? false) {
            throw ProfileError("wireguard-config")
        }
        var outboundPeer:[String:Any]=["publicKey":publicKey,"endpoint":endpoint,"allowedIPs":routes]
        if let secret=peer["presharedkey"] {
            guard let psk=Self.key(secret) else {throw ProfileError("wireguard-config")}
            outboundPeer["preSharedKey"]=psk
        }
        if let interval=peer["persistentkeepalive"], interval.lowercased() != "off" {
            guard let keep=Int(interval),(0...65535).contains(keep) else {throw ProfileError("wireguard-config")}
            outboundPeer["keepAlive"]=keep
        }
        let ips=addresses.map {String($0.split(separator:"/")[0])}
        var config:[String:Any]=["secretKey":privateKey,"address":ips,"peers":[outboundPeer],"noKernelTun":true,"mtu":mtu]
        if let dns {config["remoteDNS"]=dns}
        let extras=iface.filter{Self.awgKeys.contains($0.key)}
        if amnezia {
            guard !extras.isEmpty else {throw ProfileError("amnezia-config")}
            for (key,value) in extras {
                if key=="headerprotectionkey" {
                    guard Self.key(value) != nil else{throw ProfileError("amnezia-config")}
                } else if key=="randomtrailers" {
                    guard ["1","0","true","false","on","off"].contains(value.lowercased()) else{throw ProfileError("amnezia-config")}
                } else if let limit=Self.awgRangeLimits[key] {
                    guard Self.awgRange(value,limit) else{throw ProfileError("amnezia-config")}
                } else if key.hasPrefix("h") {
                    let pieces=value.split(separator:"-",omittingEmptySubsequences:false)
                    guard (1...2).contains(pieces.count), pieces.allSatisfy({UInt32($0) != nil}),
                          UInt32(pieces.first!)! <= UInt32(pieces.last!)! else {throw ProfileError("amnezia-config")}
                } else if key.hasPrefix("i") {
                    guard value.utf8.count<=1024, value.first=="<",value.last==">",
                          value.utf8.allSatisfy({(32...126).contains($0)}) else {throw ProfileError("amnezia-config")}
                } else {
                    let max:UInt32=key=="jc" ? 128 : key.hasPrefix("s") ? 1250 : 1400
                    guard let n=UInt32(value),n<=max else {throw ProfileError("amnezia-config")}
                }
            }
            if let a=extras["jmin"].flatMap(UInt32.init),let b=extras["jmax"].flatMap(UInt32.init),a>b {
                throw ProfileError("amnezia-config")
            }
        }
        address=host;port=p;label=(amnezia ? "AmneziaWG" : "WireGuard")+" · "+host
        settings=config; awgOptions=extras
    }

    var outbound:[String:Any] { outbound(mtuLimit:avaTunnelMTU) }
    func outbound(mtuLimit:Int)->[String:Any] {
        var runtime=settings
        if let configured=runtime["mtu"] as? Int {runtime["mtu"]=min(configured,mtuLimit)}
        return ["tag":"proxy","protocol":"wireguard","settings":runtime]
    }

    func amneziaHelperInput(listen:Int,allowStandard:Bool=false,mtuLimit:Int=avaTunnelMTU) throws -> Data {
        guard allowStandard || !awgOptions.isEmpty,let local=settings["address"] as? [String],
              let mtu=settings["mtu"] as? Int,let peers=settings["peers"] as? [[String:Any]],let peer=peers.first,
              let endpoint=peer["endpoint"] as? String,let allowed=peer["allowedIPs"] as? [String],
              let privateHex=Self.hex(settings["secretKey"] as? String),
              let publicHex=Self.hex(peer["publicKey"] as? String)
              else {throw ProfileError("amnezia-config")}
        var lines=["private_key="+privateHex,"replace_peers=true"]
        for (key,value) in awgOptions.sorted(by:{$0.key<$1.key}) {
            if key=="headerprotectionkey" {
                guard let hex=Self.hex(value) else{throw ProfileError("amnezia-config")}
                lines.append("header_protection_key="+hex)
            } else if key=="randomtrailers" {
                lines.append("random_trailers="+(["1","true","on"].contains(value.lowercased()) ? "1":"0"))
            } else {lines.append((Self.awgAdvancedUAPI[key] ?? key)+"="+value)}
        }
        lines += ["public_key="+publicHex,"endpoint="+endpoint,"replace_allowed_ips=true"]
        lines += allowed.map{"allowed_ip="+$0}
        if let preshared=Self.hex(peer["preSharedKey"] as? String) {lines.append("preshared_key="+preshared)}
        if let keep=peer["keepAlive"] as? Int {lines.append("persistent_keepalive_interval="+String(keep))}
        var data=try JSONSerialization.data(withJSONObject:[
            "Addresses":local,"DNS":settings["remoteDNS"] ?? (local.contains(where:{!$0.contains(":")}) ? ["1.1.1.1"] : ["2606:4700:4700::1111"]),"MTU":min(mtu,mtuLimit),"Listen":listen,
            "IPC":lines.joined(separator:"\n")+"\n"
        ])
        data.append(10)
        return data
    }

    private static func hex(_ value:String?) -> String? {
        guard let value,let data=Data(base64Encoded:value),data.count==32 else {return nil}
        return data.map{String(format:"%02x",$0)}.joined()
    }

    private static func key(_ value:String?) -> String? {
        guard let value,let data=Data(base64Encoded:value),data.count==32,
              data.contains(where:{$0 != 0}) else {return nil}
        return data.base64EncodedString()
    }
    private static func list(_ value:String?,accept:(String)->Bool)->[String]? {
        guard let value else {return nil}
        let items=value.split(separator:",",omittingEmptySubsequences:false).map{$0.trimmingCharacters(in:.whitespaces)}
        guard (1...32).contains(items.count),items.allSatisfy(accept) else {return nil}
        return items
    }
    private static func ipFamily(_ token:String)->Int? {
        var a=in_addr(), b=in6_addr()
        if token.withCString({inet_pton(AF_INET,$0,&a)})==1 {return 4}
        if token.withCString({inet_pton(AF_INET6,$0,&b)})==1 {return 6}
        return nil
    }
    private static func ipPrefix(_ token:String)->Bool { ipFamily(token) != nil || cidr(token) }
    private static func cidr(_ token:String)->Bool {
        let s=token.split(separator:"/",omittingEmptySubsequences:false)
        guard s.count==2,let ip=ipFamily(String(s[0])),let prefix=Int(s[1]) else {return false}
        return (0...(ip==4 ? 32 : 128)).contains(prefix)
    }
    private static func endpoint(_ token:String)->(String,Int)? {
        guard let end=token.lastIndex(of:":"),let port=Int(token.suffix(from:token.index(after:end))),
              (1...65535).contains(port) else {return nil}
        let host=String(token[..<end])
        if host.hasPrefix("["),host.hasSuffix("]") {
            let ip=String(host.dropFirst().dropLast())
            return ipFamily(ip)==6 ? (ip,port) : nil
        }
        guard host.utf8.count<=253, !host.isEmpty else {return nil}
        let name=host.hasSuffix(".") ? String(host.dropLast()) : host
        guard name.split(separator:".",omittingEmptySubsequences:false).allSatisfy({
            !$0.isEmpty && $0.utf8.count<=63 && $0.first != "-" && $0.last != "-" &&
              $0.utf8.allSatisfy{(65...90).contains($0)||(97...122).contains($0)||(48...57).contains($0)||$0==45}
        }) else {return nil}
        return (host,port)
    }
}
