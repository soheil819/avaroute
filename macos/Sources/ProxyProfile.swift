import Foundation
import Darwin

struct ProfileError: LocalizedError {
    let code: String
    init(_ code: String) { self.code = code }
    var errorDescription: String? { code }
}

struct ProxyProfile {
    let label: String
    let address: String
    let port: Int
    let id: String
    let protocolName:String
    let network: String
    let security: String
    let flow: String?
    let encryption:String
    let transport: [String: Any]
    let protection: [String: Any]
    private let projectedOutbound: [String: Any]?
    private var full:MacFullXrayProfile? = nil
    var hasCustomDirect:Bool {full?.hasDirect ?? false}

    /// Only actual server endpoints may use pre-connection native DNS.
    var dnsBootstrapHosts:[String] {
        var hosts=[address]
        let stream=(projectedOutbound?["streamSettings"] as? [String:Any]) ?? transport
        if let xhttp=stream["xhttpSettings"] as? [String:Any],
           let download=xhttp["downloadSettings"] as? [String:Any],
           let downstream=download["address"] as? String,!hosts.contains(downstream) {hosts.append(downstream)}
        return hosts
    }

    private static let supportedKeys: Set<String> = [
        "security", "type", "sni", "fp", "pbk", "sid", "spx", "flow",
        "encryption", "host", "path", "mode", "alpn", "allowInsecure", "insecure",
        "headerType", "extra", "serviceName", "authority", "seed", "remarks", "remark", "name", "title", "ps", "tag", "config-name"
    ]
    private static let fingerprints: Set<String> = [
        "chrome","firefox","safari","ios","android","edge","360","qq","random","randomized"
    ]

