import Foundation
import Darwin

/// User-only AnyConnect profile. The saved URL contains no password, token, or cookie.
struct OpenConnectProfile {
    let label:String
    let address:String
    let port:Int
    let username:String
    let endpoint:String

    private let isSSTP:Bool
    let isSoftEther:Bool

    init(link:String,isSSTP:Bool=false) throws {
        self.isSSTP=isSSTP
        let configError=isSSTP ? "sstp-config" : "openconnect-config"
        guard link.utf8.count<=4096,
              var c=URLComponents(string:link),(isSSTP ? ["sstp","softether-sstp"] : ["openconnect"]).contains(c.scheme?.lowercased() ?? ""),
              c.password==nil,c.query==nil,let username=c.user,
              OpenVPNCredentials.valid(username),var address=c.host,!address.isEmpty,
              c.port.map({(1...65535).contains($0)}) ?? true
        else {throw ProfileError(configError)}
        self.isSoftEther=c.scheme?.lowercased()=="softether-sstp"
        if address.hasPrefix("["),address.hasSuffix("]"){address=String(address.dropFirst().dropLast())}
        guard Self.host(address), !isSSTP || c.path.isEmpty || c.path=="/", c.percentEncodedPath.utf8.count<=1024,
              !c.percentEncodedPath.lowercased().contains("%2f"),
              !c.percentEncodedPath.lowercased().contains("%5c"),
              !c.path.unicodeScalars.contains(where:{CharacterSet.controlCharacters.contains($0)||$0=="\\"})
        else {throw ProfileError(configError)}
        let label=c.fragment?.trimmingCharacters(in:.whitespacesAndNewlines) ?? ""
        guard label.utf8.count<=180, !label.unicodeScalars.contains(where:{CharacterSet.controlCharacters.contains($0)})
        else {throw ProfileError(configError)}
        self.label=label.isEmpty ? (isSSTP ? "SSTP · " : "OpenConnect · ")+address : label
        self.address=address;self.port=c.port ?? 443;self.username=username
        c.scheme="https";c.user=nil;c.fragment=nil
        guard let endpoint=c.string else {throw ProfileError(configError)}
        self.endpoint=endpoint
    }
    private static func host(_ value:String)->Bool {
        if value.contains(":") {
            var storage=in6_addr()
            return value.withCString{inet_pton(AF_INET6,$0,&storage)==1}
        }
        guard value.utf8.count<=253 else {return false}
        let labels=value.split(separator:".",omittingEmptySubsequences:false)
        return labels.allSatisfy{part in
            !part.isEmpty && part.utf8.count<=63 && part.first != "-" && part.last != "-" &&
            part.utf8.allSatisfy{(65...90).contains($0)||(97...122).contains($0)||(48...57).contains($0)||$0==45}
        }
    }

    func helperInput(port:Int,credentials:OpenVPNCredentials?,mtuLimit:Int=avaTunnelMTU) throws -> Data {
        guard let credentials, OpenVPNCredentials.valid(credentials.user),
              OpenVPNCredentials.valid(credentials.password), (1024...65535).contains(port), !isSSTP || (credentials.user.utf8.count<=255 && credentials.password.utf8.count<=255)
        else {throw ProfileError(isSSTP ? "sstp-login" : "openconnect-login")}
        var fields:[String:Any]=["Server":isSSTP ? address : endpoint,"Listen":port,
                                 "Username":credentials.user,"Password":credentials.password,"MTU":mtuLimit]
        if isSSTP {fields["Port"]=self.port}
        var data=try JSONSerialization.data(withJSONObject:fields)
        data.append(10)
        return data
    }

    static func profileLink(address:String,username:String,isSSTP:Bool=false,isSoftEther:Bool=false) throws -> String {
        let configError=isSSTP ? "sstp-config" : "openconnect-config"
        guard var c=URLComponents(string:address.trimmingCharacters(in:.whitespacesAndNewlines)),
              c.scheme?.lowercased()=="https",c.user==nil,c.password==nil,c.query==nil,c.fragment==nil
        else {throw ProfileError(configError)}
        c.scheme=isSoftEther ? "softether-sstp":isSSTP ? "sstp" : "openconnect";c.user=username.trimmingCharacters(in:.whitespacesAndNewlines)
        guard let link=c.string else {throw ProfileError(configError)}
        _=try OpenConnectProfile(link:link,isSSTP:isSSTP)
        return link
    }
}
