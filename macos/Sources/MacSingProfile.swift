import Foundation

/// Strict desktop projection of Android AvaSingProfile. No arbitrary engine JSON,
/// listener, local path, TLS trust-all option or direct fallback is accepted.
struct MacSingProfile {
    static let user = "ava-desktop-local"
    static let schemes:Set<String> = ["anytls","tuic","shadowtls","mieru","mierus","tt","trusttunnel","sq","shadowquic","sudoku","wss","naive+https"]
    let kind:String, address:String, label:String, network:String
    let port:Int
    let outbounds:[[String:Any]]
    static func handles(_ raw:String)->Bool {
        guard let r=raw.range(of:"://") else{return false}
        let scheme=raw[..<r.lowerBound].lowercased()
        if scheme=="hy2-native" {return true}
        if ["hy2","hysteria2"].contains(scheme),URLComponents(string:raw)?.queryItems?.contains(where:{$0.name.lowercased()=="pinsha256"})==true {return (try? nativeHysteria(raw)) != nil}
        return schemes.contains(scheme)
    }
    static var available:Bool {
        guard let url=Bundle.main.url(forAuxiliaryExecutable:"ava-sing") else{return false}
        return FileManager.default.isExecutableFile(atPath:url.path)
    }
    var executable:String {kind=="hysteria-native" ? "ava-hysteria":"ava-sing"}
    var engineAvailable:Bool {Bundle.main.url(forAuxiliaryExecutable:executable).map{FileManager.default.isExecutableFile(atPath:$0.path)} ?? false}
    private static func check(_ v:@autoclosure ()->Bool)throws {if !v(){throw ProfileError("sing-config")}}
    private static func clean(_ s:String,limit:Int=2048)throws->String {
        try check(!s.isEmpty && s.utf8.count<=limit && s.range(of:#"[\p{Cc}\p{Cf}]"#,options:.regularExpression)==nil)
        return s
    }
    private static func host(_ s:String)throws->String {
        let value=s.trimmingCharacters(in:CharacterSet(charactersIn:"[]"))
        try check(value.range(of:#"^[A-Za-z0-9.:-]{1,253}$"#,options:.regularExpression) != nil &&
            !value.lowercased().hasSuffix(".localhost") && value.lowercased() != "localhost" && !value.hasPrefix("127.") && !["::1","::","0.0.0.0"].contains(value))
        return value
    }
    private static func flag(_ v:String?)throws->Bool? {
        guard let v else{return nil}
        switch v.lowercased(){case "1","true":return true;case "0","false":return false;default:throw ProfileError("sing-config")}
    }
    private static func sudoku(host h:String,port:Int,key:String,aead:String,ascii:String,mask:String,packed:Bool,label:String)throws->Self {
        let h=try host(h)
        let key=try clean(key)
        let table=ascii=="entropy" ? "prefer_entropy" : ascii=="ascii" ? "prefer_ascii":ascii
        try check((1...65535).contains(port) && ["chacha20-poly1305","aes-128-gcm"].contains(aead) &&
            ["prefer_entropy","prefer_ascii","up_ascii_down_entropy","up_entropy_down_ascii"].contains(table) && ["legacy","off"].contains(mask))
        return Self(kind:"sudoku",address:h,label:label,network:"TCP",port:port,outbounds:[["type":"sudoku","tag":"proxy","server":h,"server_port":port,"key":key,"aead":aead,"ascii":table,"httpmask":mask,"packed":packed]])
    }
    private static func nativeHysteria(_ raw:String)throws->Self {
        guard let u=URLComponents(string:raw),let h=u.host else{throw ProfileError("sing-config")}
        try check(raw.utf8.count<=8192 && (u.path.isEmpty || u.path=="/"))
        let addr=try host(h),port=u.port ?? 443
        try check((1...65535).contains(port))
        var q=[String:String]()
        for item in u.queryItems ?? [] {
            let k=item.name.lowercased()
            guard q[k]==nil,let v=item.value,v.utf8.count<=2048,v.range(of:#"[\p{Cc}\p{Cf}]"#,options:.regularExpression)==nil else{throw ProfileError("sing-config")}
            q[k]=v
        }
        try check(Set(q.keys).isSubset(of:["sni","pinsha256","insecure","allowinsecure","skip-cert-verify","security","alpn","fp","obfs","obfs-password","remarks","remark","name","title","ps","tag","config-name"]))
        try check(q["security"]==nil || q["security"]=="tls")
        try check(["","h3"].contains(q["alpn"] ?? "") && ["","chrome"].contains(q["fp"] ?? ""))
        let flags=["insecure","allowinsecure","skip-cert-verify"].compactMap{q[$0]}
        try check(flags.count<=1)
        let pin=(q["pinsha256"] ?? "").replacingOccurrences(of:":",with:"").lowercased(),pinOnly=try flag(flags.first) ?? false
        try check(pin.isEmpty || pin.range(of:#"^[a-f0-9]{64}$"#,options:.regularExpression) != nil)
        try check(!pinOnly || !pin.isEmpty)
        let auth=[u.user,u.password].compactMap{$0}.joined(separator:":")
        try check(auth.utf8.count<=2048 && auth.range(of:#"[\p{Cc}\p{Cf}]"#,options:.regularExpression)==nil)
        let obfs:String
        switch q["obfs"] ?? "" {case "","none":try check(q["obfs-password"]?.isEmpty ?? true);obfs=""
        case "salamander":obfs=try clean(q["obfs-password"] ?? "");try check(obfs.utf8.count>=4)
        default:throw ProfileError("sing-config")}
        let sni=try host(q["sni"].flatMap{$0.isEmpty ? nil:$0} ?? addr)
        let config:[String:Any]=["server":addr,"port":port,"auth":auth,"sni":sni,"pin":pin,"pinOnly":pinOnly,"obfs":obfs]
        return Self(kind:"hysteria-native",address:addr,label:PanelFeedSupport.safeTitle(u.fragment,secrets:[auth,obfs]) ?? addr,network:"QUIC",port:port,outbounds:[config])
    }
    static func parse(_ raw:String)throws->Self {
        if raw.lowercased().hasPrefix("hy2-native://") || raw.lowercased().hasPrefix("hy2://") || raw.lowercased().hasPrefix("hysteria2://") {return try nativeHysteria(raw)}
        try check(handles(raw) && raw.utf8.count<=32768 && raw.range(of:#"[\s\p{Cc}\p{Cf}]"#,options:.regularExpression)==nil)
        if raw.lowercased().hasPrefix("sudoku://"),!raw.contains("@"),!raw.contains("?") {
            let parts=String(raw.dropFirst(9)).split(separator:"#",maxSplits:1)
            let b64=String(parts.first ?? "").replacingOccurrences(of:"-",with:"+").replacingOccurrences(of:"_",with:"/")
            if let data=Data(base64Encoded:b64+String(repeating:"=",count:(4-b64.count%4)%4)),let j=(try? JSONSerialization.jsonObject(with:data)) as? [String:Any],
               let h=j["h"] as? String,let p=j["p"] as? Int,let k=j["k"] as? String {
                try check(Set(j.keys).isSubset(of:Set(["n","h","p","k","a","e","m","x","hd","hm","ht","hh","hy","hx","t","ts"])))
                try check(["","legacy"].contains(j["hm"] as? String ?? "legacy") && j["ht"] as? Bool != true && (j["hh"] as? String ?? "").isEmpty && (j["hy"] as? String ?? "").isEmpty && ["","off"].contains(j["hx"] as? String ?? "off") && (j["t"] as? String ?? "").isEmpty && (j["ts"] as? [Any] ?? []).isEmpty)
                return try sudoku(host:h,port:p,key:k,aead:j["e"] as? String ?? "chacha20-poly1305",ascii:j["a"] as? String ?? "entropy",mask:j["hd"] as? Bool == true ? "off":"legacy",packed:j["x"] as? Bool == true,label:h)
            }
        }
        guard let u=URLComponents(string:raw),let scheme=u.scheme?.lowercased(),let h=u.host else{throw ProfileError("sing-config")}
        let addr=try host(h)
        let kind=["mierus":"mieru","tt":"trusttunnel","sq":"shadowquic","wss":"wstunnel","naive+https":"naive"][scheme] ?? scheme
        try check(u.path.isEmpty || u.path=="/")
        var q=[String:String]()
        for item in u.queryItems ?? [] {
            guard q[item.name]==nil,let value=item.value,value.utf8.count<=2048,value.range(of:#"[\p{Cc}\p{Cf}]"#,options:.regularExpression)==nil else{throw ProfileError("sing-config")}
            q[item.name]=value
        }
        func keys(_ allowed:Set<String>)throws {try check(Set(q.keys).isSubset(of:allowed))}
        let p=u.port ?? (kind=="mieru" ? Int(q["port"] ?? "") ?? 0:0)
        try check((1...65535).contains(p))
        // Preserve provider names but prevent a password copied into a remark
        // from becoming a visible title in the library.
        let secrets=[u.user ?? "",u.password ?? "",q["key"] ?? "",q["ss_password"] ?? ""]
        let label=PanelFeedSupport.safeTitle(u.fragment,secrets:secrets) ?? addr
        func secret(_ s:String?)throws->String {try clean(s ?? "")}
        func login()throws->(String,String) {
            let username=try secret(u.user),password=try secret(u.password)
            try check(username.utf8.count<=256 && username.rangeOfCharacter(from:.whitespacesAndNewlines)==nil)
            return (username,password)
        }
        func entry(_ type:String,_ tag:String="proxy")->[String:Any]{["type":type,"tag":tag,"server":addr,"server_port":p]}
        var e=entry(kind),network="TLS",extra=[[String:Any]]()
        let user=[u.user,u.password].compactMap{$0}.joined(separator:":")
        if kind=="sudoku" {
            try keys(["key","aead","ascii","httpmask","mask","packed"])
            let legacy=try flag(q["mask"]).map{$0 ? "legacy":"off"}
            try check(legacy==nil || q["httpmask"]==nil || legacy==q["httpmask"])
            try check(user.isEmpty || q["key"]==nil || q["key"]==user)
            return try sudoku(host:addr,port:p,key:user.isEmpty ? q["key"] ?? "":user,aead:q["aead"] ?? "chacha20-poly1305",ascii:q["ascii"] ?? "prefer_entropy",mask:q["httpmask"] ?? legacy ?? "legacy",packed:try flag(q["packed"]) ?? false,label:label)
        }
        if kind=="mieru" {
            try keys(["transport","protocol","port","mtu"])
            try check(q["port"]==nil || Int(q["port"]!)==p)
            let trans=(q["transport"] ?? q["protocol"] ?? "").uppercased()
            try check(["TCP","UDP"].contains(trans) && (q["transport"]==nil || q["protocol"]==nil || q["transport"]!.uppercased()==q["protocol"]!.uppercased()))
            let (name,pass)=try login()
            e["username"]=name;e["password"]=pass;e["transport"]=trans
            if let v=q["mtu"] {guard let n=Int(v),(1200...1500).contains(n) else{throw ProfileError("sing-config")};e["mtu"]=n}
            return Self(kind:kind,address:addr,label:label,network:trans,port:p,outbounds:[e])
        }
        var tls:[String:Any]=["enabled":true,"insecure":false,"server_name":try host(q["sni"].flatMap{$0.isEmpty ? nil:$0} ?? addr)]
        if kind=="naive" {
            try keys(["sni","alpn"])
            try check(q["alpn"]==nil || q["alpn"]=="h2")
            let (name,pass)=try login();try check(!name.contains(":"))
            e["username"]=name;e["password"]=pass;e["quic"]=false;network="H2"
        } else if kind=="trusttunnel" || kind=="shadowquic" {
            try keys(kind=="trusttunnel" ? ["sni","quic","h3","alpn"]:["sni","alpn","zero_rtt"])
            let (name,pass)=try login();e["username"]=name;e["password"]=pass
            if kind=="trusttunnel" {
                let a=try flag(q["quic"]),b=try flag(q["h3"]);try check(a==nil || b==nil || a==b)
                let quic=a ?? b ?? false
                try check(q["alpn"]==nil || q["alpn"]==(quic ? "h3":"h2"))
                e["quic"]=quic;network=quic ? "H3":"H2"
            } else {
                _=try flag(q["zero_rtt"]);try check(q["sni"]?.isEmpty==false)
                let alpn=(q["alpn"] ?? "h3").components(separatedBy:",")
                try check((1...3).contains(alpn.count) && alpn.allSatisfy{["h3","h2","http/1.1"].contains($0)})
                tls["alpn"]=alpn;network="QUIC"
            }
        } else if kind=="wstunnel" {
            try keys(["prefix","target","sni","inner"])
            try check(u.user==nil && u.password==nil && (q["inner"]==nil || q["inner"]=="socks5"))
            guard let prefix=q["prefix"],prefix.range(of:#"^[A-Za-z0-9._~-]{1,128}$"#,options:.regularExpression) != nil,![".",".."].contains(prefix),let target=q["target"],target.hasPrefix("127.0.0.1:"),let bridge=Int(target.dropFirst(10)),(1...65535).contains(bridge) else{throw ProfileError("sing-config")}
            e["authority"]=addr;e["prefix"]=prefix;e["bridge_port"]=bridge;tls["alpn"]=["http/1.1"];network="WSS"
        } else {
            let base:Set<String>=["sni","alpn","fp","insecure","allow_insecure","allowInsecure","skip-cert-verify"]
            let specific:Set<String>=kind=="anytls" ? [] : kind=="tuic" ? ["congestion_control","udp_relay_mode","zero_rtt_handshake","heartbeat"]:["version","handshake_port","method","ss_password","strict_mode","wildcard_sni"]
            try keys(base.union(specific))
            for k in ["insecure","allow_insecure","allowInsecure","skip-cert-verify"] {try check(["","0","false","no"].contains(q[k]?.lowercased() ?? ""))}
            if let v=q["alpn"],!v.isEmpty {
                let items=v.components(separatedBy:",");try check((1...8).contains(items.count) && items.allSatisfy{$0.range(of:#"^[A-Za-z0-9./_-]{1,32}$"#,options:.regularExpression) != nil});tls["alpn"]=items
            }
            if let fp=q["fp"],!fp.isEmpty {
                try check(kind != "tuic" && ["chrome","firefox","safari","edge","ios","android","random","randomized","chrome_pq"].contains(fp));tls["utls"]=["enabled":true,"fingerprint":fp]
            }
            if kind=="anytls" {e["password"]=try secret(user)}
            else if kind=="tuic" {
                let (id,password)=try login();try check(UUID(uuidString:id)?.uuidString.lowercased()==id.lowercased())
                let cc=q["congestion_control"] ?? "bbr",udp=q["udp_relay_mode"] ?? "native",heartbeat=q["heartbeat"] ?? "10s"
                try check(["bbr","cubic","new_reno"].contains(cc) && ["native","quic"].contains(udp))
                guard heartbeat.range(of:#"^[0-9]{1,6}(ms|s|m)$"#,options:.regularExpression) != nil,let n=Int(heartbeat.prefix(while:{$0.isNumber})) else{throw ProfileError("sing-config")}
                try check((1000...300000).contains(n*(heartbeat.hasSuffix("ms") ? 1:heartbeat.hasSuffix("s") ? 1000:60000)))
                e["uuid"]=id;e["password"]=password;e["congestion_control"]=cc;e["udp_relay_mode"]=udp;e["heartbeat"]=heartbeat;e["zero_rtt_handshake"]=try flag(q["zero_rtt_handshake"]) ?? false
                if tls["alpn"]==nil{tls["alpn"]=["h3"]};network="QUIC"
            } else {
                guard let ver=Int(q["version"] ?? "3"),(2...3).contains(ver),let method=q["method"],["aes-128-gcm","aes-256-gcm","chacha20-ietf-poly1305","2022-blake3-aes-128-gcm","2022-blake3-aes-256-gcm","2022-blake3-chacha20-poly1305"].contains(method) else{throw ProfileError("sing-config")}
                try check(q["handshake_port"]==nil || q["handshake_port"]=="443")
                _=try flag(q["strict_mode"]);try check(q["wildcard_sni"]==nil || ["off","authed","all"].contains(q["wildcard_sni"]!))
                var carrier=entry("shadowtls","carrier");carrier["version"]=ver;carrier["password"]=try secret(user);carrier["tls"]=tls
                extra=[carrier]
                e=entry("shadowsocks");e["method"]=method;e["password"]=try secret(q["ss_password"]);e["detour"]="carrier";e["network"]="tcp"
                return Self(kind:kind,address:addr,label:label,network:"TCP",port:p,outbounds:[e]+extra)
            }
        }
        e["tls"]=tls
        return Self(kind:kind,address:addr,label:label,network:network,port:p,outbounds:[e])
    }
    func input(port:Int,token:String)throws->Data {
        var req:[String:Any]=["port":port,"username":Self.user,"password":token]
        if kind=="hysteria-native"{req["config"]=outbounds.first}else{req["outbounds"]=outbounds}
        return try JSONSerialization.data(withJSONObject:req,options:.sortedKeys)
    }
    var protocolName:String {
        ["anytls":"AnyTLS","tuic":"TUIC","shadowtls":"ShadowTLS","mieru":"Mieru","trusttunnel":"TrustTunnel","shadowquic":"ShadowQUIC","sudoku":"Sudoku","wstunnel":"WSTunnel","naive":"NaiveProxy","hysteria-native":"Hysteria2 Native"][kind] ?? kind
    }
}
