import Foundation

struct FeedUsage: Codable, Equatable {
    let used: UInt64?
    let total: UInt64?
    let expires: UInt64?
    var firstConnectionDays:UInt64? = nil // Compatibility with already saved records only.
    var state:String? = nil
    var quotaKnown:Bool { total == 0 || (total != nil && used != nil) }
    var expiryKnown:Bool { expires != nil || firstConnectionDays != nil }
    var remainder:UInt64? {
        guard let total,total > 0,let used else {return nil}
        return total > used ? total-used : 0
    }

    static func parse(_ header: String?) -> Self? {
        guard let header,header.utf8.count<=1024 else{return nil}
        let numericLimit:UInt64=9_007_199_254_740_991
        var seen=Set<String>(),values=[String:UInt64]()
        for part in header.split(separator:";") {
            let pair=part.split(separator:"=",maxSplits:1,omittingEmptySubsequences:false).map{$0.trimmingCharacters(in:.whitespaces)}
            let key=pair[0].lowercased()
            guard ["upload","download","total","expire"].contains(key) else{continue}
            guard seen.insert(key).inserted else{return nil}
            guard pair.count==2,pair[1].range(of:#"^[0-9]{1,16}$"#,options:.regularExpression) != nil,
                  let val=UInt64(pair[1]),val<=(key=="expire" ? 253_402_300_799:numericLimit) else{continue}
            values[key]=val
        }
        let used:UInt64?
        if let up=values["upload"],let down=values["download"],up<=numericLimit-down {used=up+down}
        else {used=nil}
        let expiry=values["expire"]
        guard used != nil || values["total"] != nil || expiry != nil else{return nil}
        return Self(used:used,total:values["total"],expires:expiry)
    }
}

/// Credentials are not put in copied/exported links or labels. They travel only
/// inside the existing local encrypted Keychain profile library.
struct FeedCredentials:Codable,Equatable {
    let user:String
    let password:String
    var runtime:OpenVPNCredentials? {
        guard OpenVPNCredentials.valid(user),OpenVPNCredentials.valid(password) else{return nil}
        return OpenVPNCredentials(user:user,password:password)
    }
    init?(user:String,password:String) {
        guard OpenVPNCredentials.valid(user),OpenVPNCredentials.valid(password) else{return nil}
        self.user=user;self.password=password
    }
}
struct FeedProfileDetails:Codable,Equatable {
    var title:String? = nil
    var credentials:FeedCredentials? = nil
}
struct FeedContents {
    let links: [String]
    let ignored: Int
    var usage: FeedUsage? = nil
    var name:String? = nil
    var details:[String:FeedProfileDetails]=[:]
    var unavailable:[String]=[]
    var infoBanners:[String]=[]
}

enum FeedSupport {
    static let maxBytes=1_048_576
    static let maxProfiles=200

