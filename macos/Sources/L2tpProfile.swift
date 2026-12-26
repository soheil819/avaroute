import Foundation
import CoreFoundation

/// Shared with Android's MmdSubscription.validL2tpArgs and Rebecca /info port checks.
/// Import may validate this type without making L2TP selectable. Never persist raw secrets
/// outside the existing encrypted profile store or include them in labels/errors/arguments.
struct L2tpProfile: CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    static var helperURL: URL? {
        Bundle.main.executableURL?.deletingLastPathComponent().appendingPathComponent("ava-l2tpproxy")
    }
    /// Keep unavailable on any normal build that doesn't deliberately package
    /// the experimental helper and both runtimes. No external PATH fallback.
    static var isAvailable: Bool {
        guard let helper = helperURL, let resources = Bundle.main.resourceURL else { return false }
        let files = FileManager.default
        let runtime = resources.appendingPathComponent("l2tp-runtime", isDirectory: true)
        return files.isExecutableFile(atPath: helper.path) &&
            files.isReadableFile(atPath: runtime.appendingPathComponent("l2tp-worker.jar").path) &&
            ["arm64", "amd64"].allSatisfy { arch in
                files.isExecutableFile(atPath: runtime.appendingPathComponent(arch + "/bin/java").path) &&
                files.isReadableFile(atPath: runtime.appendingPathComponent(arch + "/lib/modules").path)
            }
    }

    let host: String
    private let username: String
    private let password: String
    private let psk: String
    var description: String { "L2TP/IPsec (credentials redacted)" }
    var debugDescription: String { description }
    var customMirror: Mirror { Mirror(self, children: ["protocol": "L2TP/IPsec", "credentials": "<redacted>"]) }

    static func validated(host: String, user: String, password: String, psk: String) -> Self? {
        guard host.utf8.count <= 253, !host.isEmpty else { return nil }
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.allSatisfy({ part in
            part.range(of: #"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$"#,
                       options: .regularExpression) != nil
        }) else { return nil }
        if parts.count == 4 && parts.allSatisfy({ $0.utf8.allSatisfy { (48...57).contains($0) } }) {
            guard parts.allSatisfy({ p in
                guard let n = Int(p), n <= 255 else { return false }
                return p.count == 1 || p.first != "0"
            }) else { return nil }
        }
        func literal(_ s: String, max: Int) -> Bool {
            !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
                s.utf16.count <= max && !s.unicodeScalars.contains {
                    CharacterSet.controlCharacters.contains($0) || CharacterSet.illegalCharacters.contains($0) ||
                    $0.properties.generalCategory == .format
                }
        }
        guard literal(user, max: 256), literal(password, max: 1024), literal(psk, max: 1024)
        else { return nil }
        return Self(host: host, username: user, password: password, psk: psk)
    }

    /// The public L2TP dial ports are fixed. Rebecca's tunnel_port is internal.
    static func validatedRebecca(_ row: [String: Any]) -> Self? {
        guard let host = row["server"] as? String,
              row["address"] == nil || (row["address"] as? String) == host,
              let user = row["username"] as? String, let pass = row["password"] as? String,
              let psk = row["ipsec_psk"] as? String else { return nil }
        func mode(_ key: String, oneOf valid: [String]) -> Bool {
            guard let x = row[key] else { return true }
            return (x as? String).map(valid.contains) ?? false
        }
        func enable(_ key: String) -> Bool {
            guard let x = row[key] else { return true }
            guard let n = x as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID()
            else { return false }
            return n.boolValue
        }
        func port(_ key: String, _ expected: Int) -> Bool {
            guard let n = row[key] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return false }
            return n.doubleValue == Double(expected)
        }
        guard mode("protocol", oneOf: ["l2tp", "l2tp/ipsec"]),
            mode("auth_mode", oneOf: ["password", "psk"]), enable("ipsec_enable"), enable("ipsecEnable"),
            port("port", 1701), port("ike_port", 500), port("natt_port", 4500)
        else { return nil }
        return validated(host: host, user: user, password: pass, psk: psk)
    }

    /// Internal serialized profile, permitted only in the existing Keychain-backed
    /// profile vault. Do not copy/share, put in QR codes or expose as a log field.
    func storageLinkForEncryptedProfile() -> String? {
        var c = URLComponents()
        c.scheme = "l2tp-ipsec"; c.host = host
        c.queryItems = [URLQueryItem(name: "username", value: username), URLQueryItem(name: "password", value: password), URLQueryItem(name: "psk", value: psk)]
        return c.string
    }

    /// Strict internal storage-link format. Never accept l2tp://, insecure mode,
    /// alternate ports, ambiguous fields, or infer a PSK from a different profile.
    static func parseStorageLink(_ text: String) -> Self? {
        guard text.utf8.count <= 32768,
            let c = URLComponents(string: text), c.scheme == "l2tp-ipsec",
            c.user == nil, c.password == nil, c.port == nil,
            c.path.isEmpty, c.fragment == nil, let host = c.host,
            c.percentEncodedHost == host, let items = c.queryItems, items.count == 3
        else { return nil }
        var values: [String: String] = [:]
        for item in items {
            guard ["username", "password", "psk"].contains(item.name),
                let value = item.value, values[item.name] == nil
            else { return nil }
            values[item.name] = value
        }
        guard let user = values["username"], let pass = values["password"], let psk = values["psk"]
        else { return nil }
        return validated(host: host, user: user, password: pass, psk: psk)
    }

    /// Only write once to an anonymous child's stdin; never pass over environment or argv.
    func helperInput(listenPort: Int) throws -> Data {
        guard (1024...65535).contains(listenPort) else { throw L2tpProfileError.invalid }
        var data = try JSONSerialization.data(withJSONObject: [
            "server": host, "username": username, "password": password, "psk": psk, "listen": listenPort
        ], options: [.sortedKeys])
        data.append(0x0A)
        return data
    }
}
enum L2tpProfileError: Error { case invalid }
