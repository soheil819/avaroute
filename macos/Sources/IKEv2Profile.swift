import Foundation
import Darwin

struct IKEv2Profile {
    let label: String
    let address: String
    let port: Int
    let username: String
    let identity: String

    init(link: String) throws {
        let invalid = ProfileError("ikev2-config")
        guard link.utf8.count <= 4096,
              let url = URLComponents(string: link), url.scheme?.lowercased() == "ikev2",
              url.password == nil, url.path.isEmpty || url.path == "/",
              let username = url.user, OpenVPNCredentials.valid(username), username.utf8.count <= 255,
              let address = url.host.flatMap(Self.canonicalHost),
              url.port.map({ (1...65535).contains($0) }) ?? true
        else { throw invalid }
        let query = url.queryItems ?? []
        if url.query != nil && query.isEmpty { throw invalid }
        if query.isEmpty { identity = address }
        else {
            guard query.count == 1, query[0].name == "remote-id",
                  let name = query[0].value.flatMap(Self.canonicalHost) else { throw invalid }
            identity = name
        }
        let label = url.fragment ?? ""
        guard label.utf8.count <= 180,
              !label.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains)
        else { throw invalid }
        self.label = label.isEmpty ? "IKEv2 · " + address : label
        self.address = address
        self.port = url.port ?? 500
        self.username = username
    }

    private static func canonicalHost(_ raw: String) -> String? {
        let s = raw.hasPrefix("[") && raw.hasSuffix("]") ? String(raw.dropFirst().dropLast()) : raw
        if s.contains(":") {
            var a = in6_addr()
            return s.withCString { inet_pton(AF_INET6, $0, &a) == 1 } ? s.lowercased() : nil
        }
        guard !s.isEmpty, s.utf8.count <= 253,
              s.split(separator: ".", omittingEmptySubsequences: false).allSatisfy({ part in
                  !part.isEmpty && part.utf8.count <= 63 && part.first != "-" && part.last != "-" &&
                  part.utf8.allSatisfy { (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 45 }
              })
        else { return nil }
        return s.lowercased()
    }

    static func profileLink(address: String, username: String, identity: String) throws -> String {
        let original = address.trimmingCharacters(in: .whitespacesAndNewlines)
        let endpoint = original.contains("://") ? original : "ikev2://" + original
        guard var url = URLComponents(string: endpoint), url.scheme?.lowercased() == "ikev2",
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil
        else { throw ProfileError("ikev2-config") }
        url.user = username.trimmingCharacters(in: .whitespacesAndNewlines)
        let name = identity.trimmingCharacters(in: .whitespacesAndNewlines)
        if !name.isEmpty { url.queryItems = [URLQueryItem(name: "remote-id", value: name)] }
        guard let link = url.string else { throw ProfileError("ikev2-config") }
        _ = try IKEv2Profile(link: link)
        return link
    }

    func helperInput(port: Int, credentials: OpenVPNCredentials?, mtuLimit:Int=avaTunnelMTU) throws -> Data {
        guard let credentials, OpenVPNCredentials.valid(credentials.user),
              OpenVPNCredentials.valid(credentials.password), credentials.user.utf8.count <= 255,
              credentials.password.utf8.count <= 255, (1024...65535).contains(port)
        else { throw ProfileError("ikev2-login") }
        var data = try JSONSerialization.data(withJSONObject: [
            "Server": address.contains(":") ? "[\(address)]:\(self.port)" : "\(address):\(self.port)",
            "Identity": identity, "Listen": port, "Username": credentials.user, "Password": credentials.password, "MTU": mtuLimit
        ])
        data.append(10)
        return data
    }
}
