import Foundation
import Darwin

enum LocalProxyProtocol:String,CaseIterable,Identifiable {
    case socks5,http
    var id:String { rawValue }
    var name:String {self == .http ? "HTTP" : "SOCKS5"}
    var addressScheme:String {self == .http ? "http" : "socks5h"}
    var browserScheme:String {self == .http ? "http" : "socks5"}
}

struct LocalProxyPorts:Equatable {
    static let standard=Self(socks:10808,http:10809)
    let socks:UInt16
    let http:UInt16

    static func parsePort(_ value:String)->UInt16? {
        let v=value.trimmingCharacters(in:.whitespacesAndNewlines)
        guard (1...5).contains(v.count) else{return nil}
        var port=0
        for char in v {
            guard char.unicodeScalars.count==1,char.unicodeScalars.allSatisfy(CharacterSet.decimalDigits.contains),
                  let digit=char.wholeNumberValue,(0...9).contains(digit) else{return nil}
            port=port*10+digit
        }
        guard (1024...65535).contains(port) else{return nil}
        return UInt16(port)
    }

    init(socksText:String,httpText:String)throws {
        guard let socks=Self.parsePort(socksText) else{throw ProfileError("local-socks-port")}
        guard let http=Self.parsePort(httpText) else{throw ProfileError("local-http-port")}
        guard socks != http else{throw ProfileError("local-port-conflict")}
        self.init(socks:socks,http:http)
    }

    private init(socks:UInt16,http:UInt16){self.socks=socks;self.http=http}

    func checkAvailable() throws {
        var sockets=[Int32]()
        defer{sockets.forEach{Darwin.close($0)}}
        for (port,error) in [(socks,"local-socks-busy"),(http,"local-http-busy")] {
            let fd=socket(AF_INET,SOCK_STREAM,0)
            guard fd >= 0 else {throw ProfileError(error)}
            sockets.append(fd)
            var one:Int32=1
            _=setsockopt(fd,SOL_SOCKET,SO_REUSEADDR,&one,socklen_t(MemoryLayout<Int32>.size))
            var addr=sockaddr_in()
            addr.sin_len=UInt8(MemoryLayout<sockaddr_in>.size)
            addr.sin_family=sa_family_t(AF_INET)
            addr.sin_addr=in_addr(s_addr:inet_addr("127.0.0.1"))
            addr.sin_port=port.bigEndian
            let bound=withUnsafePointer(to:&addr){p in
                p.withMemoryRebound(to:sockaddr.self,capacity:1){
                    Darwin.bind(fd,$0,socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
            guard bound==0,listen(fd,1)==0 else{throw ProfileError(error)}
        }
    }

    func port(_ type:LocalProxyProtocol)->UInt16 {type == .http ? http : socks}
    static func address(_ type:LocalProxyProtocol,port:UInt16)->String {"\(type.addressScheme)://127.0.0.1:\(port)"}
}
