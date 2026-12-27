import SwiftUI

struct MacL2tpEditor:View {
    let language:AvaLanguage
    let palette:AvaThemePalette
    let onSave:(L2tpProfile)->Bool
    @State private var host=""
    @State private var user=""
    @State private var password=""
    @State private var psk=""
    @State private var invalid=false
    private func tr(_ en:String,_ fa:String)->String { language.translate(en,fa) }
    var body:some View {
        VStack(alignment:.leading,spacing:9) {
            Text("L2TP/IPsec").font(.headline)
            Text(tr("Experimental. Encrypted IKEv1/ESP and PPP were tested in a local fixture, not against a real gateway.","آزمایشی است؛ IKEv1/ESP رمزنگاری‌شده و PPP در محیط تست محلی بررسی شده‌اند، نه سرور واقعی.")).font(.caption).foregroundStyle(palette.muted)
            TextField(tr("Server","سرور"),text:$host)
            TextField(tr("Username","نام کاربری"),text:$user)
            SecureField(tr("Password","گذرواژه"),text:$password)
            SecureField(tr("IPsec pre-shared key","کلید مشترک IPsec"),text:$psk)
            if invalid {Text(tr("Invalid L2TP/IPsec profile.","کانفیگ L2TP/IPsec نامعتبر است.")).font(.caption).foregroundStyle(palette.danger)}
            Text(tr("Saving stores the VPN credentials only in the macOS Keychain.","با ذخیره، اطلاعات VPN فقط در Keychain مک نگهداری می‌شوند.")).font(.caption).foregroundStyle(palette.muted)
            Button(tr("Save in Keychain","ذخیره در Keychain")) {
                guard let profile=L2tpProfile.validated(host:host,user:user,password:password,psk:psk),onSave(profile) else{invalid=true;return}
                host="";user="";password="";psk="";invalid=false
            }.buttonStyle(.borderedProminent).disabled(!L2tpProfile.isAvailable || host.isEmpty || user.isEmpty || password.isEmpty || psk.isEmpty)
        }.textFieldStyle(.roundedBorder).padding(12).background(palette.panelBackground(radius:14))
    }
}
