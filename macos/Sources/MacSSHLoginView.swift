import SwiftUI

struct MacSSHLoginView:View {
    let profile:SSHProfile
    let language:AvaLanguage
    let palette:AvaThemePalette
    let onConnect:(OpenVPNCredentials,String)->Void
    let onCancel:()->Void
    @State private var password:String
    @State private var trustedPin:String
    @State private var observedPin:String?
    @State private var verified=false
    @State private var discovering=false
    @State private var failure=false
    init(profile:SSHProfile,password:String="",language:AvaLanguage,palette:AvaThemePalette,onConnect:@escaping(OpenVPNCredentials,String)->Void,onCancel:@escaping()->Void) {
        self.profile=profile;self.language=language;self.palette=palette
        self.onConnect=onConnect;self.onCancel=onCancel
        _password=State(initialValue:password);_trustedPin=State(initialValue:profile.expectedFingerprint ?? "")
    }
    private func tr(_ en:String,_ fa:String)->String { language.translate(en,fa) }
    private var allowed:Bool {
        !password.isEmpty && password.utf8.count<=512 && !password.contains("\0") &&
        SSHProfile.validFingerprint(trustedPin) &&
        (profile.expectedFingerprint != nil || verified) &&
        (observedPin == nil || observedPin == trustedPin) && !discovering
    }
    var body:some View {
        VStack(alignment:.leading,spacing:12) {
            HStack {Text(tr("SSH sign-in","ورود به SSH")).font(.headline);Spacer();Button(tr("Cancel","لغو"),action:onCancel)}
            Text(profile.address+":"+String(profile.port)).font(.caption.monospaced()).environment(\.layoutDirection,.leftToRight)
            Text(profile.username).font(.body.monospaced()).environment(\.layoutDirection,.leftToRight)
            SecureField(tr("Password","گذرواژه"),text:$password)
                .textFieldStyle(.roundedBorder)
            Text(tr("Trusted SHA256 host fingerprint","اثر انگشت معتبر SHA256 سرور")).font(.subheadline)
            TextField("SHA256:…",text:$trustedPin).textFieldStyle(.roundedBorder).environment(\.layoutDirection,.leftToRight)
                .disabled(profile.expectedFingerprint != nil)
                .onChange(of:trustedPin){_ in verified=false}
            if profile.expectedFingerprint == nil {
                Button(tr("Discover server fingerprint","دریافت اثر انگشت سرور")) {
                    discovering=true;failure=false;observedPin=nil;verified=false
                    Task {
                        defer {discovering=false}
                        guard let helper=Bundle.main.url(forAuxiliaryExecutable:"ava-mmdssh") else {failure=true;return}
                        do {observedPin=try await profile.discoverFingerprint(helper:helper)} catch {failure=true}
                    }
                }.disabled(discovering)
                if discovering {ProgressView().controlSize(.small)}
                if let observedPin {
                    Text(observedPin).font(.caption.monospaced()).textSelection(.enabled).environment(\.layoutDirection,.leftToRight)
                    if observedPin != trustedPin,SSHProfile.validFingerprint(trustedPin) {
                        Text(tr("Fingerprint mismatch. Connection blocked.","اثر انگشت مطابقت ندارد؛ اتصال مسدود شد.")).font(.caption).foregroundStyle(palette.danger)
                    }
                }
                if failure {Text(tr("Fingerprint discovery failed.","دریافت اثر انگشت ناموفق بود.")).font(.caption).foregroundStyle(palette.danger)}
                Text(tr("Compare the fingerprint with the one supplied by your server provider before connecting. Discovery alone does not establish trust.","قبل از اتصال اثر انگشت را با مقدار دریافتی از مدیر سرور مقایسه کن؛ دریافت خودکار به تنهایی قابل اعتماد نیست.")).font(.caption).foregroundStyle(palette.muted)
                Toggle(tr("I verified the fingerprint independently","اثر انگشت را از منبع معتبر تأیید کردم"),isOn:$verified)
            }
            Text(tr("Password is sent only to the verified SSH server, through the local helper.","گذرواژه فقط از طریق موتور محلی به سرور SSH تأییدشده ارسال می‌شود.")).font(.caption).foregroundStyle(palette.muted)
            Button(tr("Connect","اتصال")) {
                guard allowed else{return}
                let credentials=OpenVPNCredentials(user:profile.username,password:password)
                password=""
                onConnect(credentials,trustedPin)
            }.buttonStyle(.borderedProminent).disabled(!allowed)
        }
        .padding(20).frame(width:430)
        .background(palette.page).foregroundStyle(palette.ink).tint(palette.accent)
        .environment(\.layoutDirection,language.isRTL ? .rightToLeft : .leftToRight)
        .environment(\.locale,language.locale)
    }
}
