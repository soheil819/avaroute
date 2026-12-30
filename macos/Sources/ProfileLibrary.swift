import Combine
import Foundation
import Security

struct SavedProfile: Codable, Identifiable {
    let id:UUID
    var link:String
    var originalFeedLink:String? = nil
    var resolverOverride:[String]? = nil
    let origin:UUID?
    var title:String? = nil
    var feedCredentials:FeedCredentials? = nil
    var isSensitiveInternalLink:Bool {link.lowercased().hasPrefix("l2tp-ipsec:")}
    var parsed:ClientProfile? { try? ClientProfile(link:link) }
    var displayLabel:String {
        let profile=parsed
        let url=URLComponents(string:link)
        var secrets=[feedCredentials?.password ?? "",url?.password ?? ""]
        if profile?.kind == .xray || profile?.kind == .sing {secrets.append(url?.user ?? "")}
        if isSensitiveInternalLink {
            secrets += (url?.queryItems ?? []).filter{["password","psk"].contains($0.name)}.compactMap(\.value)
        }
        return PanelFeedSupport.safeTitle(title,secrets:secrets) ??
            PanelFeedSupport.safeTitle(profile?.displayLabel,secrets:secrets) ?? profile?.displayEndpoint ?? "Profile"
    }
}
struct SavedFeed: Codable, Identifiable {
    let id:UUID
    let url:String
    var name:String
    var updated:Date
    var ignored:Int
    var usage:FeedUsage? = nil
    var allowsHTTP:Bool? = nil
    var unavailable:[String]? = nil
    var infoBanners:[String]? = nil
}
struct LibrarySnapshot: Codable {
    var profiles:[SavedProfile]=[]
    var feeds:[SavedFeed]=[]
    var selected:UUID?
}
protocol ProfileVault {
    func read() throws -> Data?
    func write(_ data:Data) throws
}
struct KeychainVault: ProfileVault {
    #if AVA_PARITY
    var service = "ir.hostava.avaroute.mac.parity"
    #elseif AVA_STAGE
    var service = "ir.hostava.avaroute.mac.stage"
    #elseif AVA_PUBLIC
    var service = "ir.hostava.avaroute.mac"
    #elseif AVA_MONTEREY
    var service = "ir.hostava.avaclient.mac.monterey-test"
    #else
    var service = "ir.hostava.avaclient.mac.preview"
    #endif
    var account = "profile-library-v1"
    private var query:[String:Any] {[
        kSecClass as String:kSecClassGenericPassword,
        kSecAttrService as String:service,
        kSecAttrAccount as String:account
    ]}
    func read() throws -> Data? {
        var query=query
        query[kSecReturnData as String]=true
        query[kSecMatchLimit as String]=kSecMatchLimitOne
        var item:CFTypeRef?
        let status=SecItemCopyMatching(query as CFDictionary,&item)
        if status==errSecItemNotFound { return nil }
        guard status==errSecSuccess, let d=item as? Data else { throw ProfileError("keychain") }
        return d
    }
    func write(_ data:Data) throws {
        let attributes=[kSecValueData as String:data]
        let update=SecItemUpdate(query as CFDictionary,attributes as CFDictionary)
        if update==errSecItemNotFound {
            var new=query
            new[kSecValueData as String]=data
            let add=SecItemAdd(new as CFDictionary,nil)
            guard add==errSecSuccess else { throw ProfileError("keychain") }
        } else if update != errSecSuccess {
            throw ProfileError("keychain")
        }
    }
    func remove() throws {
        let status=SecItemDelete(query as CFDictionary)
        guard status==errSecSuccess || status==errSecItemNotFound else { throw ProfileError("keychain") }
    }
}

@MainActor final class ProfileLibrary:ObservableObject {
    @Published private(set) var data=LibrarySnapshot()
    @Published private(set) var available=false
    @Published private(set) var busy=false
    @Published private(set) var feedback:String?
    @Published private(set) var message:String?
    @Published private(set) var usageLoading:Set<UUID>=[]
    @Published private(set) var usageFailed:Set<UUID>=[]
    private var usageChecked:[UUID:Date]=[:]
    private let vault:any ProfileVault
    let openConnectPasswords: OpenConnectPasswordStore
    init(vault:any ProfileVault=KeychainVault(), openConnectPasswords:OpenConnectPasswordStore = .init()){
        self.vault=vault
        self.openConnectPasswords=openConnectPasswords
        readLibrary()
    }
    var selected:SavedProfile? { data.profiles.first { $0.id == data.selected } }

    func readLibrary() {
        do{
            data=try vault.read().map{try JSONDecoder().decode(LibrarySnapshot.self,from:$0)} ?? LibrarySnapshot()
            available=true; feedback=nil
        } catch {
            // Never replace an existing library if its keychain item could not be read.
            available=false; feedback="keychain"
        }
    }

