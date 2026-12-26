import Foundation

@main struct MmdSSHChecks {
    static func main() throws {
        let pin="SHA256:"+String(repeating:"A",count:43)
        precondition(SSHProfile.validFingerprint(pin))
        precondition(!SSHProfile.validFingerprint("SHA256:"+String(repeating:"B",count:43)))
        let raw=try SSHProfile.passwordLink(host:"example.invalid",port:2022,username:"service user",label:"MMD synthetic")
        let untrusted=try SSHProfile(link:raw)
        precondition(untrusted.passwordAuthentication && untrusted.expectedFingerprint==nil &&
            untrusted.username=="service user" && untrusted.port==2022 && untrusted.label=="MMD synthetic")
        precondition((try? untrusted.stage(dynamicPort:45678))==nil)
        let ipv6=try SSHProfile.passwordLink(host:"::1",port:22,username:"fixture",label:"IPv6",fingerprint:pin)
        let trusted=try SSHProfile(link:ipv6)
        precondition(trusted.address=="::1" && trusted.expectedFingerprint==pin && trusted.passwordAuthentication)
        let token=try SSHProfile.localToken()
        let anotherToken=try SSHProfile.localToken(); precondition(token.count==43 && token != anotherToken)
        let data=try trusted.passwordHelperInput(port:45678,password:"synthetic test only",fingerprint:pin,localToken:token)
        let request=try JSONSerialization.jsonObject(with:data) as! [String:Any]
        precondition(data.last==10 && request["mode"] as? String=="connect" && request["fingerprint"] as? String==pin &&
            request["password"] as? String=="synthetic test only" && request["listenPort"] as? Int==45678)
        precondition(!raw.contains("synthetic test only"))
        precondition((try? trusted.passwordHelperInput(port:45678,password:"fixture",fingerprint:"SHA256:"+Data(repeating:1,count:32)
            .base64EncodedString().replacingOccurrences(of:"=",with:""),localToken:token))==nil)
        for link in [
          "ssh://fixture:password@example.invalid:22?auth=password",
          "ssh://fixture@example.invalid:22?auth=password&auth=password",
          "ssh://fixture@-evil:22?auth=password",
          "ssh://fixture@example.invalid:22?auth=password&fingerprint=abc",
          "ssh://fixture@example.invalid:22?auth=password&hostKey=garbage",
          "ssh://fixture@example.invalid:22?auth=password&password=secret",
          "ssh://fixture@example.invalid:22?auth=password&proxyCommand=id"
        ] { precondition((try? SSHProfile(link:link))==nil) }
        print("PASS MMD SSH profile, explicit fingerprint, per-session token, no credential in link")
    }
}
