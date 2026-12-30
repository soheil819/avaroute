import Darwin
import Foundation
import Security

/// SSH supports the original public-key OpenSSH engine and the MMD password
/// carrier. Password links deliberately omit the password, and discovery
/// returns evidence only: the UI must obtain separately verified host trust.
struct SSHProfile {
    let address: String
    let port: Int
    let username: String
    let label: String
    var protocolName: String { "ssh" }
    var network: String { "tcp" }
    var security: String { "ssh" }
    let passwordAuthentication: Bool
    let expectedFingerprint: String?
    private let keyType: String
    private let keyData: String

    init(link: String) throws {
        let raw=link.trimmingCharacters(in:.whitespacesAndNewlines)
        guard raw.utf8.count<=8192, !raw.unicodeScalars.contains(where: {CharacterSet.controlCharacters.contains($0)}),
              let u=URLComponents(string:raw), u.scheme?.lowercased()=="ssh", u.password==nil,
              u.path.isEmpty || u.path=="/",
              let login=u.user, !login.isEmpty, login.utf8.count<=255,
              !login.unicodeScalars.contains(where: {CharacterSet.controlCharacters.contains($0)}),
              var host=u.host, (1...65535).contains(u.port ?? 22)
        else {throw ProfileError("ssh-link")}
        if host.hasPrefix("[") && host.hasSuffix("]") { host=String(host.dropFirst().dropLast()) }
        host=host.lowercased()
        guard Self.validHost(host) else {throw ProfileError("ssh-link")}
        guard let q=u.queryItems else {throw ProfileError("ssh-host-key")}
        var options=[String:String]()
        for item in q {
            guard options[item.name]==nil,let value=item.value else {throw ProfileError("ssh-link")}
            options[item.name]=value
        }
        address=host; port=u.port ?? 22; username=login
        if options["auth"]=="password" {
            guard Set(options.keys).isSubset(of:["auth","fingerprint"]),
                  options["fingerprint"].map(Self.validFingerprint) ?? true
            else {throw ProfileError("ssh-host-key")}
            passwordAuthentication=true
            expectedFingerprint=options["fingerprint"]
            keyType=""
            keyData=""
        } else {
            guard login.range(of:"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$",options:.regularExpression) != nil,
                  options.count==1,let key=options["hostKey"]
            else {throw ProfileError("ssh-host-key")}
            let fields=key.split(separator:" ",omittingEmptySubsequences:false)
            guard fields.count==2, fields[1].utf8.count<=4096,
                  let data=Data(base64Encoded:String(fields[1])),
                  data.base64EncodedString()==fields[1],
                  Self.validKey(type:String(fields[0]),data:data) else {throw ProfileError("ssh-host-key")}
            passwordAuthentication=false
            expectedFingerprint=nil
            keyType=String(fields[0]); keyData=String(fields[1])
        }
        let title=(u.fragment ?? "").trimmingCharacters(in:.whitespacesAndNewlines)
        if title.isEmpty {
            label="SSH · "+host
        } else {
            guard title.count<=100, !title.unicodeScalars.contains(where:{CharacterSet.controlCharacters.contains($0)})
            else {throw ProfileError("ssh-link")}
            label=title
        }
    }

    static func validFingerprint(_ value:String)->Bool {
        guard value.hasPrefix("SHA256:"), value.utf8.count==50,
              let bytes=Data(base64Encoded:String(value.dropFirst(7))+"="), bytes.count==32
        else {return false}
        return value=="SHA256:"+bytes.base64EncodedString().replacingOccurrences(of:"=",with:"")
    }

    static func passwordLink(host:String,port:Int,username:String,label:String,fingerprint:String?=nil) throws -> String {
        var normalized=host
        if normalized.hasPrefix("[") && normalized.hasSuffix("]") {normalized=String(normalized.dropFirst().dropLast())}
        guard Self.validHost(normalized.lowercased()), (1...65535).contains(port),
              !username.isEmpty, username.utf8.count<=255,
              !username.unicodeScalars.contains(where:{CharacterSet.controlCharacters.contains($0)}),
              fingerprint.map(Self.validFingerprint) ?? true
        else {throw ProfileError("ssh-link")}
        var result=URLComponents()
        result.scheme="ssh"; result.user=username; result.host=normalized.contains(":") ? "["+normalized+"]" : normalized
        result.port=port
        result.queryItems=[URLQueryItem(name:"auth",value:"password")]
        if let fingerprint {result.queryItems?.append(URLQueryItem(name:"fingerprint",value:fingerprint))}
        // A feed's display title is untrusted. Keep a safe label or omit it.
        let safe=String(label.unicodeScalars.filter{
            !CharacterSet.controlCharacters.contains($0) &&
            ![0x202A,0x202B,0x202C,0x202D,0x202E,0x2066,0x2067,0x2068,0x2069].contains($0.value)
        })
        result.fragment=String(safe.prefix(90))
        guard let raw=result.string, (try? SSHProfile(link:raw)) != nil else {throw ProfileError("ssh-link")}
        return raw
    }