    init(link: String) throws {
        let raw = link.trimmingCharacters(in: .whitespacesAndNewlines)
        if raw.hasPrefix(MacFullXrayProfile.prefix) {
            let custom=try MacFullXrayProfile.parse(raw)
            self=ProxyProfile(projected:custom.primary);self.full=custom;return
        }
        if XrayProfileProjection.handles(raw) {
            let projected = try XrayProfileProjection.parse(raw)
            self = ProxyProfile(projected: projected)
            return
        }
        guard raw.utf8.count <= 8192,
              !raw.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }),
              let u = URLComponents(string:raw), let proto=u.scheme?.lowercased(),["vless","trojan"].contains(proto),
              let user=u.user, !user.isEmpty, user.utf8.count<=256,
              !user.unicodeScalars.contains(where:{CharacterSet.controlCharacters.contains($0)}),
              (proto=="trojan" || UUID(uuidString:user)?.uuidString.caseInsensitiveCompare(user) == .orderedSame),
              u.password == nil, var target = u.host, let remotePort = u.port, (1...65535).contains(remotePort),
              u.path.isEmpty || u.path == "/" else { throw ProfileError("link") }
        if target.hasPrefix("["), target.hasSuffix("]") { target = String(target.dropFirst().dropLast()) }
        guard Self.host(target) else { throw ProfileError("link") }

        var q = [String:String]()
        for item in u.queryItems ?? [] {
            guard Self.supportedKeys.contains(item.name), q[item.name] == nil,
                  let value = item.value, value.utf8.count <= 2048,
                  !value.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) })
            else { throw ProfileError("options") }
            q[item.name] = value
        }
        let encryption=q["encryption"] ?? "none"
        let nativeEncrypted=proto=="vless" && XrayProfileProjection.validNativeEncryption(encryption)
        let security=q["security"] ?? (proto=="trojan" ? "tls" : nativeEncrypted ? "none":"")
        guard security=="tls" || security=="reality" || (security=="none" && nativeEncrypted),
              proto != "trojan" || (security=="tls" && q["flow"]==nil && q["encryption"]==nil),
              (encryption=="none" || nativeEncrypted),
              ["0","false"].contains((q["allowInsecure"] ?? "0").lowercased()),
              ["0","false"].contains((q["insecure"] ?? "0").lowercased()),
              (q["type"] == "kcp" || ["","none"].contains(q["headerType"] ?? "")),
              ((q["extra"] ?? "").isEmpty || ["xhttp","splithttp"].contains(q["type"] ?? "")) else { throw ProfileError("options") }

        let kind = q["type"] ?? "tcp"
        guard kind=="kcp" || q["seed"]==nil,
              kind=="grpc" || (q["serviceName"]==nil && q["authority"]==nil) else {throw ProfileError("options")}
        let network: String
        var transport = [String:Any]()
        switch kind {
        case "tcp","raw":
            network = "raw"
            guard (q["path"] ?? "").isEmpty, (q["host"] ?? "").isEmpty, (q["mode"] ?? "").isEmpty else { throw ProfileError("options") }
        case "ws":
            network = "ws"
            guard security == "tls", q["mode"] == nil else { throw ProfileError("options") }
            let p = q["path"] ?? "/"
            guard p.hasPrefix("/") else { throw ProfileError("options") }
            var ws: [String:Any] = ["path":p]
            if let h = q["host"], !h.isEmpty {
                guard Self.host(h) else { throw ProfileError("options") }
                ws["host"] = h
            }
            transport["wsSettings"] = ws
        case "kcp":
            network = "kcp"
            let header=q["headerType"] ?? "none"
            guard ["none","srtp","utp","wechat-video","dtls","wireguard"].contains(header), q["host"]==nil,q["path"]==nil,q["mode"]==nil else {throw ProfileError("options")}
            var settings:[String:Any]=["header":["type":header]]
            if let seed=q["seed"],!seed.isEmpty {guard seed.utf8.count<=512 else{throw ProfileError("options")};settings["seed"]=seed}
            transport["kcpSettings"]=settings
        case "grpc":
            network = "grpc"
            let service = q["serviceName"] ?? q["path"] ?? ""
            guard !service.isEmpty, service.utf8.count <= 512, q["mode"] == nil || ["gun","multi"].contains(q["mode"]!), q["host"] == nil else {throw ProfileError("options")}
            var grpc: [String:Any] = ["serviceName":service,"multiMode":q["mode"] == "multi"]
            if let authority = q["authority"] { guard Self.host(authority) else {throw ProfileError("options")}; grpc["authority"] = authority }
            transport["grpcSettings"] = grpc
        case "httpupgrade":
            network = "httpupgrade"
            let path=q["path"] ?? "/"
            guard security == "tls", path.hasPrefix("/"), q["mode"] == nil else {throw ProfileError("options")}
            var upgrade:[String:Any] = ["path":path]
            if let host=q["host"], !host.isEmpty {guard Self.host(host) else {throw ProfileError("options")}; upgrade["host"]=host}
            transport["httpupgradeSettings"]=upgrade
        case "xhttp","splithttp":
            network = "xhttp"
            let p = q["path"] ?? "/"
            let mode = q["mode"] ?? "auto"
            guard p.hasPrefix("/"), ["auto","packet-up","stream-up","stream-one"].contains(mode)
                else { throw ProfileError("options") }
            var http: [String:Any] = ["path":p,"mode":mode]
            if let h = q["host"], !h.isEmpty {
                guard Self.host(h) else { throw ProfileError("options") }
                http["host"] = h
            }
            if let extra=q["extra"], !extra.isEmpty {
                http["downloadSettings"]=try XrayProfileProjection.checkedDownloadExtra(extra,kind:proto)
            }
            transport["xhttpSettings"] = http
        default:
            throw ProfileError("options")
        }
        let flow = q["flow"].flatMap { $0.isEmpty ? nil : $0 }
        if let flow, flow != "xtls-rprx-vision" || network != "raw" { throw ProfileError("options") }
        let serverName = q["sni"].flatMap { $0.isEmpty ? nil : $0 } ?? target
        guard Self.host(serverName) else { throw ProfileError("options") }
        if let fp = q["fp"], !Self.fingerprints.contains(fp) { throw ProfileError("options") }

        var protection: [String:Any] = [:]
        if security == "tls" {
            guard q["pbk"] == nil, q["sid"] == nil, q["spx"] == nil else { throw ProfileError("options") }
            var tls: [String:Any] = ["serverName":serverName]
            if let fp = q["fp"] { tls["fingerprint"] = fp }
            if let alpn = q["alpn"], !alpn.isEmpty {
                let protocols = alpn.split(separator:",").map(String.init)
                guard !protocols.isEmpty, protocols.allSatisfy({ ["h2","http/1.1","h3"].contains($0) })
                    else { throw ProfileError("options") }
                tls["alpn"] = protocols
            }
            protection["tlsSettings"] = tls
        } else if security=="reality" {
            guard let key = q["pbk"], key.count == 43,
                  Data(base64Encoded: key.replacingOccurrences(of:"-",with:"+").replacingOccurrences(of:"_",with:"/")+"=")?.count == 32,
                  q["sni"]?.isEmpty == false, q["alpn"] == nil else { throw ProfileError("options") }
            let sid = q["sid"] ?? ""
            let spider = q["spx"] ?? "/"
            guard sid.count <= 16, sid.count % 2 == 0,
                  sid.utf8.allSatisfy({ (48...57).contains($0)||(65...70).contains($0)||(97...102).contains($0) }),
                  spider.hasPrefix("/") else { throw ProfileError("options") }
            protection["realitySettings"] = [
                "serverName":serverName, "fingerprint":q["fp"] ?? "chrome", "password":key,
                "shortId":sid, "spiderX":spider
            ]
        }
        if security=="none" {
            guard ["sni","fp","pbk","sid","spx","alpn"].allSatisfy({q[$0]==nil}),flow==nil else{throw ProfileError("options")}
        }
        let forbidden = CharacterSet.controlCharacters.union(.illegalCharacters)
        let cleanName = (u.fragment.flatMap{$0.isEmpty ? nil : $0} ?? ["remarks","remark","ps","name","title","tag","config-name"].compactMap{q[$0]}.first ?? "").unicodeScalars.filter { !forbidden.contains($0) && ![0x202A,0x202B,0x202C,0x202D,0x202E,0x2066,0x2067,0x2068,0x2069].contains($0.value) }
        let title = String(String.UnicodeScalarView(cleanName)).trimmingCharacters(in:.whitespacesAndNewlines)
        self.label = title.isEmpty ? target : String(title.prefix(64))
        self.address = target; self.port = remotePort; self.id = proto=="trojan" ? user : user.lowercased(); self.protocolName=proto
        self.network = network; self.security = security; self.flow = flow;self.encryption=encryption
        self.transport = transport; self.protection = protection; self.projectedOutbound = nil
    }

    private init(projected: XrayProfileProjection) {
        self.label=projected.label; self.address=projected.address; self.port=projected.port
        self.protocolName=projected.kind; self.network=projected.network; self.security=projected.security
        self.id="";self.flow=nil;self.encryption="none";self.transport=[:];self.protection=[:];self.projectedOutbound=projected.outbound
    }

    static func host(_ value: String) -> Bool {
        guard !value.isEmpty, value.utf8.count <= 253 else { return false }
        if value.contains(":") {
            var storage = in6_addr()
            return value.withCString { inet_pton(AF_INET6, $0, &storage) == 1 }
        }
        let names = value.hasSuffix(".") ? String(value.dropLast()) : value
        return names.split(separator:".",omittingEmptySubsequences:false).allSatisfy { part in
            !part.isEmpty && part.count <= 63 && part.first != "-" && part.last != "-" &&
                part.utf8.allSatisfy { (48...57).contains($0)||(65...90).contains($0)||(97...122).contains($0)||$0==45 }
        }
    }

    func editableJSON()throws->String {
        if let full{return full.text}
        let data=try configuration(listenPort:10808,httpPort:10809,ipv4Only:false)
        let doc=try JSONSerialization.jsonObject(with:data) as! [String:Any]
        let editable:[String:Any]=["outbounds":doc["outbounds"] ?? []]
        let raw=MacFullXrayProfile.prefix+String(decoding:try JSONSerialization.data(withJSONObject:editable,options:[.prettyPrinted,.sortedKeys]),as:UTF8.self)
        return try MacFullXrayProfile.parse(raw).text
    }
    func configuration(listenPort: Int, httpPort: Int? = nil, statsPort: Int? = nil, ipv4Only: Bool = false) throws -> Data {
        if let full {return try full.configuration(listenPort:listenPort,httpPort:httpPort,statsPort:statsPort,ipv4Only:ipv4Only)}
        guard (1024...65535).contains(listenPort) else { throw ProfileError("engine") }
        if ipv4Only && address.contains(":") { throw ProfileError("ipv4-endpoint") }
        var user: [String:Any] = ["id":id,"encryption":encryption]
        if let flow { user["flow"] = flow }
        var stream: [String:Any] = ["network":network,"security":security]
        transport.forEach { stream[$0.key] = $0.value }
        protection.forEach { stream[$0.key] = $0.value }
        let settings:[String:Any] = protocolName=="trojan"
            ? ["servers":[["address":address,"port":port,"password":id]]]
            : ["vnext":[["address":address,"port":port,"users":[user]]]]
        var outbound:[String:Any]=projectedOutbound ?? ["tag":"proxy","protocol":protocolName,"settings":settings,"streamSettings":stream]
        outbound["tag"]="proxy"
        if let source=outbound["streamSettings"] as? [String:Any] {stream=source} else {stream=["network":network,"security":security]}
        // WireGuard already has its own userspace stack and remote DNS.
        // Adding an Xray 'udp' stream transport is invalid for this outbound.
        if protocolName=="wireguard" {
            let route:[String:Any]?=ipv4Only ? ["domainStrategy":"AsIs","rules":[["type":"field","ip":["::/0"],"outboundTag":"no-ipv6"]]]:nil
            let extra:[[String:Any]]=ipv4Only ? [["tag":"no-ipv6","protocol":"blackhole"]]:[]
            return try renderProxyConfiguration(outbound:outbound,listenPort:listenPort,httpPort:httpPort,statsPort:statsPort,otherOutbounds:extra,routing:route)
        }
        if !ipv4Only {
            return try renderProxyConfiguration(outbound:outbound,listenPort:listenPort,httpPort:httpPort,statsPort:statsPort)
        }

        // Bootstrap the proxy endpoint with A records only. Send destination lookups as encrypted
        // DNS through a separate instance of the same upstream to avoid recursion.
        stream["sockopt"]=["domainStrategy":"ForceIPv4"]
        var bootstrapHosts=[address]
        if var xhttp=stream["xhttpSettings"] as? [String:Any],var download=xhttp["downloadSettings"] as? [String:Any],
            let downstream=download["address"] as? String {
            if downstream.contains(":"){throw ProfileError("ipv4-endpoint")}
            if downstream != address {bootstrapHosts.append(downstream)}
            download["sockopt"]=["domainStrategy":"ForceIPv4"]
            xhttp["downloadSettings"]=download;stream["xhttpSettings"]=xhttp
        }
        outbound["streamSettings"]=stream
        var resolverOutbound=outbound
        resolverOutbound["tag"]="proxy-dns"
        outbound["targetStrategy"]="ForceIPv4"
        let dns:[String:Any]=[
            "tag":"site-dns",
            "queryStrategy":"UseIPv4",
            "disableFallbackIfMatch":true,
            "servers":[
                ["address":"localhost","domains":bootstrapHosts.map{"full:"+$0},"skipFallback":true],
                ["address":"https://1.1.1.1/dns-query"]
            ]
        ]
        let rules:[[String:Any]]=[
            ["type":"field","inboundTag":["site-dns"],"outboundTag":"proxy-dns"],
            ["type":"field","ip":["::/0"],"outboundTag":"no-ipv6"]
        ]
        return try renderProxyConfiguration(
            outbound:outbound,listenPort:listenPort,httpPort:httpPort,statsPort:statsPort,
            otherOutbounds:[resolverOutbound,["protocol":"blackhole","tag":"no-ipv6"]],
            dns:dns,routing:["domainStrategy":"AsIs","rules":rules])
    }
}

