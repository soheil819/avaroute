import Foundation

// Client-scope IP tunnel ceiling; app/OS proxy transports do not use it.
let avaTunnelMTU = 1380

enum ClientKind:String,CaseIterable,Identifiable {
    case dnsCarrier,sing,xray,wireguard,amnezia,ssh,openvpn,openconnect,sstp,ikev2,l2tp
    var id:String { rawValue }
    var name:String {
        switch self {case .dnsCarrier:"DNS Tunnel";case .sing:"AvaSing"; case .xray:"Xray"; case .wireguard:"WireGuard";case .amnezia:"AmneziaWG";case .ssh:"SSH Proxy";case .openvpn:"OpenVPN";case .openconnect:"OpenConnect";case .sstp:"SSTP";case .ikev2:"IKEv2";case .l2tp:"L2TP/IPsec (Experimental)"}
    }
    var icon:String {
        switch self {case .dnsCarrier:"globe";case .sing:"network";case .xray:"xray";case .wireguard:"wireguard";case .amnezia:"amneziawg";case .ssh:"terminal";case .openvpn:"openvpn";case .openconnect:"openconnect";case .sstp:"lock.shield";case .ikev2:"lock.shield.fill";case .l2tp:"lock.shield"}
    }
}

enum ClientProfile {
    case dnsCarrier(MacDNSCarrierProfile)
    case sing(MacSingProfile)
    case xray(ProxyProfile)
    case wireguard(WireGuardProfile)
    case ssh(SSHProfile)
    case amnezia(WireGuardProfile)
    case openvpn(OpenVPNProfile)
    case openconnect(OpenConnectProfile)
    case sstp(OpenConnectProfile)
    case ikev2(IKEv2Profile)
    case l2tp(L2tpProfile)

    init(link:String) throws {
        let raw=link.trimmingCharacters(in:.whitespacesAndNewlines)
        guard raw.utf8.count<=96_000 else {throw ProfileError("link")}
        if MacDNSCarrierProfile.handles(raw) {self = .dnsCarrier(try MacDNSCarrierProfile.parse(raw))}
        else if MacSingProfile.handles(raw) {self = .sing(try MacSingProfile.parse(raw))}
        else if XrayProfileProjection.handles(raw) {self = .xray(try ProxyProfile(link:raw))}
        else if raw.lowercased().hasPrefix("l2tp-ipsec://") {
            #if AVA_STAGE
            guard let profile=L2tpProfile.parseStorageLink(raw) else {throw ProfileError("l2tp-config")};self = .l2tp(profile)
            #else
            throw ProfileError("l2tp-engine")
            #endif
        }
        else if raw.lowercased().hasPrefix("openconnect://") {self = .openconnect(try OpenConnectProfile(link:raw))}
        else if raw.lowercased().hasPrefix("ikev2://") {self = .ikev2(try IKEv2Profile(link:raw))}
        else if raw.lowercased().hasPrefix("sstp://") || raw.lowercased().hasPrefix("softether-sstp://") {self = .sstp(try OpenConnectProfile(link:raw,isSSTP:true))}
        else if raw.lowercased().hasPrefix("ssh://") {self = .ssh(try SSHProfile(link:raw))}
        else if raw.split(whereSeparator:\.isNewline).contains(where:{$0.trimmingCharacters(in:.whitespaces).lowercased()=="[interface]"}) {
            if WireGuardProfile.usesAmnezia(raw) {self = .amnezia(try WireGuardProfile(link:raw,amnezia:true))}
            else {self = .wireguard(try WireGuardProfile(link:raw))}
        } else if raw.split(whereSeparator:\.isNewline).contains(where:{
            let line=$0.trimmingCharacters(in:.whitespaces)
            return line=="client" || line.hasPrefix("remote ") || line.hasPrefix("remote\t")
        }) {
            self = .openvpn(try OpenVPNProfile(text:raw))
        } else {
            self = .xray(try ProxyProfile(link:raw))
        }
    }

