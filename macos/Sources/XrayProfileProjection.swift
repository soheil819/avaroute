import Foundation
import CoreFoundation

/// Convert provider data into one local Xray outbound; never retain remote
/// listeners, routing, arbitrary DNS, proxy chains, processes, or TLS trust-all.
struct XrayProfileProjection {
    let label:String, address:String, kind:String, network:String, security:String
    let port:Int
    let outbound:[String:Any]

    private static let schemes = ["stunnel+tls://", "vmess://", "ss://", "socks://", "socks5://", "hy2://", "hysteria2://", "masque://", "ava-outbound:"]
    static func handles(_ text:String)->Bool { schemes.contains(where:{text.lowercased().hasPrefix($0)}) || text.hasPrefix("{") }

    private static func check(_ condition:@autoclosure () throws -> Bool) throws { if try !condition() {throw ProfileError("options")} }
    private static func clean(_ text:String, limit:Int=2048, empty:Bool=false) throws ->String {
        try check((empty || !text.isEmpty) && text.utf8.count<=limit && !text.unicodeScalars.contains {
            CharacterSet.controlCharacters.contains($0) || CharacterSet.illegalCharacters.contains($0) ||
            [0x202a,0x202b,0x202c,0x202d,0x202e,0x2066,0x2067,0x2068,0x2069].contains($0.value)
        })
        return text
    }
    private static func host(_ raw:String) throws ->String {
        let v = raw.hasPrefix("[") && raw.hasSuffix("]") ? String(raw.dropFirst().dropLast()) : raw
        try check(ProxyProfile.host(v));return v
    }
    private static func integer(_ value:Any?, default fallback:Int?=nil) throws ->Int {
        if let n=value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite, n.doubleValue == Double(n.intValue) { return n.intValue }
        if let s=value as? String,let n=Int(s),String(n)==s {return n}
        if value == nil,let fallback {return fallback}
        throw ProfileError("options")
    }
    private static func str(_ value:Any?,default fallback:String?=nil) throws ->String {
        if let s=value as? String {return s}
        if value == nil,let fallback {return fallback}
        throw ProfileError("options")
    }
    private static func dict(_ data:Any?) throws ->[String:Any] {
        guard let d=data as? [String:Any] else {throw ProfileError("options")}; return d
    }
    private static func keys(_ data:[String:Any],_ allowed:Set<String>) throws {try check(Set(data.keys).isSubset(of:allowed))}
    private static func b64(_ v:String) throws ->Data {
        let s=v.replacingOccurrences(of:"-",with:"+").replacingOccurrences(of:"_",with:"/")
        guard s.utf8.count<=96_000,s.utf8.allSatisfy({ (65...90).contains($0)||(97...122).contains($0)||(48...57).contains($0)||$0==43||$0==47||$0==61 }),
            let d=Data(base64Encoded:s+String(repeating:"=",count:(4-s.count%4)%4)) else {throw ProfileError("link")}
        return d
    }
    private static func decode64(_ v:String) throws ->String {
        let bytes=try b64(v);guard let text=String(data:bytes,encoding:.utf8) else{throw ProfileError("link")};return text
    }
    private static func query(_ u:URLComponents,allowed:Set<String>,legacyPinnedMASQUE:Bool=false) throws ->[String:String] {
        var q=[String:String]()
        for item in u.queryItems ?? [] {
            let k=item.name.lowercased()
            guard allowed.contains(k),q[k]==nil,let v=item.value else {throw ProfileError("options")}
            q[k]=try clean(v,empty:true)
        }
        let unsafe=["insecure","allowinsecure","skip-cert-verify","skip_cert_verify"].compactMap{q[$0]}
        try check(unsafe.count <= 1)
        if legacyPinnedMASQUE && unsafe.contains(where:{["1","true"].contains($0.lowercased())}) {
            _=try digest(q["pcs"] ?? "")
        } else {try check(unsafe.allSatisfy{["0","false"].contains($0.lowercased())})}
        return q
    }
    private static let nameKeys=["remarks","remark","ps","name","title","tag","config-name"]
    private static let nameFields=Set(nameKeys)
    private static let unsafeFields:Set<String>=["insecure","allowinsecure","skip-cert-verify","skip_cert_verify"]
    private static func label(_ name:String?,address:String)->String {
        guard let raw=name, let safe=try? clean(raw,limit:512), !safe.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else{return address}
        return String(safe.prefix(64))
    }
    private static func name(_ u:URLComponents,_ q:[String:String])->String? {
        u.fragment.flatMap{$0.isEmpty ? nil : $0} ?? nameKeys.compactMap{q[$0]}.first
    }

