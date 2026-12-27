import Foundation
import Combine

// All values are byte deltas from the managed Xray local/HTTP proxy inbounds.
// Never record addresses, profile names, account keys, credentials or subscription URLs.
struct MacTrafficBytes: Codable, Equatable, Sendable {
    var down: UInt64 = 0
    var up: UInt64 = 0
    var total: UInt64? { Self.add(down, up) }
    static let maxValue: UInt64 = 9_007_199_254_740_991
    static func add(_ a: UInt64, _ b: UInt64) -> UInt64? {
        guard a <= maxValue, b <= maxValue, b <= maxValue-a else { return nil }
        return a+b
    }
    func adding(_ other:Self) -> Self? {
        guard let d=Self.add(down,other.down), let u=Self.add(up,other.up), Self.add(d,u) != nil else { return nil }
        return Self(down:d,up:u)
    }
    func delta(from old:Self) -> Self? {
        guard down>=old.down, up>=old.up, total != nil else { return nil }
        return Self(down:down-old.down,up:up-old.up)
    }
}

enum MacTrafficDates {
    static var calendar: Calendar {
        var c=Calendar(identifier:.gregorian)
        c.timeZone = .current
        return c
    }
    static func key(_ date:Date) -> String {
        let c=calendar.dateComponents([.year,.month,.day],from:date)
        return String(format:"%04d-%02d-%02d",c.year ?? 0,c.month ?? 0,c.day ?? 0)
    }
    static func date(_ key:String)->Date? {
        let a=key.split(separator:"-").compactMap{Int($0)}
        guard a.count==3, key.utf8.count==10,
              let d=calendar.date(from:DateComponents(year:a[0],month:a[1],day:a[2],hour:12)),
              self.key(d)==key else {return nil}
        return d
    }
    static func days(from:String,to:String) -> [String] {
        let c=calendar
        guard let start=date(from), let end=date(to), start<=end else{return []}
        var out=[String](), d=start
        while d<=end && out.count<61 {
            out.append(key(d))
            guard let next=c.date(byAdding:.day,value:1,to:d) else{return []}
            d=next
        }
        return out.count<=60 ? out : []
    }
    static func oldest(_ now:Date=Date()) -> Date {
        calendar.date(byAdding:.day,value:-59,to:calendar.startOfDay(for:now)) ?? now
    }
    static func valid(from:String,to:String,now:Date=Date())->Bool {
        from>=key(oldest(now)) && to<=key(now) && !days(from:from,to:to).isEmpty
    }
}

struct MacTrafficDay: Codable, Equatable, Identifiable {
    var day:String
    var engine:String
    var bytes=MacTrafficBytes()
    var samples=0
    var localGaps=0
    var peerLocal:UInt64=0
    var peerServer:UInt64=0
    var intervals=0
    var peerGaps=0

    var id:String {day+"|"+engine}
    mutating func record(_ delta:MacTrafficBytes) {
        guard let next=bytes.adding(delta) else {localGaps+=1;return}
        bytes=next;samples+=1
    }
    mutating func pair(local:UInt64,server:UInt64) {
        guard let pl=MacTrafficBytes.add(peerLocal,local),
              let ps=MacTrafficBytes.add(peerServer,server) else{peerGaps+=1;return}
        peerLocal=pl;peerServer=ps;intervals+=1
    }
    mutating func resetPairs() {peerLocal=0;peerServer=0;intervals=0;peerGaps=0}
}

struct MacManualTraffic: Codable, Equatable, Identifiable {
    let from:String
    let to:String
    let server:UInt64
    let sameScope:Bool
    var id:String {from+"|"+to}

    static func bytes(_ raw:String,unit:String)->UInt64? {
        let scales=["B":0,"MB":6,"GB":9]
        guard let scale=scales[unit] else{return nil}
        let arabic=Array("٠١٢٣٤٥٦٧٨٩"), persian=Array("۰۱۲۳۴۵۶۷۸۹")
        let norm=raw.trimmingCharacters(in:.whitespacesAndNewlines).map{c->Character in
            if let i=arabic.firstIndex(of:c){return Character(String(i))}
            if let i=persian.firstIndex(of:c){return Character(String(i))}
            return c=="٫" ? "." : c
        }
        let parts=String(norm).split(separator:".",omittingEmptySubsequences:false)
        guard parts.count==1 || parts.count==2,
              let first=parts.first, !first.isEmpty, first.count<=16 else{return nil}
        let fraction=parts.count==2 ? String(parts[1]):""
        guard (parts.count==1 || !fraction.isEmpty), fraction.count<=scale,
              (String(first)+fraction).utf8.allSatisfy({(48...57).contains($0)}) else{return nil}
        let digits=String(first)+fraction+String(repeating:"0",count:scale-fraction.count)
        guard let bytes=UInt64(digits), bytes<=MacTrafficBytes.maxValue else{return nil}
        return bytes
    }
}

