import Foundation
import Darwin
import SwiftUI

enum MacProbeResult:Equatable {
    case waiting,unsupported,failed,cancelled,success(Int)
}

struct MacProbeOptions {
    let url:URL
    let seconds:Int
    let method:String
    init(url:String,seconds:String,method:String) throws {
        guard url.utf8.count<=1024,let c=URLComponents(string:url), c.scheme?.lowercased()=="https",
              c.user==nil,c.password==nil,c.host?.isEmpty==false,c.fragment==nil,
              let parsed=c.url,let count=Int(seconds),(5...45).contains(count),["HEAD","GET"].contains(method)
        else {throw ProfileError("probe-options")}
        self.url=parsed; self.seconds=count; self.method=method
    }
}
enum MacLatencyProbe {
    private static func port() throws -> UInt16 {
        let fd=socket(AF_INET,SOCK_STREAM,0)
        guard fd>=0 else{throw ProfileError("probe-engine")};defer{Darwin.close(fd)}
        var a=sockaddr_in();a.sin_len=UInt8(MemoryLayout<sockaddr_in>.size);a.sin_family=UInt8(AF_INET)
        a.sin_addr.s_addr=inet_addr("127.0.0.1")
        guard withUnsafePointer(to:&a,{ $0.withMemoryRebound(to:sockaddr.self,capacity:1){Darwin.bind(fd,$0,socklen_t(MemoryLayout<sockaddr_in>.size))} })==0 else{throw ProfileError("probe-engine")}
        var n=socklen_t(MemoryLayout<sockaddr_in>.size)
        guard withUnsafeMutablePointer(to:&a,{ $0.withMemoryRebound(to:sockaddr.self,capacity:1){getsockname(fd,$0,&n)} })==0 else{throw ProfileError("probe-engine")}
        return UInt16(bigEndian:a.sin_port)
    }
    private static func ready(_ port:UInt16)->Bool {
        let fd=socket(AF_INET,SOCK_STREAM,0)
        guard fd>=0 else{return false};defer{Darwin.close(fd)}
        var a=sockaddr_in();a.sin_len=UInt8(MemoryLayout<sockaddr_in>.size);a.sin_family=UInt8(AF_INET);a.sin_port=port.bigEndian;a.sin_addr.s_addr=inet_addr("127.0.0.1")
        return withUnsafePointer(to:&a){$0.withMemoryRebound(to:sockaddr.self,capacity:1){Darwin.connect(fd,$0,socklen_t(MemoryLayout<sockaddr_in>.size))}}==0
    }
    static func parse(_ output:String)->MacProbeResult {
        let elements=output.split(whereSeparator:\.isWhitespace)
        guard elements.count==2,let status=Int(elements[0]),(200..<400).contains(status),
              let seconds=Double(elements[1]),seconds.isFinite,seconds>=0,seconds<=45
        else{return .failed}
        return .success(Int((seconds*1000).rounded()))
    }
    static func supports(_ profile:ClientProfile)->Bool {
        switch profile {
        case .xray,.wireguard:return true
        case .sing(let p):return p.engineAvailable
        case .dnsCarrier(let p):return p.available
        case .l2tp:return L2tpProfile.isAvailable
        case .ssh,.amnezia,.openvpn,.openconnect,.sstp,.ikev2:return true
        }
    }
    private static func terminate(_ p:Process) {
        if p.isRunning {
            p.terminate()
            let grace=Date().addingTimeInterval(0.5)
            while p.isRunning && Date()<grace {Thread.sleep(forTimeInterval:0.02)}
            if p.isRunning {Darwin.kill(p.processIdentifier,SIGKILL)}
            p.waitUntilExit()
        }
    }
    /// Explicitly initiated by the user; independent temporary engine, no system proxy changes.
    static func run(link:String,options:MacProbeOptions,ipv4Only:Bool,credentials:OpenVPNCredentials?=nil,systemResolvers:[String]=[])->MacProbeResult {
        guard let profile=try? ClientProfile(link:link),supports(profile) else{return .unsupported}
        guard let binary=Bundle.main.url(forAuxiliaryExecutable:"xray"),let socks=try? port(),let web=try? port(),socks != web else{return .failed}
        Darwin.signal(SIGPIPE,SIG_IGN)
        var helper:Process?,helperPort:Int?,token:String?,sshLaunch:SSHLaunch?
        defer {if let helper {terminate(helper)};sshLaunch?.cleanup()}
        if profile.kind != .xray {
            guard let up=try? port(),up != socks,up != web,let t=try? SSHProfile.localToken() else{return .failed}
            let process=Process(),pipe=Pipe()
            var name="",input:Data?,authenticated=false,socksHelper=false,closeInput=false,readiness:Pipe?
            process.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":"/var/empty"]
            process.standardInput=pipe;process.standardOutput=FileHandle.nullDevice;process.standardError=FileHandle.nullDevice
            do {
                switch profile {
                case let .sing(p):name=p.executable;input=try p.input(port:Int(up),token:t);authenticated=true;closeInput=true
                case let .dnsCarrier(p):name=p.executable;input=try p.input(port:Int(up),token:t,systemResolvers:systemResolvers);authenticated=true;closeInput=true
                case let .amnezia(p):name="ava-awproxy";input=try p.amneziaHelperInput(listen:Int(up))
                case let .wireguard(p):name="ava-awproxy";input=try p.amneziaHelperInput(listen:Int(up),allowStandard:true)
                case let .openvpn(p):
                    name="ava-openvpn"
                    guard let bridge=Bundle.main.url(forAuxiliaryExecutable:"ava-awproxy") else{return .unsupported}
                    process.arguments=p.arguments(bridgePath:bridge.path,port:Int(up));input=try p.runtimeDocument(credentials);closeInput=true
                case let .openconnect(p):
                    guard credentials != nil else{return .unsupported}
                    name="ava-ocproxy";input=try p.helperInput(port:Int(up),credentials:credentials)
                case let .sstp(p):
                    guard credentials != nil else{return .unsupported}
                    name="ava-sstproxy";input=try p.helperInput(port:Int(up),credentials:credentials)
                case let .ikev2(p):
                    guard credentials != nil else{return .unsupported}
                    name="ava-ikeproxy";input=try p.helperInput(port:Int(up),credentials:credentials)
                case let .l2tp(p):
                    name="ava-l2tpproxy";input=try p.helperInput(listenPort:Int(up));let ready=Pipe();process.standardOutput=ready;readiness=ready
                case let .ssh(p):
                    socksHelper=true
                    if p.passwordAuthentication {
                        guard let credentials,credentials.user==p.username,let fingerprint=p.expectedFingerprint else{return .unsupported}
                        name="ava-mmdssh";input=try p.passwordHelperInput(port:Int(up),password:credentials.password,fingerprint:fingerprint,localToken:t);authenticated=true
                    }else{
                        let prepared=try p.stage(dynamicPort:Int(up));sshLaunch=prepared
                        process.executableURL=URL(fileURLWithPath:"/usr/bin/ssh");process.arguments=prepared.arguments;process.environment=prepared.environment;process.standardInput=FileHandle.nullDevice
                    }
                default:return .unsupported
                }
                if !name.isEmpty {
                    guard let executable=Bundle.main.url(forAuxiliaryExecutable:name)else{return .unsupported}
                    process.executableURL=executable
                }
                try process.run();helper=process
                if let input {try pipe.fileHandleForWriting.write(contentsOf:input);if closeInput{try pipe.fileHandleForWriting.close()}}
                if let readiness {
                    guard waitL2tpReady(readiness.fileHandleForReading) else{return .failed}
                }
                func isReady()->Bool {
                    if authenticated {return SSHProfile.helperReady(port:Int(up),localToken:t,user:profile.kind == .ssh ? "ava":MacSingProfile.user)}
                    return sockReady(up,socks:socksHelper)
                }
                let seconds:Double=profile.kind == .dnsCarrier || profile.kind == .ikev2 ? 50 : profile.kind == .sing ? 45:35
                let deadline=Date().addingTimeInterval(seconds)
                while !Task.isCancelled && process.isRunning && Date()<deadline && !isReady(){Thread.sleep(forTimeInterval:0.1)}
                guard !Task.isCancelled,process.isRunning,isReady() else{return .failed}
                helperPort=Int(up);token=authenticated ? t:nil
            }catch{return .failed}
        }
        guard let config=try? profile.configuration(listenPort:Int(socks),httpPort:Int(web),statsPort:nil,sshPort:profile.kind == .ssh ? helperPort:nil,sshLocalToken:token,amneziaPort:profile.kind == .ssh ? nil:helperPort,ipv4Only:ipv4Only) else{return .failed}
        let engine=Process(),inPipe=Pipe(),sink=FileHandle.nullDevice
        engine.executableURL=binary;engine.arguments=["run","-config","stdin:"]
        engine.standardInput=inPipe;engine.standardOutput=sink;engine.standardError=sink
        engine.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":NSHomeDirectory()]
        defer {
            if engine.isRunning {
                engine.terminate()
                let grace=Date().addingTimeInterval(0.5)
                while engine.isRunning && Date()<grace {Thread.sleep(forTimeInterval:0.02)}
                if engine.isRunning {Darwin.kill(engine.processIdentifier,SIGKILL)}
                engine.waitUntilExit()
            }
            try? inPipe.fileHandleForWriting.close()
        }
        do {try engine.run();try inPipe.fileHandleForWriting.write(contentsOf:config);try inPipe.fileHandleForWriting.close()} catch{return .failed}
        let deadline=Date().addingTimeInterval(2)
        while !Task.isCancelled && engine.isRunning && !ready(web) && Date()<deadline {Thread.sleep(forTimeInterval:0.05)}
        guard !Task.isCancelled,engine.isRunning,ready(web) else{return .failed}
        let curl=Process(),out=Pipe()
        curl.executableURL=URL(fileURLWithPath:"/usr/bin/curl")
        var args=["-q","--silent","--show-error","--proxy","http://127.0.0.1:"+String(web),"--noproxy","","--proto","=https","--max-time",String(options.seconds),"--connect-timeout",String(options.seconds),"--max-filesize","1048576","--output","/dev/null","--write-out","%{http_code} %{time_total}"]
        if options.method=="HEAD" {args.append("--head")}
        args += ["--url",options.url.absoluteString]
        curl.arguments=args;curl.standardInput=sink;curl.standardOutput=out;curl.standardError=sink
        curl.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":NSHomeDirectory()]
        do{try curl.run()}catch{return .failed}
        while curl.isRunning && !Task.isCancelled {Thread.sleep(forTimeInterval:0.05)}
        if Task.isCancelled {terminate(curl);return .cancelled}
        let data=out.fileHandleForReading.readDataToEndOfFile()
        curl.waitUntilExit()
        guard curl.terminationStatus==0,engine.isRunning,helper.map({$0.isRunning}) ?? true,let value=String(data:data,encoding:.utf8) else{return .failed}
        return parse(value)
    }
}

