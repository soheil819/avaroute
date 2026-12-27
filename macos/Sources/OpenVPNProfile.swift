import Darwin
import Foundation

/// A self-contained certificate-authenticated profile; never run untrusted OpenVPN directives.
struct OpenVPNProfile {
    let label:String
    let address:String
    let port:Int
    let network:String
    let document:String
    let requiresCredentials:Bool
    let hasSingleRemote:Bool
    let configuredTunnelMTU:Int

    init(text:String) throws {
        guard text.utf8.count<=96_000,!text.unicodeScalars.contains(where:{
            CharacterSet.controlCharacters.contains($0) && $0 != "\n" && $0 != "\r" && $0 != "\t"
        }) else {throw ProfileError("openvpn-config")}
        let inline:Set<String>=["ca","cert","key","tls-auth","tls-crypt","tls-crypt-v2"]
        var blocks=[String:[String]](), block:String?, remotes=[(host:String,port:Int,proto:String?)]()
        var proto:String?, tlsRole=false, pin=false, login=false, dns=[String](), canonical=[String](), keys=Set<String>()
        // WG-Mate emits an ordered UDP/TCP fallback in two simple <connection>
        // blocks. Parse their narrow grammar, never forward unknown nested options.
        var connection=false, connectionRemote:(host:String,port:Int,proto:String?)?, connectionProto:String?
        var connectionExitOption=false, udpExitRemotes=Set<Int>()
        func setProto(_ v:String)throws->String{
            guard ["udp","udp4","udp6","tcp","tcp-client","tcp4","tcp6","tcp4-client","tcp6-client"].contains(v)
                else {throw ProfileError("openvpn-config")}
            return ["tcp","tcp4","tcp6"].contains(v) ? v+"-client" : v
        }
        func parseRemote(_ args:[String])throws->(host:String,port:Int,proto:String?) {
            guard (1...3).contains(args.count) else {throw ProfileError("openvpn-config")}
            var host=args[0]
            if host.hasPrefix("[") && host.hasSuffix("]") {host=String(host.dropFirst().dropLast())}
            guard Self.safeHost(host) else {throw ProfileError("openvpn-config")}
            let port:Int
            if args.count>1 {
                guard let n=Int(args[1]),(1...65535).contains(n) else{throw ProfileError("openvpn-config")}
                port=n
            } else {port=1194}
            return (host,port,args.count==3 ? try setProto(args[2]) : nil)
        }
        let allowedCiphers:Set<String>=["AES-256-GCM","AES-128-GCM","CHACHA20-POLY1305","AES-256-CBC"]
        var cbc=false
        var tunnelMTU=avaTunnelMTU
        var authDigest:String?
        func validateCiphers(_ list:String)throws{
            let proposed=list.split(separator:":",omittingEmptySubsequences:false)
            guard !proposed.isEmpty, proposed.allSatisfy({allowedCiphers.contains(String($0))})
            else {throw ProfileError("openvpn-tls")}
            if proposed.contains("AES-256-CBC"){cbc=true}
        }
        for raw in text.split(whereSeparator:\.isNewline){
            let line=raw.trimmingCharacters(in:.whitespaces)
            if let current=block{
                if line=="</\(current)>" {
                    block=nil
                    guard !(blocks[current] ?? []).isEmpty else{throw ProfileError("openvpn-config")}
                } else {
                    guard line.utf8.count<=256, !(line.contains("<") || line.contains(">") || line.contains("\"")),
                          line.utf8.allSatisfy({ (32...126).contains($0) })
                    else {throw ProfileError("openvpn-config")}
                    blocks[current,default:[]].append(line)
                }
                continue
            }
            if connection {
                if line=="</connection>" {
                    guard var remote=connectionRemote,remotes.count<4,
                          remote.proto==nil || connectionProto==nil || remote.proto==connectionProto
                    else {throw ProfileError("openvpn-options")}
                    if remote.proto==nil {remote.proto=connectionProto}
                    if connectionExitOption {udpExitRemotes.insert(remotes.count)}
                    remotes.append(remote)
                    connection=false;connectionRemote=nil;connectionProto=nil;connectionExitOption=false
                    continue
                }
                if line.isEmpty || line.hasPrefix("#") || line.hasPrefix(";"){continue}
                guard !line.contains("<"),!line.contains(">"),!line.contains("\\"),!line.contains("#"),!line.contains(";") else {throw ProfileError("openvpn-options")}
                let parts=line.split(whereSeparator:\.isWhitespace).map(String.init)
                let args=Array(parts.dropFirst())
                switch parts.first {
                case "remote":
                    guard connectionRemote==nil else {throw ProfileError("openvpn-options")}
                    connectionRemote=try parseRemote(args)
                case "proto":
                    guard connectionProto==nil,args.count==1 else {throw ProfileError("openvpn-options")}
                    connectionProto=try setProto(args[0])
                case "explicit-exit-notify":
                    guard !connectionExitOption,args.count<=1,
                          args.first.map({Int($0).map{(0...10).contains($0)}==true}) ?? true
                    else {throw ProfileError("openvpn-options")}
                    // UDP-only signalling is owned by the app's connection
                    // lifecycle. Do not globalize it onto the TCP fallback.
                    connectionExitOption=true
                default:throw ProfileError("openvpn-options")
                }
                continue
            }
            if line.isEmpty || line.hasPrefix("#") || line.hasPrefix(";"){continue}
            if line=="<connection>" {
                guard remotes.count<4 else {throw ProfileError("openvpn-options")}
                connection=true
                continue
            }
            if line.hasPrefix("<"),line.hasSuffix(">"){
                let name=String(line.dropFirst().dropLast())
                guard inline.contains(name),blocks[name]==nil else{throw ProfileError("openvpn-options")}
                blocks[name]=[];block=name
                continue
            }
            let option=line.prefix(while:{$0 != "#" && $0 != ";"})
            let parts=option.split(whereSeparator:\.isWhitespace).map(String.init)
            guard let name=parts.first, !name.hasPrefix("--"), parts.count<=5 else{throw ProfileError("openvpn-config")}
            let args=Array(parts.dropFirst())
            func count(_ n:Int)throws{guard args.count==n else {throw ProfileError("openvpn-config")}}
            func once() throws {guard keys.insert(name).inserted else {throw ProfileError("openvpn-config")}}
            switch name {
            case "client","nobind","pull","persist-key","persist-tun","auth-nocache","remote-random","fast-io","mute-replay-warnings":
                try count(0) // accepted but normalized to the engine defaults
            case "auth-user-pass":
                try count(0);try once();login=true
            case "redirect-gateway":
                guard args==["def1"] || args.isEmpty else {throw ProfileError("openvpn-options")}
            case "dev":
                try count(1); try once()
                guard args[0]=="tun" else {throw ProfileError("openvpn-options")}
            case "dev-type":
                try count(1); try once()
                guard args[0]=="tun" else {throw ProfileError("openvpn-options")}
            case "tun-mtu":
                try count(1); try once()
                guard let value=Int(args[0]),(576...9000).contains(value) else{throw ProfileError("openvpn-options")}
                tunnelMTU=min(value,avaTunnelMTU)
            case "proto":
                try count(1); try once(); proto=try setProto(args[0])
            case "remote":
                guard remotes.count<4 else {throw ProfileError("openvpn-config")}
                remotes.append(try parseRemote(args))
            case "remote-cert-tls":
                try count(1); try once()
                guard args[0]=="server" else {throw ProfileError("openvpn-tls")}
                tlsRole=true
            case "peer-fingerprint":
                try count(1); try once()
                let bytes=args[0].split(separator:":",omittingEmptySubsequences:false)
                guard bytes.count==32,bytes.allSatisfy({$0.count==2 && UInt8($0,radix:16) != nil})
                else {throw ProfileError("openvpn-tls")}
                pin=true;canonical.append("peer-fingerprint "+args[0])
            case "verify-x509-name":
                try once()
                guard (1...2).contains(args.count),Self.safeHost(args[0]),
                      args.count==1 || args[1]=="name" || args[1]=="subject"
                else {throw ProfileError("openvpn-tls")}
                canonical.append(parts.joined(separator:" "))
            case "cipher","data-ciphers","data-ciphers-fallback":
                try count(1);try once()
                try validateCiphers(args[0])
                canonical.append(parts.joined(separator:" "))
            case "setenv":
                if args==["CLIENT_CERT","0"] { continue } // UI hint only; never forwarded.
                guard args.count==3,args[0]=="opt",args[1]=="data-ciphers",
                      keys.insert("data-ciphers").inserted else{throw ProfileError("openvpn-options")}
                // MMD exports a broad list for several VPN clients. Keep the approved
                // subset in the original order; never forward its deprecated cipher entries.
                let knownLegacy:Set<String>=["AES-128-CBC","AES-192-CBC","DES-EDE3-CBC"]
                let advertised=args[2].split(separator:":",omittingEmptySubsequences:false).map(String.init)
                guard advertised.allSatisfy({allowedCiphers.contains($0)||knownLegacy.contains($0)})
                    else{throw ProfileError("openvpn-tls")}
                let allowed=advertised.filter{allowedCiphers.contains($0)}.joined(separator:":")
                try validateCiphers(allowed)
                canonical.append("data-ciphers "+allowed)
            case "auth":
                try count(1);try once()
                guard ["SHA1","SHA256","SHA384","SHA512"].contains(args[0])
                else {throw ProfileError("openvpn-tls")}
                authDigest=args[0]
                canonical.append(parts.joined(separator:" "))
            case "tls-version-min":
                try count(1);try once()
                guard ["1.2","1.3"].contains(args[0]) else{throw ProfileError("openvpn-tls")}
                if args[0]=="1.3" {canonical.append("tls-version-min 1.3")}
            case "key-direction":
                try count(1);try once()
                guard ["0","1"].contains(args[0]) else {throw ProfileError("openvpn-config")}
                canonical.append(parts.joined(separator:" "))
            case "dhcp-option":
                try count(2)
                guard ["DNS","DNS6"].contains(args[0]),Self.ip(args[1]),dns.count<8 else{throw ProfileError("openvpn-options")}
                dns.append(args[1])
            case "server-poll-timeout","connect-timeout":
                try count(1);try once()
                guard let n=Int(args[0]),(1...65535).contains(n) else {throw ProfileError("openvpn-options")}
                // The runtime has a bounded timeout. Preserve the exported
                // shorter poll or connect duration; do not extend app limits.
                canonical.append(name+" "+String(min(n,12)))
            case "ping","ping-restart":
                try count(1);try once()
                guard let n=Int(args[0]),(1...86400).contains(n) else {throw ProfileError("openvpn-options")}
                canonical.append(name+" "+String(n))
            case "sndbuf","rcvbuf":
                try count(1);try once()
                guard let n=Int(args[0]),(0...4_194_304).contains(n) else {throw ProfileError("openvpn-options")}
                canonical.append(name+" "+String(n))
            case "mssfix":
                try count(1);try once()
                guard let n=Int(args[0]),(576...9000).contains(n) else {throw ProfileError("openvpn-options")}
                canonical.append(name+" "+String(min(n,avaTunnelMTU)))
            case "pull-filter":
                try once()
                guard args==["ignore","ping"] || args==["ignore","\"ping\""] else {throw ProfileError("openvpn-options")}
                canonical.append("pull-filter ignore ping")
            case "verb","resolv-retry","auth-retry","connect-retry","connect-retry-max","reneg-sec","explicit-exit-notify":
                // These do not modify packet processing; the app owns logging and reconnect limits.
                guard !args.isEmpty,args.allSatisfy({$0=="infinite" || $0=="none" || Int($0) != nil})
                else {throw ProfileError("openvpn-options")}
            default: throw ProfileError("openvpn-options")
            }
        }
        guard !cbc || ["SHA256","SHA384","SHA512"].contains(authDigest ?? "")
        else {throw ProfileError("openvpn-tls")}
        guard block==nil,!connection,let first=remotes.first,tlsRole,(blocks["ca"] != nil || pin),
              (blocks["cert"]==nil) == (blocks["key"]==nil),
              ["tls-auth","tls-crypt","tls-crypt-v2"].filter({blocks[$0] != nil}).count<=1
        else {throw ProfileError("openvpn-tls")}
        guard blocks["cert"] != nil || login else {throw ProfileError("openvpn-options")}
        let host=first.host,p=first.port,globalProto=proto ?? "udp",protoValue=first.proto ?? globalProto
        let effectiveTransports=remotes.map{$0.proto ?? globalProto}
        let safeRemotes=remotes.enumerated().map { index,remote -> String in
            "remote "+remote.host+" "+String(remote.port)+" "+effectiveTransports[index]
        }
        guard udpExitRemotes.allSatisfy({effectiveTransports[$0].hasPrefix("udp")}) else {throw ProfileError("openvpn-options")}
        // Each remote carries its explicit transport in the rendered document;
        // OpenVPN walks this list in order, preserving UDP then TCP fallback.
        let networkLabel=effectiveTransports.map{$0.hasPrefix("tcp") ? "TCP" : "UDP"}.reduce(into:[String]()){
            if !$0.contains($1){$0.append($1)}
        }.joined(separator:"/")
        var lines=["client","dev tun","nobind","proto "+protoValue,"remote-cert-tls server","tun-mtu "+String(tunnelMTU)]+safeRemotes
        if !canonical.contains("tls-version-min 1.3"){lines.append("tls-version-min 1.2")}
        lines += canonical
        for key in blocks.keys.sorted(){
            lines.append("<"+key+">");lines += blocks[key] ?? [];lines.append("</"+key+">")
        }
        if !dns.isEmpty {lines.append("setenv AVA_OVPN_DNS "+dns.joined(separator:","))}
        hasSingleRemote=remotes.count==1
        configuredTunnelMTU=tunnelMTU
        label="OpenVPN "+networkLabel+" · "+host
        address=host;port=p;network=networkLabel
        document=lines.joined(separator:"\n")+"\n"; requiresCredentials=login
    }
    func runtimeDocument(_ credentials:OpenVPNCredentials?,mtuLimit:Int=avaTunnelMTU) throws -> Data {
        let runtimeMTU=min(configuredTunnelMTU,mtuLimit)
        let rendered="setenv AVA_OVPN_MTU "+String(runtimeMTU)+"\n" +
            document.replacingOccurrences(of:"\ntun-mtu "+String(configuredTunnelMTU)+"\n",with:"\ntun-mtu "+String(runtimeMTU)+"\n")
        guard requiresCredentials else {return Data(rendered.utf8)}
        guard let credentials, OpenVPNCredentials.valid(credentials.user),OpenVPNCredentials.valid(credentials.password)
        else {throw ProfileError("openvpn-login")}
        return Data((rendered+"auth-nocache\n<auth-user-pass>\n"+credentials.user+"\n"+credentials.password+"\n</auth-user-pass>\n").utf8)
    }
    private static func ip(_ host:String)->Bool {
        var a=in_addr(),b=in6_addr()
        return host.withCString{inet_pton(AF_INET,$0,&a)==1 || inet_pton(AF_INET6,$0,&b)==1}
    }
    private static func safeHost(_ host:String)->Bool{
        if ip(host){return true}
        guard !host.isEmpty,host.utf8.count<=253, host.first != "-", host.last != "-" else{return false}
        return host.utf8.allSatisfy{(65...90).contains($0)||(97...122).contains($0)||(48...57).contains($0)||$0==46||$0==45||$0==95}
    }
    func arguments(bridgePath:String,port:Int)->[String] {
        ["--config","/dev/stdin","--dev-node","unix:"+bridgePath,"--script-security","2","--ifconfig-noexec","--route-noexec",
         "--setenv","AVA_OVPN_HTTP",String(port),"--disable-dco","--allow-compression","no",
         "--connect-retry-max","1","--connect-timeout","12","--verb","0"]
    }
}


struct OpenVPNCredentials {
    let user,password:String
    static func valid(_ value:String)->Bool {
        !value.isEmpty && value.utf8.count<=256 &&
        !value.unicodeScalars.contains{CharacterSet.controlCharacters.contains($0)||$0=="<"||$0==">"}
    }
}