func renderProxyConfiguration(outbound:[String:Any],listenPort:Int,httpPort:Int?,statsPort:Int?,otherOutbounds:[[String:Any]]=[],dns:[String:Any]?=nil,routing:[String:Any]?=nil) throws -> Data {
    guard (1024...65535).contains(listenPort) else {throw ProfileError("engine")}
        var inbounds: [[String:Any]] = [
            ["tag":"local","listen":"127.0.0.1","port":listenPort,"protocol":"socks","settings":["auth":"noauth","udp":false]]
        ]
        if let httpPort {
            guard (1024...65535).contains(httpPort), listenPort != httpPort else { throw ProfileError("engine") }
            inbounds.append(["tag":"web","listen":"127.0.0.1","port":httpPort,"protocol":"http"])
        }
        var document: [String:Any] = [
            "log":["loglevel":"none","access":"none","error":"none"],
            "inbounds":inbounds,
            "outbounds":[outbound]+otherOutbounds
        ]
        if let dns { document["dns"]=dns }
        if let routing { document["routing"]=routing }
        if let statsPort {
            guard (1024...65535).contains(statsPort), statsPort != listenPort, statsPort != httpPort
            else {throw ProfileError("engine")}
            document["api"]=["tag":"monitor","listen":"127.0.0.1:\(statsPort)","services":["StatsService"]]
            document["stats"]=[String:Any]()
            document["policy"]=["system":["statsInboundUplink":true,"statsInboundDownlink":true]]
        }
        return try JSONSerialization.data(withJSONObject: document, options: [.sortedKeys])
}