    static func validNativeEncryption(_ value:String)->Bool {
        let bits=value.components(separatedBy:".")
        guard bits.count==4,bits[0]=="mlkem768x25519plus",bits[1]=="native",["0rtt","1rtt"].contains(bits[2]),bits[3].range(of:#"^(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{1579})$"#,options:.regularExpression) != nil,let data=try? b64(bits[3])else{return false}
        return [32,1184].contains(data.count)
    }
    static func parse(_ raw:String) throws ->Self {
        try check(raw.utf8.count<=96_000)
        let lower=raw.lowercased()
        if raw.hasPrefix("{") || lower.hasPrefix("ava-outbound:") {
            let text=raw.hasPrefix("{") ? raw : String(raw.dropFirst("ava-outbound:".count))
            guard let data=text.data(using:.utf8) else{throw ProfileError("link")}
            return try checkedJSON(JSONSerialization.jsonObject(with:data))
        }
        try check(raw.utf8.count<=8192 && !raw.unicodeScalars.contains{CharacterSet.whitespacesAndNewlines.contains($0) || CharacterSet.controlCharacters.contains($0)})
        if lower.hasPrefix("vmess://") {return try vmess(raw)}
        if lower.hasPrefix("ss://") {return try shadowsocks(raw)}
        var parsedLink=raw, hoppingPorts:String?
        if lower.hasPrefix("hy2://") || lower.hasPrefix("hysteria2://") {
            (parsedLink,hoppingPorts)=try normalizeHopping(raw)
        }
        guard let u=URLComponents(string:parsedLink),let scheme=u.scheme?.lowercased(),let h=u.host else{throw ProfileError("link")}
        let addr=try host(h)
        let port=u.port ?? (["hy2","hysteria2"].contains(scheme) ? 443 : 0)
        try check((1...65535).contains(port) && (u.path.isEmpty || u.path == "/"))
        switch scheme {
        case "stunnel+tls":
            try check(u.user==nil && u.password==nil)
            let q=try query(u,allowed:["sni","target","inner"])
            try check(q["inner"]=="socks5")
            let sni=try host(q["sni"] ?? "")
            try check(sni.contains(".") && sni.range(of:#"^[0-9.]+$"#,options:.regularExpression)==nil && ![".localhost",".local",".internal"].contains(where:{sni.lowercased().hasSuffix($0)}))
            if let target=q["target"] {try check(target.hasPrefix("127.0.0.1:") && Int(target.dropFirst(10)).map{(1...65535).contains($0)}==true)}
            try check(!addr.hasPrefix("127.") && addr != "::1" && !addr.lowercased().hasSuffix(".local") && addr.lowercased() != "localhost")
            return Self(label:label(u.fragment,address:addr),address:addr,kind:"socks",network:"raw",security:"tls",port:port,outbound:["protocol":"socks","tag":"proxy","settings":["servers":[["address":addr,"port":port]]],"streamSettings":["network":"raw","security":"tls","tlsSettings":["serverName":sni,"allowInsecure":false,"minVersion":"1.2"]]])
        case "socks","socks5":
            let q=try query(u,allowed:nameFields.union(unsafeFields))
            var server:[String:Any]=["address":addr,"port":port]
            if let user=u.user {
                var username=user,password=u.password ?? ""
                if u.password==nil,let decoded=try? decode64(user),let separator=decoded.firstIndex(of:":") {
                    username=String(decoded[..<separator]);password=String(decoded[decoded.index(after:separator)...])
                }
                server["users"]=[["user":try clean(username,limit:255),"pass":try clean(password,limit:255,empty:true)]]
            }
            else {try check(u.password==nil)}
            return try make(name(u,q),addr,port,"socks",["servers":[server]],["network":"raw","security":"none"])
        case "hy2","hysteria2":
            let q=try query(u,allowed:nameFields.union(unsafeFields).union(["security","sni","obfs","obfs-password","pinsha256","alpn","fp","hop-interval"]))
            try check(q["security"] == nil || q["security"] == "tls")
            // Standard Hysteria leaf pins cannot be substituted into Xray's
            // different pin format. Only explicit authenticated JSON projection.
            try check(q["pinsha256"]?.isEmpty ?? true)
            let auth=try clean([u.user,u.password].compactMap{$0}.joined(separator:":"),empty:true)
            var hy:[String:Any]=["version":2,"auth":auth]
            hy["udpIdleTimeout"]=60
            var tls:[String:Any]=["serverName":try host(q["sni"] ?? addr),"allowInsecure":false]
            if let alpn=q["alpn"] {let values=alpn.components(separatedBy:","); try check(values==["h3"]);tls["alpn"]=values}
            if let fp=q["fp"] {tls["fingerprint"]=try fingerprint(fp)}
            var stream:[String:Any]=["network":"hysteria","security":"tls","tlsSettings":tls,"hysteriaSettings":hy]
            if q["obfs"] == "salamander" {
                let password=try clean(q["obfs-password"] ?? ""); try check(password.count>=4)
                stream["finalmask"]=["udp":[["type":"salamander","settings":["password":password]]]]
            } else {try check([nil,"","none"].contains(q["obfs"]) && (q["obfs-password"]?.isEmpty ?? true))}
            if let ports=hoppingPorts {
                let interval=q["hop-interval"] ?? "30";_=try rangeCount(interval,allowed:5...3600)
                var mask=(stream["finalmask"] as? [String:Any]) ?? [:]
                var udp=(mask["udp"] as? [[String:Any]]) ?? []
                udp.append(["type":"udphop","settings":["mode":"intervalLocal,intervalRemote","interval":interval,"remotePorts":ports]])
                mask["udp"]=udp;stream["finalmask"]=try checkedMask(mask)
            } else {try check(q["hop-interval"] == nil)}
            return try make(name(u,q),addr,port,"hysteria",["address":addr,"port":port,"version":2],stream)
        case "masque":
            let q=try query(u,allowed:nameFields.union(unsafeFields).union(["security","path","sni","alpn","fp","pcs","vcn"]),legacyPinnedMASQUE:true)
            try check(q["security"] == nil || q["security"] == "tls")
            var tls:[String:Any]=["serverName":try host(q["sni"] ?? addr),"allowInsecure":false]
            let alpn=(q["alpn"] ?? "h3,h2").components(separatedBy:",")
            try check((1...2).contains(alpn.count) && Set(alpn).count==alpn.count && alpn.allSatisfy{["h3","h2"].contains($0)})
            tls["alpn"]=alpn
            if let pin=q["pcs"] {tls["pinnedPeerCertSha256"]=try digest(pin)}
            if let fp=q["fp"] {tls["fingerprint"]=try fingerprint(fp)}
            if let names=q["vcn"] {let split=names.components(separatedBy:",");try check((1...8).contains(split.count));tls["verifyPeerCertByName"]=try split.map{try host($0.trimmingCharacters(in:.whitespaces))}.joined(separator:",")}
            var settings:[String:Any]=["user":try clean(u.user ?? "",limit:512),"pass":try clean(u.password ?? "",limit:1024)]
            try check(!((settings["user"] as? String) ?? "").contains(":"))
            if let path=q["path"] {settings["path"]=try safePath(path,limit:1024)}
            return try make(name(u,q),addr,port,"masque",["address":addr,"port":port],["network":"masque","security":"tls","tlsSettings":tls,"masqueSettings":settings])
        default: throw ProfileError("link")
        }
    }

    private static func normalizeHopping(_ link:String)throws->(String,String?) {
        guard let start=link.range(of:"://")?.upperBound else{throw ProfileError("link")}
        let suffix=link[start...]
        let end=suffix.firstIndex(where:{"/?#".contains($0)}) ?? link.endIndex
        let authority=link[start..<end]
        let endpointStart=authority.lastIndex(of:"@").map{link.index(after:$0)} ?? start
        let endpoint=link[endpointStart..<end]
        guard let colon=endpoint.lastIndex(of:":") else{return (link,nil)}
        // IPv6 must use brackets; a colon inside [] is not a port delimiter.
        if endpoint.first=="[", let bracket=endpoint.lastIndex(of:"]"),colon<bracket{return (link,nil)}
        let portStart=link.index(after:colon),spec=String(link[portStart..<end])
        if !spec.contains(",") && !spec.contains("-") {return (link,nil)}
        let parts=spec.components(separatedBy:",")
        try check((1...64).contains(parts.count))
        let count=try parts.reduce(0){try $0+rangeCount($1,allowed:1...65535)}
        try check(count<=65535)
        guard let first=parts[0].split(separator:"-").first,let port=Int(first) else{throw ProfileError("options")}
        var result=link;result.replaceSubrange(portStart..<end,with:String(port))
        return (result,spec)
    }

    private static func fingerprint(_ fp:String) throws ->String {
        try check(["chrome","firefox","safari","ios","android","edge","360","qq","random","randomized"].contains(fp));return fp
    }
    private static func safePath(_ v:String,limit:Int=2048) throws ->String {
        _=try clean(v,limit:limit)
        try check(v.hasPrefix("/") && !v.hasPrefix("//") && !v.contains("\\") && !v.contains("#") && !v.contains(where:{$0.isWhitespace}))
        return v
    }
    private static func digest(_ v:String) throws ->String {
        let s=v.replacingOccurrences(of:":",with:"").lowercased()
        try check((v.count==64 || (v.count==95 && v.split(separator:":").count==32)) && s.utf8.count==64 && s.utf8.allSatisfy{(48...57).contains($0)||(97...102).contains($0)})
        return s
    }
    private static func make(_ title:String?,_ addr:String,_ port:Int,_ kind:String,_ settings:[String:Any],_ stream:[String:Any]) throws ->Self {
        try check((1...65535).contains(port))
        return Self(label:label(title,address:addr),address:addr,kind:kind,network:stream["network"] as? String ?? "raw",security:stream["security"] as? String ?? "none",port:port,
                    outbound:["protocol":kind,"tag":"proxy","settings":settings,"streamSettings":stream])
    }

    private static func shadowsocks(_ raw:String) throws ->Self {
        // SIP002 (base64 method:password before @, or percent-encoded plaintext)
        let suffix=String(raw.dropFirst(5))
        let parts=suffix.split(separator:"#",maxSplits:1,omittingEmptySubsequences:false)
        let title=parts.count>1 ? String(parts[1]).removingPercentEncoding : nil
        let head=String(parts[0])
        // Also accept earlier base64(method:password@host:port) form.
        let expanded:String
        if head.contains("@") {expanded=head}
        else {
            try check(!head.contains("?"))
            expanded=try decode64(head)
        }
        guard let at=expanded.lastIndex(of:"@") else{throw ProfileError("options")}
        let authRaw=String(expanded[..<at])
        let target=String(expanded[expanded.index(after:at)...])
        let credentials=authRaw.contains(":") ? authRaw.removingPercentEncoding : try? decode64(authRaw)
        guard let credentials, let separator=credentials.firstIndex(of:":"),
              let u=URLComponents(string:"ss://"+target), let h=u.host,let port=u.port,
              u.user==nil,u.password==nil,u.fragment==nil,u.path.isEmpty||u.path=="/" else {throw ProfileError("options")}
        let addr=try host(h)
        let method=String(credentials[..<separator]).lowercased()
        let password=try clean(String(credentials[credentials.index(after:separator)...]))
        try check(methods.contains(method))
        let q=try query(u,allowed:nameFields.union(unsafeFields))
        let server:[String:Any]=["address":addr,"port":port,"method":method,"password":password]
        return try make(title ?? name(u,q),addr,port,"shadowsocks",["servers":[server]],["network":"raw","security":"none"])
    }

    private static let methods:Set<String>=["aes-128-gcm","aes-256-gcm","chacha20-poly1305","chacha20-ietf-poly1305","xchacha20-poly1305","xchacha20-ietf-poly1305","2022-blake3-aes-128-gcm","2022-blake3-aes-256-gcm","2022-blake3-chacha20-poly1305"]

    private static func vmess(_ raw:String) throws ->Self {
        let body=String(raw.dropFirst(8)).split(separator:"#",maxSplits:1,omittingEmptySubsequences:false)
        let json=try dict(JSONSerialization.jsonObject(with:b64(String(body[0]))))
        let allowed:Set<String>=["v","ps","add","port","id","aid","scy","net","type","host","path","tls","sni","alpn","fp"]
        try keys(json,allowed.union(nameFields))
        let addr=try host(str(json["add"])), port=try integer(json["port"])
        let id=try uuid(str(json["id"]))
        let aid=try integer(json["aid"],default:0);try check((0...64).contains(aid))
        let scy=try cipher(str(json["scy"],default:"auto"))
        let network=try str(json["net"],default:"tcp")
        let tls=try str(json["tls"],default:"")
        let security=tls.isEmpty ? "none" : tls
        let options=try transport(network:network,security:security,host:str(json["host"],default:""),path:str(json["path"],default:""),header:str(json["type"],default:"none"))
        var stream=options
        if security=="tls" {
            var tlsSettings:[String:Any]=["serverName":try host(str(json["sni"],default:addr).isEmpty ? addr : str(json["sni"],default:addr)),"allowInsecure":false]
            if let fp=json["fp"] as? String,!fp.isEmpty {tlsSettings["fingerprint"]=try fingerprint(fp)}
            if let alpn=json["alpn"] as? String,!alpn.isEmpty {tlsSettings["alpn"]=try alpnList(alpn.components(separatedBy:","))}
            stream["tlsSettings"]=tlsSettings
        } else {try check(security=="none")}
        let user:[String:Any]=["id":id,"alterId":aid,"security":scy]
        let title=body.count>1 ? String(body[1]).removingPercentEncoding : nameKeys.compactMap{json[$0] as? String}.first
        return try make(title,addr,port,"vmess",["vnext":[["address":addr,"port":port,"users":[user]]]],stream)
    }

    private static func uuid(_ s:String) throws ->String {
        guard let u=UUID(uuidString:s),u.uuidString.caseInsensitiveCompare(s) == .orderedSame else {throw ProfileError("options")};return s.lowercased()
    }
    private static func cipher(_ s:String) throws ->String {try check(["auto","aes-128-gcm","chacha20-poly1305","none","zero"].contains(s));return s}
    private static func alpnList(_ list:[String]) throws ->[String] {try check(!list.isEmpty && list.count<=3 && Set(list).count==list.count && list.allSatisfy{["h2","http/1.1","h3"].contains($0)});return list}
    private static func transport(network:String,security:String,host value:String,path:String,header:String) throws ->[String:Any] {
        try check(["none","tls","reality"].contains(security))
        var stream:[String:Any]=["network":network,"security":security]
        switch network {
        case "raw","tcp":
            try check(["","none"].contains(header) && path.isEmpty && value.isEmpty)
            stream["network"]="raw"
        case "ws","httpupgrade","xhttp","splithttp":
            try check(["","none"].contains(header))
            var options:[String:Any]=["path":try safePath(path.isEmpty ? "/" : path)]
            if !value.isEmpty {options["host"]=try host(value)}
            let field=network=="ws" ? "wsSettings" : (network=="httpupgrade" ? "httpupgradeSettings":"xhttpSettings")
            if field=="xhttpSettings" {stream["network"]="xhttp";options["mode"]="auto"}
            stream[field]=options
        case "kcp":
            try check(value.isEmpty && ["","none","srtp","utp","wechat-video","dtls","wireguard"].contains(header))
            var kcp:[String:Any]=["header":["type":header.isEmpty ? "none":header]]
            if !path.isEmpty {kcp["seed"]=try clean(path,limit:512)}
            stream["kcpSettings"]=kcp
        case "grpc":
            try check(["","none","gun","multi"].contains(header) && !path.isEmpty && value.isEmpty)
            stream["grpcSettings"]=["serviceName":try clean(path,limit:512),"multiMode":header=="multi"]
        default:throw ProfileError("options")
        }
        return stream
    }

    private static func list(_ v:Any?,max:Int=16) throws ->[[String:Any]] {
        guard let a=v as? [[String:Any]],(1...max).contains(a.count) else {throw ProfileError("options")};return a
    }
    private static func bool(_ value:Any?,default fallback:Bool=false) throws ->Bool {
        if value==nil{return fallback}
        guard let v=value as? NSNumber,CFGetTypeID(v)==CFBooleanGetTypeID() else{throw ProfileError("options")}
        return v.boolValue
    }

    private static func checkedJSON(_ json:Any) throws ->Self {
        let doc=try dict(json)
        let primary:[String:Any]
        if let source=doc["outbounds"] {
            let all=try list(source,max:8)
            try check(all.dropFirst().allSatisfy{["freedom","blackhole","dns"].contains($0["protocol"] as? String ?? "")})
            primary=all[0]
        } else {primary=doc}
        try keys(primary,Set(["protocol","settings","streamSettings","mux"]).union(nameFields))
        let kind=try str(primary["protocol"])
        if kind=="wireguard" {
            try check(primary["streamSettings"]==nil && primary["mux"]==nil)
            let settings=try dict(primary["settings"])
            try keys(settings,["secretKey","address","peers","mtu","reserved","remoteDNS","noKernelTun"])
            if let reserved=settings["reserved"] {try check((reserved as? [Int])==[0,0,0])}
            let peer=try list(settings["peers"],max:1)[0]
            try keys(peer,["publicKey","preSharedKey","endpoint","allowedIPs","keepAlive"])
            func text(_ value:Any?)throws->String {
                let v=try clean(str(value),limit:253);try check(v.rangeOfCharacter(from:.whitespacesAndNewlines)==nil && !v.contains(","));return v
            }
            func joined(_ value:Any?,max:Int)throws->String {
                guard let values=value as? [String],(1...max).contains(values.count)else{throw ProfileError("options")}
                return try values.map{try text($0)}.joined(separator:", ")
            }
            let addresses=try joined(settings["address"],max:16)
            let addrList=addresses.components(separatedBy:", ").map{$0.contains("/") ? $0:$0+($0.contains(":") ? "/128":"/32")}.joined(separator:", ")
            var lines=["[Interface]","PrivateKey = "+(try text(settings["secretKey"])),"Address = "+addrList]
            if let dns=settings["remoteDNS"] {lines.append("DNS = "+(try joined(dns,max:16)))}
            if let mtu=settings["mtu"]{lines.append("MTU = "+String(try integer(mtu)))}
            lines += ["[Peer]","PublicKey = "+(try text(peer["publicKey"])),"Endpoint = "+(try text(peer["endpoint"])),"AllowedIPs = "+(try joined(peer["allowedIPs"],max:128))]
            if let psk=peer["preSharedKey"] {lines.append("PresharedKey = "+(try text(psk)))}
            if let keep=peer["keepAlive"] {lines.append("PersistentKeepalive = "+String(try integer(keep)))}
            let wg=try WireGuardProfile(link:lines.joined(separator:"\n"))
            return Self(label:wg.address,address:wg.address,kind:"wireguard",network:"udp",security:"none",port:wg.port,outbound:wg.outbound)
        }
        try check(["vless","vmess","trojan","shadowsocks","socks","hysteria","masque"].contains(kind))
        let settings=try dict(primary["settings"])
        var output=[String:Any]()
        let addr:String,port:Int
        switch kind {
        case "vless","vmess":
            try keys(settings,["vnext"])
            let peers=try list(settings["vnext"],max:1), peer=peers[0]
            try keys(peer,["address","port","users"])
            addr=try host(str(peer["address"]));port=try integer(peer["port"])
            let users=try list(peer["users"],max:1), user=users[0]
            let id=try uuid(str(user["id"]))
            var u:[String:Any]=["id":id]
            if kind=="vless" {
                try keys(user,["id","encryption","flow","level","email"])
                let encryption=try str(user["encryption"],default:"none")
                try check(encryption=="none" || validNativeEncryption(encryption))
                u["encryption"]=encryption
                if let flow=user["flow"] as? String,!flow.isEmpty {try check(flow=="xtls-rprx-vision");u["flow"]=flow}
            } else {
                try keys(user,["id","alterId","security","level","email"])
                let aid=try integer(user["alterId"],default:0);try check((0...64).contains(aid))
                u["alterId"]=aid;u["security"]=try cipher(str(user["security"],default:"auto"))
            }
            output["vnext"]=[["address":addr,"port":port,"users":[u]]]
        case "trojan","shadowsocks","socks":
            try keys(settings,["servers"])
            let server=try list(settings["servers"],max:1)[0]
            addr=try host(str(server["address"]));port=try integer(server["port"])
            var peer:[String:Any]=["address":addr,"port":port]
            if kind=="trojan" {
                try keys(server,["address","port","password","level","email"])
                peer["password"]=try clean(str(server["password"]))
            } else if kind=="shadowsocks" {
                try keys(server,["address","port","password","method","level","email"])
                let method=try str(server["method"]);try check(methods.contains(method));peer["method"]=method
                peer["password"]=try clean(str(server["password"]))
            } else {
                try keys(server,["address","port","users"])
                if let credentials=server["users"] {
                    let user=try list(credentials,max:1)[0];try keys(user,["user","pass","level"])
                    peer["users"]=[["user":try clean(str(user["user"]),limit:255),"pass":try clean(str(user["pass"],default:""),limit:255,empty:true)]]
                }
            }
            output["servers"]=[peer]
        case "hysteria","masque":
            try keys(settings,kind=="hysteria" ? ["address","port","version"] : ["address","port"])
            addr=try host(str(settings["address"]));port=try integer(settings["port"])
            output=["address":addr,"port":port]
            if kind=="hysteria" {try check(try integer(settings["version"])==2);output["version"]=2}
        default:throw ProfileError("options")
        }
        let src=try primary["streamSettings"].map{try dict($0)} ?? [:]
        let nativeEncrypted=kind=="vless" && validNativeEncryption((((output["vnext"] as? [[String:Any]])?.first?["users"] as? [[String:Any]])?.first?["encryption"] as? String) ?? "")
        let stream=try checkedStream(src,kind:kind,address:addr,nativeEncrypted:nativeEncrypted)
        // Mux is accepted only as a disabled, explicit fixture; do not silently
        // discard enabled multiplexing or forward arbitrary tuning.
        if let rawMux=primary["mux"] {
            let mux=try dict(rawMux);try keys(mux,["enabled","concurrency","xudpConcurrency","xudpProxyUDP443"])
            try check(!(try bool(mux["enabled"])))
        }
        let rawName=nameKeys.compactMap{doc[$0] as? String}.first ?? nameKeys.compactMap{primary[$0] as? String}.first
        return try make(rawName,addr,port,kind,output,stream)
    }

    private static func isDefault(_ value:Any)->Bool {
        if value is NSNull{return true}
        if let n=value as? NSNumber{return n.doubleValue==0}
        if let s=value as? String{return s.isEmpty}
        return false
    }
    private static func rangeCount(_ text:String,allowed:ClosedRange<Int>) throws ->Int {
        let parts=text.split(separator:"-",omittingEmptySubsequences:false)
        guard (1...2).contains(parts.count),let a=Int(parts.first!),let b=Int(parts.last!),allowed.contains(a),allowed.contains(b),a<=b else{throw ProfileError("options")}
        return b-a+1
    }
    private static func checkedMask(_ mask:[String:Any]) throws ->[String:Any] {
        try keys(mask,["tcp","udp","quicParams"])
        var result:[String:Any]=[:]
        if let tcp=mask["tcp"], !(tcp is NSNull) {try check((tcp as? [Any])?.isEmpty==true)}
        if let raw=mask["udp"], !(raw is NSNull) {
            guard let udp=raw as? [[String:Any]],udp.count<=2 else{throw ProfileError("options")}
            var seen=Set<String>(), projected=[[String:Any]]()
            for (index,entry) in udp.enumerated() {
                try keys(entry,["type","settings"])
                let type=try str(entry["type"]),settings=try dict(entry["settings"])
                try check(seen.insert(type).inserted)
                switch type {
                case "salamander":
                    try check(index==0)
                    try keys(settings,["password","packetSize"])
                    let password=try clean(str(settings["password"]));try check(password.count>=4 && (try integer(settings["packetSize"],default:0))==0)
                    projected.append(["type":type,"settings":["password":password]])
                case "udphop":
                    try keys(settings,["mode","interval","remotePorts","remoteIPs"])
                    try check(try str(settings["mode"])=="intervalLocal,intervalRemote")
                    if let ips=settings["remoteIPs"],!(ips is NSNull) {try check((ips as? [Any])?.isEmpty==true)}
                    let interval=try str(settings["interval"]);_=try rangeCount(interval,allowed:5...3600)
                    let remotePorts=try str(settings["remotePorts"]), ports=remotePorts.components(separatedBy:",")
                    try check((1...64).contains(ports.count))
                    let count=try ports.reduce(0){try $0+rangeCount($1,allowed:1...65535)}
                    try check(count<=65535)
                    projected.append(["type":type,"settings":["mode":"intervalLocal,intervalRemote","interval":interval,"remotePorts":remotePorts]])
                default:throw ProfileError("options")
                }
            }
            if !projected.isEmpty {result["udp"]=projected}
        }
        if let raw=mask["quicParams"],!(raw is NSNull) {
            let quic=try dict(raw)
            let explicit:Set<String>=["congestion","brutalUp","brutalDown","bbrProfile"]
            try keys(quic,explicit.union(["debug","brutalDisableLossCompensation","initStreamReceiveWindow","maxStreamReceiveWindow","initConnectionReceiveWindow","maxConnectionReceiveWindow","maxIdleTimeout","keepAlivePeriod","disablePathMTUDiscovery","disableChromeParrot","disableGSO","maxIncomingStreams","disableStatelessReset"]))
            try check(quic.keys.filter{!explicit.contains($0)}.allSatisfy{isDefault(quic[$0]!)})
            var allowed:[String:String]=[:]
            let congestion=try str(quic["congestion"],default:"")
            try check(["","brutal","bbr","reno"].contains(congestion))
            if !congestion.isEmpty{allowed["congestion"]=congestion}
            for key in ["brutalUp","brutalDown","bbrProfile"] {
                let v=try str(quic[key],default:"")
                try check(v.utf8.count<=32 && v.utf8.allSatisfy{(48...57).contains($0)||(65...90).contains($0)||(97...122).contains($0)||$0==46||$0==32})
                if !v.isEmpty{allowed[key]=v}
            }
            if !allowed.isEmpty{result["quicParams"]=allowed}
        }
        return result
    }

    /// XHTTP's secondary downlink is another independently authenticated connection.
    /// Project only the exact supported fields; do not retain arbitrary extra,
    /// dialer overrides, custom headers, or recursive download legs.
    static func checkedDownloadExtra(_ text:String,kind:String) throws ->[String:Any] {
        let value=try dict(JSONSerialization.jsonObject(with:Data(text.utf8)))
        try keys(value,["downloadSettings"])
        return try checkedDownload(value["downloadSettings"],kind:kind)
    }

    private static func checkedDownload(_ data:Any?,kind:String)throws->[String:Any] {
        var raw=try dict(data)
        let addr=try host(str(raw.removeValue(forKey:"address")))
        let port=try integer(raw.removeValue(forKey:"port"))
        try check((1...65535).contains(port))
        try check(["xhttp","splithttp"].contains(try str(raw["network"])))
        try check(["tls","reality"].contains(try str(raw["security"])))
        var checked=try checkedStream(raw,kind:kind,address:addr,allowDownload:false)
        checked["address"]=addr;checked["port"]=port
        return checked
    }

    private static func checkedStream(_ src:[String:Any],kind:String,address:String,allowDownload:Bool=true,nativeEncrypted:Bool=false) throws ->[String:Any] {
        let network=try str(src["network"],default:"raw")
        let sec=try str(src["security"],default:"none")
        try check(["none","tls","reality"].contains(sec))
        try check(sec != "none" || nativeEncrypted || ["vmess","shadowsocks","socks"].contains(kind))
        let common:Set<String>=["network","security","tlsSettings","realitySettings"]
        let field:String?
        switch network {
        case "tcp","raw": field=src["rawSettings"] != nil ? "rawSettings" : "tcpSettings"
        case "ws": field="wsSettings"
        case "grpc": field="grpcSettings"
        case "kcp": field="kcpSettings"
        case "httpupgrade": field="httpupgradeSettings"
        case "xhttp","splithttp": field=network=="splithttp" ? "splithttpSettings" : "xhttpSettings"
        case "hysteria": field="hysteriaSettings"
        case "masque": field="masqueSettings"
        default:throw ProfileError("options")
        }
        try check((network=="hysteria")==(kind=="hysteria") && (network=="masque")==(kind=="masque"))
        try keys(src,common.union(field.map{[$0]} ?? []).union(kind=="hysteria" ? ["finalmask"] : []))
        var stream:[String:Any]=["network":network=="tcp" ? "raw" : network=="splithttp" ? "xhttp" : network,"security":sec]
        if sec=="tls" {
            try check(src["realitySettings"]==nil)
            let raw=try src["tlsSettings"].map{try dict($0)} ?? [:]
            try keys(raw,["serverName","allowInsecure","alpn","fingerprint","pinnedPeerCertSha256","verifyPeerCertByName","minVersion","maxVersion","show"])
            var tls:[String:Any]=["serverName":try host(str(raw["serverName"],default:address)),"allowInsecure":false]
            if let alg=raw["pinnedPeerCertSha256"] as? String {
                let pins=alg.components(separatedBy:",");try check((1...8).contains(pins.count))
                tls["pinnedPeerCertSha256"]=try pins.map{try digest($0.trimmingCharacters(in:.whitespaces))}.joined(separator:",")
            }
            let insecure=try bool(raw["allowInsecure"])
            try check(!insecure || (kind=="masque" && tls["pinnedPeerCertSha256"] != nil))
            try check(!(try bool(raw["show"])))
            if let fp=raw["fingerprint"] as? String {tls["fingerprint"]=try fingerprint(fp)}
            if let alpn=raw["alpn"] as? [String] {
                if kind=="masque" {try check((1...2).contains(alpn.count) && alpn.allSatisfy{["h2","h3"].contains($0)})}
                tls["alpn"]=try alpnList(alpn)
            } else if kind=="masque" {tls["alpn"]=["h3","h2"]}
            if let names=raw["verifyPeerCertByName"] as? String {
                let v=names.components(separatedBy:","); try check((1...8).contains(v.count))
                tls["verifyPeerCertByName"]=try v.map{try host($0.trimmingCharacters(in:.whitespaces))}.joined(separator:",")
            }
            for field in ["minVersion","maxVersion"] {
                if let v=raw[field] as? String {try check(["1.2","1.3"].contains(v));tls[field]=v}
            }
            stream["tlsSettings"]=tls
        } else if sec=="reality" {
            try check(src["tlsSettings"]==nil && ["vless","vmess"].contains(kind))
            let raw=try dict(src["realitySettings"])
            try keys(raw,["serverName","fingerprint","password","publicKey","shortId","spiderX","show"])
            let key=try str(raw["password"] ?? raw["publicKey"])
            try check(try b64(key).count==32)
            let short=try clean(str(raw["shortId"],default:""),limit:16,empty:true)
            try check(short.count%2==0 && short.utf8.allSatisfy{(48...57).contains($0)||(65...70).contains($0)||(97...102).contains($0)})
            try check(!(try bool(raw["show"])))
            stream["realitySettings"]=["serverName":try host(str(raw["serverName"])),"fingerprint":try fingerprint(str(raw["fingerprint"],default:"chrome")),"password":key,"shortId":short,"spiderX":try safePath(str(raw["spiderX"],default:"/")),"show":false]
        } else {try check(src["tlsSettings"]==nil && src["realitySettings"]==nil)}
        if let field, let raw=src[field] {
            let value=try dict(raw)
            var options:[String:Any]=[:]
            switch network {
            case "tcp","raw":
                try keys(value,["header"])
                if let h=value["header"] {let header=try dict(h);try keys(header,["type"]);try check(try str(header["type"],default:"none")=="none")}
            case "ws","httpupgrade","xhttp","splithttp":
                let splitHTTP=network=="xhttp" || network=="splithttp"
                let splitKeys:Set<String>=allowDownload ? ["path","host","mode","downloadSettings","extra"] : ["path","host","mode"]
                try keys(value,network=="ws" ? ["path","host","headers"] : (network=="httpupgrade" ? ["path","host"] : splitKeys))
                options["path"]=try safePath(str(value["path"],default:"/"))
                if let h=value["host"] as? String,!h.isEmpty {options["host"]=try host(h)}
                if let headers=value["headers"] {
                    let checked=try dict(headers);try keys(checked,["Host","host"])
                    if let h=(checked["Host"] ?? checked["host"]) as? String, !h.isEmpty {
                        try check(options["host"]==nil);options["host"]=try host(h)
                    }
                }
                if splitHTTP {
                    let mode=try str(value["mode"],default:"auto");try check(["auto","packet-up","stream-up","stream-one"].contains(mode));options["mode"]=mode
                    if let extra=value["extra"],!(extra is NSNull) {
                        try check(value["downloadSettings"]==nil)
                        let obj=try dict(extra);try keys(obj,["downloadSettings"])
                        options["downloadSettings"]=try checkedDownload(obj["downloadSettings"],kind:kind)
                    } else if let download=value["downloadSettings"] {
                        options["downloadSettings"]=try checkedDownload(download,kind:kind)
                    }
                }
            case "kcp":
                try keys(value,["header","seed","mtu","tti","uplinkCapacity","downlinkCapacity","congestion","readBufferSize","writeBufferSize"])
                if let header=value["header"] {
                    let h=try dict(header);try keys(h,["type"])
                    let type=try str(h["type"],default:"none");try check(["none","srtp","utp","wechat-video","dtls","wireguard"].contains(type));options["header"]=["type":type]
                }
                if let seed=value["seed"] {options["seed"]=try clean(str(seed),limit:512,empty:true)}
                for (key,range) in [("mtu",576...1500),("tti",10...100),("uplinkCapacity",0...100),("downlinkCapacity",0...100),("readBufferSize",0...64),("writeBufferSize",0...64)] {
                    if let v=value[key] {let n=try integer(v);try check(range.contains(n));options[key]=n}
                }
                if let c=value["congestion"] {options["congestion"]=try bool(c)}
            case "grpc":
                try keys(value,["serviceName","multiMode","authority"])
                options["serviceName"]=try clean(str(value["serviceName"]),limit:512)
                options["multiMode"]=try bool(value["multiMode"])
                if let h=value["authority"] {options["authority"]=try host(str(h))}
            case "hysteria":
                try keys(value,["version","auth","udpIdleTimeout","masquerade"])
                try check(try integer(value["version"])==2)
                options=["version":2,"auth":try clean(str(value["auth"],default:""),empty:true)]
                let timeout=try integer(value["udpIdleTimeout"],default:60);try check(timeout==0 || (2...600).contains(timeout))
                if timeout>0 {options["udpIdleTimeout"]=timeout}
                if let m=value["masquerade"], !(m is NSNull) {
                    let empty=try dict(m);try check(empty.values.allSatisfy{isDefault($0)})
                }
                if let mask=src["finalmask"], !(mask is NSNull) {stream["finalmask"]=try checkedMask(dict(mask))}

            case "masque":
                try keys(value,["user","pass","path"])
                let user=try clean(str(value["user"]),limit:512);try check(!user.contains(":"))
                options=["user":user,"pass":try clean(str(value["pass"]),limit:1024)]
                if let path=value["path"] {options["path"]=try safePath(str(path),limit:1024)}
            default:throw ProfileError("options")
            }
            if !options.isEmpty {stream[field=="splithttpSettings" ? "xhttpSettings" : field]=options}
        } else {try check(!["grpc","hysteria","masque"].contains(network) && src["finalmask"]==nil)}
        return stream
    }
}
