import Foundation
@main struct MacRoutingChecks {
    static func main() throws {
        let baseline = Data(#"{"inbounds":[{"tag":"local","protocol":"socks"}],"outbounds":[{"tag":"proxy","protocol":"socks"},{"tag":"no-ipv6","protocol":"blackhole"}],"routing":{"domainStrategy":"AsIs","rules":[{"type":"field","ip":["::/0"],"outboundTag":"no-ipv6"}]}}"#.utf8)
        let model=MacRoutingRules(blocked:"ads.example,192.0.2.0/24",direct:"*.example.org",proxy:"test.example",order:"proxy-first",strategy:"AsIs")
        let generated=try model.apply(to:baseline)
        let obj=try JSONSerialization.jsonObject(with:generated) as! [String:Any]
        let outbound=obj["outbounds"] as! [[String:Any]]
        precondition(outbound.first!["tag"] as? String == "proxy")
        let route=obj["routing"] as! [String:Any],rules=route["rules"] as! [[String:Any]]
        precondition(rules.compactMap{$0["outboundTag"] as? String} == ["no-ipv6","proxy","ava-user-block","ava-user-block","ava-user-direct"])
        precondition((rules.last!["domain"] as? [String]) == ["domain:example.org"])
        for bad in ["192.0.2.1/33","::1/129","https://example.com","foo","1.2.3.400","bad..example.com","a@b.example"] {
            do { try MacRoutingRules(direct:bad).validate(); fatalError("accepted invalid rule") } catch {}
        }
        let untouched=try MacRoutingRules().apply(to:baseline); precondition(untouched == baseline)
        print("Mac routing: validation, ordering, guard and proxy-default PASS")
    }
}