    private func commit(_ next:LibrarySnapshot) throws {
        guard available else { throw ProfileError("keychain") }
        let blob=try JSONEncoder().encode(next)
        guard next.profiles.count<=400,next.feeds.count<=24,blob.count<=2_097_152 else { throw ProfileError("library-capacity") }
        try vault.write(blob)
        let kept=Set(next.profiles.map(\.id))
        let removed=data.profiles.filter{!kept.contains($0.id) && $0.link.lowercased().hasPrefix("openconnect://")}
        data=next
        feedback=nil
        for row in removed {
            do {try openConnectPasswords.forget(row.id)}
            catch {feedback="openconnect-password-remove"}
        }
    }

    @discardableResult
    func addProfile(_ raw:String)->Bool {
        let link=raw.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !busy else { return false }
        do {
            guard !link.lowercased().hasPrefix("l2tp-ipsec:"),!link.hasPrefix(MacFullXrayProfile.prefix) else{throw ProfileError("link")}
            _=try ClientProfile(link:link)
            var next=data
            let existing=next.profiles.first{$0.link==link && $0.origin==nil}
            let row=existing ?? SavedProfile(id:UUID(),link:link,origin:nil)
            if existing==nil { next.profiles.append(row) }
            next.selected=row.id
            try commit(next)
            message=nil
            return true
        } catch {
            feedback=(error as? ProfileError)?.code ?? "keychain"
            return false
        }
    }

    /// Only typed, validated L2TP profiles may enter Keychain; the internal
    /// storage representation is never a user-importable/shareable URI.
    @discardableResult
    func addL2tpProfile(_ profile:L2tpProfile)->Bool {
        guard !busy else{return false}
        #if AVA_STAGE
        guard L2tpProfile.isAvailable,let link=profile.storageLinkForEncryptedProfile() else{feedback="l2tp-engine";return false}
        do {
            var next=data
            let existing=next.profiles.first{$0.link==link && $0.origin==nil}
            let row=existing ?? SavedProfile(id:UUID(),link:link,origin:nil,title:"L2TP/IPsec · Experimental")
            if existing==nil {next.profiles.append(row)}
            next.selected=row.id
            try commit(next)
            message=nil
            return true
        } catch {feedback=(error as? ProfileError)?.code ?? "keychain";return false}
        #else
        feedback="l2tp-engine";return false
        #endif
    }

    func choose(_ id:UUID) {
        if busy || !data.profiles.contains(where:{$0.id==id}) { return }
        var next=data; next.selected=id
        edit(next)
    }
    func forgetOpenConnectPassword(_ id:UUID) {
        guard data.profiles.contains(where:{$0.id==id && $0.parsed?.kind == .openconnect}) else {return}
        do {try openConnectPasswords.forget(id); feedback=nil; message="openconnect-password-forgotten"}
        catch {feedback="openconnect-password-remove"}
    }
    func removeProfile(_ id:UUID) {
        if busy { return }
        var next=data
        next.profiles.removeAll{$0.id==id}
        if next.selected==id { next.selected=next.profiles.first?.id }
        edit(next)
    }
    func removeFeed(_ id:UUID) {
        if busy { return }
        var next=data
        next.feeds.removeAll{$0.id==id}
        next.profiles.removeAll{$0.origin==id}
        if !next.profiles.contains(where:{$0.id==next.selected}) {next.selected=next.profiles.first?.id}
        edit(next)
    }
    func renameFeed(_ id:UUID,_ name:String) {
        if busy { return }
        let clean=String(name.trimmingCharacters(in:.whitespacesAndNewlines).prefix(54))
        guard !clean.isEmpty,!clean.unicodeScalars.contains(where:{CharacterSet.controlCharacters.contains($0)}),
              let i=data.feeds.firstIndex(where:{$0.id==id}) else { return }
        var next=data; next.feeds[i].name=clean
        edit(next)
    }
    @discardableResult
    func editProfile(_ id:UUID, name:String, link:String, dnsResolvers:[String]?=nil)->Bool {
        guard !busy,let i=data.profiles.firstIndex(where:{$0.id==id}) else{return false}
        do {
            var next=data
            let before=next.profiles[i]
            guard !before.isSensitiveInternalLink,let old=before.parsed else{throw ProfileError("link")}
            let edited=link.trimmingCharacters(in:.whitespacesAndNewlines)
            let parsed=try ClientProfile(link:edited)
            guard parsed.kind==old.kind else{throw ProfileError("link")}
            let cleaned=PanelFeedSupport.safeTitle(name)
            guard name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || cleaned != nil else{throw ProfileError("link")}
            if before.origin != nil && before.originalFeedLink==nil {next.profiles[i].originalFeedLink=before.link}
            next.profiles[i].title=cleaned
            if case let .dnsCarrier(profile)=parsed,let dnsResolvers {
                next.profiles[i].link=try profile.withResolvers(dnsResolvers).canonicalLink()
                next.profiles[i].resolverOverride=dnsResolvers
            }else{next.profiles[i].link=edited}
            if before.link != next.profiles[i].link && parsed.kind != .dnsCarrier { next.profiles[i].feedCredentials=nil }
            try commit(next)
            if before.link != next.profiles[i].link && parsed.kind == .openconnect {try? openConnectPasswords.forget(id)}
            return true
        }catch{feedback=(error as? ProfileError)?.code ?? "keychain";return false}
    }
    private func edit(_ next:LibrarySnapshot){
        do {try commit(next);message=nil}
        catch {feedback=(error as? ProfileError)?.code ?? "keychain"}
    }

