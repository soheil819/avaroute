import Foundation
private final class FixtureLibraryVault: ProfileVault {
    var blob: Data?
    func read() throws -> Data? { blob }
    func write(_ data: Data) throws { blob = data }
}

@main struct OpenConnectPasswordChecks {
    @MainActor static func main() async throws {
        if CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "--read-isolated-test" {
            let service=CommandLine.arguments[2]
            let parts=service.split(separator:":",maxSplits:1)
            guard parts.count==2, parts[0].hasPrefix("ir.hostava.avaclient.test.openconnect."),
                  let id=UUID(uuidString:String(parts[1])) else { exit(2) }
            let store=OpenConnectPasswordStore(service:String(parts[0]))
            let profile=try OpenConnectProfile(link:"openconnect://test-user@vpn.example.invalid:2083/group")
            guard try store.credentials(for:id,profile:profile)?.password=="synthetic-secret-95e3" else {exit(3)}
            return
        }
        let vault=FixtureLibraryVault()
        let store=OpenConnectPasswordStore(service:"ir.hostava.avaclient.test.openconnect."+UUID().uuidString)
        let library=ProfileLibrary(vault:vault,openConnectPasswords:store)
        let link=try OpenConnectProfile.profileLink(address:"https://vpn.example.invalid:2083/group",username:"test-user")
        let fixture=try OpenConnectProfile(link:link)
        precondition(library.addProfile(link))
        let id=library.selected!.id
        defer {try? store.forget(id)}
        let secret="synthetic-secret-95e3"
        let credentials=OpenVPNCredentials(user:fixture.username,password:secret)
        let first=try store.credentials(for:id,profile:fixture)
        precondition(first==nil)
        try store.remember(credentials,for:id,profile:fixture)
        let reader=Process()
        reader.executableURL=URL(fileURLWithPath:CommandLine.arguments[0])
        reader.arguments=["--read-isolated-test",store.service+":"+id.uuidString]
        try reader.run()
        reader.waitUntilExit()
        precondition(reader.terminationStatus==0)
        let onRelaunch=ProfileLibrary(vault:vault,openConnectPasswords:OpenConnectPasswordStore(service:store.service))
        let persisted=try onRelaunch.openConnectPasswords.credentials(for:onRelaunch.selected!.id,profile:fixture)
        precondition(persisted?.password==secret && persisted?.user==fixture.username)
        let other=try store.credentials(for:UUID(),profile:fixture)
        precondition(other==nil)
        for link in [
            "openconnect://test-user@vpn.example.invalid:443/group",
            "openconnect://test-user@vpn2.example.invalid:2083/group",
            "openconnect://different@vpn.example.invalid:2083/group",
            "openconnect://test-user@vpn.example.invalid:2083/other"
        ] {
            let mismatch=try store.credentials(for:id,profile:OpenConnectProfile(link:link))
            precondition(mismatch==nil)
        }
        let wrongUser:Void?=try? store.remember(.init(user:"different",password:secret),for:id,profile:fixture)
        precondition(wrongUser==nil)
        let replacement="synthetic-replacement-19ab"
        try store.remember(.init(user:fixture.username,password:replacement),for:id,profile:fixture)
        let updated=try store.credentials(for:id,profile:fixture)
        precondition(updated?.password==replacement)
        let serialized=String(decoding:vault.blob!,as:UTF8.self)
        precondition(!serialized.contains(secret) && !serialized.contains(replacement))
        onRelaunch.forgetOpenConnectPassword(id)
        let forgotten=try store.credentials(for:id,profile:fixture)
        precondition(forgotten==nil && onRelaunch.selected?.id==id)
        try store.remember(credentials,for:id,profile:fixture)
        onRelaunch.removeProfile(id)
        let removed=try store.credentials(for:id,profile:fixture)
        precondition(removed==nil && onRelaunch.selected==nil)
        print("PASS: Keychain create/reload/update/forget/delete; isolation by profile, endpoint, port, path, username; no password in library snapshot.")
    }
}