struct MacTrafficSummary {
    var bytes=MacTrafficBytes()
    var samples=0
    var localGaps=0
    var peerLocal:UInt64=0
    var peerServer:UInt64=0
    var intervals=0
    var peerGaps=0
    var overflow=false

    mutating func add(_ row:MacTrafficDay) {
        guard let next=bytes.adding(row.bytes),
              let pl=MacTrafficBytes.add(peerLocal,row.peerLocal),
              let ps=MacTrafficBytes.add(peerServer,row.peerServer) else{overflow=true;return}
        bytes=next;peerLocal=pl;peerServer=ps
        samples+=row.samples;localGaps+=row.localGaps;intervals+=row.intervals;peerGaps+=row.peerGaps
    }
    var local:UInt64? { samples>0 && !overflow ? bytes.total : nil }
    var paired:Bool { intervals>0 && !overflow }
    static func percentage(local:UInt64,server:UInt64)->Double? {
        guard local>0 else{return nil}
        return (Double(server)-Double(local))/Double(local)*100
    }
}

struct MacTrafficFile: Codable {
    var days:[MacTrafficDay]=[]
    var manual:[MacManualTraffic]=[]
}

@MainActor final class MacTrafficLedger:ObservableObject {
    @Published private(set) var data=MacTrafficFile()
    @Published private(set) var failed=false
    private var dirty=false
    private var lastSave=Date.distantPast
    private let file:URL
    private let fm=FileManager.default

    init(file:URL?=nil) {
        let application=Bundle.main.bundleIdentifier ?? "ir.hostava.avaclient.mac.preview"
        self.file=file ?? fm.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0]
            .appendingPathComponent(application,isDirectory:true).appendingPathComponent("traffic",isDirectory:true)
            .appendingPathComponent("v1.json")
        do {
            if fm.fileExists(atPath:self.file.path) {
                let blob=try Data(contentsOf:self.file)
                guard blob.count<=4_000_000 else{failed=true;return}
                let loaded=try JSONDecoder().decode(MacTrafficFile.self,from:blob)
                // Bound stored values before ever aggregating. Missing samples are not zero.
                guard loaded.days.count<=2048, loaded.manual.count<=3660,
                      Set(loaded.days.map(\.id)).count==loaded.days.count,
                      Set(loaded.manual.map(\.id)).count==loaded.manual.count,
                      loaded.days.allSatisfy({r in
                          MacTrafficDates.date(r.day) != nil &&
                          r.engine.utf8.count<=32 && r.engine.utf8.allSatisfy{(97...122).contains($0)||(48...57).contains($0)} &&
                          r.bytes.total != nil && r.peerLocal<=MacTrafficBytes.maxValue && r.peerServer<=MacTrafficBytes.maxValue &&
                          [r.samples,r.localGaps,r.intervals,r.peerGaps].allSatisfy{(0...100_000_000).contains($0)}
                      }),
                      loaded.manual.allSatisfy({$0.server<=MacTrafficBytes.maxValue && !MacTrafficDates.days(from:$0.from,to:$0.to).isEmpty})
                else {failed=true;return}
                data=loaded
            }
            prune()
            flush()
        } catch {failed=true}
    }
    func prune(now:Date=Date()) {
        // Never allow an unread/invalid file to be overwritten.
        guard !failed else{return}
        let old=MacTrafficDates.key(MacTrafficDates.oldest(now)), today=MacTrafficDates.key(now)
        let rows=data.days.filter{ $0.day>=old && $0.day<=today }
        let manual=data.manual.filter{ $0.from>=old && $0.to<=today }
        if rows != data.days || manual != data.manual {
            data.days=rows;data.manual=manual;dirty=true
        }
    }
    func summary(from:String,to:String,engine:String?=nil)->MacTrafficSummary {
        var summary=MacTrafficSummary()
        guard !failed,MacTrafficDates.valid(from:from,to:to) else{return summary}
        for row in data.days where row.day>=from && row.day<=to && (engine == nil || row.engine==engine) {
            summary.add(row)
        }
        return summary
    }
    func manualComparison(_ entry:MacManualTraffic)->MacTrafficSummary? {
        guard entry.sameScope,MacTrafficDates.valid(from:entry.from,to:entry.to) else{return nil}
        // All days must have actual observations; gaps are disclosed.
        guard MacTrafficDates.days(from:entry.from,to:entry.to).allSatisfy({summary(from:$0,to:$0).local != nil}) else{return nil}
        let result=summary(from:entry.from,to:entry.to)
        return result.local == nil ? nil : result
    }
    private func edit(day:String,engine:String,_ operation:(inout MacTrafficDay)->Void) {
        guard !failed else{return}
        prune()
        guard MacTrafficDates.valid(from:day,to:day) else{return}
        var row=data.days.first(where:{$0.day==day && $0.engine==engine}) ?? MacTrafficDay(day:day,engine:engine)
        operation(&row)
        if let idx=data.days.firstIndex(where:{$0.id==row.id}){data.days[idx]=row}
        else {data.days.append(row)}
        dirty=true
        if Date().timeIntervalSince(lastSave)>=10 {flush()}
    }
    func record(_ bytes:MacTrafficBytes,engine:String,at:Date) {
        edit(day:MacTrafficDates.key(at),engine:engine){$0.record(bytes)}
    }
    func gap(engine:String,at:Date,comparison:Bool) {
        edit(day:MacTrafficDates.key(at),engine:engine){
            if comparison {$0.peerGaps+=1} else {$0.localGaps+=1}
        }
    }
    func recordPair(local:UInt64,server:UInt64,engine:String,at:Date) {
        edit(day:MacTrafficDates.key(at),engine:engine){$0.pair(local:local,server:server)}
    }
    @discardableResult func upsert(_ entry:MacManualTraffic)->Bool {
        guard !failed,MacTrafficDates.valid(from:entry.from,to:entry.to),
              entry.server<=MacTrafficBytes.maxValue else{return false}
        prune()
        if let idx=data.manual.firstIndex(where:{$0.id==entry.id}){data.manual[idx]=entry}
        else {data.manual.append(entry)}
        dirty=true;flush();return !failed
    }
    func removeManual(_ id:String) {
        guard !failed else{return}
        data.manual.removeAll{$0.id==id};dirty=true;flush()
    }
    @discardableResult func resetPairs()->Bool {
        guard !failed else{return false}
        data.days=data.days.map{var row=$0;row.resetPairs();return row}
        dirty=true;flush();return !failed
    }
    func flush() {
        guard dirty,!failed else{return}
        do {
            let parent=file.deletingLastPathComponent()
            try fm.createDirectory(at:parent,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
            try fm.setAttributes([.posixPermissions:0o700],ofItemAtPath:parent.path)
            let blob=try JSONEncoder().encode(data)
            try blob.write(to:file,options:.atomic)
            try fm.setAttributes([.posixPermissions:0o600],ofItemAtPath:file.path)
            dirty=false;lastSave=Date()
        } catch {failed=true}
    }
}

