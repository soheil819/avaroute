import SwiftUI

struct MacRoutingSettings: View {
    let language:AvaLanguage
    let palette:AvaThemePalette
    let disabled:Bool
    @AppStorage("avaroute.xray.routing.v1.blocked") private var blocked=""
    @AppStorage("avaroute.xray.routing.v1.direct") private var direct=""
    @AppStorage("avaroute.xray.routing.v1.proxy") private var proxy=""
    @AppStorage("avaroute.xray.routing.v1.order") private var order="block-first"
    @AppStorage("avaroute.xray.routing.v1.strategy") private var strategy="AsIs"
    @State private var opened=false
    private func tr(_ en:String,_ fa:String)->String { language.translate(en,fa) }
    private var valid:Bool { (try? MacRoutingRules(blocked:blocked,direct:direct,proxy:proxy,order:order,strategy:strategy).validate()) != nil }
    var body: some View {
        VStack(alignment:.leading,spacing:9) {
            Button { opened.toggle() } label:{
                HStack { Text(tr("Domain and IP routing","مسیریابی دامنه و IP")).font(.headline); Spacer(); Image(systemName:opened ? "chevron.up":"chevron.down") }
            }.buttonStyle(.plain)
            if opened {
                Text(tr("Xray only. Separate domains or IP/CIDR with commas. Direct routes bypass the proxy; unmatched destinations use the proxy.","فقط Xray. دامنه‌ها یا IP/CIDR را با ویرگول جدا کنید. مسیر مستقیم از پراکسی عبور نمی‌کند؛ سایر مقصدها از پراکسی عبور می‌کنند."))
                    .font(.caption).foregroundStyle(palette.muted)
                TextField(tr("Blocked domains/IP","دامنه/IP مسدود"),text:$blocked).textFieldStyle(.roundedBorder).environment(\.layoutDirection,.leftToRight)
                TextField(tr("Direct domains/IP","دامنه/IP مستقیم"),text:$direct).textFieldStyle(.roundedBorder).environment(\.layoutDirection,.leftToRight)
                TextField(tr("Proxied domains/IP","دامنه/IP پروکسی"),text:$proxy).textFieldStyle(.roundedBorder).environment(\.layoutDirection,.leftToRight)
                Picker(tr("Rule priority","اولویت قانون"),selection:$order){
                    Text(tr("Block first","مسدودسازی اول")).tag("block-first")
                    Text(tr("Proxy first","پروکسی اول")).tag("proxy-first")
                }.pickerStyle(.segmented)
                Picker(tr("Domain strategy","روش مسیریابی دامنه"),selection:$strategy){
                    ForEach(["AsIs","IPIfNonMatch","IPOnDemand"],id:\.self){ Text($0).tag($0) }
                }
                if !valid {Text(tr("Invalid domain, IP, or CIDR rule.","دامنه، آی‌پی یا CIDR نامعتبر است.")).font(.caption).foregroundStyle(palette.danger)}
                if !direct.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
                    Text(tr("Automatic server comparison is disabled for connections with direct routes.","مقایسه خودکار ترافیک سرور برای اتصال دارای مسیر مستقیم غیرفعال است.")).font(.caption).foregroundStyle(palette.muted)
                }
                Button(tr("Clear routing rules","پاک کردن قوانین مسیریابی")){blocked="";direct="";proxy="";order="block-first";strategy="AsIs"}
            }
        }
        .disabled(disabled)
        .padding(14).background(palette.panelBackground(radius:16))
    }
}
