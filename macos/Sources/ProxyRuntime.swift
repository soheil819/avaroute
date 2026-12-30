import AppKit
import Combine
import Darwin
import Foundation

private func localAddress(_ port: UInt16) -> sockaddr_in {
    var a = sockaddr_in()
    a.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    a.sin_family = sa_family_t(AF_INET)
    a.sin_port = port.bigEndian
    a.sin_addr.s_addr = inet_addr("127.0.0.1")
    return a
}
private func withSockAddr<T>(_ address: inout sockaddr_in, _ fn: (UnsafePointer<sockaddr>, socklen_t)->T) -> T {
    withUnsafePointer(to: &address) { ref in
        ref.withMemoryRebound(to: sockaddr.self, capacity: 1) { fn($0,socklen_t(MemoryLayout<sockaddr_in>.size)) }
    }
}
private func freeLocalPort() throws -> UInt16 {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { throw ProfileError("engine") }
    defer { Darwin.close(fd) }
    var a = localAddress(0)
    guard withSockAddr(&a,{ Darwin.bind(fd,$0,$1) }) == 0 else { throw ProfileError("engine") }
    var length = socklen_t(MemoryLayout<sockaddr_in>.size)
    let status = withUnsafeMutablePointer(to: &a) { p in
        p.withMemoryRebound(to:sockaddr.self,capacity:1) { getsockname(fd,$0,&length) }
    }
    guard status == 0 else { throw ProfileError("engine") }
    return UInt16(bigEndian:a.sin_port)
}
func sockReady(_ p: UInt16, socks: Bool = true) -> Bool {
    let fd = socket(AF_INET,SOCK_STREAM,0)
    guard fd >= 0 else { return false }
    defer { Darwin.close(fd) }
    var timeout = timeval(tv_sec:0,tv_usec:200_000)
    setsockopt(fd,SOL_SOCKET,SO_RCVTIMEO,&timeout,socklen_t(MemoryLayout<timeval>.size))
    setsockopt(fd,SOL_SOCKET,SO_SNDTIMEO,&timeout,socklen_t(MemoryLayout<timeval>.size))
    var addr = localAddress(p)
    guard withSockAddr(&addr,{ Darwin.connect(fd,$0,$1) }) == 0 else { return false }
    guard socks else { return true }
    let greeting:[UInt8] = [5,1,0]
    guard greeting.withUnsafeBytes({ Darwin.send(fd,$0.baseAddress,3,0) }) == 3 else { return false }
    var answer=[UInt8](repeating:0,count:2)
    return answer.withUnsafeMutableBytes({ Darwin.recv(fd,$0.baseAddress,2,MSG_WAITALL) }) == 2 && answer == [5,0]
}

/// Only the exact L2TP child can write its private readiness marker. A
/// coincidental listener on the reserved port cannot signal authentication.
func waitL2tpReady(_ handle:FileHandle)->Bool {
    let expected=Array("READY\n".utf8)
    var bytes=[UInt8]()
    let deadline=DispatchTime.now().uptimeNanoseconds + 55_000_000_000
    defer {try? handle.close()}
    while bytes.count<expected.count,DispatchTime.now().uptimeNanoseconds<deadline {
        if Task.isCancelled {return false}
        var p=pollfd(fd:handle.fileDescriptor,events:Int16(POLLIN),revents:0)
        let result=Darwin.poll(&p,1,200)
        if result<0 {if errno==EINTR {continue};return false}
        if result==0 {continue}
        guard p.revents & Int16(POLLIN|POLLHUP) != 0 else{return false}
        var buffer=[UInt8](repeating:0,count:expected.count-bytes.count)
        let n=buffer.withUnsafeMutableBytes{Darwin.read(handle.fileDescriptor,$0.baseAddress,$0.count)}
        guard n>0 else{return false}
        bytes.append(contentsOf:buffer.prefix(n))
        guard bytes==Array(expected.prefix(bytes.count)) else{return false}
    }
    return bytes==expected
}
@MainActor final class ProxyRuntime: ObservableObject {
    enum State: Equatable { case idle, starting, ready(Int), dns, failed(String) }
    @Published private(set) var state: State = .idle
    @Published private(set) var profile: ClientProfile?
    @Published private(set) var lanProxy:MacLANProxy?
    private(set) var loadedLink:String?
    @Published var banner: String?
    @Published private(set) var traffic: TrafficSample?
    @Published private(set) var history: [TrafficSample] = []
    private var trafficTask:Task<Void,Never>?
    private var trafficServerTask:Task<Void,Never>?
    private var trafficSession=UUID()
    private var trafficEpoch=0
    private var trafficLatest:MacTrafficObservation?
    private var trafficPeer:MacTrafficServerObservation?
    private var trafficLastRequest:Double?
    // The UI obtains the source from the selected profile's actual saved HTTPS subscription.
    // No subscription URL is persisted by traffic history; a connection without this binding is local-only.
    var trafficSource:URL?
    let trafficLedger=MacTrafficLedger()
    @Published private(set) var liveTraffic:MacTrafficLive?
    @Published private(set) var trafficCapture:MacTrafficCapture?


