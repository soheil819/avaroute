import Foundation

/// Data-only converters for direct subscription providers. Download targets
/// are exact, verified same-origin paths. No HTML rendering, scripts or
/// account-management endpoints are involved.
enum PanelFeedSupport {
    typealias Loader=(URL,String,Int) async throws -> Data?
    struct Row {
        let link:String
        var title:String?=nil
        var credentials:FeedCredentials?=nil
    }
    private struct Download {let url:URL;let key:String}
    private struct Card:Equatable {
        let kind:String,host:String,port:Int,user:String
        let password:String?
        let specialAuth:Bool
        var l2tpPSK:String?=nil
    }
    private static let carrierPattern=#"(?i)(?:^|[^\p{L}\p{N}])(OpenVPN|OpenConnect|SSTP|IKEv2|L2TP(?:/IPsec)?|PPTP|SSH|WireGuard|AmneziaWG)\s+user=([^\s]+)"#
    private static func safeText(_ value:String?,max:Int)->String? {
        guard let value,!value.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,
              value.utf8.count<=max,value.range(of:#"[\p{Cc}\p{Cf}]"#,options:.regularExpression)==nil else{return nil}
        return value
    }
    static func safeTitle(_ raw:String?,secrets:[String]=[])->String? {
        guard let value=safeText(raw,max:512),!secrets.contains(where:{!$0.isEmpty && value.contains($0)}),
              value.range(of:#"(?i)://|(?:^|[^\p{L}\p{N}])(?:user(?:name)?|pass(?:word|wd)?|psk|secret|token|key|auth|pin)\s*(?:=|:|%3d|%3a)|(?:^|\s)[^\s@]+:[^\s@]+@"#,options:.regularExpression)==nil else{return nil}
        return String(value.trimmingCharacters(in:.whitespacesAndNewlines).prefix(100))
    }
    private static func title(_ obj:[String:Any],secrets:[String]=[])->String? {
        for key in ["remark","host_name","filename","host_tag"] {
            if let t=safeTitle(obj[key] as? String,secrets:secrets){return t}
        }
        return nil
    }
    private static func regex(_ pattern:String,_ input:String,limit:Int=1)->[[String]] {
        guard let re=try? NSRegularExpression(pattern:pattern) else{return []}
        return re.matches(in:input,range:NSRange(input.startIndex...,in:input)).prefix(limit).map { m in
            (0..<m.numberOfRanges).map{ i in Range(m.range(at:i),in:input).map{String(input[$0])} ?? "" }
        }
    }

    static func canonicalKey(_ row:Row)->String {
        guard let p=try? ClientProfile(link:row.link) else{return row.link}
        if case .wireguard(let w)=p {
            if let data=try? JSONSerialization.data(withJSONObject:w.settings,options:[.sortedKeys]) {
                return "wg|"+data.base64EncodedString()
            }
        }
        if case .amnezia(let w)=p {
            if let data=try? JSONSerialization.data(withJSONObject:["base":w.settings,"awg":w.awgOptions],options:[.sortedKeys]) {
                return "awg|"+data.base64EncodedString()
            }
        }
        return row.link
    }
    static func contents(_ rows:[Row],ignored:Int) throws->FeedContents {
        guard rows.count<=FeedSupport.maxProfiles else{throw ProfileError("feed-count")}
        var accepted=[Row](),positions=[String:Int](),skipped=ignored
        for row in rows {
            guard (try? ClientProfile(link:row.link)) != nil else{skipped+=1;continue}
            let key=canonicalKey(row)
            if let pos=positions[key] {
                if accepted[pos].title==nil {accepted[pos].title=row.title}
                if let new=row.credentials {
                    if let old=accepted[pos].credentials,old != new{throw ProfileError("feed-format")}
                    accepted[pos].credentials=new
                }
            } else {
                positions[key]=accepted.count;accepted.append(row)
            }
        }
        guard !accepted.isEmpty else{throw ProfileError("feed-empty")}
        var details=[String:FeedProfileDetails]()
        for row in accepted where row.title != nil || row.credentials != nil {
            details[row.link]=FeedProfileDetails(title:row.title,credentials:row.credentials)
        }
        return FeedContents(links:accepted.map(\.link),ignored:skipped,details:details)
    }

    /// Convert a validated single-peer WireGuard share link into native wg-quick
    /// form. Nonzero reserved options are not silently discarded.
    static func wireguardLink(_ raw:String)->Row? {
        guard raw.utf8.count<=8192,let c=URLComponents(string:raw),
              c.scheme?.lowercased()=="wireguard",c.password==nil,
              c.path.isEmpty || c.path=="/",
              var key=c.user,(43...44).contains(key.count),
              let host=c.host,let port=c.port,(1...65535).contains(port),
              let items=c.queryItems else{return nil}
        let known=Set(["publickey","presharedkey","address","allowedips","dns","mtu","keepalive","reserved","name","remarks","remark","title","ps"])
        var params=[String:String]()
        for item in items {
            let k=item.name.lowercased()
            guard known.contains(k),params[k]==nil,let value=safeText(item.value,max:2048) else{return nil}
            params[k]=value
        }
        if let reserved=params["reserved"] {
            let bytes=reserved.split(separator:",",omittingEmptySubsequences:false).map{$0.trimmingCharacters(in:.whitespaces)}
            guard bytes.count==3,bytes.allSatisfy({Int($0)==0}) else{return nil}
        }
        if key.count==43 {key+="="}
        guard var publicKey=params["publickey"],let address=params["address"],let routes=params["allowedips"] else{return nil}
        if publicKey.count==43 {publicKey+="="}
        let endpoint=host.contains(":") && !host.hasPrefix("[") ? "[\(host)]:\(port)":"\(host):\(port)"
        var lines=["[Interface]","PrivateKey = "+key,"Address = "+address]
        if let dns=params["dns"]{lines.append("DNS = "+dns)}
        if let mtu=params["mtu"]{lines.append("MTU = "+mtu)}
        lines += ["[Peer]","PublicKey = "+publicKey,"Endpoint = "+endpoint,"AllowedIPs = "+routes]
        if var psk=params["presharedkey"] {if psk.count==43{psk+="="};lines.append("PresharedKey = "+psk)}
        if let keep=params["keepalive"]{lines.append("PersistentKeepalive = "+keep)}
        let rawConfig=lines.joined(separator:"\n")+"\n"
        guard (try? WireGuardProfile(link:rawConfig)) != nil else{return nil}
        let name=([c.fragment]+["remarks","remark","ps","name","title"].map{params[$0]}).compactMap{
            safeTitle($0,secrets:[key,params["presharedkey"] ?? ""])
        }.first { value in
            value.caseInsensitiveCompare("Subscription profile") != .orderedSame && value.range(of:#"(?i)^WireGuard\s+\d+$"#,options:.regularExpression)==nil
        }
        return Row(link:rawConfig,title:name)
    }

    /// MMD's ordinary feed can contain incomplete WireGuard carrier URLs
    /// alongside complete WG/AWG files. Only treat one as a duplicate when
    /// both key identities and the exact endpoint match a verified native file.
    private static func coveredWireGuardShare(_ raw:String,by rows:[Row])->Bool {
        guard let c=URLComponents(string:raw),c.scheme?.lowercased()=="wireguard",
              c.password==nil,c.path.isEmpty || c.path=="/",
              let privateKey=c.user,let host=c.host,let port=c.port,let items=c.queryItems else{return false}
        var fields=[String:String]()
        for item in items {
            let name=item.name.lowercased()
            guard fields[name]==nil,let value=item.value else{return false}
            fields[name]=value
        }
        func canonical(_ value:String?)->String? {
            guard var value else{return nil}
            if value.count==43 {value+="="}
            guard let data=Data(base64Encoded:value),data.count==32 else{return nil}
            return data.base64EncodedString()
        }
        guard let secret=canonical(privateKey),let publicKey=canonical(fields["publickey"]) else{return false}
        return rows.contains{ row in
            guard let profile=try? ClientProfile(link:row.link) else{return false}
            let wg:WireGuardProfile
            switch profile {case .wireguard(let p),.amnezia(let p):wg=p;default:return false}
            guard wg.address.caseInsensitiveCompare(host.trimmingCharacters(in:CharacterSet(charactersIn:"[]"))) == .orderedSame,
                  wg.port==port,wg.settings["secretKey"] as? String==secret,
                  let peers=wg.settings["peers"] as? [[String:Any]],peers.count==1 else{return false}
            return peers[0]["publicKey"] as? String==publicKey
        }
    }

    static func config(_ raw:String,title:String?)->Row? {
        guard raw.utf8.count<=131072,let p=try? ClientProfile(link:raw),
              p.kind == .wireguard || p.kind == .amnezia else{return nil}
        // Never allow the display title to contain key material, even if a panel
        // puts that material into a seemingly ordinary label.
        let secrets=regex(#"(?im)^\s*(?:PrivateKey|PresharedKey|HeaderProtectionKey)\s*=\s*([^\s#;]+)"#,raw,limit:8).map{$0[1]}
        return Row(link:raw,title:safeTitle(title,secrets:secrets))
    }

    static func openVPN(_ input:String,title:String?,fallbackCredentials:FeedCredentials?=nil)->Row? {
        guard input.utf8.count<=262144 else{return nil}
        var lines=[String](),credentials:FeedCredentials?,inside=false,sawBlock=false,auth=[String](),hasDirective=false,inlineReference=false
        var certificateBlock:String?
        let normalized=input.replacingOccurrences(of:"\r\n",with:"\n")
        guard !normalized.contains("\r") else{return nil}
        for line in normalized.components(separatedBy:.newlines) {
            let text=line.trimmingCharacters(in:.whitespaces)
            if let block=certificateBlock {
                lines.append(line)
                if text=="</"+block+">"{certificateBlock=nil}
                continue
            }
            if text=="<auth-user-pass>" {
                guard !inside,!sawBlock else{return nil};inside=true;sawBlock=true;continue
            }
            if text=="</auth-user-pass>" {
                guard inside,auth.count==2,let login=FeedCredentials(user:auth[0],password:auth[1]) else{return nil}
                credentials=login;inside=false;continue
            }
            if inside {
                guard auth.count<2 else{return nil}
                auth.append(line);continue
            }
            if let tag=regex(#"^<([a-z0-9-]+)>$"#,text).first?[1] {
                certificateBlock=tag;lines.append(line);continue
            }
            if text=="auth-user-pass" || text=="auth-user-pass [inline]" {
                guard !hasDirective else{return nil}
                hasDirective=true;inlineReference=text.hasSuffix("[inline]")
                lines.append("auth-user-pass");continue
            }
            if ["block-outside-dns","setenv opt block-outside-dns","allow-compression no"].contains(text){continue}
            if text.range(of:#"^setenv FRIENDLY_NAME "(?:[^"\\]|\\["\\])*"$"#,options:.regularExpression) != nil {continue}
            lines.append(line)
        }
        guard !inside,certificateBlock==nil,!inlineReference || sawBlock else{return nil}
        if sawBlock && !hasDirective {lines.append("auth-user-pass")}
        let raw=lines.joined(separator:"\n")
        guard let p=try? OpenVPNProfile(text:raw) else{return nil}
        let login=p.requiresCredentials ? (credentials ?? fallbackCredentials):nil
        return Row(link:raw,title:safeTitle(title,secrets:[login?.password ?? ""]),credentials:login)
    }

    static func jsonProfile(_ obj:[String:Any])->Row? {
        guard let data=try? JSONSerialization.data(withJSONObject:obj,options:[.sortedKeys]),data.count<=96_000 else{return nil}
        // The native Xray validator remains responsible for checking every
        // transport field and denying arbitrary routing/helpers/insecure TLS.
        guard let raw=String(data:data,encoding:.utf8) else{return nil}
        let link=MacDNSCarrierProfile.handles(raw) ? raw:"ava-outbound:"+raw
        guard (try? ClientProfile(link:link)) != nil else{return nil}
        return Row(link:link,title:nil)
    }

    static func carrierLabel(_ raw:String)->String? {
        guard raw.utf8.count<=8192,let url=URLComponents(string:raw),url.scheme?.lowercased()=="trojan",
              url.query==nil,url.path.isEmpty,let fragment=url.fragment else{return nil}
        return regex(carrierPattern,fragment).first?[1].lowercased()
    }
    private static func card(_ raw:String)->Card? {
        guard let kind=carrierLabel(raw),
              let url=URLComponents(string:raw),url.password==nil,
              let host=url.host,let port=url.port,(1...65535).contains(port),
              let secret=safeText(url.user,max:1024),let fragment=safeText(url.fragment,max:4096),
              let match=regex(carrierPattern,fragment).first,
              let range=fragment.range(of:match[0]) else{return nil}
        guard let protoStart=fragment.range(of:match[1],range:range)?.lowerBound else{return nil}
        let tail=String(fragment[protoStart...])
        let marker=" pass="+secret
        let passRange=tail.range(of:marker)
        let hasPass:Bool
        if let r=passRange {
            hasPass=r.upperBound==tail.endIndex || !tail[r.upperBound].isLetter && !tail[r.upperBound].isNumber
        } else{hasPass=false}
        let user:String
        if hasPass,let r=passRange,let start=tail.range(of:"user="),start.upperBound<=r.lowerBound {
            user=String(tail[start.upperBound..<r.lowerBound]).trimmingCharacters(in:.whitespaces)
        } else {
            let rawUser=match[2]
            guard rawUser.hasPrefix(secret) else{return nil}
            let rest=rawUser.dropFirst(secret.count)
            guard rest.isEmpty || (rest.first.map{!$0.isLetter && !$0.isNumber} ?? false) else{return nil}
            user=secret
        }
        guard let checked=safeText(user,max:256),!checked.contains(where:\.isWhitespace) else{return nil}
        let special=tail.range(of:#"(?:^|\s)psk="#,options:.regularExpression) != nil
        var value=Card(kind:kind,host:host,port:port,user:checked,password:hasPass ? secret:nil,specialAuth:special)
        #if AVA_STAGE
        if ["l2tp","l2tp/ipsec"].contains(kind),hasPass,
           regex(carrierPattern,fragment,limit:2).count==1,
           let prefix=regex(#"(?i)^L2TP(?:/IPsec)?\s+user="#,tail).first?.first {
            let start=prefix+checked+" pass="+secret+" psk="
            if tail.hasPrefix(start) {
                let key=String(tail.dropFirst(start.count))
                if key.range(of:#"^[A-Za-z0-9_+.~!@%*()=:]{1,1024}$"#,options:.regularExpression) != nil {value.l2tpPSK=key}
                else if let generated=regex(#"^([A-Za-z0-9]{16})(?:-[0-9]+(?:\.[0-9]+)?[ ]*[KMGTPE]?B📊)?(?:-[0-9]+[DHM](?:,[0-9]+[HM])?⏳)?$"#,key).first?[1] {value.l2tpPSK=generated}
            }
        }
        #endif
        return value
    }

    private static func endpoint(host:String,port:Int)->String? {
        guard host.utf8.count<=253,host.range(of:#"^[A-Za-z0-9_.:\[\]-]+$"#,options:.regularExpression) != nil,
              (1...65535).contains(port) else{return nil}
        // Rebecca may publish the complete host:port authority in 'server'
        // as well as a separate port. Accept only if both agree exactly.
        let literalHost=host.contains(":") && host.filter({$0==":"}).count>1 && !host.hasPrefix("[") ? "[\(host)]":host
        guard var c=URLComponents(string:"https://"+literalHost),c.host?.isEmpty==false,
              c.user==nil,c.password==nil,c.path.isEmpty,c.query==nil,c.fragment==nil,
              c.port.map({$0==port}) ?? true else{return nil}
        c.port=port
        return c.url?.absoluteString
    }
    private static func remote(kind:String,host:String,port:Int,username:String,password:String?,title:String?)->Row? {
        let login=password.flatMap{FeedCredentials(user:username,password:$0)}
        let name=safeTitle(title,secrets:[password ?? ""])
        switch kind {
        case "openconnect","sstp":
            guard let address=endpoint(host:host,port:port),let link=try? OpenConnectProfile.profileLink(address:address,username:username,isSSTP:kind=="sstp") else{return nil}
            return Row(link:link,title:name,credentials:login)
        case "ikev2":
            guard port==500 else{return nil}
            let h=host.contains(":") && !host.hasPrefix("[") ? "[\(host)]":host
            guard let link=try? IKEv2Profile.profileLink(address:h,username:username,identity:host.trimmingCharacters(in:CharacterSet(charactersIn:"[]"))) else{return nil}
            return Row(link:link,title:name,credentials:login)
        case "ssh":
            // Password mode must be an explicitly untrusted profile until its
            // host key has been independently verified by the user.
            guard let login,let link=try? SSHProfile.passwordLink(host:host,port:port,username:username,label:name ?? "SSH",fingerprint:nil) else{return nil}
            return Row(link:link,title:name,credentials:login)
        default:return nil
        }
    }
    #if AVA_STAGE
    private static func experimentalL2tp(_ profile:L2tpProfile)->Row? {
        guard let link=profile.storageLinkForEncryptedProfile() else{return nil}
        return Row(link:link,title:"L2TP/IPsec · Experimental")
    }
    private static func verifiedMmdL2tp(_ card:Card,all:[Card],base:URL)->Row? {
        guard base.scheme?.lowercased()=="https",["l2tp","l2tp/ipsec"].contains(card.kind),card.port==1701,
              let pass=card.password,let key=card.l2tpPSK else{return nil}
        let related=all.filter{["l2tp","l2tp/ipsec"].contains($0.kind) && $0.host.caseInsensitiveCompare(card.host) == .orderedSame && $0.port==card.port && $0.user==card.user}
        guard !related.isEmpty,related.allSatisfy({$0.password==pass && $0.l2tpPSK==key}),
              let profile=L2tpProfile.validated(host:card.host,user:card.user,password:pass,psk:key) else{return nil}
        return experimentalL2tp(profile)
    }
    #endif

    private static func local(_ card:Card)->Row? {
        guard !card.specialAuth else{return nil}
        return remote(kind:card.kind,host:card.host,port:card.port,username:card.user,password:card.password,title:nil)
    }
    private static func legacySSH(_ input:String)->Card? {
        guard input.utf8.count<=8192,input.hasPrefix("ssh://") else{return nil}
        var encoded=String(input.dropFirst(6).split(separator:"#",maxSplits:1).first ?? "")
            .replacingOccurrences(of:"-",with:"+").replacingOccurrences(of:"_",with:"/")
        encoded+=String(repeating:"=",count:(4-encoded.count%4)%4)
        guard let bytes=Data(base64Encoded:encoded),let plain=String(data:bytes,encoding:.utf8),
              let at=plain.lastIndex(of:"@"),let colon=plain[..<at].firstIndex(of:":"),
              let user=safeText(String(plain[..<colon]),max:256),
              let pass=safeText(String(plain[plain.index(after:colon)..<at]),max:1024),
              let addr=URLComponents(string:"https://"+plain[plain.index(after:at)...]),let host=addr.host,
              let port=addr.port,(1...65535).contains(port),addr.path.isEmpty,
              addr.user==nil,addr.password==nil,addr.query==nil,addr.fragment==nil else{return nil}
        return Card(kind:"ssh",host:host,port:port,user:user,password:pass,specialAuth:false)
    }

    private static func isLoopbackHysteria(_ raw:String)->Bool {
        guard let u=URLComponents(string:raw),["hy2","hysteria2"].contains(u.scheme?.lowercased() ?? ""),let host=u.host?.trimmingCharacters(in:CharacterSet(charactersIn:"[]")).lowercased() else{return false}
        return host.hasPrefix("127.") || ["localhost","::1","0.0.0.0","::"].contains(host)
    }
    private static func sshShare(_ raw:String)->Row? {
        if let u=URLComponents(string:raw),u.scheme?.lowercased()=="ssh",u.query==nil,(u.path.isEmpty || u.path=="/"),
           let host=u.host,let port=u.port,(1...65535).contains(port),let user=u.user,let pass=u.password,
           !user.isEmpty,!user.contains(where:{$0.isWhitespace}),FeedCredentials(user:user,password:pass) != nil,
           !host.hasPrefix("127."),!["localhost","::1","[::1]","0.0.0.0"].contains(host.lowercased()) {
            return remote(kind:"ssh",host:host,port:port,username:user,password:pass,title:safeTitle(u.fragment,secrets:[user,pass]))
        }
        if let card=legacySSH(raw){return remote(kind:"ssh",host:card.host,port:card.port,username:card.user,password:card.password,title:"SSH")}
        return nil
    }
    private static func softEtherShare(_ raw:String)->Row? {
        guard raw.utf8.count<=8192,let u=URLComponents(string:raw),u.scheme?.lowercased()=="softether",
              let host=u.host,ProxyProfile.host(host),host.contains("."),host.range(of:#"^[0-9.]+$"#,options:.regularExpression)==nil,
              !host.lowercased().hasSuffix(".localhost"),let port=u.port,(1...65535).contains(port),
              let rawUser=u.percentEncodedUser,let rawPass=u.percentEncodedPassword,
              let user=rawUser.replacingOccurrences(of:"+",with:" ").removingPercentEncoding,
              let pass=rawPass.replacingOccurrences(of:"+",with:" ").removingPercentEncoding,
              user.range(of:#"^[A-Za-z0-9_.-]{1,128}$"#,options:.regularExpression) != nil,
              u.path.hasPrefix("/"),u.path.dropFirst().range(of:#"^[A-Za-z0-9_-]{1,128}$"#,options:.regularExpression) != nil else{return nil}
        let username=user+"@"+u.path.dropFirst()
        guard username.utf8.count<=128,let login=FeedCredentials(user:username,password:pass)else{return nil}
        var params=[String:String]()
        for item in u.queryItems ?? [] {guard ["sstp","sni","openvpn","l2tp"].contains(item.name),params[item.name]==nil,let v=item.value else{return nil};params[item.name]=v}
        guard params["sstp"]=="1",params["sni"].map({$0.caseInsensitiveCompare(host) == .orderedSame}) ?? true,
              ["openvpn","l2tp"].allSatisfy({params[$0]==nil || ["0","1"].contains(params[$0]!)}),
              let address=endpoint(host:host,port:port),let link=try? OpenConnectProfile.profileLink(address:address,username:username,isSSTP:true,isSoftEther:true) else{return nil}
        return Row(link:link,title:safeTitle(u.fragment,secrets:[user,pass]) ?? "SoftEther",credentials:login)
    }
    private static func xrayWireGuard(_ raw:String)->Row? {
        guard let native=wireguardLink(raw),let parsed=try? WireGuardProfile(link:native.link) else{return nil}
        var object=parsed.outbound
        object["tag"]="proxy"
        if let name=native.title{object["remarks"]=name}
        guard let data=try? JSONSerialization.data(withJSONObject:object,options:.sortedKeys),let text=String(data:data,encoding:.utf8) else{return nil}
        let link="ava-outbound:"+text
        guard (try? ClientProfile(link:link)) != nil else{return nil}
        return Row(link:link,title:native.title)
    }
    static func quotaBanner(_ title:String?)->String? {
        guard let title=safeTitle(title) else{return nil}
        let normalized=title.replacingOccurrences(of:"ي",with:"ی").replacingOccurrences(of:"ك",with:"ک")
        guard normalized.range(of:#"(?:^|\s)مانده[ٔ‌ی]?[\s‌]+حجم[\s‌]+و[\s‌]+تاریخ(?:$|[\s:：|·])"#,options:.regularExpression) != nil,
              normalized.range(of:#"(?i)∞|\b(?:day|days|gb|tb|mb)\b|نامحدود|منقضی"#,options:.regularExpression) != nil else{return nil}
        return normalized
    }
    static func quotaBannerLink(_ raw:String)->String? {
        guard let u=URLComponents(string:raw)else{return nil}
        return quotaBanner(u.fragment) ?? (u.queryItems ?? []).compactMap{item in
            ["remarks","remark","ps","name","title","tag","config-name"].contains(item.name.lowercased()) ? quotaBanner(item.value):nil
        }.first
    }
    static func share(_ raw:String)->Row? {
        if raw.lowercased().hasPrefix("l2tp-ipsec:") || raw.hasPrefix(MacFullXrayProfile.prefix){return nil} // Internal Keychain representation, not a public share URI.
        if quotaBannerLink(raw) != nil {return nil}
        if raw.lowercased().hasPrefix("wireguard://"){return wireguardLink(raw)}
        if raw.lowercased().hasPrefix("ssh://"),let row=sshShare(raw){return row}
        if raw.lowercased().hasPrefix("softether://"){return softEtherShare(raw)}
        // A provider-side loopback Hy2 address cannot be a usable remote
        // endpoint. Its presence is recorded as metadata by Rebecca import.
        if isLoopbackHysteria(raw){return nil}
        // Descriptive Trojan carriers are never runnable Xray connections.
        if carrierLabel(raw) != nil {return card(raw).flatMap(local)}
        guard (try? ClientProfile(link:raw)) != nil else{return nil}
        return Row(link:raw)
    }

    private static func records(_ parent:[String:Any],_ field:String)throws->[[String:Any]] {
        guard let rows=parent[field] as? [Any] else{return []}
        guard rows.count<=128 else{throw ProfileError("feed-count")}
        return rows.compactMap{$0 as? [String:Any]}
    }
    private static func multiline(_ object:[String:Any],_ key:String)->String? {
        guard let value=object[key] as? String,!value.isEmpty,value.utf8.count<=131072,!value.contains("\0") else{return nil}
        return value
    }
    private static func directInfoURL(_ base:URL)->URL? {
        guard var c=URLComponents(url:base,resolvingAgainstBaseURL:false),["https","http"].contains(c.scheme?.lowercased() ?? ""),c.query==nil,
              c.percentEncodedPath.range(of:#"^/sub/[A-Za-z0-9_-]{16,128}/?$"#,options:.regularExpression) != nil else{return nil}
        c.percentEncodedPath="/"+c.percentEncodedPath.trimmingCharacters(in:CharacterSet(charactersIn:"/"))+"/info"
        return c.url
    }
    static func rebeccaInfoURL(_ base:URL)->URL? {
        guard base.scheme?.lowercased()=="https" else{return nil}
        return directInfoURL(base)
    }
    static func rebeccaDownloadURL(_ base:URL,_ value:String,folder:String,suffix:String)->URL? {
        guard let target=URL(string:value,relativeTo:base)?.absoluteURL,FeedSupport.sameOrigin(base,target),
              let b=URLComponents(url:base,resolvingAgainstBaseURL:false),let c=URLComponents(url:target,resolvingAgainstBaseURL:false),
              c.scheme?.lowercased()=="https",c.query==nil else{return nil}
        let prefix="/"+b.percentEncodedPath.trimmingCharacters(in:CharacterSet(charactersIn:"/"))+"/"+folder+"/"
        guard c.percentEncodedPath.hasPrefix(prefix),c.percentEncodedPath.hasSuffix(suffix) else{return nil}
        let tag=c.percentEncodedPath.dropFirst(prefix.count).dropLast(suffix.count)
        guard tag.range(of:#"^[A-Za-z0-9._-]{1,160}$"#,options:.regularExpression) != nil else{return nil}
        return target
    }

    private struct PinnedHysteria:Hashable {
        let host:String,port:Int,auth:String,sni:String,pin:String,obfs:String
        var alpn:[String]?=nil
        var fingerprint:String?=nil
        func matchesExport(_ export:Self)->Bool {
            host==export.host && port==export.port && auth==export.auth && sni==export.sni &&
            pin==export.pin && obfs==export.obfs && (alpn==nil || alpn==export.alpn) &&
            (fingerprint==nil || fingerprint==export.fingerprint)
        }
    }
    private static func digest(_ value:String?)->String? {
        guard let value else{return nil}
        let clean=value.replacingOccurrences(of:":",with:"").lowercased()
        return clean.range(of:#"^[a-f0-9]{64}$"#,options:.regularExpression) != nil ? clean:nil
    }
    private static func pinnedLink(_ raw:String)->PinnedHysteria? {
        guard raw.utf8.count<=8192,let c=URLComponents(string:raw),
              ["hy2","hysteria2"].contains(c.scheme?.lowercased() ?? ""),
              c.path.isEmpty || c.path=="/",
              let host=c.host?.lowercased(),let items=c.queryItems else{return nil}
        let port=c.port ?? 443
        guard (1...65535).contains(port) else{return nil}
        let allowed=Set(["security","sni","obfs","obfs-password","pinsha256","alpn","fp","name","remarks","remark","title","ps","insecure","allowinsecure"])
        var q=[String:String]()
        for item in items {
            let k=item.name.lowercased()
            guard allowed.contains(k),q[k]==nil,let v=item.value,v.range(of:#"[\p{Cc}\p{Cf}]"#,options:.regularExpression)==nil else{return nil}
            q[k]=v
        }
        guard q["security"]==nil || q["security"]=="tls",let pin=digest(q["pinsha256"]) else{return nil}
        // Match explicitly requested ALPN and fingerprint exactly against
        // the secure JSON export rather than silently dropping either option.
        let alpn=q["alpn"]?.components(separatedBy:",")
        guard alpn.map({$0==["h3"]}) ?? true,
              q["fp"].map({["chrome","firefox","safari","ios","android","edge","360","qq","random","randomized"].contains($0)}) ?? true else{return nil}
        let obfs:String
        if let mode=q["obfs"],mode != "" && mode != "none" {
            guard mode=="salamander",let password=q["obfs-password"],password.count>=4 else{return nil}
            obfs=password
        } else {guard q["obfs-password"]?.isEmpty ?? true else{return nil};obfs=""}
        let auth=[c.user,c.password].compactMap{$0}.joined(separator:":")
        return PinnedHysteria(host:host,port:port,auth:auth,sni:q["sni"]?.lowercased() ?? host,pin:pin,obfs:obfs,alpn:alpn,fingerprint:q["fp"])
    }
    private static func pinnedExport(_ obj:[String:Any])->PinnedHysteria? {
        guard let outbounds=obj["outbounds"] as? [[String:Any]],outbounds.count==1,let out=outbounds.first,
              out["protocol"] as? String=="hysteria",let settings=out["settings"] as? [String:Any],
              settings["version"] as? Int==2,let host=(settings["address"] as? String)?.lowercased(),let port=settings["port"] as? Int,
              let stream=out["streamSettings"] as? [String:Any],stream["network"] as? String=="hysteria",stream["security"] as? String=="tls",
              let hy=stream["hysteriaSettings"] as? [String:Any],hy["version"] as? Int==2,
              let tls=stream["tlsSettings"] as? [String:Any],(tls["allowInsecure"] as? Bool ?? false)==false,
              let pin=digest(tls["pinnedPeerCertSha256"] as? String) else{return nil}
        var obfs=""
        if let mask=stream["finalmask"] as? [String:Any] {
            guard Set(mask.keys).isSubset(of:["udp"]),let udp=mask["udp"] as? [[String:Any]],udp.count<=1 else{return nil}
            if let first=udp.first {
                guard first["type"] as? String=="salamander",let fields=first["settings"] as? [String:Any],let password=fields["password"] as? String else{return nil}
                obfs=password
            }
        }
        return PinnedHysteria(host:host,port:port,auth:hy["auth"] as? String ?? "",sni:(tls["serverName"] as? String)?.lowercased() ?? host,pin:pin,obfs:obfs,
                               alpn:tls["alpn"] as? [String],fingerprint:tls["fingerprint"] as? String)
    }

    static func rebecca(base:URL,body:Data,l2tpEnabled:Bool=L2tpProfile.isAvailable,loader:Loader) async throws->FeedContents? {
        guard let infoURL=directInfoURL(base),let bytes=try await loader(infoURL,"application/json",FeedSupport.maxBytes),
              let object=(try? JSONSerialization.jsonObject(with:bytes)) as? [String:Any] else{return nil}
        guard base.scheme?.lowercased()=="https",
              let ov=object["openvpn"] as? [String:Any],ov["profiles"] is [Any],
              let wg=object["wireguard"] as? [String:Any],wg["profiles"] is [Any],
              object["user"] is [String:Any],object["ikev2"] is [Any],object["l2tp"] is [Any],object["anyconnect"] is [Any]
        else {return try await multiPanel(base:base,body:body,info:object,loader:loader)}
        var fetched=[URL:Data](),attempted=Set<URL>()
        let stop=Date().addingTimeInterval(12)
        func download(_ rec:[String:Any],_ folder:String,_ suffix:String) async throws->String? {
            guard let value=safeText(rec["download_url"] as? String,max:8192) else{return nil}
            guard let url=rebeccaDownloadURL(base,value,folder:folder,suffix:suffix) else{return nil}
            if let previous=fetched[url]{return String(data:previous,encoding:.utf8)}
            guard attempted.count<12,attempted.insert(url).inserted,Date()<stop else{throw ProfileError("feed-download")}
            guard let data=try await loader(url,"application/octet-stream, text/plain",131072),
                  let text=String(data:data,encoding:.utf8) else{throw ProfileError("feed-download")}
            fetched[url]=data;return text
        }
        var rows=[Row](),ignored=0
        var infoBanners=[String]()
        if let ordinary=try? FeedSupport.decode(body) {infoBanners=ordinary.infoBanners;
            rows=ordinary.links.map{Row(link:$0,title:ordinary.details[$0]?.title,credentials:ordinary.details[$0]?.credentials)}
            ignored+=ordinary.ignored
        }
        let pinnedLines=(try? FeedSupport.lines(body)) ?? []
        for raw in pinnedLines where raw.lowercased().hasPrefix("wireguard://") {
            if let row=xrayWireGuard(raw){rows.append(row)}
        }
        var unavailable=pinnedLines.filter(isLoopbackHysteria).map{_ in "Hysteria2 · Unavailable endpoint"}
        let pinned=pinnedLines.filter{!isLoopbackHysteria($0)}.filter{line in
            // An already imported native pinned URI doesn't also need a
            // second projected Xray profile from Rebecca's JSON export.
            (try? ClientProfile(link:line))?.kind != .sing
        }.compactMap(pinnedLink)
        // Verified Rebecca /info with native file records establishes the
        // exact legacy Stunnel SOCKS bridge contract; standalone remains strict.
        for raw in pinnedLines where raw.lowercased().hasPrefix("stunnel+tls://") && (try? ClientProfile(link:raw)) == nil {
            guard var u=URLComponents(string:raw),let items=u.queryItems,
                  !items.contains(where:{$0.name=="inner"}),items.contains(where:{$0.name=="target" && $0.value?.hasPrefix("127.0.0.1:")==true}) else{continue}
            u.queryItems=items+[URLQueryItem(name:"inner",value:"socks5")]
            if let link=u.string,let row=share(link){rows.append(row);ignored=max(0,ignored-1)}
        }
        var pinnedNames=[PinnedHysteria:String]()
        for line in pinnedLines {
            if let identity=pinnedLink(line),let fragment=URLComponents(string:line)?.fragment,
               let name=safeTitle(fragment,secrets:[identity.auth,identity.obfs,identity.pin]),pinnedNames[identity]==nil {pinnedNames[identity]=name}
        }
        if !pinned.isEmpty,Date()<stop,var export=URLComponents(url:infoURL,resolvingAgainstBaseURL:false) {
            export.percentEncodedPath=String(export.percentEncodedPath.dropLast("/info".count))+"/v2ray-json"
            if let url=export.url,let data=try await loader(url,"application/json",FeedSupport.maxBytes),
               let objects=(try? JSONSerialization.jsonObject(with:data)) as? [[String:Any]],objects.count<=FeedSupport.maxProfiles {
                var matches=[PinnedHysteria:Row](),seen=Set<PinnedHysteria>()
                for obj in objects {
                    guard let exported=pinnedExport(obj) else{continue}
                    for identity in Set(pinned.filter({$0.matchesExport(exported)})) {
                        if !seen.insert(identity).inserted {matches.removeValue(forKey:identity);continue}
                        if let row=jsonProfile(obj){matches[identity]=row}
                    }
                }
                for identity in Set(pinned) {
                    if var row=matches[identity]{row.title=pinnedNames[identity];rows.append(row);ignored=max(0,ignored-1)}
                }
            }
        }
        for rec in try records(wg,"profiles") {
            if let link=safeText(rec["link"] as? String,max:8192),var row=wireguardLink(link) {
                if let safe=config(row.link,title:title(rec))?.title {row.title=safe}
                rows.append(row);continue
            }
            var value=multiline(rec,"body")
            if value==nil {value=try await download(rec,"wg",".conf")}
            if let value,let row=config(value,title:title(rec)),(try? ClientProfile(link:row.link))?.kind == .wireguard {rows.append(row)}
            else{ignored+=1}
        }
        if let awg=object["amneziawg"] as? [String:Any] {
            for rec in try records(awg,"profiles") {
                var value=multiline(rec,"body")
                if value==nil {value=try await download(rec,"awg",".conf")}
                if let value,let row=config(value,title:title(rec)),(try? ClientProfile(link:row.link))?.kind == .amnezia {rows.append(row)}
                else{ignored+=1}
            }
        }
        for (field,kind) in [("ikev2","ikev2"),("anyconnect","openconnect"),("sstp","sstp")] {
            for rec in try records(object,field) {
                if let host=safeText(rec["server"] as? String,max:253),
                   let port=rec["port"] as? Int,rec["protocol"] as? String==field,rec["auth_mode"] as? String=="password",
                   let user=safeText(rec["username"] as? String,max:256),let pass=safeText(rec["password"] as? String,max:1024),
                   FeedCredentials(user:user,password:pass) != nil,
                   let row=remote(kind:kind,host:host,port:port,username:user,password:pass,title:title(rec,secrets:[pass]))
                {rows.append(row)}else{ignored+=1}
            }
        }
        // The experimental L2TP engine is available only in the isolated
        // staging build. Every row must pass explicit IPsec port/PSK checks.
        #if AVA_STAGE
        for rec in try records(object,"l2tp") {
            if l2tpEnabled,let profile=L2tpProfile.validatedRebecca(rec),let row=experimentalL2tp(profile){rows.append(row)}
            else{ignored+=1}
        }
        #else
        ignored += try records(object,"l2tp").count
        #endif
        for (field,name) in [("pptp","PPTP"),("gre","GRE"),("mtproto","MTProto · Telegram only"),("smartdns","SmartDNS · DNS only")] {
            let count=try records(object,field).count
            unavailable += Array(repeating:name,count:count)
            ignored += count
        }
        for rec in try records(ov,"profiles") {
            var value=multiline(rec,"body")
            if value==nil {value=try await download(rec,"ov",".ovpn")}
            if let value,let row=openVPN(value,title:title(rec)) {rows.append(row)}
            else{ignored+=1}
        }
        var result=try contents(rows,ignored:ignored)
        result.unavailable=unavailable;result.infoBanners=infoBanners
        return result
    }

    /// Android's second VPN-files panel was originally tied to one IP/port.
    /// Recognize the provider data and verified native file paths instead of
    /// maintaining a server-specific allowlist. No credentials leave its origin.
    private static func multiPanel(base:URL,body:Data,info:[String:Any],loader:Loader) async throws->FeedContents? {
        let kinds=[("anyconnect","openconnect"),("sstp","sstp"),("ikev2","ikev2")]
        guard kinds.filter({info[$0.0] is [Any]}).count>=2,
              let html=try await loader(base,"text/html",FeedSupport.maxBytes),
              let page=String(data:html,encoding:.utf8),
              var pageURL=URLComponents(url:base,resolvingAgainstBaseURL:false) else{return nil}
        let prefix="/"+pageURL.percentEncodedPath.trimmingCharacters(in:CharacterSet(charactersIn:"/"))+"/"
        pageURL.percentEncodedPath=prefix
        guard let trailing=pageURL.url else{return nil}
        var seen=Set<URL>(),files=[(String,URL,String)]()
        for match in regex(#"(?is)\bhref\s*=\s*['"]([^'"<>]{1,2048})['"]"#,page,limit:4096) {
            let href=match[1].replacingOccurrences(of:"&amp;",with:"&")
            guard let url=URL(string:href,relativeTo:trailing)?.absoluteURL,FeedSupport.sameOrigin(base,url),
                  let components=URLComponents(url:url,resolvingAgainstBaseURL:false),components.query==nil,
                  components.percentEncodedPath.hasPrefix(prefix) else{continue}
            let tail=String(components.percentEncodedPath.dropFirst(prefix.count))
            guard let split=regex(#"^(ov|wg|awg)/([A-Za-z0-9._%+-]{1,180}\.(?:ovpn|conf))$"#,tail).first,
                  let decoded=split[2].removingPercentEncoding,
                  !decoded.contains(".."),decoded.range(of:#"^[A-Za-z0-9._+% -]{1,200}$"#,options:.regularExpression) != nil,
                  (split[1]=="ov" ? decoded.hasSuffix(".ovpn"):decoded.hasSuffix(".conf")) else{continue}
            if seen.insert(url).inserted {files.append((split[1],url,String(decoded.prefix(upTo:decoded.lastIndex(of:".")!))))}
            guard files.count<=24 else{throw ProfileError("feed-count")}
        }
        // Positive identification requires same-token native file links; an
        // unrelated JSON object alone cannot make us import password carriers.
        guard !files.isEmpty else{return nil}
        var rows=[Row](),ignored=0
        if let ordinary=try? FeedSupport.decode(body) {
            rows=ordinary.links.map{Row(link:$0,title:ordinary.details[$0]?.title,credentials:ordinary.details[$0]?.credentials)}
            ignored+=ordinary.ignored
        }
        for (field,kind) in kinds {
            for rec in try records(info,field) {
                guard let host=safeText(rec["server"] as? String ?? rec["address"] as? String,max:253),
                      let port=(rec["port"] as? Int) ?? (rec["port"] as? String).flatMap(Int.init),
                      rec["auth_mode"]==nil || rec["auth_mode"] as? String=="password",
                      let user=safeText(rec["username"] as? String,max:256),let pass=safeText(rec["password"] as? String,max:1024),
                      FeedCredentials(user:user,password:pass) != nil,
                      let row=remote(kind:kind,host:host,port:port,username:user,password:pass,title:title(rec,secrets:[pass]))
                else{ignored+=1;continue}
                rows.append(row)
            }
        }
        let deadline=Date().addingTimeInterval(30)
        for (kind,url,label) in files {
            guard Date()<deadline,let data=try await loader(url,"application/octet-stream, text/plain",262144),
                  let text=String(data:data,encoding:.utf8) else{throw ProfileError("feed-download")}
            if kind=="ov",let row=openVPN(text,title:label){rows.append(row)}
            else if kind != "ov",let row=config(text,title:label),let parsed=try? ClientProfile(link:row.link),
                    (kind=="awg" ? parsed.kind == .amnezia:parsed.kind == .wireguard){rows.append(row)}
            else{ignored+=1}
        }
        return try contents(rows,ignored:ignored)
    }

    /// WG-Mate's independent OpenVPN export is fetched only after checking the
    /// identifying HTML title on the same subscription origin.
    static func wgMate(base:URL,body:Data,loader:Loader) async throws->FeedContents? {
        guard let c=URLComponents(url:base,resolvingAgainstBaseURL:false),
              c.percentEncodedPath.range(of:#"^/sub/[A-Za-z0-9_-]{16,128}$"#,options:.regularExpression) != nil,
              let lines=try? FeedSupport.lines(body),lines.contains(where:{$0.lowercased().hasPrefix("wireguard://")}),
              let html=try await loader(base,"text/html",FeedSupport.maxBytes),let page=String(data:html,encoding:.utf8),
              (page.range(of:#"(?is)<title[^>]*>\s*WG-Mate\s*\|"#,options:.regularExpression) != nil ||
               (page.range(of:#"["']wg-mate-sub-locale["']"#,options:.regularExpression) != nil &&
                page.range(of:#"["']wg-mate-locale["']"#,options:.regularExpression) != nil)) else{return nil}
        guard let token=base.pathComponents.last else{return nil}
        let ordinary=try FeedSupport.decode(body)
        var rows=ordinary.links.map{Row(link:$0,title:ordinary.details[$0]?.title,credentials:ordinary.details[$0]?.credentials)}
        var seen=Set<Data>(),ignored=ordinary.ignored
        let deadline=Date().addingTimeInterval(16)
        for index in 0..<8 {
            guard Date()<deadline,var url=URLComponents(url:base,resolvingAgainstBaseURL:false) else{break}
            url.percentEncodedPath="/api/sub/"+token+"/openvpn.ovpn"
            url.queryItems=index==0 ? nil:[URLQueryItem(name:"n",value:String(index))]
            guard let target=url.url,FeedSupport.sameOrigin(base,target),
                  let data=try await loader(target,"application/octet-stream, text/plain",262144),
                  seen.insert(data).inserted,var raw=String(data:data,encoding:.utf8) else{break}
            // A missing server role is strengthened, never weakened, as on
            // Android's WG-Mate path. The strict profile validator still
            // requires trusted CA or peer fingerprint.
            if raw.range(of:#"(?im)^\s*remote-cert-tls\b"#,options:.regularExpression)==nil {raw+="\nremote-cert-tls server\n"}
            if let row=openVPN(raw,title:nil){rows.append(row)}else{ignored+=1}
        }
        return try contents(rows,ignored:ignored)
    }

    private static func attributes(_ tag:String)->[String:String] {
        var attrs=[String:String]()
        for match in regex(#"([A-Za-z][A-Za-z0-9:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')"#,tag,limit:64) {
            let key=match[1].lowercased()
            if attrs[key] != nil {return [:]}
            attrs[key]=(match[2].isEmpty ? match[3]:match[2])
                .replacingOccurrences(of:"&amp;",with:"&").replacingOccurrences(of:"&#43;",with:"+")
        }
        return attrs
    }
    static func mmdDownloads(_ base:URL,_ page:Data)throws->[URL]? {
        guard let text=String(data:page,encoding:.utf8),let b=URLComponents(url:base,resolvingAgainstBaseURL:false) else{return nil}
        let path="/"+b.percentEncodedPath.trimmingCharacters(in:CharacterSet(charactersIn:"/"))
        let sid=base.pathComponents.last(where:{$0 != "/"})
        let verified=regex(#"(?i)<template\b[^>]{0,8192}>"#,text,limit:16).contains{ row in
            let a=attributes(row[0])
            guard a["id"]=="subscription-data",a["data-sid"]==sid,let target=a["data-sub-url"].flatMap({URL(string:$0,relativeTo:base)?.absoluteURL}),
                  FeedSupport.sameOrigin(base,target),let t=URLComponents(url:target,resolvingAgainstBaseURL:false) else{return false}
            return "/"+t.percentEncodedPath.trimmingCharacters(in:CharacterSet(charactersIn:"/"))==path
        }
        guard verified else{return nil}
        var seen=Set<String>(),items=[URL]()
        let prefix=path+"/configs/"
        for tag in regex(#"(?i)<a\b[^>]{0,8192}>"#,text,limit:4096) {
            let a=attributes(tag[0])
            guard (a["class"] ?? "").split(whereSeparator:\.isWhitespace).contains("sub-config-btn"),
                  let t=a["href"].flatMap({URL(string:$0,relativeTo:base)?.absoluteURL}),
                  FeedSupport.sameOrigin(base,t),let u=URLComponents(url:t,resolvingAgainstBaseURL:false),
                  u.query==nil,u.percentEncodedPath.hasPrefix(prefix) else{continue}
            let key=String(u.percentEncodedPath.dropFirst(prefix.count))
            guard key.range(of:#"^(ovpn-[0-9]{1,12}-(?:udp|tcp)|(?:wgc|awg)-[0-9]{1,12}-[0-9]{1,8})$"#,options:.regularExpression) != nil else{continue}
            if seen.insert(key).inserted {items.append(t)}
            guard items.count<=12 else{throw ProfileError("feed-count")}
        }
        return items
    }

    static func mmd(base:URL,body:Data,l2tpEnabled:Bool=L2tpProfile.isAvailable,loader:Loader) async throws->FeedContents? {
        let text=try FeedSupport.decodedText(body)
        let lines=(try? FeedSupport.lines(body)) ?? []
        guard lines.count<=FeedSupport.maxProfiles else{throw ProfileError("feed-count")}
        let hasCarrier=lines.contains{carrierLabel($0) != nil}
        let likely=hasCarrier || lines.contains{$0.hasPrefix("wireguard://") || $0.hasPrefix("ssh://")} ||
            (lines.isEmpty && text.hasPrefix("<"))
        guard likely else{return nil}
        var page:Data?
        if text.hasPrefix("<"){page=body}
        else {
            if var c=URLComponents(url:base,resolvingAgainstBaseURL:false) {
                let remaining=c.queryItems?.filter{!["html","view"].contains($0.name)}
                c.queryItems=(remaining?.isEmpty ?? true) ? nil:remaining
                if let url=c.url {page=try await loader(url,"text/html",FeedSupport.maxBytes)}
            }
        }
        guard let page,let configs=try mmdDownloads(base,page) else {
            if hasCarrier{throw ProfileError("feed-download")}
            return nil
        }
        var rows=[Row](),ignored=0,allCards=lines.compactMap(card)
        allCards+=lines.compactMap(legacySSH)
        let stop=Date().addingTimeInterval(16)
        for url in configs {
            guard Date()<stop,let data=try await loader(url,"application/octet-stream, text/plain",262144),
                  let raw=String(data:data,encoding:.utf8) else{throw ProfileError("feed-download")}
            let key=url.lastPathComponent
            if key.hasPrefix("ovpn-") {
                if let p=PanelFeedSupport.openVPN(raw,title:nil),let profile=try? OpenVPNProfile(text:p.link) {
                    let endpoints=regex(#"(?im)^remote\s+([^\s]+)\s+(\d{1,5})\s+"#,profile.document,limit:8)
                    let hosts=Set(endpoints.map{$0[1].lowercased()})
                    let ports=Set(endpoints.compactMap{Int($0[2])})
                    let matches=allCards.filter{$0.kind=="openvpn" && hosts==Set([$0.host.lowercased()]) && ports.contains($0.port)}
                    let logins=matches.compactMap{c in c.password.flatMap{FeedCredentials(user:c.user,password:$0)}}
                    let unique=logins.first.flatMap{first in logins.allSatisfy{$0==first} && matches.count==logins.count ? first:nil}
                    let updated=PanelFeedSupport.openVPN(raw,title:nil,fallbackCredentials:unique) ?? p
                    rows.append(updated)
                } else{ignored+=1}
            } else {
                if let row=config(raw,title:nil),let kind=(try? ClientProfile(link:row.link))?.kind,
                   (key.hasPrefix("awg-") ? kind == .amnezia:kind == .wireguard) {rows.append(row)}
                else{ignored+=1}
            }
        }
        // A carrier for which we obtained a native file should not appear as
        // a second fake configuration. SSH and password-native transports use
        // their own validated credential structures.
        for raw in lines {
            if let c=card(raw) ?? legacySSH(raw) {
                if ["openvpn","wireguard","amneziawg"].contains(c.kind){continue}
                #if AVA_STAGE
                if ["l2tp","l2tp/ipsec"].contains(c.kind) {
                    if l2tpEnabled,let row=verifiedMmdL2tp(c,all:allCards,base:base){rows.append(row)}else{ignored+=1}
                    continue
                }
                #endif
                if let row=local(c) {rows.append(row)}else{ignored+=1}
            } else if carrierLabel(raw) != nil {ignored+=1}
            else if raw.hasPrefix("wireguard://"),configs.contains(where:{$0.lastPathComponent.hasPrefix("wgc-")}) {
                // Prefer a complete verified provider file only when this
                // carrier's actual key pair and endpoint are the same.
                if coveredWireGuardShare(raw,by:rows){continue}
                if let row=wireguardLink(raw){rows.append(row)}else{ignored+=1}
            } else if let row=share(raw) {rows.append(row)}
            else{ignored+=1}
        }
        return try contents(rows,ignored:ignored)
    }
}