    static func localToken() throws -> String {
        var bytes=[UInt8](repeating:0,count:32)
        guard SecRandomCopyBytes(kSecRandomDefault,bytes.count,&bytes)==errSecSuccess else {throw ProfileError("ssh-engine")}
        return Data(bytes).base64EncodedString().replacingOccurrences(of:"+",with:"-")
            .replacingOccurrences(of:"/",with:"_").replacingOccurrences(of:"=",with:"")
    }

    func passwordHelperInput(port:Int,password:String,fingerprint:String,localToken:String) throws -> Data {
        guard passwordAuthentication, (1024...65535).contains(port),
              !password.isEmpty, password.utf8.count<=512,!password.contains("\0"),
              Self.validFingerprint(fingerprint), expectedFingerprint.map({$0==fingerprint}) ?? true,
              localToken.range(of:"^[A-Za-z0-9_-]{43}$",options:.regularExpression) != nil,
              let token=Data(base64Encoded:localToken.replacingOccurrences(of:"-",with:"+")
                .replacingOccurrences(of:"_",with:"/")+"="),token.count==32
        else {throw ProfileError("ssh-host-key")}
        var data=try JSONSerialization.data(withJSONObject:[
            "mode":"connect","host":address,"port":self.port,"username":username,
            "password":password,"fingerprint":fingerprint,"listenPort":port,"localToken":localToken
        ],options:.sortedKeys)
        data.append(10)
        guard data.count<=4096 else {throw ProfileError("ssh-link")}
        return data
    }