    private var child: Process?
    private var auxChild: Process?
    private var dnsRelay:MacDNSRelay?
    private var dnsWatch:Task<Void,Never>?
    @Published private(set) var managedDNSActive=false
    private func cleanDNS(){
        dnsWatch?.cancel();dnsWatch=nil
        dnsRelay?.stop();dnsRelay=nil;managedDNSActive=false
    }
    /// Restore the compound lease before stopping any live resolver.
    private func dnsFailed(_ id:UUID,code:String="dns-relay"){
        guard generation==id else{return}
        do {if macProxy.ownsJournal {try macProxy.disable()}}
        catch {state = .failed("proxy-restore");return}
        stopEngine(failure:code)
    }

    private var sshLaunch:SSHLaunch?
    private var auxInput:FileHandle?

    private func cleanAux() {
        try? auxInput?.close();auxInput=nil
        if let auxChild, auxChild.isRunning {
            auxChild.terminate()
            // Give native worker a grace period to close its session and any
            // owned subprocess; stop hung workers without touching other apps.
            DispatchQueue.global(qos:.utility).asyncAfter(deadline:.now()+3) {
                if auxChild.isRunning {Darwin.kill(auxChild.processIdentifier,SIGKILL)}
            }
        }
        auxChild=nil
        sshLaunch?.cleanup()
        sshLaunch=nil
    }
    private var poll: Task<Void,Never>?
    private var mtuPreparation:Task<Void,Never>?
    private var generation = UUID()
    private let macProxy = MacProxy()
    var systemProxyApplied: Bool { macProxy.applied }
    var recoveryPending: Bool { macProxy.recoveryPending && !macProxy.applied }
    var locked: Bool { active || child != nil || recoveryPending }


    var active: Bool {
        switch state { case .starting, .ready, .dns: return true; default: return false }
    }
    func load(_ raw: String) -> Bool {
        guard child == nil else { return false }
        do {
            profile=try ClientProfile(link:raw)
            loadedLink=raw
            state = .idle
            banner=nil
            return true
        } catch {
            profile=nil; loadedLink=nil;state = .idle
            banner=(error as? ProfileError)?.code ?? "link"
            return false
        }
    }
    func clear() {
        guard child == nil else { return }
        profile=nil;loadedLink=nil;banner=nil; state = .idle
    }

    func connect(useMacProxy: Bool,manageDNS:Bool=false,credentials:OpenVPNCredentials?=nil,sshFingerprint:String?=nil,ipv4Only:Bool=false,
                 ports:LocalProxyPorts = .standard, lan:MacLANProxy?=nil, onReady:(() -> Void)?=nil) {
        guard child == nil, !locked, let profile else { return }
        guard let target=TunnelMTUProbe.target(profile) else {
            launch(profile:profile,useMacProxy:useMacProxy,manageDNS:manageDNS,credentials:credentials,sshFingerprint:sshFingerprint,ipv4Only:ipv4Only,ports:ports,lan:lan,mtuLimit:avaTunnelMTU,onReady:onReady)
            return
        }
        let id=UUID()
        generation=id
        banner=nil
        state = .starting
        mtuPreparation=Task { [weak self] in
            let worker=Task.detached(priority:.utility) {TunnelMTUProbe.measure(target)}
            let measured=await withTaskCancellationHandler(operation:{await worker.value},onCancel:{worker.cancel()})
            guard !Task.isCancelled, let self, self.generation==id else {return}
            self.mtuPreparation=nil
            self.launch(profile:profile,useMacProxy:useMacProxy,manageDNS:manageDNS,credentials:credentials,sshFingerprint:sshFingerprint,ipv4Only:ipv4Only,
                        ports:ports,lan:lan,mtuLimit:measured ?? avaTunnelMTU,onReady:onReady)
        }
    }