struct MacTrafficObservation:Equatable {
    let bytes:MacTrafficBytes
    let at:Date
    let mono:Double
    let epoch:Int
}
struct MacTrafficServerObservation:Equatable {
    let phone:MacTrafficObservation
    let used:UInt64
    let at:Date
    func pairedDelta(from old:Self)->(UInt64,UInt64)? {
        let duration=phone.mono-old.phone.mono
        guard phone.epoch==old.phone.epoch, duration>0, duration<=150,
              used>=old.used, used<=MacTrafficBytes.maxValue,
              MacTrafficDates.key(phone.at)==MacTrafficDates.key(old.phone.at),
              MacTrafficDates.key(at)==MacTrafficDates.key(old.at),
              MacTrafficDates.key(at)==MacTrafficDates.key(phone.at),
              let delta=phone.bytes.delta(from:old.phone.bytes)?.total else{return nil}
        return (delta,used-old.used)
    }
}

enum MacTrafficPairStatus {case noAccount,checking,waiting,matched,missing,closed}
struct MacTrafficLive {
    var engine:String
    var startingMono:Double
    var bytes:MacTrafficBytes?
    var phoneAt:Date?
    var serverAt:Date?
    var duration:Double=0
    var pairedLocal:UInt64=0
    var pairedServer:UInt64=0
    var intervals=0
    var gaps=0
    var localGaps=0
    var status:MacTrafficPairStatus = .noAccount
}


/// Explicit in-memory capture of exact counter deltas. A reset or disconnect
/// makes it incomplete, preserving only bytes observed before the gap.
struct MacTrafficCapture {
    let baseline:MacTrafficObservation
    var last:MacTrafficObservation
    var bytes:MacTrafficBytes
    var ended:Date?
    var incomplete=false
    var running:Bool {ended==nil}
    init(_ baseline:MacTrafficObservation) {
        self.baseline=baseline;last=baseline;bytes=MacTrafficBytes()
    }
    mutating func observe(_ sample:MacTrafficObservation) {
        guard running else{return}
        guard sample.epoch==baseline.epoch,sample.mono>=last.mono,
              let delta=sample.bytes.delta(from:baseline.bytes) else{
            finish(at:sample.at,incomplete:true);return
        }
        bytes=delta;last=sample
    }
    mutating func finish(at:Date,incomplete:Bool) {
        guard running else{return}
        ended=at;self.incomplete=incomplete
    }
    var duration:Double {max(0,last.mono-baseline.mono)}
    func manualServerDelta(start:UInt64,end:UInt64,sameScope:Bool)->UInt64? {
        guard !running,!incomplete,sameScope,end>=start,end<=MacTrafficBytes.maxValue else{return nil}
        return end-start
    }
}