    var kind:ClientKind {
        switch self {case .dnsCarrier:.dnsCarrier;case .sing:.sing;case .xray:.xray;case .wireguard:.wireguard;case .amnezia:.amnezia;case .ssh:.ssh;case .openvpn:.openvpn;case .openconnect:.openconnect;case .sstp:.sstp;case .ikev2:.ikev2;case .l2tp:.l2tp}
    }
    var label:String {
        switch self {case .dnsCarrier(let p):p.label;case .sing(let p):p.label;case .xray(let p):p.label;case .wireguard(let p),.amnezia(let p):p.label;case .ssh(let p):p.label;case .openvpn(let p):p.label;case .openconnect(let p),.sstp(let p):p.label;case .ikev2(let p):p.label;case .l2tp(let p):p.host}
    }
    private static let privateLabel = try! NSRegularExpression(
        pattern: #"(?i)://|(?:^|[^\p{L}\p{N}])(?:user(?:name)?|pass(?:word|wd)?|psk|secret|token|key|auth|pin)\s*(?:=|:|%3d|%3a)|(?:^|\s)[^\s@]+:[^\s@]+@"#
    )
    var displayEndpoint:String {
        let host = address.contains(":") && !address.hasPrefix("[") ? "[\(address)]" : address
        return "\(host):\(port)"
    }
    var displayLabel:String {
        let clean=label.trimmingCharacters(in:.whitespacesAndNewlines)
        let range=NSRange(clean.startIndex..<clean.endIndex,in:clean)
        if clean.isEmpty || clean.unicodeScalars.contains(where: {
            CharacterSet.controlCharacters.contains($0) ||
            [0x202A,0x202B,0x202C,0x202D,0x202E,0x2066,0x2067,0x2068,0x2069].contains($0.value)
        }) || Self.privateLabel.firstMatch(in:clean,range:range) != nil {
            return displayEndpoint
        }
        return clean
    }
    var displayProtocol:String {
        if kind == .xray {
            let transport=network.caseInsensitiveCompare("raw") == .orderedSame ? "TCP" : network.uppercased()
            let pSecurityIsTLS:Bool
            if case let .xray(p)=self {pSecurityIsTLS=p.security=="tls"}else{pSecurityIsTLS=false}
            let name:String
            switch protocolName.lowercased() {
            case "hysteria":name="Hysteria2"
            case "shadowsocks":name="Shadowsocks"
            case "socks":name=pSecurityIsTLS ? "Stunnel TLS":"SOCKS5"
            case "wireguard":name="WireGuard Xray"
            default:name=protocolName.uppercased()
            }
            return name + " · " + transport
        }
        if kind == .sing || kind == .dnsCarrier {return protocolName + " · " + network}
        if case let .sstp(p)=self,p.isSoftEther{return "SoftEther (SSTP)"}
        if kind == .wireguard{return "WireGuard (Native)"}
        return kind.name
    }
    var address:String {
        switch self {case .dnsCarrier(let p):p.domain;case .sing(let p):p.address;case .xray(let p):p.address;case .wireguard(let p),.amnezia(let p):p.address;case .ssh(let p):p.address;case .openvpn(let p):p.address;case .openconnect(let p),.sstp(let p):p.address;case .ikev2(let p):p.address;case .l2tp(let p):p.host}
    }
    var port:Int {
        switch self {case .dnsCarrier:53;case .sing(let p):p.port;case .xray(let p):p.port;case .wireguard(let p),.amnezia(let p):p.port;case .ssh(let p):p.port;case .openvpn(let p):p.port;case .openconnect(let p),.sstp(let p):p.port;case .ikev2(let p):p.port;case .l2tp:500}
    }
    var dnsBootstrapHosts:[String] {
        switch self {
        case .xray(let profile):return profile.dnsBootstrapHosts
        case .openvpn(let profile):
            // The profile parser already canonicalizes and validates every remote.
            return Array(Set(profile.document.split(whereSeparator:\.isNewline).compactMap{line in
                let fields=line.split(whereSeparator:\.isWhitespace)
                return fields.count>=2 && fields[0]=="remote" ? String(fields[1]):nil
            })).sorted()
        default:return [address]
        }
    }
    var protocolName:String {
        switch self {case .dnsCarrier(let p):p.protocolName;case .sing(let p):p.protocolName;case .xray(let p):p.protocolName;case .wireguard:"WireGuard";case .amnezia:"AmneziaWG";case .ssh:"SSH";case .openvpn:"OpenVPN";case .openconnect:"OpenConnect";case .sstp(let p):p.isSoftEther ? "SoftEther (SSTP)":"SSTP";case .ikev2:"IKEv2";case .l2tp:"L2TP/IPsec"}
    }
    var network:String {
        switch self {case .dnsCarrier:"DNS";case .sing(let p):p.network;case .xray(let p):p.network;case .wireguard,.amnezia:"UDP";case .ssh:"TCP";case .openvpn(let p):p.network;case .openconnect,.sstp:"TLS";case .ikev2:"UDP";case .l2tp:"UDP 500/4500"}
    }