    private func launch(profile:ClientProfile,useMacProxy:Bool,manageDNS:Bool,credentials:OpenVPNCredentials?,sshFingerprint:String?,
                        ipv4Only:Bool,ports:LocalProxyPorts,lan:MacLANProxy?,mtuLimit:Int,onReady:(() -> Void)?) {
        guard child==nil && !recoveryPending else {return}
        banner=nil
        var process: Process?
        do {
            guard let binary=Bundle.main.url(forAuxiliaryExecutable:"xray"), FileManager.default.isExecutableFile(atPath:binary.path)
                else { throw ProfileError("engine") }
            try ports.checkAvailable()
            let port=ports.socks
            let webPort=ports.http
            var statsPort:Int?
            for _ in 0..<8 {
                guard let candidate=try? freeLocalPort() else { break }
                if candidate != port && candidate != webPort { statsPort=Int(candidate); break }
            }
            let id=UUID()
            generation=id
            let isSSH=profile.kind == .ssh
            let isDNSCarrier=profile.kind == .dnsCarrier
            let isSing=profile.kind == .sing || isDNSCarrier
            let passwordSSH:Bool
            if case let .ssh(ssh)=profile { passwordSSH=ssh.passwordAuthentication } else {passwordSSH=false}
            let sshLocalToken = (passwordSSH || isSing) ? try SSHProfile.localToken() : nil
            let rules=MacRoutingRules.saved()
            if profile.kind == .xray {
                try rules.validate()
                if rules.hasDirect {trafficSource=nil}
            }
            let packetProfile:WireGuardProfile?
            switch profile {
            case let .amnezia(p): packetProfile=p
            #if AVA_MONTEREY || AVA_PARITY
            case let .wireguard(p): packetProfile=p
            #endif
            default: packetProfile=nil
            }
            let isOpenVPN=profile.kind == .openvpn
            let isOpenConnect=profile.kind == .openconnect
            let isSSTP=profile.kind == .sstp
            let isIKEv2=profile.kind == .ikev2
            let isL2tp=profile.kind == .l2tp
            if isL2tp && !L2tpProfile.isAvailable {throw ProfileError("l2tp-engine")}
            let isHTTPS=isOpenConnect || isSSTP
            let pipeHelper=isHTTPS || isIKEv2 || isL2tp
            let usesHelper=isSing || isSSH || packetProfile != nil || isOpenVPN || pipeHelper
            let helperError:String = isDNSCarrier ? "dns-carrier-engine" : isSing ? "sing-engine" : isL2tp ? "l2tp-engine" : isIKEv2 ? "ikev2-engine" : isSSTP ? "sstp-engine" : isSSH ? "ssh-engine" :
                (isOpenConnect ? "openconnect-engine" :
                  (isOpenVPN ? "openvpn-engine" : (profile.kind == .wireguard ? "wireguard-engine" : "amnezia-engine")))
            let upstreamPort:UInt16?
            var l2tpReady:FileHandle?
            if usesHelper {
                var upstream:UInt16?
                for _ in 0..<8 {
                    let candidate=try freeLocalPort()
                    if candidate != port && candidate != webPort && Int(candidate) != statsPort {upstream=candidate;break}
                }
                guard let upstream else {throw ProfileError(helperError)}
                upstreamPort=upstream
                let process=Process()
                if case let .ssh(ssh)=profile {
                    if ssh.passwordAuthentication {
                        guard let credentials,credentials.user==ssh.username,
                              let fingerprint=ssh.expectedFingerprint ?? sshFingerprint,
                              let token=sshLocalToken,
                              let executable=Bundle.main.url(forAuxiliaryExecutable:"ava-mmdssh"),
                              FileManager.default.isExecutableFile(atPath:executable.path)
                        else {throw ProfileError("ssh-host-key")}
                        // Validate before process launch; secrets only ever go through private stdin.
                        _=try ssh.passwordHelperInput(port:Int(upstream),password:credentials.password,fingerprint:fingerprint,localToken:token)
                        let io=Pipe()
                        process.executableURL=executable
                        process.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":"/var/empty"]
                        process.standardInput=io;auxInput=io.fileHandleForWriting
                    } else {
                        let prepare=try ssh.stage(dynamicPort:Int(upstream))
                        sshLaunch=prepare
                        process.executableURL=URL(fileURLWithPath:"/usr/bin/ssh")
                        process.arguments=prepare.arguments
                        process.environment=prepare.environment
                        process.standardInput=FileHandle.nullDevice
                    }
                } else if isSing {
                    let name:String
                    if case let .dnsCarrier(p)=profile {name=p.executable} else if case let .sing(p)=profile{name=p.executable}else{name="ava-sing"}
                    guard let executable=Bundle.main.url(forAuxiliaryExecutable:name),FileManager.default.isExecutableFile(atPath:executable.path) else{throw ProfileError(helperError)}
                    let io=Pipe();process.executableURL=executable;process.standardInput=io;auxInput=io.fileHandleForWriting
                    process.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":"/var/empty"]
                } else if pipeHelper {
                    guard let executable=Bundle.main.url(forAuxiliaryExecutable:isL2tp ? "ava-l2tpproxy" : isIKEv2 ? "ava-ikeproxy" : isSSTP ? "ava-sstproxy" : "ava-ocproxy"),
                          FileManager.default.isExecutableFile(atPath:executable.path)
                    else {throw ProfileError(helperError)}
                    let io=Pipe()
                    process.executableURL=executable
                    process.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":"/var/empty"]
                    process.standardInput=io
                    auxInput=io.fileHandleForWriting
                } else if case let .openvpn(p)=profile {
                    guard let executable=Bundle.main.url(forAuxiliaryExecutable:"ava-openvpn"),
                          let helper=Bundle.main.url(forAuxiliaryExecutable:"ava-awproxy"),
                          FileManager.default.isExecutableFile(atPath:executable.path),
                          FileManager.default.isExecutableFile(atPath:helper.path)
                    else {throw ProfileError(helperError)}
                    let io=Pipe()
                    process.executableURL=executable
                    process.arguments=p.arguments(bridgePath:helper.path,port:Int(upstream))
                    process.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":"/var/empty"]
                    process.standardInput=io
                    auxInput=io.fileHandleForWriting
                } else {
                    guard packetProfile != nil,
                          let helper=Bundle.main.url(forAuxiliaryExecutable:"ava-awproxy"),
                          FileManager.default.isExecutableFile(atPath:helper.path)
                    else {throw ProfileError(helperError)}
                    let io=Pipe()
                    process.executableURL=helper
                    process.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":NSHomeDirectory()]
                    process.standardInput=io
                    auxInput=io.fileHandleForWriting
                }
                if isL2tp {
                    let readiness=Pipe()
                    process.standardOutput=readiness
                    l2tpReady=readiness.fileHandleForReading
                } else {process.standardOutput=FileHandle.nullDevice}
                process.standardError=FileHandle.nullDevice
                process.terminationHandler={ [weak self] _ in
                    Task { @MainActor [weak self] in
                        guard let self, self.generation==id else {return}
                        do { if self.macProxy.ownsJournal {try self.macProxy.disable()} }
                        catch {
                            self.cleanAux()
                            self.poll?.cancel()
                            self.state = .failed("proxy-restore")
                            return
                        }
                        self.stopEngine(failure:helperError)
                    }
                }
                try process.run()
                auxChild=process
                if case let .ssh(ssh)=profile,ssh.passwordAuthentication {
                    guard let credentials,let fingerprint=ssh.expectedFingerprint ?? sshFingerprint,let token=sshLocalToken else{throw ProfileError("ssh-host-key")}
                    try auxInput?.write(contentsOf:ssh.passwordHelperInput(port:Int(upstream),password:credentials.password,fingerprint:fingerprint,localToken:token))
                } else if case let .dnsCarrier(p)=profile {
                    guard let token=sshLocalToken else{throw ProfileError(helperError)}
                    let resolvers=p.resolvers.isEmpty ? try macProxy.bootstrapResolvers():[]
                    try auxInput?.write(contentsOf:p.input(port:Int(upstream),token:token,systemResolvers:resolvers))
                    try auxInput?.close();auxInput=nil
                } else if case let .sing(p)=profile {
                    guard let token=sshLocalToken else{throw ProfileError(helperError)}
                    try auxInput?.write(contentsOf:p.input(port:Int(upstream),token:token))
                    try auxInput?.close();auxInput=nil
                } else if let packetProfile {
                    try auxInput?.write(contentsOf:packetProfile.amneziaHelperInput(listen:Int(upstream),allowStandard:profile.kind == .wireguard,mtuLimit:mtuLimit))
                } else if case let .l2tp(p)=profile {
                    try auxInput?.write(contentsOf:p.helperInput(listenPort:Int(upstream)))
                } else if case let .ikev2(p)=profile {
                    try auxInput?.write(contentsOf:p.helperInput(port:Int(upstream),credentials:credentials,mtuLimit:mtuLimit))
                } else if case let .openconnect(p)=profile {
                    try auxInput?.write(contentsOf:p.helperInput(port:Int(upstream),credentials:credentials,mtuLimit:mtuLimit))
                } else if case let .sstp(p)=profile {
                    try auxInput?.write(contentsOf:p.helperInput(port:Int(upstream),credentials:credentials,mtuLimit:mtuLimit))
                } else if case let .openvpn(p)=profile {
                    // OpenVPN consumes its self-contained configuration over stdin and never sees a filename.
                    try auxInput?.write(contentsOf:p.runtimeDocument(credentials,mtuLimit:mtuLimit))
                    try auxInput?.close()
                    auxInput=nil
                }
            } else {upstreamPort=nil}
            var data=try profile.configuration(listenPort:Int(port),httpPort:Int(webPort),statsPort:statsPort,
                                               sshPort:isSSH ? upstreamPort.map(Int.init) : nil,sshLocalToken:sshLocalToken,
                                               amneziaPort:isSSH ? nil : upstreamPort.map(Int.init),ipv4Only:ipv4Only,mtuLimit:mtuLimit)
            if profile.kind == .xray {data=try rules.apply(to:data)}
            if let lan {data=try lan.apply(to:data)}

            let dnsHTTPPort:Int?
            let dnsToken:String?
            if useMacProxy && manageDNS {
                var reserved:Int?
                for _ in 0..<8 {
                    let candidate=try freeLocalPort()
                    if candidate != port && candidate != webPort && candidate != upstreamPort && Int(candidate) != statsPort {reserved=Int(candidate);break}
                }
                guard let reserved else{throw ProfileError("dns-relay")}
                let token=try SSHProfile.localToken()
                dnsHTTPPort=reserved;dnsToken=token
                data=try MacDNSRoute.apply(to:data,port:reserved,token:token)
            } else {dnsHTTPPort=nil;dnsToken=nil}
            let p=Process()
            process=p
            let pipe=Pipe()
            let sink=FileHandle.nullDevice
            p.executableURL=binary
            p.arguments=["run","-config","stdin:"]
            p.standardInput=pipe; p.standardOutput=sink; p.standardError=sink
            // Do not let shell environment variables redirect engine assets or logs.
            p.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":NSHomeDirectory()]
            p.terminationHandler={ [weak self] _ in
                Task { @MainActor [weak self] in
                    guard let self, self.generation == id else { return }
                    self.lanProxy=nil;self.child=nil; self.poll?.cancel(); self.poll=nil; self.stopTraffic(); self.cleanAux()
                    do {
                        if self.macProxy.ownsJournal { try self.macProxy.disable() }
                        self.cleanDNS()
                        self.state = .failed("end")
                    } catch { self.state = .failed("proxy-restore") }
                }
            }
            state = .starting
            try p.run()
            child=p
            defer { try? pipe.fileHandleForWriting.close() }
            try pipe.fileHandleForWriting.write(contentsOf:data)
            poll=Task { [weak self] in
                let listener=await Task.detached(priority:.utility) {
                    if isL2tp {
                        guard let marker=l2tpReady,waitL2tpReady(marker) else{return false}
                    }
                    for _ in 0..<(isL2tp ? 38 : isIKEv2 ? 520 : isDNSCarrier ? 480 : isSing ? 450 : (isOpenVPN || isHTTPS) ? 320 : upstreamPort == nil ? 38 : 125) {
                        if sockReady(port),
                           sockReady(webPort,socks:false),
                           upstreamPort.map({ upstream in
                               if let token=sshLocalToken {return SSHProfile.helperReady(port:Int(upstream),localToken:token,user:isSing ? MacSingProfile.user:"ava")}
                               return sockReady(upstream,socks:isSSH)
                           }) ?? true {return true}
                        try? await Task.sleep(nanoseconds:100_000_000)
                    }
                    return false
                }.value
                guard !Task.isCancelled, let self, self.generation==id else { return }
                if listener, self.child?.isRunning==true, upstreamPort == nil || self.auxChild?.isRunning==true {
                    if useMacProxy {
                        do {
                            var relayPort:Int?
                            if manageDNS {
                                guard let dnsHTTPPort,let dnsToken else{throw ProfileError("dns-relay")}
                                let resolvers=try self.macProxy.bootstrapResolvers()
                                let relay=try MacDNSRelay(profile:profile,httpPort:dnsHTTPPort,proxyToken:dnsToken,bootstrapResolvers:resolvers,onExit:{ [weak self] in self?.dnsFailed(id) })
                                self.dnsRelay=relay
                                let readiness=relay.readiness
                                let resolvedPort=await Task.detached(priority:.utility){MacDNSRelay.waitReady(readiness)}.value
                                guard !Task.isCancelled,self.generation==id else{return}
                                guard let resolvedPort,relay.process.isRunning,self.child?.isRunning==true,
                                      resolvedPort != Int(webPort),resolvedPort != Int(port),resolvedPort != statsPort,resolvedPort != dnsHTTPPort
                                else {throw ProfileError("dns-relay")}
                                relayPort=resolvedPort
                            }
                            try self.macProxy.enable(http:Int(webPort),socks:Int(port),relayPort:relayPort)
                            if manageDNS {
                                // configd/mDNSResponder update asynchronously. Do not mark the
                                // feature active unless the effective system DNS matches our lease.
                                for _ in 0..<20 {
                                    if self.macProxy.managedDNSIsEffective(){break}
                                    try? await Task.sleep(nanoseconds:150_000_000)
                                    guard !Task.isCancelled,self.generation==id else{return}
                                }
                                guard self.macProxy.managedDNSIsEffective() else {
                                    self.dnsFailed(id,code:"dns-relay-system");return
                                }
                                self.managedDNSActive=true
                                self.dnsWatch=Task { [weak self] in
                                    while !Task.isCancelled {
                                        try? await Task.sleep(nanoseconds:1_000_000_000)
                                        guard !Task.isCancelled,let self,self.generation==id else{return}
                                        if !self.macProxy.managedDNSIsEffective() {
                                            self.dnsFailed(id,code:"dns-network-change");return
                                        }
                                    }
                                }
                            }
                        }
                        catch {
                            let code=(error as? ProfileError)?.code ?? "proxy-permission"
                            if self.macProxy.applied || self.recoveryPending {
                                self.state = .failed("proxy-restore")
                            } else {
                                self.stopEngine(failure:code)
                            }
                            return
                        }
                    }
                    self.lanProxy=lan;self.state = .ready(Int(port))
                    onReady?()
                    if let statsPort { self.track(binary:binary,port:statsPort,engine:profile.kind.rawValue,source:self.trafficSource) }
                } else {
                    self.stopEngine(failure:upstreamPort == nil ? "engine" : helperError)
                }
            }
        } catch {
            generation=UUID()
            if process?.isRunning==true { process?.terminate() }
            child=nil
            cleanAux()
            cleanDNS()
            trafficSource=nil
            state = .failed((error as? ProfileError)?.code ?? "engine")
        }
    }
    func startDNS(_ servers:String) {
        guard !locked else { return }
        banner=nil
        do {
            try macProxy.enableDNS(servers)
            state = .dns
            poll=Task { [weak self] in
                while !Task.isCancelled {
                    try? await Task.sleep(nanoseconds:1_000_000_000)
                    guard !Task.isCancelled, let self else { return }
                    if !self.macProxy.dnsStillPrimary() {
                        self.stop()
                        if self.state == .idle { self.state = .failed("dns-network-change") }
                        return
                    }
                }
            }
        } catch {
            state = .failed(recoveryPending ? "proxy-restore" : (error as? ProfileError)?.code ?? "proxy-permission")
        }
    }

