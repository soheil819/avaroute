import Foundation

@main struct MacVisualChecks {
    static func main() throws {
        let header=FeedUsage.parse("upload=2; download=4; total=40; expire=1783456789")
        precondition(header?.used==6 && header?.total==40 && header?.expires==1_783_456_789)
        precondition(FeedUsage.parse("download=2; download=4")==nil)
        precondition(FeedUsage.parse("upload=-1; download=2")==nil)
        precondition(FeedUsage.parse("upload=18446744073709551615; download=3")==nil)
        precondition(FeedUsage.parse("total=0; expire=0")?.expires==0)
        let json=#"{"stat":[{"name":"inbound>>>local>>>traffic>>>uplink","value":"7"},{"name":"inbound>>>web>>>traffic>>>uplink","value":11},{"name":"inbound>>>web>>>traffic>>>downlink","value":"13"},{"name":"outbound>>>proxy>>>traffic>>>downlink","value":"1000"}]}"#
        let counters=LocalTraffic.Counts.parse(Data(json.utf8))
        precondition(counters?.upstream==18 && counters?.downstream==13)
        let fixture="https://example.invalid/path/synthetic-test"
        let url=URL(fileURLWithPath:NSTemporaryDirectory()).appendingPathComponent(UUID().uuidString+".tiff")
        defer{try? FileManager.default.removeItem(at:url)}
        guard let tiff=LinkQR.make(fixture)?.tiffRepresentation else {preconditionFailure("QR generation failed")}
        try tiff.write(to:url,options:.atomic)
        precondition(LinkQR.scan(url)==fixture,"Offline QR image did not round-trip")
        print("Usage parsing, restricted counter parsing, and offline QR round-trip passed.")
    }
}
