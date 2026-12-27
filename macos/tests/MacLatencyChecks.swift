import Foundation
@main struct MacLatencyChecks {
    static func main() throws {
        for url in ["http://example.com","https://secret:pass@example.com","https://example.com/#test"] {
            do { _=try MacProbeOptions(url:url,seconds:"7",method:"HEAD"); fatalError("invalid URL accepted") } catch {}
        }
        let opt=try MacProbeOptions(url:"https://example.com/ping",seconds:"7",method:"HEAD")
        precondition(opt.seconds==7)
        precondition(MacLatencyProbe.parse("204 0.1234") == .success(123))
        precondition(MacLatencyProbe.parse("502 0.1234") == .failed)
        precondition(MacLatencyProbe.parse("204 nan") == .failed)
        print("Mac probe: bounded HTTPS options and latency result parsing PASS")
    }
}
