import Foundation

/// Local Keychain only. Never copied into a profile link, library snapshot, feed, or export.
struct OpenConnectPasswordStore {
    private struct Entry: Codable {
        let endpoint: String
        let username: String
        let password: String
    }

    var service = KeychainVault().service + ".openconnect"
    private func vault(_ id: UUID) -> KeychainVault {
        KeychainVault(service: service, account: id.uuidString)
    }

    func credentials(for id: UUID, profile: OpenConnectProfile) throws -> OpenVPNCredentials? {
        guard let data = try vault(id).read() else { return nil }
        let entry = try JSONDecoder().decode(Entry.self, from: data)
        guard entry.endpoint == profile.endpoint, entry.username == profile.username,
              OpenVPNCredentials.valid(entry.password) else { return nil }
        return OpenVPNCredentials(user: entry.username, password: entry.password)
    }

    func remember(_ credentials: OpenVPNCredentials, for id: UUID, profile: OpenConnectProfile) throws {
        guard credentials.user == profile.username, OpenVPNCredentials.valid(credentials.password) else {
            throw ProfileError("openconnect-login")
        }
        let entry = Entry(endpoint: profile.endpoint, username: profile.username, password: credentials.password)
        try vault(id).write(JSONEncoder().encode(entry))
    }

    func forget(_ id: UUID) throws {
        try vault(id).remove()
    }
}