@MainActor final class MacProbeController:ObservableObject {
    @Published private(set) var results:[UUID:MacProbeResult]=[:]
    @Published private(set) var running=false
    private var task:Task<Void,Never>?
    func start(_ rows:[SavedProfile],options:MacProbeOptions,ipv4Only:Bool) {
        guard !running,!rows.isEmpty else{return}
        results=Dictionary(uniqueKeysWithValues:rows.map{($0.id,.waiting)})
        running=true
        // Refresh network resolvers once for this isolated test run, never alter DNS.
        let systemResolvers=(try? MacProxy().bootstrapResolvers()) ?? []
        task=Task { [weak self] in
            // Finish every row before retrying a failed one; one slow engine
            // cannot prevent subsequent profiles from being examined.
            for pass in 0...1 {
              for row in rows {
                guard !Task.isCancelled,let self else{break}
                if pass==1 && self.results[row.id] != .failed {continue}
                let link=row.link
                let credentials=row.feedCredentials?.runtime
                let worker=Task.detached(priority:.utility){MacLatencyProbe.run(link:link,options:options,ipv4Only:ipv4Only,credentials:credentials,systemResolvers:systemResolvers)}
                let result=await withTaskCancellationHandler(operation:{await worker.value},onCancel:{worker.cancel()})
                guard !Task.isCancelled else{break}
                self.results[row.id]=result
              }
            }
            guard let self else{return}
            for (id,value) in self.results where value == .waiting { self.results[id] = .cancelled }
            self.running=false;self.task=nil
        }
    }
    func cancel(){task?.cancel()}
}