    func stop() {
        do { if macProxy.applied || recoveryPending { try macProxy.disable() } }
        catch { state = .failed("proxy-restore"); return }
        stopEngine()
    }

    private func stopEngine(failure: String? = nil) {
        lanProxy=nil
        stopTraffic()
        mtuPreparation?.cancel(); mtuPreparation=nil
        generation=UUID()
        cleanAux()
        cleanDNS()
        poll?.cancel()
        poll=nil
        if let p=child, p.isRunning {
            p.terminate()
            // Keep the terminating instance reserved, so rapid Stop/Start can't overlap.
            let stopID=generation
            Task { @MainActor [weak self] in
                for _ in 0..<16 {
                    if !p.isRunning { break }
                    try? await Task.sleep(nanoseconds:50_000_000)
                }
                guard let self, self.generation==stopID else { return }
                if p.isRunning {
                    self.state = .failed("stop")
                    return
                }
                self.child=nil
                if self.state == .starting { self.state = failure.map(State.failed) ?? .idle }
            }
            state = .starting
        } else {
            child=nil
            state = failure.map(State.failed) ?? .idle
        }
    }
    @discardableResult func startTrafficCapture()->Bool {
        guard case .ready=state,trafficCapture?.running != true,
              let latest=trafficLatest,
              ProcessInfo.processInfo.systemUptime-latest.mono<=6 else{return false}
        trafficCapture=MacTrafficCapture(latest);return true
    }
    func stopTrafficCapture() {
        guard var capture=trafficCapture,capture.running else{return}
        if case .ready=state,let latest=trafficLatest,
           latest.mono>capture.baseline.mono, ProcessInfo.processInfo.systemUptime-latest.mono<=6 {
            capture.observe(latest)
            capture.finish(at:latest.at,incomplete:false)
        } else {capture.finish(at:Date(),incomplete:true)}
        trafficCapture=capture
    }
    private func interruptTrafficCapture(at:Date) {
        guard var capture=trafficCapture,capture.running else{return}
        capture.finish(at:at,incomplete:true);trafficCapture=capture
    }

