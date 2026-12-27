import Foundation
import Darwin

/// Start a loopback UDP/TCP resolver only after the actual local HTTP proxy
/// is up. The private stdout readiness marker is emitted after a successful
/// encrypted DNS query through that proxy, not simply after port binding.
@MainActor final class MacDNSRelay {
    let process:Process
    private let input:FileHandle
    let readiness:FileHandle
    init(profile:ClientProfile,httpPort:Int,proxyToken:String,bootstrapResolvers:[String],onExit:@escaping @MainActor ()->Void) throws {
        guard let helper=Bundle.main.url(forAuxiliaryExecutable:"ava-dnsrelay"),
              FileManager.default.isExecutableFile(atPath:helper.path)
        else{throw ProfileError("dns-relay")}
        let payload:[String:Any]=["proxyPort":httpPort,"proxyToken":proxyToken,"bootstrap":profile.dnsBootstrapHosts,"resolverIPs":bootstrapResolvers]
        var data=try JSONSerialization.data(withJSONObject:payload,options:[.sortedKeys])
        data.append(10)
        guard data.count<=8192 else{throw ProfileError("dns-relay")}
        let process=Process(),inPipe=Pipe(),outPipe=Pipe()
        self.process=process;input=inPipe.fileHandleForWriting;readiness=outPipe.fileHandleForReading
        process.executableURL=helper
        process.standardInput=inPipe;process.standardOutput=outPipe;process.standardError=FileHandle.nullDevice
        // Explicit loopback proxy only; no shell proxy/environment overrides.
        process.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":"/var/empty"]
        process.terminationHandler={ _ in Task { @MainActor in onExit() } }
        do {try process.run();try input.write(contentsOf:data)}
        catch{try? input.close();if process.isRunning{process.terminate()};throw ProfileError("dns-relay")}
    }
    func stop(){
        process.terminationHandler=nil
        try? input.close()
        if process.isRunning {process.terminate()}
    }
    nonisolated static func waitReady(_ handle:FileHandle)->Int? {
        let until=DispatchTime.now().uptimeNanoseconds+8_000_000_000
        var bytes=[UInt8]()
        defer{try? handle.close()}
        while bytes.count<20,DispatchTime.now().uptimeNanoseconds<until {
            if Task.isCancelled{return nil}
            var fd=pollfd(fd:handle.fileDescriptor,events:Int16(POLLIN),revents:0)
            let result=Darwin.poll(&fd,1,200)
            if result<0 {if errno==EINTR{continue};return nil}
            if result==0 {continue}
            guard fd.revents & Int16(POLLIN|POLLHUP) != 0 else{return nil}
            var byte:UInt8=0
            guard Darwin.read(handle.fileDescriptor,&byte,1)==1 else{return nil}
            if byte==10 {
                guard let line=String(bytes:bytes,encoding:.utf8),line.hasPrefix("READY "),
                      let port=Int(line.dropFirst(6)),(1024...65535).contains(port),
                      line=="READY "+String(port) else{return nil}
                return port
            }
            bytes.append(byte)
        }
        return nil
    }
}

/// A dedicated, authenticated loopback HTTP CONNECT inbound ensures DNS is
/// routed over the selected proxy even with user direct/block rules. It is
/// not exposed as an unauthenticated alternate proxy.
enum MacDNSRoute {
    static let tag="ava-dns-http"
    static func apply(to data:Data,port:Int,token:String)throws->Data {
        guard token.utf8.count==43,(1024...65535).contains(port),
              var config=try JSONSerialization.jsonObject(with:data) as? [String:Any],
              var inputs=config["inbounds"] as? [[String:Any]],
              let outputs=config["outbounds"] as? [[String:Any]],
              outputs.contains(where:{($0["tag"] as? String)=="proxy"}),
              !inputs.contains(where:{($0["tag"] as? String)==tag||($0["port"] as? Int)==port})
        else{throw ProfileError("dns-relay")}
        inputs.append(["tag":tag,"listen":"127.0.0.1","port":port,"protocol":"http",
                       "settings":["accounts":[["user":"ava-dns","pass":token]],"allowTransparent":false]])
        var routing=config["routing"] as? [String:Any] ?? ["domainStrategy":"AsIs"]
        var rules=routing["rules"] as? [[String:Any]] ?? []
        rules.insert(["type":"field","inboundTag":[tag],"outboundTag":"proxy"],at:0)
        routing["rules"]=rules
        config["inbounds"]=inputs;config["routing"]=routing
        return try JSONSerialization.data(withJSONObject:config,options:[.sortedKeys])
    }
}
