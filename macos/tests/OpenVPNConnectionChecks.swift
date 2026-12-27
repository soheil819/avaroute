import Foundation

@main struct OpenVPNConnectionChecks {
    static func main() throws {
        if CommandLine.arguments.contains("--check-stdin") || CommandLine.arguments.contains("--render-fixture") {
            guard let raw=String(data:FileHandle.standardInput.readDataToEndOfFile(),encoding:.utf8)
            else {throw ProfileError("openvpn-config")}
            do {
                let profile=try OpenVPNProfile(text:raw)
                if CommandLine.arguments.contains("--render-fixture") {
                    let rendered=try profile.runtimeDocument(OpenVPNCredentials(user:"local-fixture",password:"local-fixture-pass"))
                    FileHandle.standardOutput.write(rendered)
                } else { print("ACCEPTED",profile.network,"credentials",profile.requiresCredentials) }
            } catch {
                print("REJECTED",(error as? ProfileError)?.code ?? "openvpn-config")
                exit(1)
            }
            return
        }
        let source="""
        client
        dev tun
        server-poll-timeout 10
        <connection>
        remote 127.0.0.1 450 udp
        explicit-exit-notify 2
        </connection>
        <connection>
        remote 127.0.0.1 450 tcp
        </connection>
        connect-retry 2 30
        connect-timeout 10
        resolv-retry infinite
        nobind
        persist-key
        persist-tun
        redirect-gateway def1
        dhcp-option DNS 1.1.1.1
        cipher CHACHA20-POLY1305
        auth SHA256
        setenv opt data-ciphers CHACHA20-POLY1305:AES-256-GCM
        mssfix 1360
        auth-user-pass
        setenv CLIENT_CERT 0
        verb 3
        remote-cert-tls server
        <ca>
        fixture-cert
        </ca>
        """
        let accepted=try OpenVPNProfile(text:source)
        precondition(accepted.network=="UDP/TCP" && !accepted.hasSingleRemote && accepted.requiresCredentials)
        precondition(accepted.document.contains("remote 127.0.0.1 450 udp\nremote 127.0.0.1 450 tcp-client\n"))
        precondition(accepted.document.contains("remote-cert-tls server") && accepted.document.contains("tls-version-min 1.2"))
        precondition(accepted.document.contains("server-poll-timeout 10") && accepted.document.contains("mssfix 1360"))
        precondition(!accepted.document.contains("explicit-exit-notify") && !accepted.document.contains("<connection>"))
        let rebecca=source.replacingOccurrences(of:"server-poll-timeout 10",with:"ping 5\nping-restart 15\nsndbuf 1048576\nrcvbuf 1048576\npull-filter ignore ping")
        let validated=try OpenVPNProfile(text:rebecca)
        precondition(validated.document.contains("ping 5") && validated.document.contains("ping-restart 15") && validated.document.contains("pull-filter ignore ping"))
        precondition(validated.document.contains("sndbuf 1048576") && validated.document.contains("rcvbuf 1048576"))
        for bad in [
            source.replacingOccurrences(of:"explicit-exit-notify 2",with:"up /tmp/evil"),
            source.replacingOccurrences(of:"explicit-exit-notify 2",with:"</connection>\n<connection>\nmanagement 0.0.0.0 1234"),
            source.replacingOccurrences(of:"remote 127.0.0.1 450 udp",with:"remote 127.0.0.1 450 tcp"),
            source.replacingOccurrences(of:"remote 127.0.0.1 450 tcp",with:"remote 127.0.0.1 450 tcp\nremote 127.0.0.1 451 tcp"),
            source.replacingOccurrences(of:"remote 127.0.0.1 450 tcp",with:"remote 127.0.0.1 450 tcp\nproto udp"),
            source.replacingOccurrences(of:"mssfix 1360",with:"mssfix 999999"),
            source.replacingOccurrences(of:"server-poll-timeout 10",with:"server-poll-timeout 0"),
            source+"\npull-filter ignore route",
            source+"\nsetenv AVA_OVPN_HTTP 1234",
            source.replacingOccurrences(of:"remote-cert-tls server",with:"remote-cert-tls client"),
            source.replacingOccurrences(of:"<ca>\nfixture-cert\n</ca>",with:"ca /tmp/unsafe")
        ] { precondition((try? OpenVPNProfile(text:bad))==nil,"unsafe fixture accepted") }
        print("PASS mixed UDP/TCP fallback preserves order, credential/TLS constraints, Rebecca numeric directives and strict nested syntax")
    }
}
