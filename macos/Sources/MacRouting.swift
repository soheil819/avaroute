import Foundation
import Darwin

/// User-explicit Xray routing. Never changes the default outbound, DNS bootstrap or
/// IPv4-only guard. Non-Xray helpers remain unaffected.
struct MacRoutingRules: Equatable {
    var blocked = ""
    var direct = ""
    var proxy = ""
    var order = "block-first"
    var strategy = "AsIs"
    static let defaultsKey = "avaroute.xray.routing.v1."
    static func saved(_ defaults: UserDefaults = .standard) -> Self {
        Self(blocked: defaults.string(forKey: defaultsKey+"blocked") ?? "",
             direct: defaults.string(forKey: defaultsKey+"direct") ?? "",
             proxy: defaults.string(forKey: defaultsKey+"proxy") ?? "",
             order: defaults.string(forKey: defaultsKey+"order") ?? "block-first",
             strategy: defaults.string(forKey: defaultsKey+"strategy") ?? "AsIs")
    }
    var hasDirect: Bool { !direct.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    var enabled: Bool { [blocked,direct,proxy].contains { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }
    private struct Rule { let tag: String; var domains = [String](); var ips = [String]() }
    private static let forbidden = CharacterSet(charactersIn: ":/?#@%^=\\")
    private func parse(_ raw: String, tag: String) throws -> Rule {
        guard raw.count <= 2048 else { throw ProfileError("routing-invalid") }
        var result = Rule(tag: tag), seen = Set<String>()
        let tokens = raw.components(separatedBy: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ","))).filter{ !$0.isEmpty }
        guard tokens.count <= 64 else { throw ProfileError("routing-invalid") }
        for item in tokens where seen.insert(item).inserted {
            let pieces = item.split(separator: "/",omittingEmptySubsequences:false)
            if pieces.count <= 2, let first=pieces.first, !first.contains("%") {
                let addr=String(first)
                var v4=in_addr(),v6=in6_addr()
                let four=inet_pton(AF_INET,addr,&v4)==1
                let six = !four && inet_pton(AF_INET6,addr,&v6)==1
                if four || six {
                    let max = four ? 32 : 128
                    let prefix = pieces.count == 2 ? Int(pieces[1]) : max
                    guard let prefix, (0...max).contains(prefix) else { throw ProfileError("routing-invalid") }
                    var buffer = [CChar](repeating:0,count:Int(INET6_ADDRSTRLEN))
                    let rendered = four ? inet_ntop(AF_INET,&v4,&buffer,socklen_t(buffer.count)) : inet_ntop(AF_INET6,&v6,&buffer,socklen_t(buffer.count))
                    guard rendered != nil else { throw ProfileError("routing-invalid") }
                    result.ips.append(String(cString:buffer)+"/"+String(prefix))
                    continue
                }
            }
            var name=item.hasPrefix("*.") ? String(item.dropFirst(2)):item
            if name.hasSuffix("."){name.removeLast()}
            guard name.count <= 253, name.contains("."),name.rangeOfCharacter(from: Self.forbidden)==nil,
                  !name.unicodeScalars.contains(where: {CharacterSet.controlCharacters.contains($0)}),
                  !name.allSatisfy({$0.isNumber || $0 == "."}),
                  let url=URL(string:"https://"+name), let host=url.host?.lowercased(),
                  url.user == nil,url.port == nil,url.path.isEmpty,host.utf8.count<=253,
                  host.split(separator:".",omittingEmptySubsequences:false).allSatisfy({
                      !$0.isEmpty && $0.count<=63 && $0.first != "-" && $0.last != "-" &&
                      $0.utf8.allSatisfy{(48...57).contains($0)||(97...122).contains($0)||$0==45}
                  }) else { throw ProfileError("routing-invalid") }
            result.domains.append("domain:"+host)
        }
        return result
    }
    private func parsed() throws -> [Rule] {
        guard ["AsIs","IPIfNonMatch","IPOnDemand"].contains(strategy),
              ["block-first","proxy-first"].contains(order) else {throw ProfileError("routing-invalid")}
        let b=try parse(blocked,tag:"ava-user-block"),d=try parse(direct,tag:"ava-user-direct"),p=try parse(proxy,tag:"proxy")
        return order=="block-first" ? [b,d,p] : [p,b,d]
    }
    func validate() throws { _=try parsed() }
    func apply(to data:Data) throws -> Data {
        guard enabled else {return data}
        let parsedRules=try parsed()
        guard var config=try JSONSerialization.jsonObject(with:data) as? [String:Any],
              var outbounds=config["outbounds"] as? [[String:Any]],outbounds.first?["tag"] as? String == "proxy",
              var inbounds=config["inbounds"] as? [[String:Any]] else {throw ProfileError("routing-invalid")}
        var routing=config["routing"] as? [String:Any] ?? [:]
        // Existing force-IPv4 IPv6 blocks / bootstrap guard take precedence.
        var rules=routing["rules"] as? [[String:Any]] ?? []
        let hasIPv4Guard=outbounds.contains{ $0["tag"] as? String == "no-ipv6" }
        for rule in parsedRules where !rule.ips.isEmpty || !rule.domains.isEmpty {
            if rule.tag=="ava-user-direct" {
                var outbound:[String:Any]=["tag":rule.tag,"protocol":"freedom"]
                if hasIPv4Guard {outbound["streamSettings"]=["sockopt":["domainStrategy":"ForceIPv4"]]}
                outbounds.append(outbound)
            }
            if rule.tag=="ava-user-block" {outbounds.append(["tag":rule.tag,"protocol":"blackhole"])}
            if !rule.domains.isEmpty {rules.append(["type":"field","domain":rule.domains,"outboundTag":rule.tag])}
            if !rule.ips.isEmpty {rules.append(["type":"field","ip":rule.ips,"outboundTag":rule.tag])}
        }
        for i in inbounds.indices where ["local","web"].contains(inbounds[i]["tag"] as? String ?? "") {
            inbounds[i]["sniffing"]=["enabled":true,"routeOnly":true,"destOverride":["http","tls","quic"]]
        }
        routing["domainStrategy"]=strategy
        routing["rules"]=rules
        config["routing"]=routing;config["outbounds"]=outbounds;config["inbounds"]=inbounds
        return try JSONSerialization.data(withJSONObject:config,options:[.sortedKeys])
    }
}