    /// Confirm the actual private SOCKS listener, not merely an open TCP
    /// port. This does not transmit a remote request or probe the server.
    static func helperReady(port:Int,localToken:String,user:String="ava")->Bool {
        guard (1024...65535).contains(port),localToken.utf8.count==43,(1...255).contains(user.utf8.count) else {return false}
        let fd=socket(AF_INET,SOCK_STREAM,0)
        guard fd>=0 else {return false}
        defer {Darwin.close(fd)}
        var timeout=timeval(tv_sec:0,tv_usec:200_000)
        setsockopt(fd,SOL_SOCKET,SO_RCVTIMEO,&timeout,socklen_t(MemoryLayout<timeval>.size))
        setsockopt(fd,SOL_SOCKET,SO_SNDTIMEO,&timeout,socklen_t(MemoryLayout<timeval>.size))
        var noSignal:Int32=1
        setsockopt(fd,SOL_SOCKET,SO_NOSIGPIPE,&noSignal,socklen_t(MemoryLayout<Int32>.size))
        var address=sockaddr_in()
        address.sin_len=UInt8(MemoryLayout<sockaddr_in>.size);address.sin_family=sa_family_t(AF_INET)
        address.sin_port=UInt16(port).bigEndian;address.sin_addr.s_addr=inet_addr("127.0.0.1")
        let connected=withUnsafePointer(to:&address){ value in
            value.withMemoryRebound(to:sockaddr.self,capacity:1){
                Darwin.connect(fd,$0,socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard connected==0 else {return false}
        func exchange(_ request:[UInt8],_ expected:[UInt8])->Bool {
            guard request.withUnsafeBytes({ Darwin.send(fd,$0.baseAddress,request.count,0) })==request.count
            else {return false}
            var response=[UInt8](repeating:0,count:expected.count)
            guard response.withUnsafeMutableBytes({ Darwin.recv(fd,$0.baseAddress,expected.count,MSG_WAITALL) })==expected.count
            else {return false}
            return response==expected
        }
        return exchange([5,1,2],[5,2]) &&
               exchange([1,UInt8(user.utf8.count)]+Array(user.utf8)+[UInt8(localToken.utf8.count)]+Array(localToken.utf8),[1,0])
    }

    /// Probe before authentication. Returned fingerprint is not trusted until
    /// the user compares it to a value from the server operator.
    func discoverFingerprint(helper:URL) async throws -> String {
        guard passwordAuthentication,FileManager.default.isExecutableFile(atPath:helper.path)
        else {throw ProfileError("ssh-engine")}
        let host=address,remotePort=port
        return try await Task.detached(priority:.userInitiated) {
            var data=try JSONSerialization.data(withJSONObject:["mode":"discover","host":host,"port":remotePort])
            data.append(10)
            let input=Pipe(),output=Pipe(),process=Process()
            process.executableURL=helper
            process.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":"/var/empty"]
            process.standardInput=input
            process.standardOutput=output
            process.standardError=FileHandle.nullDevice
            try process.run()
            do {try input.fileHandleForWriting.write(contentsOf:data); try input.fileHandleForWriting.close()}
            catch {if process.isRunning {process.terminate()}; throw ProfileError("ssh-engine")}
            let response=output.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            guard process.terminationStatus==0,response.count<=54,
                  let pin=String(data:response,encoding:.utf8)?.trimmingCharacters(in:.newlines),
                  Self.validFingerprint(pin) else {throw ProfileError("ssh-host-key")}
            return pin
        }.value
    }

    private static func validHost(_ s:String)->Bool {
        var ipv4=in_addr(), ipv6=in6_addr()
        if inet_pton(AF_INET,s,&ipv4)==1 || inet_pton(AF_INET6,s,&ipv6)==1 {return true}
        guard s.utf8.count<=253 else {return false}
        let labels=s.split(separator:".",omittingEmptySubsequences:false)
        guard !labels.isEmpty else {return false}
        return labels.allSatisfy{ part in
            part.range(of:"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$",options:.regularExpression) != nil
        }
    }

    private static func validKey(type:String,data:Data)->Bool {
        let all=Array(data)
        var pos=0
        func field()->ArraySlice<UInt8>? {
            guard pos+4<=all.count else {return nil}
            let length=all[pos...pos+3].reduce(0){($0<<8)|Int($1)}
            pos+=4
            guard length<=all.count-pos else {return nil}
            defer {pos+=length}
            return all[pos..<pos+length]
        }
        guard let header=field(),String(bytes:header,encoding:.utf8)==type else {return false}
        switch type {
        case "ssh-ed25519":
            guard field()?.count==32 else {return false}
        case "ecdsa-sha2-nistp256","ecdsa-sha2-nistp384","ecdsa-sha2-nistp521":
            let nist=String(type.dropFirst("ecdsa-sha2-".count))
            let lengths=["nistp256":65,"nistp384":97,"nistp521":133]
            guard let name=field(),String(bytes:name,encoding:.utf8)==nist,
                  let point=field(),point.first==4,point.count==lengths[nist] else {return false}
        case "ssh-rsa":
            // OpenSSH will validate the RSA point. Require a positive 2048-bit-or-larger modulus
            // and negotiate only RSA-SHA2 signatures (not historical RSA/SHA-1).
            guard let exponent=field(),let first=exponent.first,first&0x80==0,
                  (1...8).contains(exponent.count),exponent.contains(where:{$0 != 0}),
                  let modulus=field(),let firstByte=modulus.first,firstByte&0x80==0 else {return false}
            let significant=modulus.drop(while:{$0==0})
            guard let significantFirst=significant.first,
                  (significant.count-1)*8 + 8 - significantFirst.leadingZeroBitCount >= 2048,
                  significant.count<=1024 else {return false}
        default:
            return false
        }
        return pos==all.count
    }

    func stage(dynamicPort: Int) throws -> SSHLaunch {
        guard !passwordAuthentication,(1024...65535).contains(dynamicPort) else {throw ProfileError("ssh-engine")}
        var name=Array("/tmp/ava-ssh.XXXXXX".utf8CString)
        guard name.withUnsafeMutableBufferPointer({mkdtemp($0.baseAddress!)}) != nil
        else {throw ProfileError("ssh-engine")}
        let folder=URL(fileURLWithPath:String(cString:name),isDirectory:true)
        let known=folder.appendingPathComponent("known_hosts")
        let hostField=port==22 ? address : "[\(address)]:\(port)"
        do {
            try Data("\(hostField) \(keyType) \(keyData)\n".utf8).write(to:known,options:.withoutOverwriting)
            try FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:known.path)
        } catch {
            try? FileManager.default.removeItem(at:folder)
            throw ProfileError("ssh-engine")
        }
        let algorithms=keyType=="ssh-rsa" ? "rsa-sha2-512,rsa-sha2-256" : keyType
        let options=[
            "BatchMode=yes","PreferredAuthentications=publickey","NumberOfPasswordPrompts=0",
            "StrictHostKeyChecking=yes","GlobalKnownHostsFile=/dev/null","UserKnownHostsFile=\(known.path)",
            "HostKeyAlgorithms=\(algorithms)","UpdateHostKeys=no","CheckHostIP=no",
            "ExitOnForwardFailure=yes","GatewayPorts=no","CanonicalizeHostname=no","PermitLocalCommand=no",
            "ControlMaster=no","ControlPath=none","ProxyCommand=none","ForwardAgent=no","ForwardX11=no",
            "ConnectTimeout=8","ConnectionAttempts=1","ServerAliveInterval=20","ServerAliveCountMax=2","LogLevel=ERROR"
        ]
        let arguments=["-F","/dev/null","-N","-T","-D","127.0.0.1:\(dynamicPort)"] +
            options.flatMap {["-o",$0]} + ["-p",String(port),"-l",username,"--",address]
        var environment=["HOME":NSHomeDirectory(),"PATH":"/usr/bin:/bin","LANG":"C"]
        if let socket=ProcessInfo.processInfo.environment["SSH_AUTH_SOCK"],socket.hasPrefix("/") {
            environment["SSH_AUTH_SOCK"]=socket
        }
        return SSHLaunch(arguments:arguments,environment:environment,folder:folder)
    }
}

struct SSHLaunch {
    let arguments:[String]
    let environment:[String:String]
    fileprivate let folder:URL
    func cleanup() {try? FileManager.default.removeItem(at:folder)}
}
