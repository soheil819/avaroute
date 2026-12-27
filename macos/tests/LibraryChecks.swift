import Foundation
import Security

final class MemoryVault: ProfileVault {
    var blob:Data?
    var readable=true
    var writable=true
    func read() throws -> Data? {
        guard readable else {throw ProfileError("keychain")}
        return blob
    }
    func write(_ data:Data) throws {
        guard writable else {throw ProfileError("keychain")}
        blob=data
    }
}

@main struct LibraryChecks {
    @MainActor static func main() async throws {
        let v="vless://11111111-2222-4333-8444-555555555555@a.invalid:443?security=tls#A"
        let x="vless://11111111-2222-4333-8444-555555555555@b.invalid:443?security=tls#B"
        let t="trojan://Test%C3%A9Pass@trojan.invalid:443?sni=trojan.invalid#T"
        let bad="vless://bad@host.invalid:443?security=tls"
        let tProfile=try ProxyProfile(link:t)
        precondition(tProfile.protocolName=="trojan" && tProfile.id=="TestéPass")
        let tg=try JSONSerialization.jsonObject(with:tProfile.configuration(listenPort:20123)) as? [String:Any]
        let outbound=(tg?["outbounds"] as? [[String:Any]])?.first
        precondition(outbound?["protocol"] as? String=="trojan")
        let plain=Data(("\u{FEFF}"+v+"\n"+x+"\n"+v+"\n"+bad+"\n"+t).utf8)
        let feed=try FeedSupport.decode(plain)
        precondition(feed.links==[v,x,t] && feed.ignored==1)
        let base64=plain.base64EncodedString().replacingOccurrences(of:"+",with:"-")
          .replacingOccurrences(of:"/",with:"_").replacingOccurrences(of:"=",with:"")
        let encoded=try FeedSupport.decode(Data(base64.utf8))
        precondition(encoded.links==[v,x,t])
        precondition((try? FeedSupport.decode(Data("<html>login required</html>".utf8)))==nil)
        precondition((try? FeedSupport.decode(Data(count:1_048_577)))==nil)
        precondition((try? FeedSupport.checkedURL("http://x.invalid/s"))==nil)
        precondition((try? FeedSupport.checkedURL("https://a:b@x.invalid/s"))==nil)
        let source=try FeedSupport.checkedURL("https://x.invalid/s")
        let good=try FeedSupport.checkedURL("https://x.invalid:443/s2")
        let other=try FeedSupport.checkedURL("https://y.invalid/s")
        precondition(FeedSupport.sameOrigin(source,good))
        precondition(!FeedSupport.sameOrigin(source,other))
        precondition(!FeedSupport.sameOrigin(source,URL(string:"http://x.invalid/new")!))

        let memory=MemoryVault()
        let library=ProfileLibrary(vault:memory)
        precondition(library.addProfile(v))
        let imported=await library.importFeed(source.absoluteString){ _ in feed }
        precondition(imported && library.data.profiles.count==4 && library.data.feeds.count==1)
        let orig=library.data.profiles.first{$0.origin != nil && $0.link==x}!
        let f=library.data.feeds.first!
        library.choose(orig.id)
        let reload=ProfileLibrary(vault:memory)
        precondition(reload.selected?.id==orig.id)
        let refreshed=await reload.importFeed(source.absoluteString,refreshID:f.id){ _ in FeedContents(links:[x,t],ignored:0) }
        precondition(refreshed && reload.selected?.id==orig.id)
        let failed=await reload.importFeed(source.absoluteString,refreshID:f.id){ _ in throw ProfileError("feed-network") }
        precondition(!failed && reload.data.profiles.count==3)
        memory.writable=false
        reload.removeFeed(f.id)
        precondition(reload.data.feeds.count==1 && reload.feedback=="keychain")
        memory.writable=true
        reload.removeFeed(f.id)
        precondition(reload.data.profiles.count==1 && reload.selected?.link==v)
        memory.readable=false
        let locked=ProfileLibrary(vault:memory)
        precondition(!locked.available && !locked.addProfile(x))
        print("Plain/Base64/VLESS/Trojan; HTTPS and origin limits; deduplication; lifecycle and fail-closed persistence passed.")

        if CommandLine.arguments.contains("--keychain-smoke") {
            let service="ir.hostava.avaclient.test."+UUID().uuidString
            let vault=KeychainVault(service:service)
            let query:[String:Any]=[kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:"profile-library-v1"]
            defer { SecItemDelete(query as CFDictionary) }
            let initial=try vault.read()
            precondition(initial==nil)
            try vault.write(Data("synthetic-profile".utf8))
            let first=try vault.read()
            precondition(first==Data("synthetic-profile".utf8))
            try vault.write(Data("synthetic-updated".utf8))
            let second=try vault.read()
            precondition(second==Data("synthetic-updated".utf8))
            print("Isolated macOS Keychain create/read/update verified; synthetic item removed.")
        }
    }
}