    func refreshUsage(_ id:UUID,force:Bool=false,
                      loader:((URL) async throws -> FeedUsage?)?=nil) async {
        guard available,!usageLoading.contains(id),let feed=data.feeds.first(where:{$0.id==id}),
              let url=try? FeedSupport.checkedURL(feed.url,allowHTTP:feed.allowsHTTP==true),
              force || Date().timeIntervalSince(usageChecked[id] ?? .distantPast) >= 60 else { return }
        usageLoading.insert(id)
        usageFailed.remove(id)
        defer {usageLoading.remove(id)}
        do {
            let usage:FeedUsage?
            if let loader {usage=try await loader(url)}
            else {usage=try await FeedSupport.readUsage(url,allowHTTP:feed.allowsHTTP==true)}
            try Task.checkCancellation()
            var next=data
            guard let idx=next.feeds.firstIndex(where:{$0.id==id && $0.url==feed.url}) else{return}
            if next.feeds[idx].usage != usage {
                next.feeds[idx].usage=usage
                let latestFeedback=feedback
                try commit(next)
                feedback=latestFeedback
            }
            usageChecked[id]=Date()
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled {usageFailed.insert(id)}
        }
    }

    func refresh(_ id:UUID) async {
        guard let feed=data.feeds.first(where:{$0.id==id}) else { return }
        _=await importFeed(feed.url,refreshID:id,allowHTTP:feed.allowsHTTP==true)
    }

    @discardableResult
    func importFeed(_ raw:String,refreshID:UUID?=nil,allowHTTP:Bool=false,
                    loader:((URL) async throws -> FeedContents)?=nil) async -> Bool {
        guard !busy else { return false }
        guard available else { feedback="keychain";return false }
        busy=true;feedback=nil;message=nil
        defer{busy=false}
        do {
            let url=try FeedSupport.checkedURL(raw,allowHTTP:allowHTTP)
            let existing=data.feeds.first { $0.id==refreshID || $0.url==url.absoluteString }
            let content:FeedContents
            if let loader {content=try await loader(url)}
            else {content=try await FeedSupport.fetch(url,allowHTTP:allowHTTP)}
            try Task.checkCancellation()
            var next=data
            let feedID=existing?.id ?? UUID()
            let feed=SavedFeed(id:feedID,url:url.absoluteString,name:existing?.name ?? content.name ?? (url.host ?? "Subscription"),
                               updated:Date(),ignored:content.ignored,usage:content.usage,allowsHTTP:url.scheme?.lowercased()=="http" ? allowHTTP:nil,unavailable:content.unavailable,infoBanners:content.infoBanners)
            if let index=next.feeds.firstIndex(where:{$0.id==feedID}) {next.feeds[index]=feed} else {next.feeds.append(feed)}
            var old=[String:SavedProfile]()
            var oldDNS=[String:[SavedProfile]]()
            for row in next.profiles where row.origin==feedID {
                let key=PanelFeedSupport.canonicalKey(.init(link:row.originalFeedLink ?? row.link))
                if old[key]==nil {old[key]=row}
                if case let .dnsCarrier(p)=row.parsed {oldDNS[p.identity,default:[]].append(row)}
            }
            next.profiles.removeAll{$0.origin==feedID}
            let rows=content.links.map{ link in
                let previous=old[PanelFeedSupport.canonicalKey(.init(link:link))]
                var row=SavedProfile(id:previous?.id ?? UUID(),link:link,origin:feedID,title:content.details[link]?.title,feedCredentials:content.details[link]?.credentials)
                if let profile=try? ClientProfile(link:link),case let .dnsCarrier(p)=profile {
                    let aliases=oldDNS[p.identity] ?? []
                    if let old=previous ?? (aliases.count==1 ? aliases.first:nil),let override=old.resolverOverride,
                       let new=try? p.withResolvers(override).canonicalLink() {
                        row.originalFeedLink=link;row.link=new;row.resolverOverride=override
                    }
                }
                return row
            }
            next.profiles.append(contentsOf:rows)
            if !next.profiles.contains(where:{$0.id==next.selected}) {
                next.selected=rows.first?.id ?? next.profiles.first?.id
            }
            try commit(next)
            message=(content.ignored==0 ? "feed-done" : "feed-partial")
            return true
        } catch {
            feedback=(error as? ProfileError)?.code ?? "feed-network"
            return false
        }
    }
}
