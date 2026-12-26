import Darwin
import Foundation
import Security
import SystemConfiguration

/// A second, independently journaled network protocol. Only the two values
/// installed by AvaRoute are restored; unrelated or edited fields survive.
struct MacManagedDNSLease: Codable {
    static let addressKey=kSCPropNetDNSServerAddresses as String
    static let portKey=kSCPropNetDNSServerPort as String
    let port:Int
    let saved:Data
    init(port:Int,original:[String:Any]) throws {
        guard (1024...65535).contains(port) else {throw ProfileError("dns-relay")}
        self.port=port
        let owned=Set([Self.addressKey,Self.portKey])
        saved=try PropertyListSerialization.data(fromPropertyList:original.filter{owned.contains($0.key)},format:.binary,options:0)
    }
    func applying(to base:[String:Any])->[String:Any] {
        var config=base
        config[Self.addressKey]=["127.0.0.1"]
        config[Self.portKey]=port
        return config
    }
    func matches(_ current:[String:Any])->Bool {
        let installed=applying(to:[:])
        return [Self.addressKey,Self.portKey].allSatisfy{MacProxyLease.equal(current[$0],installed[$0])}
    }
    func restoring(_ current:[String:Any]) throws->[String:Any] {
        guard let original=try PropertyListSerialization.propertyList(from:saved,format:nil) as? [String:Any] else{throw ProfileError("proxy-restore")}
        var result=current
        let installed=applying(to:[:])
        // Restore only the fields we still own, even if the user edited the other field.
        for key in [Self.addressKey,Self.portKey] where MacProxyLease.equal(current[key],installed[key]) {
            result[key]=original[key]
        }
        return result
    }
}

struct MacProxyLease: Codable {
    static let groups = [
        ["HTTPEnable", "HTTPProxy", "HTTPPort"],
        ["HTTPSEnable", "HTTPSProxy", "HTTPSPort"],
        ["SOCKSEnable", "SOCKSProxy", "SOCKSPort"]
    ]
    static let enabledKeys = groups.map { $0[0] } + [
        "ProxyAutoConfigEnable", "ProxyAutoDiscoveryEnable", "FTPEnable",
        "GopherEnable", "RTSPEnable", "WAISEnable"
    ]
    let serviceID: String
    let http: Int
    let socks: Int
    let saved: Data
    // Optional for compatibility with proxy journals written by earlier previews.
    let dns: [String]?
    let managedDNS:MacManagedDNSLease?
    static let dnsKey = kSCPropNetDNSServerAddresses as String
    var protocolType: CFString { dns == nil ? kSCNetworkProtocolTypeProxies : kSCNetworkProtocolTypeDNS }

    static func dnsServers(_ raw: String) throws -> [String] {
        let list = raw.split { $0 == "," || $0.isWhitespace }
        guard !list.isEmpty, list.count <= 4 else { throw ProfileError("dns-address") }
        var result: [String] = []
        for address in list {
            let item = String(address)
            guard item.utf8.count <= 45,
                  item.utf8.allSatisfy({ (48...57).contains($0) || (65...70).contains($0) || (97...102).contains($0) || $0 == 46 || $0 == 58 })
            else { throw ProfileError("dns-address") }
            var v4 = in_addr(), v6 = in6_addr()
            var buffer = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
            if inet_pton(AF_INET, item, &v4) == 1 {
                let first = UInt32(bigEndian: v4.s_addr) >> 24
                guard first > 0, first < 224 else { throw ProfileError("dns-address") }
                guard inet_ntop(AF_INET, &v4, &buffer, socklen_t(buffer.count)) != nil else { throw ProfileError("dns-address") }
            } else if inet_pton(AF_INET6, item, &v6) == 1 {
                let bytes = withUnsafeBytes(of: v6) { Array($0) }
                guard bytes[0] != 0xff, !(bytes[0] == 0xfe && bytes[1] & 0xc0 == 0x80),
                      !bytes.allSatisfy({ $0 == 0 }),
                      !(bytes.prefix(10).allSatisfy({ $0 == 0 }) && bytes[10] == 0xff && bytes[11] == 0xff)
                else { throw ProfileError("dns-address") }
                guard inet_ntop(AF_INET6, &v6, &buffer, socklen_t(buffer.count)) != nil else { throw ProfileError("dns-address") }
            } else { throw ProfileError("dns-address") }
            let normalized = String(cString: buffer)
            if !item.contains(":"), normalized != item { throw ProfileError("dns-address") }
            if !result.contains(normalized) { result.append(normalized) }
        }
        return result
    }