    private func stopTraffic() {
        interruptTrafficCapture(at:Date())
        trafficTask?.cancel(); trafficTask=nil
        trafficServerTask?.cancel();trafficServerTask=nil
        trafficSession=UUID()
        trafficLatest=nil;trafficPeer=nil;trafficLastRequest=nil
        trafficSource=nil
        if var live=liveTraffic {
            live.status = .closed
            liveTraffic=live
        }
        trafficLedger.flush()
        traffic=nil; history=[]
    }

    @discardableResult func resetTrafficComparisons()->Bool {
        guard trafficLedger.resetPairs() else{return false}
        // An in-flight reading cannot be added to the deleted generation.
        trafficServerTask?.cancel();trafficServerTask=nil
        trafficPeer=nil;trafficLastRequest=nil
        if var live=liveTraffic {
            live.pairedLocal=0;live.pairedServer=0;live.intervals=0;live.gaps=0;live.serverAt=nil
            if live.status != .noAccount && live.status != .closed {live.status = .waiting}
            liveTraffic=live
        }
        return true
    }

    private func track(binary:URL,port:Int,engine:String,source:URL?) {
        stopTraffic()
        let id=trafficSession
        trafficEpoch=0
        let validSource=source.flatMap{ $0.scheme?.lowercased()=="https" && $0.host != nil && $0.user==nil && $0.password==nil ? $0:nil }
        liveTraffic=MacTrafficLive(engine:engine,startingMono:ProcessInfo.processInfo.systemUptime,
                                   status:validSource == nil ? .noAccount:.waiting)
        trafficTask=Task { [weak self] in
            var previous:MacTrafficObservation?
            var observedEpoch=0
            while !Task.isCancelled {
                let counts=await Task.detached(priority:.utility) { LocalTraffic.read(binary:binary,port:port) }.value
                guard !Task.isCancelled, let self, self.trafficSession==id,
                      var live=self.liveTraffic else { return }
                guard case .ready=self.state else {self.stopTraffic();return}
                let now=ProcessInfo.processInfo.systemUptime, date=Date()
                live.duration=max(0,now-live.startingMono)
                if observedEpoch != self.trafficEpoch { previous=nil;observedEpoch=self.trafficEpoch }
                if let counts, MacTrafficBytes(down:counts.downstream,up:counts.upstream).total != nil {
                    let bytes=MacTrafficBytes(down:counts.downstream,up:counts.upstream)
                    if let old=previous {
                        let time=now-old.mono
                        if time>0,time<=15, let delta=bytes.delta(from:old.bytes),
                           let total=(live.bytes ?? MacTrafficBytes()).adding(delta) {
                            live.bytes=total
                            let rate=TrafficSample(down:Double(delta.down)*8/1_000_000/time,
                                                   up:Double(delta.up)*8/1_000_000/time)
                            self.traffic=rate
                            self.history=Array((self.history+[rate]).suffix(30))
                            self.trafficLedger.record(delta,engine:engine,at:date)
                        } else {
                            self.recordLocalGap(&live,engine:engine,at:date)
                            observedEpoch=self.trafficEpoch
                        }
                    }
                    let snapshot=MacTrafficObservation(bytes:bytes,at:date,mono:now,epoch:self.trafficEpoch)
                    previous=snapshot
                    self.trafficLatest=snapshot
                    if var capture=self.trafficCapture,capture.running {
                        capture.observe(snapshot);self.trafficCapture=capture
                    }
                    live.phoneAt=date
                } else {
                    if previous != nil {self.recordLocalGap(&live,engine:engine,at:date)}
                    observedEpoch=self.trafficEpoch
                    previous=nil;self.trafficLatest=nil
                    self.traffic=nil;self.history=[]
                }
                self.liveTraffic=live
                if let validSource,self.trafficLatest != nil,
                   self.trafficServerTask==nil,
                   self.trafficLastRequest.map({now-$0>=60}) ?? true {
                    self.sampleServer(source:validSource,session:id)
                }
                try? await Task.sleep(nanoseconds:1_400_000_000)
            }
        }
    }