    static func legacyWrapper(_ url:URL)->Bool {
        guard let c=URLComponents(url:url,resolvingAgainstBaseURL:false) else{return false}
        return c.percentEncodedPath.range(of:#"^/ava/(?:mmd/)?sub/[A-Za-z0-9_-]{43}/?$"#,options:.regularExpression) != nil
    }
    static func checkedURL(_ raw:String,allowHTTP:Bool=false) throws -> URL {
        let cleaned=raw.trimmingCharacters(in:.whitespacesAndNewlines)
        guard cleaned.utf8.count<=8192, !cleaned.unicodeScalars.contains(where: {
            CharacterSet.controlCharacters.contains($0)||CharacterSet.whitespaces.contains($0)
        }), let c=URLComponents(string:cleaned),let scheme=c.scheme?.lowercased(),["https","http"].contains(scheme),
        c.host?.isEmpty==false, c.user==nil, c.password==nil, c.fragment==nil,
        c.port.map({(1...65535).contains($0)}) ?? true, let url=c.url
        else { throw ProfileError("feed-url") }
        if legacyWrapper(url){throw ProfileError("feed-legacy-wrapper")}
        if scheme=="http" && !allowHTTP {throw ProfileError("feed-insecure")}
        return url
    }

    static func sameOrigin(_ a:URL,_ b:URL)->Bool {
        guard let x=URLComponents(url:a,resolvingAgainstBaseURL:false),
              let y=URLComponents(url:b,resolvingAgainstBaseURL:false),
              let scheme=x.scheme?.lowercased(),scheme==y.scheme?.lowercased(),
              ["http","https"].contains(scheme),let host=x.url?.host?.lowercased(),host==y.url?.host?.lowercased(),
              x.user==nil,x.password==nil,x.fragment==nil,y.user==nil,y.password==nil,y.fragment==nil else{return false}
        let p=scheme=="https" ? 443:80
        return (x.port ?? p)==(y.port ?? p)
    }

    static func decodedText(_ data:Data) throws ->String {
        guard data.count<=maxBytes,var body=String(data:data,encoding:.utf8)
        else {throw ProfileError("feed-size")}
        if body.first=="\u{FEFF}" {body.removeFirst()}
        body=body.trimmingCharacters(in:.whitespacesAndNewlines)
        if !body.hasPrefix("<"),!body.hasPrefix("{"),!body.hasPrefix("["),!body.contains("://") {
            var packed=String(body.filter{!$0.isWhitespace})
                .replacingOccurrences(of:"-",with:"+").replacingOccurrences(of:"_",with:"/")
            packed+=String(repeating:"=",count:(4-packed.count%4)%4)
            if let bytes=Data(base64Encoded:packed), bytes.count<=maxBytes, var decoded=String(data:bytes,encoding:.utf8) {
                if decoded.first=="\u{FEFF}" {decoded.removeFirst()}
                body=decoded.trimmingCharacters(in:.whitespacesAndNewlines)
            }
        }
        return body
    }

    static func lines(_ data:Data) throws -> [String] {
        let body=try decodedText(data)
        if body.hasPrefix("<") || body.hasPrefix("{") || body.hasPrefix("[") { throw ProfileError("feed-format") }
        return body.split(whereSeparator:\.isNewline).compactMap {
            var line=$0.trimmingCharacters(in:.whitespacesAndNewlines)
            if line.first=="\u{FEFF}" {line.removeFirst()}
            return line.isEmpty || line.first=="#" ? nil : line
        }
    }

    static func decode(_ data:Data) throws -> FeedContents {
        let text=try decodedText(data)
        if let row=PanelFeedSupport.openVPN(text,title:nil), (try? ClientProfile(link:row.link)) != nil {
            return try PanelFeedSupport.contents([row],ignored:0)
        }
        if text.lowercased().hasPrefix("[interface]"),let row=PanelFeedSupport.config(text,title:nil) {
            return try PanelFeedSupport.contents([row],ignored:0)
        }
        if text.hasPrefix("{") || text.hasPrefix("[") {
            let json=try? JSONSerialization.jsonObject(with:Data(text.utf8))
            let rows:[Any]
            if let array=json as? [Any]{rows=array}
            else if let value=json as? [String:Any]{rows=[value]}
            else{throw ProfileError("feed-format")}
            guard rows.count<=maxProfiles else{throw ProfileError("feed-count")}
            var accepted=[PanelFeedSupport.Row](),ignored=0
            for value in rows {
                if let line=value as? String,let row=PanelFeedSupport.share(line){accepted.append(row)}
                else if let obj=value as? [String:Any],let row=PanelFeedSupport.jsonProfile(obj){accepted.append(row)}
                else{ignored+=1}
            }
            return try PanelFeedSupport.contents(accepted,ignored:ignored)
        }
        let candidates=try lines(data)
        guard candidates.count<=maxProfiles else{throw ProfileError("feed-count")}
        var accepted=[PanelFeedSupport.Row](),ignored=0,info=[String]()
        for line in candidates {
            if let title=PanelFeedSupport.quotaBannerLink(line){info.append(title)}
            else if let row=PanelFeedSupport.share(line) {accepted.append(row)}
            else{ignored+=1}
        }
        var result=try PanelFeedSupport.contents(accepted,ignored:ignored)
        result.infoBanners=info
        return result
    }

    /// The one-argument form never opts into HTTP. Automatic usage reads call
    /// readUsage; they GET only validated response headers, not profile bodies.
    static func fetch(_ url:URL) async throws -> FeedContents {
        try await fetch(url,allowHTTP:false)
    }
    static func fetch(_ url:URL,allowHTTP:Bool) async throws -> FeedContents {
        let original=try checkedURL(url.absoluteString,allowHTTP:allowHTTP)
        let (body,http)=try await read(original,origin:original,accept:"text/plain, application/json, application/octet-stream",allowRedirect:true,allowHTTP:allowHTTP)
        let final=http.url ?? original
        let usage=FeedUsage.parse(http.value(forHTTPHeaderField:"subscription-userinfo"))
        let loader:PanelFeedSupport.Loader={ target,accept,limit in
            do {
                return try await read(target,origin:original,accept:accept,limit:limit,allowRedirect:false,allowHTTP:allowHTTP,timeout:4).0
            } catch let e as ProfileError {
                if e.code.hasPrefix("feed-hwid-"){throw e}
                return nil
            } catch {return nil}
        }
        var result:FeedContents
        if let native=try await PanelFeedSupport.rebecca(base:final,body:body,loader:loader) {result=native}
        else if let native=try await PanelFeedSupport.wgMate(base:final,body:body,loader:loader){result=native}
        else if let mixed=try await PanelFeedSupport.mmd(base:final,body:body,loader:loader){result=mixed}
        else {result=try decode(body)}
        result.usage=usage
        return result
    }

    static func readUsage(_ url:URL) async throws -> FeedUsage? {
        try await readUsage(url,allowHTTP:false)
    }
    static func readUsage(_ url:URL,allowHTTP:Bool) async throws -> FeedUsage? {
        let original=try checkedURL(url.absoluteString,allowHTTP:allowHTTP)
        let (_,http)=try await read(original,origin:original,accept:"text/plain, application/json",allowRedirect:true,allowHTTP:allowHTTP,headersOnly:true)
        return FeedUsage.parse(http.value(forHTTPHeaderField:"subscription-userinfo"))
    }

    static func hwidError(_ http:HTTPURLResponse,body:Data?=nil)->String? {
        func flag(_ name:String)->Bool {
            let v=http.value(forHTTPHeaderField:name)?.trimmingCharacters(in:.whitespaces).lowercased()
            return v=="1" || v=="true"
        }
        if flag("X-Hwid-Blocked"){return "feed-hwid-blocked"}
        if flag("X-Hwid-Max-Devices-Reached"){return "feed-hwid-limit"}
        if flag("X-Hwid-Not-Supported"){return "feed-hwid-required"}
        if !(200..<300).contains(http.statusCode) && flag("X-Hwid-Limit"){return "feed-hwid-limit"}
        if http.statusCode==403,http.mimeType?.lowercased()=="application/json",let body,body.count<=4096,
           let fields=(try? JSONSerialization.jsonObject(with:body)) as? [String:Any],
           let detail=(fields["detail"] as? String)?.trimmingCharacters(in:.whitespacesAndNewlines).lowercased() {
            switch detail {
            case "device limit reached":return "feed-hwid-limit"
            case "hwid header required","hwid required":return "feed-hwid-required"
            case "device blocked":return "feed-hwid-blocked"
            default:break
            }
        }
        return nil
    }

    private enum Result {case next(URL),data(Data,HTTPURLResponse)}
    static func read(_ url:URL,origin:URL,accept:String,limit:Int=maxBytes,
                     allowRedirect:Bool=false,allowHTTP:Bool=false,headersOnly:Bool=false,timeout:TimeInterval=10) async throws -> (Data,HTTPURLResponse) {
        var current=url
        for step in 0...2 {
            _=try checkedURL(current.absoluteString,allowHTTP:allowHTTP)
            guard SubscriptionIdentity.allowed(origin,current) else{throw ProfileError("feed-redirect")}
            let response=try await request(current,origin:origin,accept:accept,limit:limit,
                                          allowRedirect:allowRedirect && step<2,headersOnly:headersOnly,browserAgent:!allowRedirect,timeout:timeout)
            switch response {
            case .next(let target):current=target
            case .data(let data,let http):return (data,http)
            }
        }
        throw ProfileError("feed-redirect")
    }

    private static func request(_ url:URL,origin:URL,accept:String,limit:Int,
                                allowRedirect:Bool,headersOnly:Bool,browserAgent:Bool,timeout:TimeInterval) async throws -> Result {
        let cfg=URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest=timeout
        cfg.timeoutIntervalForResource=timeout+1
        cfg.httpShouldSetCookies=false
        #if os(macOS)
        cfg.connectionProxyDictionary=[:]
        #endif
        cfg.httpCookieStorage=nil;cfg.urlCache=nil;cfg.urlCredentialStorage=nil
        let client=URLSession(configuration:cfg,delegate:FeedRedirectPolicy(),delegateQueue:nil)
        defer { client.invalidateAndCancel() }
        var req=URLRequest(url:url,cachePolicy:.reloadIgnoringLocalAndRemoteCacheData,timeoutInterval:timeout)
        req.setValue(accept,forHTTPHeaderField:"Accept")
        req.setValue("no-store",forHTTPHeaderField:"Cache-Control")
        req.setValue(browserAgent ? "Mozilla/5.0 (Android) AvaClient" : "avaTUN/1.4.2 (Android subscription client)",forHTTPHeaderField:"User-Agent")
        for (key,value) in try SubscriptionIdentity.headers(origin:origin,target:url) {req.setValue(value,forHTTPHeaderField:key)}
        let bytes:URLSession.AsyncBytes
        let response:URLResponse
        do {(bytes,response)=try await client.bytes(for:req)}
        catch{if Task.isCancelled{throw CancellationError()};throw ProfileError("feed-network")}
        guard let http=response as? HTTPURLResponse,let actual=http.url,sameOrigin(url,actual)
        else{throw ProfileError("feed-network")}
        if let error=hwidError(http){throw ProfileError(error)}
        if [301,302,303,307,308].contains(http.statusCode) {
            guard allowRedirect,let header=http.value(forHTTPHeaderField:"Location"),header.utf8.count<=8192,
                  let next=URL(string:header,relativeTo:url)?.absoluteURL,SubscriptionIdentity.allowed(origin,next),
                  !(url.scheme?.lowercased()=="https" && next.scheme?.lowercased()=="http"),
                  !legacyWrapper(next) else{throw ProfileError("feed-redirect")}
            return .next(next)
        }
        if http.statusCode==403,http.mimeType?.lowercased()=="application/json" {
            var d=Data()
            do {for try await b in bytes {if d.count>=4096{break};d.append(b)}} catch{}
            if let error=hwidError(http,body:d){throw ProfileError(error)}
        }
        guard (200..<300).contains(http.statusCode) else{throw ProfileError("feed-network")}
        if headersOnly{return .data(Data(),http)}
        guard response.expectedContentLength<=Int64(limit) else{throw ProfileError("feed-size")}
        var buffer=Data()
        do {
            for try await b in bytes {
                guard buffer.count < limit else {throw ProfileError("feed-size")}
                buffer.append(b)
            }
        } catch let e as ProfileError{throw e}
        catch{if Task.isCancelled{throw CancellationError()};throw ProfileError("feed-network")}
        return .data(buffer,http)
    }
}

private final class FeedRedirectPolicy:NSObject,URLSessionTaskDelegate {
    func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,
                    newRequest request:URLRequest,completionHandler:@escaping(URLRequest?)->Void) {
        completionHandler(nil) // Every hop is manually checked and freshly built.
    }
    func urlSession(_ session:URLSession,task:URLSessionTask,didReceive challenge:URLAuthenticationChallenge,
                    completionHandler:@escaping(URLSession.AuthChallengeDisposition,URLCredential?)->Void) {
        let tls=challenge.protectionSpace.authenticationMethod==NSURLAuthenticationMethodServerTrust
        completionHandler(tls ? .performDefaultHandling : .cancelAuthenticationChallenge,nil)
    }
}