    static func hasProxy(_ config: [String:Any]) -> Bool {
        enabledKeys.contains { (config[$0] as? NSNumber)?.boolValue == true }
    }
    static func equal(_ a: Any?, _ b: Any?) -> Bool {
        if a == nil && b == nil { return true }
        guard let a = a as? NSObject, let b else { return false }
        return a.isEqual(b)
    }
    init(serviceID: String, http: Int, socks: Int, original: [String:Any], dns: [String]? = nil,managedDNS:MacManagedDNSLease?=nil) throws {
        self.serviceID=serviceID; self.http=http; self.socks=socks
        self.dns=dns;self.managedDNS=managedDNS
        let owned=Set(dns == nil ? Self.groups.flatMap { $0 } : [Self.dnsKey])
        saved=try PropertyListSerialization.data(fromPropertyList:original.filter { owned.contains($0.key) },
                                                 format:.binary,options:0)
    }
    func applying(to base: [String:Any]) -> [String:Any] {
        var config=base
        if let dns { config[Self.dnsKey]=dns; return config }
        for (i,g) in Self.groups.enumerated() {
            config[g[0]]=1; config[g[1]]="127.0.0.1"; config[g[2]]=i==2 ? socks : http
        }
        return config
    }
    func restoring(_ current: [String:Any]) throws -> [String:Any] {
        guard let original=try PropertyListSerialization.propertyList(from:saved,format:nil) as? [String:Any]
        else { throw ProfileError("proxy-restore") }
        var result=current
        let installed=applying(to:[:])
        if dns != nil {
            if Self.equal(current[Self.dnsKey],installed[Self.dnsKey]) {
                result[Self.dnsKey]=original[Self.dnsKey]
            }
            return result
        }
        // Only restore groups that still match our endpoint. Preserve later user changes.
        for group in Self.groups where group.dropFirst().allSatisfy({ Self.equal(current[$0],installed[$0]) }) {
            for key in group where Self.equal(current[key],installed[key]) {
                result[key]=original[key]
            }
        }
        return result
    }
}

@MainActor final class MacProxy {
    private let folder: URL
    private var journal: URL { folder.appendingPathComponent("system-proxy.plist") }
    private var lockFD: Int32 = -1
    private var auth: AuthorizationRef?
    private var settingsSession: SCPreferences?
    private(set) var applied = false
    private var dnsService: String?
    private var activeDNSLease:MacManagedDNSLease?
    func dnsStillPrimary() -> Bool { dnsService != nil && dnsService == serviceID() }
    private(set) var ownsJournal = false