    private func recordLocalGap(_ live:inout MacTrafficLive,engine:String,at:Date) {
        interruptTrafficCapture(at:at)
        live.localGaps+=1;trafficEpoch+=1
        trafficLedger.gap(engine:engine,at:at,comparison:false)
        if trafficPeer != nil {
            live.gaps+=1
            trafficLedger.gap(engine:engine,at:at,comparison:true)
        }
        trafficPeer=nil
        if live.status != .noAccount && live.status != .closed {live.status = .missing}
        traffic=nil;history=[]
    }

    private func sampleServer(source:URL,session:UUID) {
        trafficLastRequest=ProcessInfo.processInfo.systemUptime
        let epoch=trafficEpoch
        if var live=liveTraffic {live.status = .checking;liveTraffic=live}
        trafficServerTask=Task { [weak self] in
            // Retry once if the original HTTPS subscription is temporarily unavailable.
            var server:UInt64?
            for attempt in 0...1 {
                guard !Task.isCancelled else{return}
                do { server=try await FeedSupport.readUsage(source)?.used }
                catch { server=nil }
                guard !Task.isCancelled else{return}
                if server != nil {break}
                if attempt==0 {try? await Task.sleep(nanoseconds:400_000_000)}
            }
            guard !Task.isCancelled,let self,self.trafficSession==session,
                  var live=self.liveTraffic else{return}
            self.trafficServerTask=nil
            let now=Date(),mono=ProcessInfo.processInfo.systemUptime
            // Reading and local counter are independent; only current, matching-session samples qualify.
            if let server,server<=MacTrafficBytes.maxValue,
               let phone=self.trafficLatest,phone.epoch==epoch && epoch==self.trafficEpoch,
               mono>=phone.mono,mono-phone.mono<=6 {
                let sample=MacTrafficServerObservation(phone:phone,used:server,at:now)
                live.serverAt=now
                if let old=self.trafficPeer {
                    if let (local,remote)=sample.pairedDelta(from:old),
                       let pl=MacTrafficBytes.add(live.pairedLocal,local),
                       let ps=MacTrafficBytes.add(live.pairedServer,remote) {
                        live.pairedLocal=pl;live.pairedServer=ps;live.intervals+=1;live.status = .matched
                        self.trafficLedger.recordPair(local:local,server:remote,engine:live.engine,at:now)
                    } else {
                        live.gaps+=1;live.status = .waiting
                        self.trafficLedger.gap(engine:live.engine,at:now,comparison:true)
                    }
                } else {live.status = .waiting}
                self.trafficPeer=sample
            } else {
                live.gaps+=1;live.status = .missing;self.trafficPeer=nil
                self.trafficLedger.gap(engine:live.engine,at:now,comparison:true)
            }
            self.liveTraffic=live
        }
    }

    func terminateForQuit() -> Bool {
        do { if macProxy.ownsJournal { try macProxy.disable() } }
        catch { state = .failed("proxy-restore"); return false }
        stopTraffic()
        generation=UUID()
        mtuPreparation?.cancel(); mtuPreparation=nil
        cleanAux()
        cleanDNS()
        if let child, child.isRunning { child.terminate() }
        return true
    }
}
