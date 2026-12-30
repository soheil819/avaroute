import Foundation

/// User-authored advanced config only. Imported subscription JSON still passes
/// through the single-outbound projection. Local listeners, log files, API
/// ports, statistics and process environment are always owned by AvaRoute.
struct MacFullXrayProfile {
    static let prefix="ava-core:"
    let primary:XrayProfileProjection
    let outbounds:[[String:Any]]
    let dns:[String:Any]?
    let routing:[String:Any]?
    var hasDirect:Bool {outbounds.contains{$0["protocol"] as? String=="freedom"}}
    private static func require(_ value:@autoclosure ()->Bool)throws{if !value(){throw ProfileError("full-config")}}
    private static func keys(_ value:[String:Any],_ allowed:Set<String>)throws{try require(Set(value.keys).isSubset(of:allowed))}
    private static func tag(_ value:Any?)throws->String {
        guard let s=value as? String,s.range(of:#"^[A-Za-z0-9._-]{1,64}$"#,options:.regularExpression) != nil else{throw ProfileError("full-config")};return s
    }
    static func parse(_ stored:String)throws->Self {
        try require(stored.hasPrefix(prefix) && stored.utf8.count<=96000)
        let raw=String(stored.dropFirst(prefix.count))
        guard let doc=try JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [String:Any],let outs=doc["outbounds"] as? [[String:Any]],(1...12).contains(outs.count) else{throw ProfileError("full-config")}
        try keys(doc,["outbounds","dns","routing"])
        // Do not allow geo rules or DNS maps to load arbitrary local files.
        func dataOnly(_ value:Any)->Bool {
            if let v=value as? String {return !v.lowercased().hasPrefix("ext:") && !v.lowercased().hasPrefix("file:")}
            if let d=value as? [String:Any] {return d.allSatisfy{dataOnly($0.key) && dataOnly($0.value)}}
            if let a=value as? [Any] {return a.allSatisfy{dataOnly($0)}}
            return true
        }
        try require(dataOnly(doc))
        var tags=Set<String>(),projected=[[String:Any]](),primary:XrayProfileProjection?
        for (i,out) in outs.enumerated() {
            let t=try tag(out["tag"]);try require(tags.insert(t).inserted && (i != 0 || t=="proxy"))
            let kind=out["protocol"] as? String ?? ""
            if ["freedom","blackhole","dns"].contains(kind) {
                try require(i>0);try keys(out,["protocol","tag","settings"])
                let cfg=out["settings"] as? [String:Any] ?? [:]
                try require(out["settings"]==nil || out["settings"] is [String:Any])
                switch kind {
                case "freedom":try keys(cfg,["domainStrategy","redirect","fragment","noises","userLevel"])
                case "blackhole":try keys(cfg,["response"])
                default:try keys(cfg,["network","address","port","nonIPQuery","blockTypes","userLevel"])
                }
                projected.append(["protocol":kind,"tag":t,"settings":cfg])
            } else {
                let json=try JSONSerialization.data(withJSONObject:out,options:.sortedKeys)
                guard let text=String(data:json,encoding:.utf8) else{throw ProfileError("full-config")}
                let p=try XrayProfileProjection.parse(text)
                var safe=p.outbound;safe["tag"]=t;projected.append(safe)
                if i==0 {primary=p}
            }
        }
        guard let primary else{throw ProfileError("full-config")}
        var inboundTags:Set<String>=["local","web","lan-socks","lan-http"]
        let dns=doc["dns"] as? [String:Any]
        if let dns {
            try keys(dns,["servers","hosts","queryStrategy","disableCache","disableFallback","disableFallbackIfMatch","tag","clientIp"])
            guard let servers=dns["servers"] as? [Any],(1...16).contains(servers.count) else{throw ProfileError("full-config")}
            if let t=dns["tag"] {let name=try tag(t);try require(inboundTags.insert(name).inserted)}
            for server in servers {
                let address:String
                if let object=server as? [String:Any] {
                    try keys(object,["address","port","domains","expectIPs","skipFallback","queryStrategy","clientIp","finalQuery","timeoutMs"])
                    guard let value=object["address"] as? String else{throw ProfileError("full-config")}; address=value
                    for key in ["domains","expectIPs"] {
                        if let values=object[key] as? [String] {try require(values.count<=256 && values.allSatisfy{!$0.lowercased().hasPrefix("ext:")})}
                    }
                } else if let value=server as? String {address=value}
                else{throw ProfileError("full-config")}
                try require(!address.isEmpty && address.utf8.count<=1024 && address.lowercased() != "localhost" && !address.lowercased().contains("+local") && !address.lowercased().hasPrefix("file:"))
            }
        } else {try require(doc["dns"]==nil)}
        let routing=doc["routing"] as? [String:Any]
        if let routing {
            try keys(routing,["domainStrategy","rules"])
            try require(["AsIs","IPIfNonMatch","IPOnDemand"].contains(routing["domainStrategy"] as? String ?? "AsIs"))
            guard let rules=routing["rules"] as? [[String:Any]],rules.count<=256 else{throw ProfileError("full-config")}
            for rule in rules {
                try keys(rule,["type","domain","ip","port","sourcePort","network","source","user","inboundTag","protocol","attrs","outboundTag","ruleTag"])
                try require(rule["type"] as? String=="field" && tags.contains(rule["outboundTag"] as? String ?? ""))
                for field in ["domain","ip","source","inboundTag"] {
                    if let raw=rule[field] {
                        guard let strings=raw as? [String],strings.count<=256,strings.allSatisfy({!$0.lowercased().hasPrefix("ext:") && $0.utf8.count<=512}) else{throw ProfileError("full-config")}
                        if field=="inboundTag"{try require(strings.allSatisfy{inboundTags.contains($0)})}
                    }
                }
            }
        } else {try require(doc["routing"]==nil)}
        return Self(primary:primary,outbounds:projected,dns:dns,routing:routing)
    }
    var text:String {
        var doc:[String:Any]=["outbounds":outbounds];doc["dns"]=dns;doc["routing"]=routing
        return (try? JSONSerialization.data(withJSONObject:doc,options:[.prettyPrinted,.sortedKeys])).flatMap{String(data:$0,encoding:.utf8)} ?? ""
    }
    func configuration(listenPort:Int,httpPort:Int?,statsPort:Int?,ipv4Only:Bool)throws->Data {
        var output=outbounds,route=routing
        if ipv4Only {
            // Preserve custom rules/DNS while protecting the app's IPv4-only guard.
            let guardTag="ava-full-no-ipv6"
            try Self.require(!output.contains{$0["tag"] as? String==guardTag})
            for i in output.indices where !["blackhole","dns"].contains(output[i]["protocol"] as? String ?? "") {
                var stream=output[i]["streamSettings"] as? [String:Any] ?? [:]
                stream["sockopt"]=["domainStrategy":"ForceIPv4"];output[i]["streamSettings"]=stream
                output[i]["targetStrategy"]="ForceIPv4"
            }
            output.append(["protocol":"blackhole","tag":guardTag])
            var r=route ?? ["domainStrategy":"AsIs"],rules=r["rules"] as? [[String:Any]] ?? []
            rules.insert(["type":"field","ip":["::/0"],"outboundTag":guardTag],at:0);r["rules"]=rules;route=r
        }
        return try renderProxyConfiguration(outbound:output[0],listenPort:listenPort,httpPort:httpPort,statsPort:statsPort,otherOutbounds:Array(output.dropFirst()),dns:dns,routing:route)
    }
}