    init() {
        let base=FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0]
        folder=base.appendingPathComponent("AvaClient",isDirectory:true)
    }
    deinit {
        if let auth { AuthorizationFree(auth,[]) }
        if lockFD >= 0 { Darwin.close(lockFD) }
    }
    var recoveryPending: Bool { FileManager.default.fileExists(atPath:journal.path) }
    private func lock() throws {
        if lockFD >= 0 { return }
        try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true,
                                                attributes:[.posixPermissions:0o700])
        let fd=Darwin.open(folder.appendingPathComponent("system-proxy.lock").path,
                           O_CREAT | O_CLOEXEC | O_NOFOLLOW | O_RDWR, S_IRUSR | S_IWUSR)
        guard fd >= 0 else { throw ProfileError("proxy-permission") }
        guard flock(fd,LOCK_EX | LOCK_NB) == 0 else {
            Darwin.close(fd)
            throw ProfileError("proxy-busy")
        }
        lockFD=fd
    }
    private func unlock() {
        if lockFD >= 0 { Darwin.close(lockFD); lockFD = -1 }
    }
    private func prefs() throws -> SCPreferences {
        if let settingsSession {
            SCPreferencesSynchronize(settingsSession)
            return settingsSession
        }
        if auth == nil {
            guard AuthorizationCreate(nil,nil,[],&auth) == errAuthorizationSuccess else {
                throw ProfileError("proxy-permission")
            }
        }
        guard let auth, let p=SCPreferencesCreateWithAuthorization(nil,"AvaClient" as CFString,nil,auth) else {
            throw ProfileError("proxy-permission")
        }
        settingsSession=p
        return p
    }
    private func authorizeMutation() throws {
        guard let auth else { throw ProfileError("proxy-permission") }
        let status="system.services.systemconfiguration.network".withCString { right in
            var item=AuthorizationItem(name:right,valueLength:0,value:nil,flags:0)
            return withUnsafeMutablePointer(to:&item) { pointer in
                var rights=AuthorizationRights(count:1,items:pointer)
                return AuthorizationCopyRights(auth,&rights,nil,[.extendRights,.interactionAllowed,.preAuthorize],nil)
            }
        }
        guard status == errAuthorizationSuccess else { throw ProfileError("proxy-permission") }
    }
    private func serviceID() -> String? {
        guard let store=SCDynamicStoreCreate(nil,"AvaClient" as CFString,nil,nil) else { return nil }
        return ["IPv4","IPv6"].lazy.compactMap { family -> String? in
            guard let item=SCDynamicStoreCopyValue(store,"State:/Network/Global/\(family)" as CFString) as? [String:Any],
                  let id=item["PrimaryService"] as? String else { return nil }
            return id
        }.first
    }

    /// Read the existing primary service's resolvers before installing our lease.
    /// No global DNS mutation, no fallback to invented/public resolver addresses.
    func bootstrapResolvers() throws->[String] {
        guard let id=serviceID(),let store=SCDynamicStoreCreate(nil,"AvaRoute" as CFString,nil,nil) else{throw ProfileError("dns-relay")}
        let service=(SCDynamicStoreCopyValue(store,"State:/Network/Service/\(id)/DNS" as CFString) as? [String:Any]) ?? [:]
        let overall=(SCDynamicStoreCopyValue(store,"State:/Network/Global/DNS" as CFString) as? [String:Any]) ?? [:]
        let config=(service[MacProxyLease.dnsKey] as? [String])?.isEmpty == false ? service:overall
        let port=(config[MacManagedDNSLease.portKey] as? NSNumber)?.intValue ?? 53
        guard port==53 else{throw ProfileError("dns-relay")}
        let raw=config[MacProxyLease.dnsKey] as? [String] ?? []
        var result=[String]()
        for value in raw {
            guard !value.hasPrefix("127."),value != "::1",let parsed=try? MacProxyLease.dnsServers(value),parsed.count==1 else{continue}
            if !result.contains(parsed[0]) {result.append(parsed[0])}
        }
        return Array(result.prefix(6))
    }
    func managedDNSIsEffective()->Bool {
        guard let id=dnsService,let lease=activeDNSLease else{return false}
        return dnsLeaseIsEffective(lease,service:id)
    }
    private func dnsLeaseIsEffective(_ lease:MacManagedDNSLease,service id:String)->Bool {
        guard id==serviceID(),let store=SCDynamicStoreCreate(nil,"AvaRoute" as CFString,nil,nil) else{return false}
        let global=(SCDynamicStoreCopyValue(store,"State:/Network/Global/DNS" as CFString) as? [String:Any]) ?? [:]
        let scoped=(SCDynamicStoreCopyValue(store,"State:/Network/Service/\(id)/DNS" as CFString) as? [String:Any]) ?? [:]
        // Require an effective configuration, not merely the saved preferences.
        // On systems that expose the effective service resolver only, accept it
        // only if the global resolver is empty, not if it points elsewhere.
        if lease.matches(global) || ((global[MacProxyLease.dnsKey] == nil) && lease.matches(scoped)){return true}
        // Some configd versions expose ServerPort only in the effective resolver
        // list. Inspect the default (unscoped) resolver if its address is ours;
        // never treat the saved preferences alone as proof.
        let effectiveAddresses=(global[MacProxyLease.dnsKey] as? [String]) ?? (scoped[MacProxyLease.dnsKey] as? [String])
        guard effectiveAddresses==["127.0.0.1"] else{return false}
        let process=Process(),output=Pipe()
        process.executableURL=URL(fileURLWithPath:"/usr/sbin/scutil")
        process.arguments=["--dns"];process.standardInput=FileHandle.nullDevice
        process.standardOutput=output;process.standardError=FileHandle.nullDevice
        process.environment=["PATH":"/usr/bin:/bin","LANG":"C"]
        do {try process.run()}catch{return false}
        let data=output.fileHandleForReading.readDataToEndOfFile();process.waitUntilExit()
        guard process.terminationStatus==0,data.count<=262144,let text=String(data:data,encoding:.utf8) else{return false}
        var first=false,addresses=[String](),port:Int?
        for row in text.split(whereSeparator:\.isNewline){
            let line=row.trimmingCharacters(in:.whitespaces)
            if line.hasPrefix("resolver #") {
                if first {break}
                guard line=="resolver #1" else{return false}
                first=true;continue
            }
            if first,line.hasPrefix("nameserver["),let sep=line.firstIndex(of:":"){
                addresses.append(String(line[line.index(after:sep)...]).trimmingCharacters(in:.whitespaces))
            } else if first,line.hasPrefix("port"),let sep=line.firstIndex(of:":"){
                port=Int(line[line.index(after:sep)...].trimmingCharacters(in:.whitespaces))
            }
        }
        return addresses==["127.0.0.1"] && port==lease.port
    }
    func enableDNS(_ raw: String) throws {
        let addresses=try MacProxyLease.dnsServers(raw)
        try enable(http:0,socks:0,dns:addresses,relayPort:nil)
    }
    func enable(http: Int, socks: Int,relayPort:Int?=nil) throws {
        try enable(http:http,socks:socks,dns:nil,relayPort:relayPort)
    }
    private func enable(http: Int, socks: Int, dns: [String]?,relayPort:Int?) throws {
        try lock()
        var ownJournal=false
        do {
            guard !recoveryPending else { throw ProfileError("proxy-restore") }
            guard let id=serviceID() else { throw ProfileError("proxy-interface") }
            let p=try prefs()
            guard SCPreferencesLock(p,false) else { throw ProfileError("proxy-permission") }
            defer { SCPreferencesUnlock(p) }
            guard let service=SCNetworkServiceCopy(p,id as CFString),
                  let iface=SCNetworkServiceGetInterface(service),
                  let type=SCNetworkInterfaceGetInterfaceType(iface) as String?,
                  ["Ethernet","IEEE80211"].contains(type),
                  let proto=SCNetworkServiceCopyProtocol(service,dns == nil ? kSCNetworkProtocolTypeProxies : kSCNetworkProtocolTypeDNS),
                  SCNetworkProtocolGetEnabled(proto) else { throw ProfileError("proxy-interface") }
            let original=SCNetworkProtocolGetConfiguration(proto) as? [String:Any] ?? [:]
            var companion:SCNetworkProtocol?
            var companionOriginal=[String:Any]()
            var companionLease:MacManagedDNSLease?
            if let relayPort {
                guard dns==nil,let d=SCNetworkServiceCopyProtocol(service,kSCNetworkProtocolTypeDNS),
                      SCNetworkProtocolGetEnabled(d) else{throw ProfileError("dns-relay")}
                companion=d
                companionOriginal=SCNetworkProtocolGetConfiguration(d) as? [String:Any] ?? [:]
                companionLease=try MacManagedDNSLease(port:relayPort,original:companionOriginal)
            }
            let effective=SCDynamicStoreCopyProxies(nil) as? [String:Any] ?? [:]
            guard dns != nil || (!MacProxyLease.hasProxy(original) && !MacProxyLease.hasProxy(effective)) else {
                throw ProfileError("proxy-conflict")
            }
            guard id == serviceID() else { throw ProfileError("proxy-interface") }
            let lease=try MacProxyLease(serviceID:id,http:http,socks:socks,original:original,dns:dns,managedDNS:companionLease)
            // Cancellation here must not create a journal or invoke a second authorization on rollback.
            try authorizeMutation()
            // Save rollback state before committing anything.
            try PropertyListEncoder().encode(lease).write(to:journal,options:.atomic)
            ownJournal=true; ownsJournal=true
            guard SCNetworkProtocolSetConfiguration(proto,lease.applying(to:original) as CFDictionary) else {throw ProfileError("proxy-permission")}
            if let companion,let companionLease {
                guard SCNetworkProtocolSetConfiguration(companion,companionLease.applying(to:companionOriginal) as CFDictionary) else{throw ProfileError("dns-relay")}
            }
            guard SCPreferencesCommitChanges(p) else{throw ProfileError("proxy-permission")}
            guard SCPreferencesApplyChanges(p) else { throw ProfileError("proxy-restore") }
            applied=true
            dnsService = dns != nil || companionLease != nil ? id:nil
            activeDNSLease=companionLease
        } catch {
            if ownJournal {
                do { try disable() } catch { throw ProfileError("proxy-restore") }
            } else {
                unlock()
            }
            throw error
        }
    }

    func disable() throws {
        guard recoveryPending else { applied=false; ownsJournal=false; dnsService=nil; activeDNSLease=nil; unlock(); return }
        try lock()
        do {
            let lease=try PropertyListDecoder().decode(MacProxyLease.self,from:Data(contentsOf:journal))
            let p=try prefs()
            guard SCPreferencesLock(p,false) else { throw ProfileError("proxy-restore") }
            defer { SCPreferencesUnlock(p) }
            if let service=SCNetworkServiceCopy(p,lease.serviceID as CFString) {
                var changes=[(SCNetworkProtocol,[String:Any],Bool)]()
                var stillEffective=false
                if let proto=SCNetworkServiceCopyProtocol(service,lease.protocolType) {
                    let current=SCNetworkProtocolGetConfiguration(proto) as? [String:Any] ?? [:]
                    let restored=try lease.restoring(current)
                    if !NSDictionary(dictionary:current).isEqual(to:restored) {
                        changes.append((proto,restored,lease.dns != nil))
                    }
                    let installed=lease.applying(to:[:])
                    let effective:[String:Any]
                    if lease.dns != nil,let store=SCDynamicStoreCreate(nil,"AvaRoute" as CFString,nil,nil) {
                        effective=(SCDynamicStoreCopyValue(store,"State:/Network/Service/\(lease.serviceID)/DNS" as CFString) as? [String:Any]) ?? [:]
                    } else {effective=(SCDynamicStoreCopyProxies(nil) as? [String:Any]) ?? [:]}
                    stillEffective=lease.dns != nil
                        ? MacProxyLease.equal(effective[MacProxyLease.dnsKey],installed[MacProxyLease.dnsKey])
                        : MacProxyLease.groups.contains{g in g.allSatisfy{MacProxyLease.equal(effective[$0],installed[$0])}}
                }
                if let dnsLease=lease.managedDNS,let proto=SCNetworkServiceCopyProtocol(service,kSCNetworkProtocolTypeDNS) {
                    let current=SCNetworkProtocolGetConfiguration(proto) as? [String:Any] ?? [:]
                    let restored=try dnsLease.restoring(current)
                    if !NSDictionary(dictionary:current).isEqual(to:restored) {changes.append((proto,restored,true))}
                    if let store=SCDynamicStoreCreate(nil,"AvaRoute" as CFString,nil,nil) {
                        let effective=(SCDynamicStoreCopyValue(store,"State:/Network/Service/\(lease.serviceID)/DNS" as CFString) as? [String:Any]) ?? [:]
                        let global=(SCDynamicStoreCopyValue(store,"State:/Network/Global/DNS" as CFString) as? [String:Any]) ?? [:]
                        stillEffective = stillEffective || dnsLease.matches(effective) || (lease.serviceID==serviceID() && dnsLease.matches(global))
                    }
                }
                if !changes.isEmpty || stillEffective {try authorizeMutation()}
                for (proto,restored,dns) in changes {
                    guard SCNetworkProtocolSetConfiguration(proto,restored.isEmpty && dns ? nil : restored as CFDictionary) else{throw ProfileError("proxy-restore")}
                }
                if !changes.isEmpty {guard SCPreferencesCommitChanges(p) else{throw ProfileError("proxy-restore")}}
                if !changes.isEmpty || stillEffective {guard SCPreferencesApplyChanges(p) else{throw ProfileError("proxy-restore")}}
            }
            // Keep the resolver alive until configd's default resolver no
            // longer points at our port. If propagation stalls, retain the
            // journal and report recovery instead of stopping a still-leased DNS.
            if let dnsLease=lease.managedDNS,lease.serviceID==serviceID() {
                for _ in 0..<20 {
                    if !dnsLeaseIsEffective(dnsLease,service:lease.serviceID){break}
                    Thread.sleep(forTimeInterval:0.1)
                }
                guard !dnsLeaseIsEffective(dnsLease,service:lease.serviceID) else{throw ProfileError("proxy-restore")}
            }
            try FileManager.default.removeItem(at:journal)
            applied=false; ownsJournal=false; dnsService=nil;activeDNSLease=nil
            unlock()
        } catch {
            // Keep the journal and lock while this instance still owns the live connection.
            if !ownsJournal { unlock() }
            throw error
        }
    }
}