    func configuration(listenPort:Int,httpPort:Int?,statsPort:Int?,sshPort:Int?=nil,sshLocalToken:String?=nil,amneziaPort:Int?=nil,ipv4Only:Bool=false,mtuLimit:Int=avaTunnelMTU) throws -> Data {
        switch self {
        case .xray(let p):
            return try p.configuration(listenPort:listenPort,httpPort:httpPort,statsPort:statsPort,ipv4Only:ipv4Only)
        case .wireguard(let p) where amneziaPort == nil:
            return try renderProxyConfiguration(outbound:p.outbound(mtuLimit:mtuLimit),listenPort:listenPort,httpPort:httpPort,statsPort:statsPort)
        case .amnezia,.wireguard,.openvpn,.openconnect,.sstp,.ikev2,.l2tp:
            guard let amneziaPort,(1024...65535).contains(amneziaPort),amneziaPort != listenPort,
                  amneziaPort != httpPort,amneziaPort != statsPort else {throw ProfileError(kind == .l2tp ? "l2tp-engine" : kind == .ikev2 ? "ikev2-engine" : "amnezia-engine")}
            let outbound:[String:Any]=["tag":"proxy","protocol":"http","settings":["servers":[["address":"127.0.0.1","port":amneziaPort]]]]
            return try renderProxyConfiguration(outbound:outbound,listenPort:listenPort,httpPort:httpPort,statsPort:statsPort)
        case .sing,.dnsCarrier:
            guard let port=amneziaPort,(1024...65535).contains(port),port != listenPort,port != httpPort,port != statsPort,
                  let token=sshLocalToken,token.utf8.count==43 else{throw ProfileError("sing-engine")}
            let outbound:[String:Any]=["tag":"proxy","protocol":"socks","settings":["servers":[["address":"127.0.0.1","port":port,"users":[["user":MacSingProfile.user,"pass":token]]]]]]
            return try renderProxyConfiguration(outbound:outbound,listenPort:listenPort,httpPort:httpPort,statsPort:statsPort)
        case .ssh(let ssh):
            guard let sshPort,(1024...65535).contains(sshPort),sshPort != listenPort,sshPort != httpPort,sshPort != statsPort
            else {throw ProfileError("engine")}
            var server:[String:Any]=["address":"127.0.0.1","port":sshPort]
            if ssh.passwordAuthentication {
                guard let token=sshLocalToken,(32...128).contains(token.utf8.count),
                      token.utf8.allSatisfy({(48...57).contains($0)||(65...90).contains($0)||(97...122).contains($0)||$0==45||$0==95})
                else {throw ProfileError("ssh-auth")}
                server["users"]=[["user":"ava","pass":token]]
            }
            let outbound:[String:Any]=["tag":"proxy","protocol":"socks","settings":["servers":[server]]]
            return try renderProxyConfiguration(outbound:outbound,listenPort:listenPort,httpPort:httpPort,statsPort:statsPort)
        }
    }
}