struct MacProbeSettings:View {
    let language:AvaLanguage
    let palette:AvaThemePalette
    @AppStorage("avaroute.probe.url") private var url="https://www.gstatic.com/generate_204"
    @AppStorage("avaroute.probe.seconds") private var seconds="7"
    @AppStorage("avaroute.probe.method") private var method="HEAD"
    private func tr(_ en:String,_ fa:String)->String { language.translate(en,fa) }
    var body: some View {
        VStack(alignment:.leading,spacing:9) {
            Text(tr("Latency test","تست تأخیر")).font(.headline)
            Text(tr("Supported profiles are tested through an isolated proxy. Unsupported engines are marked explicitly.","کانفیگ‌های سازگار از طریق پراکسی جداگانه تست می‌شوند؛ موتورهای ناسازگار مشخص می‌شوند.")).font(.caption).foregroundStyle(palette.muted)
            TextField(tr("HTTPS test URL","آدرس HTTPS تست"),text:$url).textFieldStyle(.roundedBorder).environment(\.layoutDirection,.leftToRight)
            TextField(tr("Timeout (5–45 seconds)","مهلت تست (۵ تا ۴۵ ثانیه)"),text:$seconds).textFieldStyle(.roundedBorder).environment(\.layoutDirection,.leftToRight)
            Picker(tr("HTTP method","روش HTTP"),selection:$method){Text("HEAD").tag("HEAD");Text("GET").tag("GET")}.pickerStyle(.segmented)
            if (try? MacProbeOptions(url:url,seconds:seconds,method:method)) == nil {
                Text(tr("Enter a valid HTTPS URL and timeout.","آدرس HTTPS و مهلت معتبر وارد کنید.")).font(.caption).foregroundStyle(palette.danger)
            }
        }.padding(14).background(palette.panelBackground(radius:16))
    }
}
