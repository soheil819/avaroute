import AppKit
import SwiftUI

struct LibrarySheet: View {
    @ObservedObject var library: ProfileLibrary
    let locked: Bool
    let language: AvaLanguage
    let palette: AvaThemePalette
    let errorMessage: (String) -> String
    let initialFeed: UUID?
    let initialKind: ClientKind?
    @State private var activeFeed:UUID?
    @StateObject private var probes=MacProbeController()
    @AppStorage("avaroute.probe.url") private var probeURL="https://www.gstatic.com/generate_204"
    @AppStorage("avaroute.probe.seconds") private var probeSeconds="7"
    @AppStorage("avaroute.probe.method") private var probeMethod="HEAD"
    @AppStorage("avatun.xrayIPv4Only") private var probeIPv4Only=true
    private var probeOptions:MacProbeOptions? {try? MacProbeOptions(url:probeURL,seconds:probeSeconds,method:probeMethod)}
    private func test(_ rows:[SavedProfile]) {if let options=probeOptions {probes.start(rows,options:options,ipv4Only:probeIPv4Only)}}
    private func probeLabel(_ result:MacProbeResult)->String {
        switch result {
        case .waiting: tr("Testing…","در حال تست…")
        case .unsupported: tr("Unsupported","پشتیبانی نمی‌شود")
        case .failed: tr("Test failed","تست ناموفق")
        case .cancelled: tr("Cancelled","لغو شد")
        case .success(let ms): String(ms)+" ms"
        }
    }

    @Environment(\.dismiss) private var dismiss
    @State private var pendingRemoval:Removal?
    @State private var renameID:UUID?
    @State private var showRename=false
    @State private var renameText=""
    @State private var editing:SavedProfile?
    @State private var qr: QRPreview?
    @State private var qrFailed=false
    private struct QRPreview:Identifiable {
        let id=UUID()
        let image:NSImage
    }
    private func showQR(_ value:String) {
        if let image=LinkQR.make(value) {qr=QRPreview(image:image)}
        else {qrFailed=true}
    }
    private struct Removal:Identifiable {
        let id:UUID
        let isFeed:Bool
        let title:String
    }
    private func tr(_ en:String,_ fa:String)->String { language.translate(en,fa) }
    private var filtered:[SavedProfile] {
        library.data.profiles.filter{(activeFeed == nil || $0.origin == activeFeed) && (initialKind == nil || $0.parsed?.kind == initialKind)}
    }
    private var infoBanners:[String] {
        guard initialKind==nil else{return []}
        return library.data.feeds.filter{activeFeed==nil || $0.id==activeFeed}.flatMap{$0.infoBanners ?? []}
    }
    private var unavailable:[String] {
        guard initialKind==nil else{return []}
        return library.data.feeds.filter{activeFeed==nil || $0.id==activeFeed}.flatMap{$0.unavailable ?? []}
    }
    private var selectable:Bool { !locked && !library.busy && library.available }

    // Match the vertical footprint of the compact main client, without changing
    // the library's readable width. Reserve the title-bar/sheet margin and let
    // the saved-profile scroll area consume the remaining space.
    private var sheetHeight:CGFloat {
        let visible=(NSApp.keyWindow?.screen ?? NSScreen.main)?.visibleFrame.height ?? 850
        return max(360,visible-42)
    }
    private var subscriptionHeight:CGFloat {
        min(220,max(100,sheetHeight*0.22))
    }

