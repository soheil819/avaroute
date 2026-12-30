import SwiftUI
struct MacProfileEditor:View {
    let row:SavedProfile
    @ObservedObject var library:ProfileLibrary
    let language:AvaLanguage,palette:AvaThemePalette
    let errorMessage:(String)->String
    @Environment(\.dismiss) private var dismiss
    @State private var name:String
    @State private var link:String
    @State private var resolvers:String
    @State private var reveal=false
    @State private var advanced=false
    @State private var failed=false
    private let dns:Bool
    init(row:SavedProfile,library:ProfileLibrary,language:AvaLanguage,palette:AvaThemePalette,errorMessage:@escaping(String)->String) {
        self.row=row;self.library=library;self.language=language;self.palette=palette;self.errorMessage=errorMessage
        _name=State(initialValue:row.title ?? "")
        let custom=row.link.hasPrefix(MacFullXrayProfile.prefix)
        _advanced=State(initialValue:custom)
        _link=State(initialValue:custom ? String(row.link.dropFirst(MacFullXrayProfile.prefix.count)):row.link)
        if case let .dnsCarrier(p)=row.parsed {dns=true;_resolvers=State(initialValue:p.resolvers.joined(separator:"\n"))}
        else {dns=false;_resolvers=State(initialValue:"")}
    }
    private func tr(_ en:String,_ fa:String)->String {language.translate(en,fa)}
    var body:some View {
        VStack(alignment:.leading,spacing:14) {
            Text(tr("Edit profile","ویرایش کانفیگ")).font(.title2.bold())
            TextField(tr("Display name","نام نمایشی"),text:$name).textFieldStyle(.roundedBorder)
            if row.origin != nil {Text(tr("Subscription refresh restores the provider configuration. DNS resolver choices are kept.","رفرش اشتراک، کانفیگ اصلی ارائه‌دهنده را برمی‌گرداند؛ رزولورهای DNS حفظ می‌شوند.")).font(.caption).foregroundStyle(palette.muted)}
            Toggle(tr("Show private configuration","نمایش کانفیگ خصوصی"),isOn:$reveal)
            if reveal {
                if case let .xray(profile)?=row.parsed,!advanced {
                    Button(tr("Edit advanced Xray JSON","ویرایش JSON پیشرفته Xray")){
                        if let text=try? profile.editableJSON(){link=text;advanced=true}
                    }
                }
                if advanced {Text(tr("Local listeners, statistics and logs are managed by AvaRoute.","لیسنرهای محلی، آمار و لاگ تحت مدیریت آواروت هستند.")).font(.caption).foregroundStyle(palette.muted)}
                TextEditor(text:$link).font(.system(.caption,design:.monospaced)).frame(minHeight:160).environment(\.layoutDirection,.leftToRight)
            }
            if dns {
                Text(tr("DNS resolvers (one IP[:port] per line; empty uses network DNS)","رزولورهای DNS (هر IP و پورت در یک خط؛ خالی = DNS شبکه)")).font(.caption)
                TextEditor(text:$resolvers).font(.system(.caption,design:.monospaced)).frame(height:86).environment(\.layoutDirection,.leftToRight)
            }
            if failed {Text(errorMessage(library.feedback ?? "link")).foregroundStyle(palette.danger).font(.caption)}
            HStack {
                Button(tr("Cancel","انصراف")){dismiss()}.keyboardShortcut(.cancelAction)
                Spacer()
                Button(tr("Save","ذخیره")){
                    let values=dns ? resolvers.split(whereSeparator:{$0.isWhitespace || $0==","}).map(String.init):nil
                    if library.editProfile(row.id,name:name,link:advanced ? MacFullXrayProfile.prefix+link:link,dnsResolvers:values){dismiss()}else{failed=true}
                }.buttonStyle(.borderedProminent)
            }
        }.padding(20).frame(width:540).background(palette.page).foregroundStyle(palette.ink).tint(palette.accent)
    }
}
