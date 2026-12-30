import Foundation
import Security
import CryptoKit

/// Per-install, per-provider pseudonym. The seed remains private in macOS
/// Keychain; no MAC address, serial, hostname or platform UUID is used.
enum SubscriptionIdentity {
    private static let lock = NSLock()
    private static var cached:Data?
    #if AVA_PARITY
    private static let service="ir.hostava.avaroute.mac.parity"
    #elseif AVA_STAGE
    private static let service="ir.hostava.avaroute.mac.stage"
    #elseif AVA_PUBLIC
    private static let service="ir.hostava.avaroute.mac"
    #elseif AVA_MONTEREY
    private static let service="ir.hostava.avaclient.mac.monterey-test"
    #else
    private static let service="ir.hostava.avaclient.mac.preview"
    #endif

    static func allowed(_ origin:URL,_ target:URL)->Bool {
        guard let a=URLComponents(url:origin,resolvingAgainstBaseURL:false),
              let b=URLComponents(url:target,resolvingAgainstBaseURL:false),
              let scheme=a.scheme?.lowercased(), let dest=b.scheme?.lowercased(),
              ["http","https"].contains(scheme), ["http","https"].contains(dest),
              let ah=a.url?.host?.lowercased(),let bh=b.url?.host?.lowercased(),ah==bh,
              a.user==nil,a.password==nil,a.fragment==nil,
              b.user==nil,b.password==nil,b.fragment==nil else{return false}
        let ap=a.port ?? (scheme=="https" ? 443:80)
        let bp=b.port ?? (dest=="https" ? 443:80)
        return (scheme==dest && ap==bp) || (scheme=="http" && dest=="https" && (ap==bp || (ap==80 && bp==443)))
    }

    static func identifier(seed:Data,origin:URL)->String? {
        guard seed.count==32,let a=URLComponents(url:origin,resolvingAgainstBaseURL:false),
              let host=a.url?.host?.lowercased(),!host.isEmpty,
              let scheme=a.scheme?.lowercased(),["http","https"].contains(scheme),
              a.user==nil,a.password==nil,a.fragment==nil else{return nil}
        let port=a.port ?? (scheme=="https" ? 443:80)
        let label=((scheme=="https" && port==443)||(scheme=="http" && port==80)) ? "default":String(port)
        let scope="avaroute-hwid-v1|\(host.utf8.count):\(host)|\(label)"
        let tag=HMAC<SHA256>.authenticationCode(for:Data(scope.utf8),using:SymmetricKey(data:seed))
        return tag.map{String(format:"%02x",$0)}.joined()
    }

    private static func seed() throws -> Data {
        lock.lock(); defer{lock.unlock()}
        if let cached{return cached}
        let query:[String:Any]=[
            kSecClass as String:kSecClassGenericPassword,
            kSecAttrService as String:service,
            kSecAttrAccount as String:"subscription-identity-v1"
        ]
        func read() throws -> Data? {
            var q=query;q[kSecReturnData as String]=true;q[kSecMatchLimit as String]=kSecMatchLimitOne
            var value:CFTypeRef?
            let status=SecItemCopyMatching(q as CFDictionary,&value)
            if status==errSecItemNotFound{return nil}
            guard status==errSecSuccess,let d=value as? Data,d.count==32 else{throw ProfileError("feed-hwid-storage")}
            return d
        }
        if let existing=try read(){cached=existing;return existing}
        var bytes=Data(count:32)
        let status=bytes.withUnsafeMutableBytes{ SecRandomCopyBytes(kSecRandomDefault,32,$0.baseAddress!) }
        guard status==errSecSuccess else{throw ProfileError("feed-hwid-storage")}
        var q=query;q[kSecValueData as String]=bytes
        let result=SecItemAdd(q as CFDictionary,nil)
        if result==errSecDuplicateItem, let existing=try read(){cached=existing;return existing}
        guard result==errSecSuccess else{throw ProfileError("feed-hwid-storage")}
        cached=bytes;return bytes
    }

    static func headers(origin:URL,target:URL) throws -> [String:String] {
        guard allowed(origin,target) else{throw ProfileError("feed-redirect")}
        guard let id=identifier(seed:try seed(),origin:origin) else{throw ProfileError("feed-hwid-storage")}
        let os=ProcessInfo.processInfo.operatingSystemVersion
        return ["X-HWID":id,"X-Device-OS":"macOS","X-Ver-OS":"\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)"]
    }
}
