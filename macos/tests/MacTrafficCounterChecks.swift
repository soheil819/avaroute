import Foundation

@main struct MacTrafficCounterChecks {
    static func main() throws {
        func parse(_ raw:String)->LocalTraffic.Counts? {LocalTraffic.Counts.parse(Data(raw.utf8))}
        let zero=#"{"stat":[{"name":"inbound>>>local>>>traffic>>>uplink"},{"name":"inbound>>>local>>>traffic>>>downlink"},{"name":"inbound>>>web>>>traffic>>>uplink"},{"name":"inbound>>>web>>>traffic>>>downlink"}]}"#
        assert(parse(zero) == .init(downstream:0,upstream:0))
        let actual=#"{"stat":[{"name":"inbound>>>local>>>traffic>>>uplink","value":"7"},{"name":"inbound>>>web>>>traffic>>>uplink","value":11},{"name":"inbound>>>web>>>traffic>>>downlink","value":"13"},{"name":"outbound>>>proxy>>>traffic>>>downlink","value":"1000"}]}"#
        assert(parse(actual) == .init(downstream:13,upstream:18))
        assert(parse("{}")==nil)
        assert(parse(#"{"stat":[]}"#)==nil)
        assert(parse(#"{"stat":[{"name":"inbound>>>local>>>traffic>>>uplink","value":1}]}"#)==nil)
        for value in ["true","1.5","-1","#invalid#", "\"abc\"","null","9007199254740992"] {
            let raw = "{\"stat\":[{\"name\":\"inbound>>>local>>>traffic>>>uplink\",\"value\":\(value)},{\"name\":\"inbound>>>local>>>traffic>>>downlink\"}]}"
            assert(parse(raw)==nil)
        }
        let duplicate=#"{"stat":[{"name":"inbound>>>local>>>traffic>>>uplink"},{"name":"inbound>>>local>>>traffic>>>uplink","value":1},{"name":"inbound>>>local>>>traffic>>>downlink"}]}"#
        assert(parse(duplicate)==nil)
        if CommandLine.arguments.count==3 {
            let before=try Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1]))
            let after=try Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[2]))
            let a=LocalTraffic.Counts.parse(before),b=LocalTraffic.Counts.parse(after)
            assert(a == .init(downstream:0,upstream:0))
            assert(b != nil && b!.downstream>=16_384 && b!.upstream>0)
            print("Actual loopback Xray counters:",b!.downstream,b!.upstream)
        }
        print("PASS: named Xray counters, explicit protobuf zero, ignored outbound counters, missing/duplicate/invalid observations")
    }
}
