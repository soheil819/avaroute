import Foundation
import Darwin
import Security

/// Shared wire-profile boundary. Desktop never accepts a supplied executable,
/// protect socket, local listening port, or DNS bootstrap address map.
struct MacDNSCarrierProfile {
    static let names=["dnstt":"DNSTT","vaydns":"VayDNS","slipstream":"SlipStream","cottendns":"CottenDNS","masterdns":"MasterDNS","stormdns":"StormDNS","soar":"Soar"]
    static let schemes:Set<String>=["dnst","cottendns","masterdns","stormdns","soar","slipnet"]
    let kind:String,domain:String,providerID:String?
    var title:String? = nil
    var label:String {title ?? domain}
    let config:[String:Any]
    var protocolName:String {kind=="cottendns" && (config["options"] as? [String:Any])?["TUNNEL_MODE"] as? String=="cottenmax" ? "CottenMax":Self.names[kind] ?? kind}
    var executable:String { "ava-"+(["dnstt":"dnstun","vaydns":"dnstun","stormdns":"masterdns"][kind] ?? kind) }
    var available:Bool {
        guard let helper=Bundle.main.url(forAuxiliaryExecutable:executable),FileManager.default.isExecutableFile(atPath:helper.path) else{return false}
        if kind=="slipstream" {return Bundle.main.url(forAuxiliaryExecutable:"slipstream-client").map{FileManager.default.isExecutableFile(atPath:$0.path)} ?? false}
        return true
    }
    var resolvers:[String] {config["resolvers"] as? [String] ?? []}
    var identity:String {kind+"|"+(providerID ?? domain)}
    static func handles(_ raw:String)->Bool {
        if let r=raw.range(of:"://"),schemes.contains(raw[..<r.lowerBound].lowercased()){return true}
        if raw.hasPrefix("{"),let j=(try? JSONSerialization.jsonObject(with:Data(raw.utf8))) as? [String:Any] {
            return j["schema"] as? String=="whitedns.profile" || names[j["type"] as? String ?? ""] != nil || names[(j["transport"] as? [String:Any])?["type"] as? String ?? ""] != nil
        }
        return false
    }
    private static func check(_ v:@autoclosure ()->Bool)throws {if !v(){throw ProfileError("dns-carrier-config")}}
    private static func b64(_ value:String)throws->Data {
        let s=value.replacingOccurrences(of:"-",with:"+").replacingOccurrences(of:"_",with:"/")
        guard s.utf8.count<=32768,let d=Data(base64Encoded:s+String(repeating:"=",count:(4-s.count%4)%4)),!d.isEmpty else{throw ProfileError("dns-carrier-config")};return d
    }
    static func resolver(_ raw:String)->String? {
        guard raw.utf8.count<=96,!raw.contains("%"),raw.rangeOfCharacter(from:.whitespacesAndNewlines)==nil else{return nil}
        var host=raw,port=53
        if raw.hasPrefix("["),let end=raw.firstIndex(of:"]") {
            host=String(raw[raw.index(after:raw.startIndex)..<end])
            let suffix=String(raw[raw.index(after:end)...])
            if !suffix.isEmpty {guard suffix.hasPrefix(":"),let p=Int(suffix.dropFirst()) else{return nil};port=p}
        } else if raw.filter({$0==":"}).count==1,let idx=raw.firstIndex(of:":") {
            host=String(raw[..<idx]);guard let p=Int(raw[raw.index(after:idx)...]) else{return nil};port=p
        }
        guard (1...65535).contains(port) else{return nil}
        var v4=in_addr(),v6=in6_addr()
        if host.withCString({inet_pton(AF_INET,$0,&v4)})==1 {
            let parts=host.split(separator:".").compactMap{Int($0)}
            guard parts.count==4,(1...223).contains(parts[0]),parts[0] != 127,!(parts[0]==169 && parts[1]==254) else{return nil}
            return host+":"+String(port)
        }
        if host.withCString({inet_pton(AF_INET6,$0,&v6)})==1 {
            let data=withUnsafeBytes(of:&v6){Array($0)}
            guard data.contains(where:{$0 != 0}),data != Array(repeating:0,count:15)+[1],data[0] != 255,!(data[0]==254 && data[1]&192==128) else{return nil}
            return "["+host+"]:"+String(port)
        }
        return nil
    }
    private static func resolverSpec(_ raw:String,kind:String)->String? {
        if let ip=resolver(raw){return ip}
        guard ["dnstt","vaydns"].contains(kind),let u=URLComponents(string:raw),["https","tls"].contains(u.scheme ?? ""),u.user==nil,u.password==nil,u.query==nil,u.fragment==nil,let h=u.host,ProxyProfile.host(h.trimmingCharacters(in:CharacterSet(charactersIn:"[]"))),
              u.port.map({(1...65535).contains($0)}) ?? true,
              (u.scheme=="https" ? u.percentEncodedPath=="/dns-query":u.percentEncodedPath.isEmpty),
              !h.lowercased().hasSuffix(".localhost"),h.lowercased() != "localhost" else{return nil}
        return raw
    }
    static func parse(_ raw:String)throws->Self {
        try check(raw.utf8.count<=32768)
        var obj:[String:Any],id:String?,scheme="",title:String?
        if raw.hasPrefix("{") {
            guard let j=(try? JSONSerialization.jsonObject(with:Data(raw.utf8))) as? [String:Any] else{throw ProfileError("dns-carrier-config")};obj=j
        } else {
            guard let r=raw.range(of:"://") else{throw ProfileError("dns-carrier-config")}
            scheme=raw[..<r.lowerBound].lowercased()
            let parts=raw[r.upperBound...].split(separator:"#",maxSplits:1)
            let body=String(parts.first ?? "")
            if parts.count>1 {title=String(parts[1]).removingPercentEncoding}
            try check(schemes.contains(scheme))
            if scheme=="cottendns",body.contains("?") {
                guard let u=URLComponents(string:raw),let host=u.host,u.user==nil,u.password==nil,u.port==nil || u.port==53,u.path.isEmpty || u.path=="/" else{throw ProfileError("dns-carrier-config")}
                var q=[String:String]()
                for item in u.queryItems ?? [] {guard q[item.name]==nil,let v=item.value else{throw ProfileError("dns-carrier-config")};q[item.name]=v}
                try check(Set(q.keys)==Set(["key","mode","tunnel_mode"]) && q["mode"]?.uppercased()=="SOCKS5" && q["tunnel_mode"]?.lowercased()=="cottenmax")
                obj=["type":"cottendns","domain":host,"mkey":q["key"] ?? "","options":["TUNNEL_MODE":"cottenmax"]]
            } else if scheme=="dnst",body.contains("/") {
                guard let u=URLComponents(string:raw),let host=u.host,u.user==nil,u.password==nil,u.port==nil else{throw ProfileError("dns-carrier-config")}
                let parts=u.path.split(separator:"/").map(String.init);try check(parts.count==2 && parts[1]=="socks")
                obj=["type":parts[0],"domain":host]
                let mapping=["record-type":"record_type","idle-timeout":"idle_timeout","dnstt-compat":"dnstt_compat","clientid-size":"clientid_size","congestion-control":"congestion_control","keep-alive-interval":"keep_alive_interval"]
                var backend:[String:Any]=["type":"socks"],seen=Set<String>()
                for item in u.queryItems ?? [] {
                    guard seen.insert(item.name).inserted,let v=item.value else{throw ProfileError("dns-carrier-config")}
                    if ["user","password"].contains(item.name){backend[item.name]=v;continue}
                    let key=mapping[item.name] ?? item.name
                    try check(["pubkey","record_type","idle_timeout","keepalive","mkey","dnstt_compat","clientid_size","encryption","cert","congestion_control","keep_alive_interval","authoritative"].contains(key))
                    if ["encryption","clientid_size","keep_alive_interval"].contains(key){guard let n=Int(v) else{throw ProfileError("dns-carrier-config")};obj[key]=n}
                    else if ["dnstt_compat","authoritative"].contains(key){try check(["true","false","0","1"].contains(v));obj[key]=["true","1"].contains(v)}
                    else{obj[key]=v}
                }
                if ["dnstt","vaydns","slipstream"].contains(parts[0]){obj["backend"]=backend}else{try check(backend.count==1)}
            } else if scheme=="slipnet" {
                guard let decoded=String(data:try b64(body),encoding:.utf8) else{throw ProfileError("dns-carrier-config")}
                let f=decoded.components(separatedBy:"|");try check((12...100).contains(f.count))
                func field(_ i:Int)->String {i<f.count ? f[i]:""}
                let kind=field(1);try check(["dnstt","vaydns","soar"].contains(kind))
                let mode=field(22)
                try check((["dnstt","vaydns"].contains(kind) ? ["","udp","doh","dot"]:["","udp"]).contains(mode))
                let rawResolvers=field(4).isEmpty ? field(37):field(4)
                let r=try rawResolvers.split(separator:",").map{v->String in
                    let fields=v.split(separator:":",omittingEmptySubsequences:false);try check((2...3).contains(fields.count) && (fields.count==2 || ["0","1",""].contains(String(fields[2]))))
                    return String(fields[0])+":"+String(fields[1])
                }
                let actual=mode=="doh" ? [field(21)] : mode=="dot" ? r.map{"tls://"+$0}:r
                obj=["type":kind,"domain":field(3),"pubkey":field(11),"resolvers":actual]
                if kind=="soar"{try check(["","0"].contains(field(79)) && field(80).isEmpty)}
                else{obj["backend"]=["type":"socks","user":field(12),"password":field(13)]}
                if kind=="vaydns" {
                    if !field(41).isEmpty{try check(["0","1"].contains(field(41)));obj["dnstt_compat"]=field(41)=="1"}
                    if !field(42).isEmpty{obj["record_type"]=field(42)}
                    if !field(49).isEmpty{guard let n=Int(field(49))else{throw ProfileError("dns-carrier-config")};obj["clientid_size"]=n}
                }
            } else {
                guard let j=(try? JSONSerialization.jsonObject(with:b64(body))) as? [String:Any] else{throw ProfileError("dns-carrier-config")};obj=j
            }
        }
        if let transport=obj["transport"] as? [String:Any] {
            try check(Set(obj.keys).isSubset(of:["transport","tag","id","backend","resolvers","resolverDefaults"]) && transport["backend"]==nil && transport["resolvers"]==nil)
            id=obj["id"] as? String;title=obj["tag"] as? String ?? title;var t=transport;t["resolvers"]=obj["resolvers"];t["backend"]=obj["backend"];obj=t
        } else if obj["schema"] as? String=="whitedns.profile" {
            guard obj["version"] as? Int==1,let p=obj["profile"] as? [String:Any],let server=p["server"] as? [String:Any] else{throw ProfileError("dns-carrier-config")}
            let detected=(obj["import_type"] as? String ?? p["engine"] as? String ?? "").lowercased()
            let kind=scheme.isEmpty || scheme=="dnst" ? detected:scheme
            func matches(_ x:String?)->Bool{x==nil || x=="" || x==kind || Set([x!,kind])==Set(["masterdns","stormdns"])}
            try check(["masterdns","stormdns","cottendns","soar"].contains(kind) && matches(obj["import_type"] as? String) && matches(p["engine"] as? String))
            id=p["id"] as? String;title=p["name"] as? String ?? title
            obj=["type":kind,"domain":(server["domains"] as? [String])?.joined(separator:",") ?? server["domain"] as? String ?? ""]
            obj["resolvers"]=p["resolvers"]
            if kind=="soar" {obj["pubkey"]=server["public_key"];obj["soar"]=p["soarSettings"]}
            else {
                obj["mkey"]=server["encryption_key"] ?? server["encryptionKey"];obj["encryption"]=server["encryption_method"] ?? server["encryptionMethod"]
                if kind=="cottendns" {
                    let settings=p["cottenSettings"] as? [String:Any] ?? [:]
                    let explicit=server["tunnel_mode"] as? String ?? settings["tunnelMode"] as? String ?? settings["TUNNEL_MODE"] as? String ?? ""
                    try check(["","legacy","cottenmax"].contains(explicit))
                    let maxMode=explicit=="cottenmax" || explicit.isEmpty && (p["name"] as? String ?? "").range(of:#"(?i)^CottenMax(?:[-_ ].*)?$"#,options:.regularExpression) != nil
                    if maxMode {
                        try check(Set(settings.keys).isSubset(of:["tunnelMode","TUNNEL_MODE","transportMode","RESOLVER_TRANSPORT"]))
                        var options:[String:Any]=["TUNNEL_MODE":"cottenmax"]
                        if let t=settings["transportMode"] as? String ?? settings["RESOLVER_TRANSPORT"] as? String,t != "preset"{options["RESOLVER_TRANSPORT"]=t}
                        obj["options"]=options
                    } else if !settings.isEmpty {
                        // Preserve only explicitly mapped legacy options, never silently downgrade.
                        try check(Set(settings.keys).isSubset(of:["configPreset","transportMode","ipMode","backgroundScanParallelism"]))
                        var options=[String:Any]()
                        for (a,b) in [("configPreset","CONFIG_PRESET"),("transportMode","RESOLVER_TRANSPORT"),("ipMode","RESOLVER_IP_MODE"),("backgroundScanParallelism","MTU_BACKGROUND_PARALLELISM")] {if let v=settings[a],v as? String != "preset"{options[b]=v}}
                        obj["options"]=options
                    }
                } else {
                    var options=p["masterSettings"] as? [String:Any] ?? p["masterdnsSettings"] as? [String:Any] ?? [:]
                    options["MICRO_BURST_TEST_ENABLED"]=server["MICRO_BURST_TEST_ENABLED"] ?? options["MICRO_BURST_TEST_ENABLED"] ?? false
                    obj["options"]=options
                }
            }
        }
        guard let kind=obj["type"] as? String, names[kind] != nil,let domain=obj["domain"] as? String else{throw ProfileError("dns-carrier-config")}
        let domains=domain.lowercased().split(separator:",",omittingEmptySubsequences:false)
        try check((1...16).contains(domains.count) && domains.allSatisfy{$0.count<=253 && $0.contains(".") && $0.range(of:#"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$"#,options:.regularExpression) != nil && !$0.hasSuffix(".localhost")})
        let common:Set<String>=["type","domain","resolvers","name","tag"]
        let specific:Set<String>=["dnstt","vaydns"].contains(kind) ? ["pubkey","record_type","dnstt_compat","clientid_size","idle_timeout","keepalive","backend"]:kind=="slipstream" ? ["cert","congestion_control","keep_alive_interval","authoritative","backend"]:kind=="soar" ? ["pubkey","soar","backend"]:["mkey","encryption","options","backend"]
        try check(Set(obj.keys).isSubset(of:common.union(specific)))
        title=obj["name"] as? String ?? obj["tag"] as? String ?? title
        obj.removeValue(forKey:"name");obj.removeValue(forKey:"tag")
        if let backend=obj["backend"] as? [String:Any] {
            try check(Set(backend.keys).isSubset(of:["type","user","password"]) && (backend["type"] as? String ?? "socks")=="socks")
            if !["dnstt","vaydns","slipstream"].contains(kind) {try check(backend.count<=1);obj.removeValue(forKey:"backend")}
        } else if ["dnstt","vaydns","slipstream"].contains(kind){obj["backend"]=["type":"socks"]}
        if ["dnstt","vaydns"].contains(kind) {
            try check(domains.count==1 && (obj["pubkey"] as? String ?? "").range(of:#"^[A-Fa-f0-9]{64}$"#,options:.regularExpression) != nil)
        } else if kind=="slipstream" {
            guard let cert=obj["cert"] as? String,!cert.isEmpty,cert.utf8.count<=16384 else{throw ProfileError("dns-carrier-config")}
            let encoded=cert.replacingOccurrences(of:"-----BEGIN CERTIFICATE-----",with:"").replacingOccurrences(of:"-----END CERTIFICATE-----",with:"").filter{!$0.isWhitespace}
            let der=try b64(encoded)
            try check(SecCertificateCreateWithData(nil,der as CFData) != nil && domains.count==1)
            // The native bridge checks the actual X.509 certificate and validity dates.
        } else if kind=="soar" {
            guard let key=obj["pubkey"] as? String,try b64(key).count==32 else{throw ProfileError("dns-carrier-config")};try check(domains.count==1 && domain.count<=45)
        } else {
            guard let key=obj["mkey"] as? String,!key.isEmpty,key.utf8.count<=1024,key.range(of:#"[\p{Cc}\p{Cf}]"#,options:.regularExpression)==nil else{throw ProfileError("dns-carrier-config")}
            let maxMode=kind=="cottendns" && (obj["options"] as? [String:Any])?["TUNNEL_MODE"] as? String=="cottenmax"
            if !maxMode || obj["encryption"] != nil {guard let n=obj["encryption"] as? Int,[1,3,4,5].contains(n),!maxMode || n != 1 else{throw ProfileError("dns-carrier-config")}}
        }
        let rawResolvers=obj["resolvers"] as? [String] ?? []
        try check(obj["resolvers"]==nil || obj["resolvers"] is [String])
        try check(rawResolvers.count<=16)
        // Native core performs the final complete option validation. No arbitrary
        // bootstrap, local port or execution fields are forwarded.
        obj["resolvers"]=try rawResolvers.map{guard let r=resolverSpec($0,kind:kind)else{throw ProfileError("dns-carrier-config")};return r}
        obj["domain"]=domains.joined(separator:",")
        let secrets=[obj["mkey"] as? String ?? "",obj["pubkey"] as? String ?? "",(obj["backend"] as? [String:Any])?["password"] as? String ?? ""]
        return Self(kind:kind,domain:domains.joined(separator:","),providerID:id?.count ?? 0 <= 256 ? id:nil,title:PanelFeedSupport.safeTitle(title,secrets:secrets),config:obj)
    }
    func withResolvers(_ list:[String])throws->Self {
        var next=config
        guard list.count<=16 else{throw ProfileError("dns-carrier-config")}
        next["resolvers"]=try list.map{guard let r=Self.resolverSpec($0,kind:kind)else{throw ProfileError("dns-carrier-config")};return r}
        return Self(kind:kind,domain:domain,providerID:providerID,title:title,config:next)
    }
    func canonicalLink()throws->String {
        var transport=config;let resolvers=transport.removeValue(forKey:"resolvers"),backend=transport.removeValue(forKey:"backend")
        var root:[String:Any]=["transport":transport];root["backend"]=backend;root["resolvers"]=resolvers;root["id"]=providerID;root["tag"]=title
        let data=try JSONSerialization.data(withJSONObject:root,options:.sortedKeys)
        return "dnst://"+data.base64EncodedString().replacingOccurrences(of:"+",with:"-").replacingOccurrences(of:"/",with:"_").replacingOccurrences(of:"=",with:"")
    }
    func input(port:Int,token:String,systemResolvers:[String])throws->Data {
        var next=config
        if resolvers.isEmpty {
            let valid=systemResolvers.compactMap(Self.resolver)
            guard !valid.isEmpty else{throw ProfileError("dns-carrier-resolvers")}
            next["system_resolvers"]=Array(valid.prefix(8))
        }
        return try JSONSerialization.data(withJSONObject:["config":next,"port":port,"username":MacSingProfile.user,"password":token],options:.sortedKeys)
    }
}