    private func profileRow(_ row:SavedProfile,_ profile:ClientProfile) -> some View {
        let selected = library.data.selected == row.id
        let result=probes.results[row.id]
        let suffix=result.map{", "+probeLabel($0)} ?? ""
        let spokenValue=profile.displayProtocol+", "+profile.displayEndpoint+suffix
        return HStack(spacing:8) {
            Button {
                guard selectable else {return}
                library.choose(row.id)
                if library.data.selected == row.id { dismiss() }
            } label: {
                HStack(spacing:12) {
                    Group {
                        if let icon=Neon.image(profile.kind.icon) {
                            Image(nsImage:icon).resizable().scaledToFit().frame(width:22,height:22)
                        } else {
                            Image(systemName:profile.kind.icon).font(.system(size:19))
                        }
                    }
                    .foregroundStyle(palette.accent)
                    .frame(width:36,height:36)
                    .background(palette.panelBackground(palette.accentSoft,radius:8))
                    .accessibilityHidden(true)
                    VStack(alignment:.leading,spacing:4) {
                        Text(row.displayLabel)
                            .font(.system(size:14,weight:.semibold))
                            .lineLimit(1).truncationMode(.middle)
                        HStack(spacing:6) {
                            Text(profile.displayProtocol).fontWeight(.semibold)
                            Text("·")
                            Text(profile.displayEndpoint).lineLimit(1).truncationMode(.middle)
                        }
                        .font(.caption).foregroundStyle(palette.muted)
                        .environment(\.layoutDirection,.leftToRight)
                        if let result {
                            Text(probeLabel(result)).font(.caption2.monospaced()).foregroundStyle(palette.accent)
                        }
                    }
                    Spacer(minLength:6)
                    Image(systemName:selected ? "checkmark.circle.fill" : "circle")
                        .font(.system(size:16))
                        .foregroundStyle(selected ? palette.accent : palette.muted)
                        .accessibilityHidden(true)
                }
                .padding(.leading,10).padding(.trailing,4).frame(minHeight:57)
                .frame(maxWidth:.infinity,alignment:.leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!selectable || (profile.kind == .l2tp && !L2tpProfile.isAvailable))
            .accessibilityLabel(row.displayLabel + (selected ? tr(", selected","، انتخاب فعلی") : ""))
            .accessibilityValue(spokenValue)
            Menu {
                if MacLatencyProbe.supports(profile) {
                    Button(tr("Test latency","تست تأخیر")) {test([row])}.disabled(probes.running || probeOptions == nil)
                }
                if !row.isSensitiveInternalLink {
                    Button(tr("Edit profile","ویرایش کانفیگ")){editing=row}.disabled(!selectable)
                }
                if profile.kind == .xray || profile.kind == .ssh || profile.kind == .sing || profile.kind == .dnsCarrier {
                    Button(tr("Show QR code","نمایش کد QR")){showQR(row.link)}
                }
                if profile.kind == .openconnect {
                    Button(tr("Forget saved password","حذف گذرواژهٔ ذخیره‌شده")) {
                        library.forgetOpenConnectPassword(row.id)
                    }.disabled(!selectable)
                }
                Button(tr("Remove profile","حذف کانفیگ"),role:.destructive){
                    pendingRemoval=Removal(id:row.id,isFeed:false,title:row.displayLabel)
                }.disabled(!selectable)
            } label: {
                Image(systemName:"ellipsis.circle").font(.system(size:16))
                    .frame(width:30,height:30)
            }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            .accessibilityLabel(tr("Profile actions","گزینه‌های کانفیگ"))
        }
        .padding(.trailing,6)
        .background(palette.panelBackground(selected ? palette.accentSoft : palette.panel, radius:10, borderColor:selected ? palette.accent : nil))
    }
    var body:some View {
        VStack(alignment:.leading,spacing:15) {
            HStack {
                VStack(alignment:.leading,spacing:3){
                    Text(initialKind.map {tr("Profiles","کانفیگ‌ها")+" · "+$0.name} ?? tr("Profile library","فهرست کانفیگ‌ها")).font(.system(size:24,weight:.bold))
                    Text(tr("Select a profile, then start the proxy from Home.","کانفیگ رو انتخاب کن؛ پراکسی رو از صفحهٔ اصلی روشن کن."))
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Spacer()
                Button(tr("Done","بستن")){dismiss()}.keyboardShortcut(.cancelAction)
            }
            if locked {
                Text(tr("Stop the proxy before changing the selected profile.","برای تغییر کانفیگ، اول پراکسی رو متوقف کن."))
                    .font(.caption).foregroundStyle(.secondary)
            }
            if let code=library.feedback {
                Text(errorMessage(code)).font(.caption).foregroundStyle(.orange)
            }
            if library.feedback == nil && library.message == "openconnect-password-forgotten" {
                Text(tr("Saved password removed from Keychain.","گذرواژهٔ ذخیره‌شده از Keychain حذف شد."))
                    .font(.caption).foregroundStyle(palette.muted)
            }
            if !library.data.feeds.isEmpty {
                Text(tr("Subscriptions","اشتراک‌ها")).font(.headline)
                ScrollView {
                    VStack(alignment:.leading,spacing:8) {
                        ForEach(library.data.feeds){ feed in
                            HStack {
                                VStack(alignment:.leading,spacing:3){
                                    Text(feed.name).fontWeight(.semibold).lineLimit(1)
                                    Text(feed.updated,format:.relative(presentation:.named)).font(.caption).foregroundStyle(.secondary)
                                    if feed.ignored > 0 {
                                        Text(String(feed.ignored)+" · "+tr("Some entries aren’t supported on Mac yet.","بعضی ورودی‌های این اشتراک در مک هنوز پشتیبانی نمی‌شن."))
                                            .font(.caption2).foregroundStyle(.secondary)
                                    }
                                }
                                Spacer()
                                Button(tr("Profiles","کانفیگ‌ها")) {
                                    activeFeed = activeFeed == feed.id ? nil : feed.id
                                }.tint(activeFeed == feed.id ? palette.accent : palette.muted)
                                Button(tr("Refresh","تازه‌سازی")){
                                    Task { await library.refresh(feed.id) }
                                }.disabled(locked||library.busy || !library.available)
                                Button {showQR(feed.url)} label:{Image(systemName:"qrcode")}
                                    .accessibilityLabel(tr("Subscription QR code","کد QR اشتراک"))
                                Button(tr("Rename","تغییر نام")){renameText=feed.name;renameID=feed.id;showRename=true}
                                    .disabled(locked||library.busy || !library.available)
                                Button(role:.destructive){
                                    pendingRemoval=Removal(id:feed.id,isFeed:true,title:feed.name)
                                }label:{Image(systemName:"trash")}
                                .accessibilityLabel(tr("Remove subscription","حذف اشتراک"))
                                .disabled(locked||library.busy || !library.available)
                            }.padding(9).background(palette.panelBackground(palette.panelAlt, radius: 12))
                        }
                    }
                }.frame(maxHeight:subscriptionHeight)
            }
            HStack {
                Text(tr("Saved profiles","کانفیگ‌های ذخیره‌شده")).font(.headline)
                Spacer()
                if library.busy {ProgressView().controlSize(.small)}
                if activeFeed != nil {
                    Button(tr("Show all","همهٔ کانفیگ‌ها")){activeFeed=nil}
                }
                if probes.running {
                    Button(tr("Cancel test","لغو تست")){probes.cancel()}
                } else {
                    Button(tr("Test all profiles","تست همه کانفیگ‌ها")){test(filtered)}.disabled(probeOptions==nil || filtered.isEmpty)
                }
                Text(unavailable.isEmpty ? String(filtered.count):"\(filtered.count + unavailable.count) · \(filtered.count) "+tr("Selectable","قابل انتخاب")).font(.system(.caption,design:.monospaced)).foregroundStyle(.secondary)
            }
            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(alignment:.leading,spacing:6) {
                        if filtered.isEmpty && unavailable.isEmpty {
                            Text(tr("No profiles to show.","کانفیگی برای نمایش نیست."))
                                .foregroundStyle(palette.muted).font(.footnote).padding(.vertical,8)
                        }
                        ForEach(Array(infoBanners.enumerated()),id:\.offset){_,title in
                            VStack(alignment:.leading,spacing:4){Text(title).font(.caption.weight(.semibold));Text(tr("Subscription info; not a connection profile","اطلاعات اشتراک؛ قابل اتصال نیست")).font(.caption2)}
                            .foregroundStyle(palette.muted).frame(maxWidth:.infinity,alignment:.leading).padding(10).background(palette.panelBackground(radius:10))
                        }
                        ForEach(filtered) { row in
                            if let profile=row.parsed { profileRow(row,profile).id(row.id) }
                            else {
                                HStack{
                                    Text(tr("Unavailable profile","کانفیگ در دسترس نیست")).font(.caption)
                                    Spacer()
                                    Button(tr("Remove profile","حذف کانفیگ"),role:.destructive){pendingRemoval=Removal(id:row.id,isFeed:false,title:tr("Unavailable profile","کانفیگ در دسترس نیست"))}.disabled(!selectable)
                                }.padding(10).background(palette.panelBackground(radius:10))
                            }
                        }
                        ForEach(Array(unavailable.enumerated()),id:\.offset) { _,name in
                            HStack {Image(systemName:"info.circle");Text(name).font(.caption);Spacer();Text(tr("Unsupported","پشتیبانی نمی‌شود")).font(.caption2)}
                                .foregroundStyle(palette.muted).padding(10).background(palette.panelBackground(radius:10))
                        }
                    }.padding(.trailing,5)
                }
                .frame(minHeight:140,maxHeight:.infinity)
                .onAppear {
                    if let id=library.data.selected, filtered.contains(where:{$0.id == id}) {
                        reader.scrollTo(id,anchor:.center)
                    }
                }
            }
        }
        .padding(20)
        .frame(width:560,height:sheetHeight)
        .background(palette.page)
        .foregroundStyle(palette.ink)
        .tint(palette.accent)
        .preferredColorScheme(palette.isDark ? .dark : .light)
        .onAppear {activeFeed=initialFeed}
        .onDisappear{probes.cancel()}
        .environment(\.layoutDirection,language.isRTL ? .rightToLeft : .leftToRight)
        .environment(\.locale,language.locale)
        .sheet(item:$editing){row in
            MacProfileEditor(row:row,library:library,language:language,palette:palette,errorMessage:errorMessage)
        }
        .sheet(item:$qr){ item in
            VStack(spacing:12) {
                Image(nsImage:item.image).resizable().interpolation(.none).scaledToFit()
                    .frame(width:245,height:245).accessibilityHidden(true)
                Text(tr("This QR code contains your private link.","این کد QR لینک خصوصی تو رو داره."))
                    .font(.caption).foregroundStyle(palette.muted)
                Button(tr("Close","بستن")){qr=nil}.keyboardShortcut(.cancelAction)
            }.padding(17).background(palette.page).foregroundStyle(palette.ink).preferredColorScheme(palette.isDark ? .dark : .light)
        }
        .alert(tr("This link is too long for a QR code.","این لینک برای کد QR زیادی بلنده."),isPresented:$qrFailed) {
            Button(tr("Close","بستن"),role:.cancel){}
        }
        .alert(tr("Remove saved item?","حذف مورد ذخیره‌شده؟"),isPresented:Binding(get:{pendingRemoval != nil},set:{if !$0 {pendingRemoval=nil}}),presenting:pendingRemoval){ target in
            Button(tr("Remove","حذف"),role:.destructive){
                if target.isFeed {library.removeFeed(target.id)} else {library.removeProfile(target.id)}
            }
            Button(tr("Cancel","انصراف"),role:.cancel){}
        }message:{ target in
            Text(target.isFeed ? tr("This removes the subscription and its imported profiles from this Mac.","اشتراک و کانفیگ‌های واردشده از روی این مک حذف می‌شن.") : target.title)
        }
        .alert(tr("Rename subscription","تغییر نام اشتراک"),isPresented:$showRename){
            TextField(tr("Name","نام"),text:$renameText)
            Button(tr("Save","ذخیره")){if let id=renameID {library.renameFeed(id,renameText)}}
            Button(tr("Cancel","انصراف"),role:.cancel){}
        }
    }
}
