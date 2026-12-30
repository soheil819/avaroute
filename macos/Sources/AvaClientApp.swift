import AppKit
import Darwin
import SwiftUI
import UniformTypeIdentifiers

@MainActor private final class QuitGuard: NSObject, NSApplicationDelegate {
    var canQuit: (() -> Bool)?
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        (canQuit?() ?? true) ? .terminateNow : .terminateCancel
    }
}

@main @MainActor struct AvaClientApp: App {
    @NSApplicationDelegateAdaptor(QuitGuard.self) private var quitGuard
    @StateObject private var runtime = ProxyRuntime()
    @StateObject private var library = ProfileLibrary()
    @AppStorage("avatun.layoutTheme") private var layoutThemeRaw = AvaLayoutTheme.neon.rawValue

    init() { Darwin.signal(SIGPIPE, SIG_IGN) }

    private var activeLayout: AvaLayoutTheme {
        AvaLayoutTheme(rawValue: layoutThemeRaw) ?? .neon
    }

    private var dashboard: some View {
        Dashboard(model: runtime, library: library)
            .frame(minWidth:AvaCompactWindow.minimumWidth, idealWidth:AvaCompactWindow.minimumWidth, minHeight:AvaCompactWindow.minimumHeight, idealHeight:680)
            .background(AvaCompactWindow().frame(width:0,height:0))
            .preferredColorScheme(activeLayout != .atlas ? .dark : .light)
            .onAppear { quitGuard.canQuit = { [weak runtime] in runtime?.terminateForQuit() ?? true } }
    }

    var body: some Scene {
        WindowGroup("AvaRoute") { dashboard }
            #if !AVA_MONTEREY
            .defaultSize(width:AvaCompactWindow.minimumWidth,height:max(AvaCompactWindow.minimumHeight,(NSScreen.main?.visibleFrame.height ?? 700)-28))
            .windowResizability(.contentMinSize)
            #endif
            .commands { CommandGroup(replacing: .newItem) {} }
    }
}

private struct OrbPressButtonStyle: ButtonStyle {
    let reduceMotion: Bool
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(!reduceMotion && configuration.isPressed ? 0.965 : 1.0)
            .opacity(reduceMotion && configuration.isPressed ? 0.84 : 1.0)
            .animation(reduceMotion ? nil : .spring(response: 0.22, dampingFraction: 0.72), value: configuration.isPressed)
    }
}

private struct Dashboard: View {
    @ObservedObject var model: ProxyRuntime
    @ObservedObject var library: ProfileLibrary
    @AppStorage("avatun.xrayIPv4Only") private var xrayIPv4Only = true
    @AppStorage("avatun.localSOCKSPort") private var localSOCKSPort = "10808"
    @AppStorage("avatun.localHTTPPort") private var localHTTPPort = "10809"
    @AppStorage("avatun.localBrowserProtocol") private var localBrowserProtocol = LocalProxyProtocol.socks5
    @State private var copiedLocalType:LocalProxyProtocol?
    @State private var lanEnabled=false
    @State private var lanAddress=""
    @State private var lanSOCKS="10818"
    @State private var lanHTTP="10819"
    @State private var lanError=false

    private var configuredPorts:LocalProxyPorts? {try? LocalProxyPorts(socksText:localSOCKSPort,httpText:localHTTPPort)}
    private var portError:String? {
        do {_=try LocalProxyPorts(socksText:localSOCKSPort,httpText:localHTTPPort);return nil}
        catch {return (error as? ProfileError)?.code ?? "local-port-conflict"}
    }
    @AppStorage("useMacProxy") private var useMacProxy = true
    @AppStorage("avatun.selectedBrowserIDs") private var selectedBrowserIDs = ""
    @StateObject private var scopedApps = SelectedAppsProxy()
    private var installedBrowsers:[ScopedBrowser] {ScopedBrowser.allCases.filter{$0.installedURL != nil}}
    private func isIncluded(_ browser:ScopedBrowser)->Bool {
        selectedBrowserIDs.split(separator:",").contains(Substring(browser.id))
    }
    private func setIncluded(_ browser:ScopedBrowser,_ state:Bool) {
        var ids=Set(selectedBrowserIDs.split(separator:",").map(String.init))
        if state {ids.insert(browser.id)} else {ids.remove(browser.id)}
        selectedBrowserIDs=ids.sorted().joined(separator:",")
    }

    @AppStorage("justDNSServers") private var dnsServers = "1.1.1.1, 1.0.0.1"
    // Explicit opt-in: Xray has its own site DNS, and replacing the Mac resolver
    // can add a network round-trip to browser/system hostname lookups.
    @AppStorage("avaroute.dnsViaProxy") private var dnsViaProxy = false
    @AppStorage("preferPersian") private var legacyPersian = false
    @AppStorage("avatun.appLanguage") private var languageRaw = ""
    // Empty storage means use the existing EN/FA preference until a new language is chosen.
    private var language: AvaLanguage { AvaLanguage(rawValue: languageRaw) ?? (legacyPersian ? .fa : .en) }
    private var languageSelection: Binding<AvaLanguage> {
        Binding(get: { language }, set: { choice in
            languageRaw = choice.rawValue
            legacyPersian = choice == .fa
        })
    }
    @AppStorage("avatun.layoutTheme") private var layoutThemeRaw = AvaLayoutTheme.neon.rawValue
    @AppStorage("avatun.colorScheme") private var colorSchemeRaw = AvaColorScheme.teal.rawValue
    @State private var draft = ""
    @State private var copied = false
    private struct LibraryRoute: Identifiable {
        let id = UUID()
        let feed: UUID?
        let kind: ClientKind?
    }
    @State private var libraryRoute: LibraryRoute?
    @State private var showAdd = false
    @State private var qrFailed = false
    @State private var showSettings = false
    @State private var showTrafficHistory = false
    @State private var showSSHLogin = false
    @State private var showHTTPWarning = false
    @State private var pendingHTTPFeed:String?
    @State private var sshPasswordMode = false
    @State private var l2tpForm=false
    @State private var showProtocols = false
    @State private var showOpenVPNLogin = false
    @State private var ovpnUser = ""
    @State private var ovpnPassword = ""
    @State private var rememberOCPassword = false
    @State private var ocPasswordSaveFailed = false
    @State private var ocPasswordReadFailed = false
    @State private var ocForm = false
    @State private var sstpForm = false
    @State private var ikeForm = false
    @State private var ikeIdentity = ""
    @State private var ocEndpoint = ""
    @State private var ocUsername = ""
    @State private var ocImportError: String?
    @State private var fileFailed = false
    @State private var wgFileError: String?
    @State private var sshForm = false
    @State private var sshHost = ""
    @State private var sshPort = "22"
    @State private var sshUser = ""
    @State private var sshPin = ""
    @State private var sshError: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var layoutTheme: AvaLayoutTheme {
        AvaLayoutTheme(rawValue: layoutThemeRaw) ?? .neon
    }
    private var colorScheme: AvaColorScheme {
        AvaColorScheme(rawValue: colorSchemeRaw) ?? .teal
    }
    private var palette: AvaThemePalette {
        AvaThemePalette.resolve(layout: layoutTheme, colorScheme: colorScheme)
    }

    private func tr(_ en: String, _ fa: String) -> String { language.translate(en, fa) }
    private var readyPort: Int? { if case let .ready(p) = model.state { return p }; return nil }
    private var isConnected: Bool { readyPort != nil || model.state == .dns }
    private var isConnecting: Bool { model.state == .starting }
    private var isFailed: Bool {
        if model.recoveryPending { return true }
        if case .failed = model.state { return true }
        return false
    }

    private var status: String {
        if model.recoveryPending { return tr("Restore network settings", "بازیابی تنظیمات شبکه") }
        switch model.state {
        case .idle: return tr("DISCONNECTED", "قطع است")
        case .starting: return tr("CONNECTING…", "در حال اتصال…")
        case .ready: return model.systemProxyApplied ? tr("PROXY ON", "پراکسی روشن است") : tr("LOCAL PROXY READY", "پراکسی محلی آماده است")
        case .dns: return tr("JUST DNS ON", "فقط DNS روشن است")
        case .failed: return tr("Needs attention", "نیاز به بررسی")
        }
    }

    private var stateDescription: String {
        if model.recoveryPending { return errorMessage("proxy-restore") }
        switch model.state {
        case .starting:
            return tr("Establishing secure tunnel…", "در حال برقراری تونل امن…")
        case .ready:
            if model.systemProxyApplied {
                return tr("Apps that respect the Mac proxy use Xray on this network. Not a VPN.", "برنامه‌هایی که از پراکسی مک پیروی می‌کنند در این شبکه از مسیر Xray می‌روند. این حالت VPN نیست.")
            }
            return tr("Only apps configured to use this proxy will route through Xray.", "فقط برنامه‌هایی که از این پراکسی استفاده می‌کنند از مسیر Xray می‌روند.")
        case .dns:
            return tr("Only the DNS server list changed. No VPN or proxy is active in AvaRoute.", "فقط فهرست سرورهای DNS عوض شده؛ در آوا VPN یا پراکسی فعال نیست.")
        case .failed(let reason):
            return errorMessage(reason)
        default:
            return tr("Tap the globe to connect", "برای اتصال، گوی رو لمس کن")
        }
    }

    private func errorMessage(_ code: String) -> String {
        switch code {
        case "amnezia-config":
            return tr("Enter a standard single-peer AmneziaWG configuration with Amnezia options.",
                      "کانفیگ تک‌همتای AmneziaWG با گزینه‌های خود آم‌نِزیا رو وارد کن.")
        case "wireguard-engine":
            return tr("WireGuard could not start.", "موتور WireGuard راه نیفتاد.")
        case "amnezia-engine":
            return tr("AmneziaWG could not start. Check the configuration and its Amnezia options.",
                      "AmneziaWG راه نیفتاد. تنظیمات کانفیگ و گزینه‌های آم‌نِزیا رو بررسی کن.")
        case "ikev2-config":
            return tr("Enter an IKEv2 server, username, and a valid server identity if different.", "آدرس سرور و نام کاربری IKEv2 را وارد کن؛ اگر هویت سرور با آدرس فرق دارد، آن را هم وارد کن.")
        case "ikev2-login":
            return tr("Enter your IKEv2 username and password. The password isn't saved.", "نام کاربری و گذرواژه IKEv2 را وارد کن؛ گذرواژه ذخیره نمی‌شود.")
        case "dns-carrier-config": return tr("Invalid or unsupported DNS tunnel profile.","کانفیگ تونل DNS نامعتبر یا ناسازگار است.")
        case "dns-carrier-engine": return tr("DNS tunnel engine could not start.","موتور تونل DNS راه‌اندازی نشد.")
        case "dns-carrier-resolvers": return tr("Add a valid DNS resolver for this profile.","یک رزولور معتبر برای این کانفیگ وارد کنید.")
        case "full-config": return tr("Unsafe or invalid advanced Xray JSON.","JSON پیشرفته Xray نامعتبر یا ناامن است.")
        case "lan-proxy": return tr("Invalid or unavailable LAN proxy.","پراکسی شبکه محلی معتبر یا در دسترس نیست.")
        case "sing-config": return tr("Invalid or unsupported engine profile.","کانفیگ موتور نامعتبر یا ناسازگار است.")
        case "sing-engine": return tr("AvaSing engine could not start.","موتور AvaSing راه‌اندازی نشد.")
        case "l2tp-config": return tr("Invalid L2TP/IPsec profile.","کانفیگ L2TP/IPsec نامعتبر است.")
        case "l2tp-engine": return tr("Experimental L2TP/IPsec connection failed or is unavailable.","اتصال آزمایشی L2TP/IPsec ناموفق یا در دسترس نبود.")
        case "ikev2-engine":
            return tr("IKEv2 failed. Check the server address, certificate identity, and sign-in.", "اتصال IKEv2 برقرار نشد. آدرس، هویت گواهی سرور و اطلاعات ورود را بررسی کن.")
        case "sstp-config":
            return tr("Enter an HTTPS SSTP server address and username.", "آدرس HTTPS و نام کاربری SSTP رو وارد کن.")
        case "sstp-engine":
            return tr("SSTP failed. Check the TLS certificate, password and server IPv4 DNS.", "SSTP راه نیفتاد. گواهی TLS، گذرواژه و DNS نسخهٔ ۴ سرور رو بررسی کن.")
        case "sstp-login":
            return tr("Enter the SSTP username and password. The password isn't saved.", "نام کاربری و گذرواژهٔ SSTP رو وارد کن؛ گذرواژه ذخیره نمی‌شه.")
        case "openconnect-config":
            return tr("Enter an HTTPS OpenConnect endpoint and username.", "آدرس HTTPS و نام کاربری OpenConnect رو وارد کن.")
        case "openconnect-engine":
            return tr("OpenConnect could not start. Check the server TLS certificate, login and tunnel options.",
                      "OpenConnect راه نیفتاد. گواهی TLS سرور، ورود و تنظیمات تونل رو بررسی کن.")
        case "openconnect-login":
            return tr("Enter the OpenConnect username and password.", "نام کاربری و گذرواژهٔ OpenConnect رو وارد کن.")
        case "openconnect-password-remove":
            return tr("Could not remove the saved OpenConnect password from Keychain.", "حذف گذرواژهٔ OpenConnect از Keychain انجام نشد.")
        case "openvpn-config":
            return tr("Choose a valid, self-contained OpenVPN profile (.ovpn).", "فایل OpenVPN معتبر و کامل با پسوند .ovpn رو انتخاب کن.")
        case "openvpn-login":
            return tr("Enter the OpenVPN username and password. They won't be saved.",
                      "نام کاربری و گذرواژهٔ OpenVPN رو وارد کن؛ ذخیره نمی‌شن.")
        case "openvpn-options":
            return tr("This profile uses unsupported options. Import a self-contained profile without scripts or credential files.",
                      "این فایل گزینه‌های پشتیبانی‌نشده داره. فایل کامل بدون اسکریپت یا فایل جداگانهٔ گذرواژه وارد کن.")
        case "openvpn-tls":
            return tr("OpenVPN requires server TLS verification and self-contained credentials.",
                      "تأیید TLS سرور و اطلاعات ورود داخلی برای OpenVPN لازمه.")
        case "openvpn-engine":
            return tr("OpenVPN could not start. Check the server and certificates.",
                      "OpenVPN راه نیفتاد. سرور و گواهی‌ها رو بررسی کن.")
        case "wireguard-config":
            return tr("Enter a standard single-peer WireGuard configuration (.conf).", "کانفیگ استاندارد تک‌همتای WireGuard با پسوند .conf رو وارد کن.")
        case "wireguard-options":
            return tr("Unsupported WireGuard options. AmneziaWG and setup commands are not supported here.",
                      "این گزینه‌ها پشتیبانی نمی‌شن. کانفیگ AmneziaWG یا دستورهای راه‌اندازی اینجا قابل استفاده نیست.")
        case "ssh-host-key":
            return tr("Provide the server host key from a trusted source.", "کلید هویت سرور SSH رو از یک منبع معتبر وارد کن.")
        case "ssh-link":
            return tr("Enter a pinned ssh:// profile. This mode uses public-key login, not a password.",
                      "لینک ssh:// همراه کلید هویت سرور وارد کن. ورود با کلید انجام می‌شه، نه گذرواژه.")
        case "ssh-engine":
            return tr("SSH did not start. Check the trusted host key, login key and whether the server allows forwarding.",
                      "پراکسی SSH راه نیفتاد. کلید هویت سرور، کلید ورود و اجازهٔ فوروارد روی سرور رو بررسی کن.")
        case "options":
            return tr("This profile has unsupported or insecure options. Use a standard profile.", "این کانفیگ گزینهٔ پشتیبانی‌نشده یا ناامن دارد. از کانفیگ استاندارد استفاده کن.")
        case "dns-relay":
            return tr("Encrypted DNS is unavailable. The previous Mac DNS settings were preserved or restored.","DNS رمزگذاری‌شده در دسترس نبود. تنظیمات DNS قبلی مک حفظ یا بازگردانده شد.")
        case "dns-relay-system":
            return tr("macOS did not activate the DNS relay. Previous network settings were restored.","مک DNS محلی آواروت را فعال نکرد. تنظیمات قبلی شبکه برگردانده شد.")
        case "dns-address":
            return tr("Enter up to four IPv4 or IPv6 DNS addresses.", "تا چهار آدرس IPv4 یا IPv6 برای DNS وارد کن.")
        case "dns-network-change":
            return tr("The network changed. AvaRoute restored the previous DNS settings.", "شبکه عوض شد و آوا تنظیمات قبلی DNS را برگرداند.")
        case "proxy-interface":
            return tr("Connect to Wi-Fi or Ethernet and try again. A VPN cannot be selected as the proxy interface.", "به وای‌فای یا اترنت وصل شو و دوباره امتحان کن. این پراکسی روی رابط VPN تنظیم نمی‌شه.")
        case "proxy-conflict":
            return tr("This network already uses a proxy. AvaRoute left it unchanged.", "این شبکه از قبل پراکسی داره. آوا تنظیمش رو تغییر نداد.")
        case "proxy-permission":
            return tr("macOS did not allow the proxy change. Start again and approve the system prompt.", "مک اجازهٔ تغییر پراکسی رو نداد. دوباره روشن کن و درخواست مک رو تأیید کن.")
        case "proxy-busy":
            return tr("Another AvaRoute window owns the proxy. Use that instance to stop it.", "پراکسی دست یک نسخهٔ دیگه از آواست. از همون نسخه خاموشش کن.")
        case "proxy-restore":
            return tr("Previous network settings need attention. Click Restore and approve if macOS asks.", "تنظیمات قبلی شبکه نیاز به بازیابی داره. «بازیابی» رو بزن و اگر مک خواست، تأیید کن.")
        case "local-socks-port":
            return tr("Enter a SOCKS5 port from 1024 to 65535.", "پورت SOCKS5 باید بین ۱۰۲۴ و ۶۵۵۳۵ باشد.")
        case "local-http-port":
            return tr("Enter an HTTP port from 1024 to 65535.", "پورت HTTP باید بین ۱۰۲۴ و ۶۵۵۳۵ باشد.")
        case "local-port-conflict":
            return tr("Use two different ports for SOCKS5 and HTTP.", "برای SOCKS5 و HTTP دو پورت متفاوت وارد کن.")
        case "local-socks-busy":
            return tr("The SOCKS5 port is in use. Choose another port in Connection.", "پورت SOCKS5 اشغال است. در تنظیمات اتصال پورت دیگری وارد کن.")
        case "local-http-busy":
            return tr("The HTTP port is in use. Choose another port in Connection.", "پورت HTTP اشغال است. در تنظیمات اتصال پورت دیگری وارد کن.")
        case "ipv4-endpoint":
            return tr("This server has an IPv6-only address. Choose another profile or turn off IPv4 Only.", "آدرس این سرور IPv6 است. کانفیگ دیگری انتخاب کن یا «فقط IPv4» را خاموش کن.")
        case "engine":
            return tr("Xray could not start this proxy. Check the profile and try again.", "Xray نتوانست پراکسی را راه‌اندازی کند. کانفیگ را بررسی کن.")
        case "routing-invalid": return tr("Invalid domain, IP, or CIDR rule.", "دامنه، آی‌پی یا CIDR نامعتبر است.")
        case "feed-url": return tr("Enter an HTTPS subscription URL.", "لینک HTTPS اشتراک رو وارد کن.")
        case "feed-legacy-wrapper": return tr("Use the direct panel subscription link. Existing profiles are kept.", "لینک مستقیم اشتراک پنل را وارد کن؛ کانفیگ‌های فعلی حفظ شده‌اند.")
        case "feed-hwid-blocked": return tr("This device is blocked by the panel. Contact your provider.", "این شناسهٔ دستگاه توسط پنل مسدود شده؛ با مدیر سرویس تماس بگیر.")
        case "feed-hwid-limit": return tr("This subscription has reached its device limit. Contact your provider.", "ظرفیت دستگاه‌های مجاز اشتراک تکمیل شده؛ با مدیر سرویس تماس بگیر.")
        case "feed-hwid-required": return tr("The panel did not accept the device ID. Check HWID settings with your provider.", "پنل شناسهٔ دستگاه را نپذیرفت؛ تنظیمات HWID را با مدیر سرویس بررسی کن.")
        case "feed-hwid-storage": return tr("The stored installation ID is unavailable. Subscription fetching stopped to avoid registering a new device.", "شناسهٔ ثابت نصب در دسترس نیست؛ برای جلوگیری از ثبت دستگاه جدید، دریافت اشتراک متوقف شد.")
        case "feed-redirect": return tr("The subscription redirect was unsafe. Existing profiles are kept.", "تغییر مسیر اشتراک امن نبود؛ کانفیگ‌های فعلی حفظ شده‌اند.")
        case "feed-download": return tr("A subscription download failed. Existing profiles are kept.", "دریافت فایل اشتراک ناموفق بود؛ کانفیگ‌های فعلی حفظ شده‌اند.")
        case "feed-insecure": return tr("This subscription link is not secure. Use HTTPS.", "لینک اشتراک امن نیست؛ از HTTPS استفاده کن.")
        case "feed-network": return tr("Could not fetch the subscription securely. Previous profiles were kept.", "دریافت امن اشتراک انجام نشد. کانفیگ‌های قبلی حفظ شدند.")
        case "feed-size": return tr("The subscription exceeds the size limit (1 MB).", "حجم اشتراک بیشتر از ۱ مگابایته.")
        case "feed-count": return tr("The subscription has more than 200 compatible profiles.", "اشتراک بیشتر از ۲۰۰ کانفیگ سازگار داره.")
        case "feed-format", "feed-empty": return tr("No compatible profiles were found in this subscription.", "توی این اشتراک کانفیگ سازگار پیدا نشد.")
        case "keychain": return tr("Cannot access the macOS Keychain. Unlock it and retry.", "دسترسی به Keychain مک ممکن نیست. بازش کن و دوباره امتحان کن.")
        case "library-capacity": return tr("The library limit has been reached. Remove an unused profile or subscription.", "فهرست پر شده. یک کانفیگ یا اشتراک بلااستفاده رو حذف کن.")
        case "end":
            return tr("Xray stopped unexpectedly. The local proxy is no longer active.", "Xray متوقف شد. پراکسی محلی دیگر فعال نیست.")
        case "stop":
            return tr("Xray is still stopping. Try stopping it again.", "Xray هنوز بسته نشده. دوباره توقف را بزن.")
        default:
            return tr("Paste a valid link with a server and port.", "یک لینک معتبر با نشانی سرور و پورت وارد کن.")
        }
    }

    private var originFeed: SavedFeed? {
        guard let id = library.selected?.origin else { return nil }
        return library.data.feeds.first { $0.id == id }
    }
    private var country: String? {
        guard readyPort != nil, let label = activeSavedProfile?.displayLabel ?? model.profile?.displayLabel else { return nil }
        return EarthAssets.country(in: label)
    }
    private var powerLabel: String {
        if model.recoveryPending { return tr("Restore network settings", "بازیابی تنظیمات شبکه") }
        if model.state == .dns { return tr("Stop Just DNS", "خاموش کردن فقط DNS") }
        return model.locked ? tr("Stop proxy", "توقف پراکسی") : tr("Start proxy", "شروع پراکسی")
    }
    private func selectedAppsControls(_ p:AvaThemePalette) -> some View {
        VStack(alignment:.leading,spacing:9) {
            Text(tr("macOS proxy settings stay unchanged. Choose a browser, connect, then open its separate proxy window here.",
                    "تنظیمات پراکسی مک عوض نمی‌شود. مرورگر را انتخاب کن، وصل شو، بعد پنجرهٔ جداگانه‌اش را از همین‌جا باز کن."))
                .font(.caption).foregroundStyle(p.muted)
            if installedBrowsers.isEmpty {
                Text(tr("No supported browser is installed.", "مرورگر پشتیبانی‌شده نصب نیست."))
                    .font(.caption).foregroundStyle(p.muted)
            }
            Picker(tr("Browser proxy protocol", "پروتکل پراکسی مرورگر"),selection:$localBrowserProtocol) {
                ForEach(LocalProxyProtocol.allCases) { mode in Text(mode.name).tag(mode) }
            }.pickerStyle(.segmented).disabled(!scopedApps.sessions.isEmpty || !scopedApps.launching.isEmpty)
            ForEach(installedBrowsers) { browser in
                let working=scopedApps.launching.contains(browser)
                let running=scopedApps.sessions[browser] != nil
                HStack(spacing:8) {
                    Toggle(browser.name,isOn:Binding(get:{isIncluded(browser)},set:{setIncluded(browser,$0)}))
                        .toggleStyle(.checkbox).disabled(working || running)
                    Spacer(minLength:2)
                    if running {
                        Button(tr("Close proxy window", "بستن پنجرهٔ پراکسی")) {scopedApps.close(browser)}
                    } else {
                        Button(tr("Open with proxy", "باز کردن با پراکسی")) {
                            if !useMacProxy,isIncluded(browser),readyPort != nil,let ports=configuredPorts {
                                scopedApps.open(browser,port:Int(ports.port(localBrowserProtocol)),proxyProtocol:localBrowserProtocol)
                            }
                        }.disabled(!isIncluded(browser) || readyPort == nil || working)
                    }
                }
            }
            Text(tr("Regular browser windows stay unchanged. Safari is supported in System Proxy mode, not here. Other apps can use the local SOCKS5 or HTTP address if they have their own proxy settings.",
                    "پنجره‌های معمولی دست‌نخورده می‌مانند. سافاری در حالت پراکسی سیستم کار می‌کند، نه اینجا. برنامه‌هایی که تنظیم پراکسی جدا دارند می‌توانند از آدرس SOCKS5 یا HTTP محلی استفاده کنند."))
                .font(.caption).foregroundStyle(p.muted)
            if scopedApps.error {
                Text(tr("Could not open or close the separate browser.", "باز یا بسته کردن پنجرهٔ جداگانه موفق نبود."))
                    .font(.caption).foregroundStyle(p.danger)
            }
        }.frame(maxWidth:.infinity,alignment:.leading)
    }

    private func localEndpointRow(_ type:LocalProxyProtocol,_ value:Binding<String>,_ p:AvaThemePalette)->some View {
        let parsed=LocalProxyPorts.parsePort(value.wrappedValue)
        let address=parsed.map{LocalProxyPorts.address(type,port:$0)}
        return VStack(alignment:.leading,spacing:4) {
            HStack(spacing:8) {
                Text(type.name).font(.system(.subheadline,design:.monospaced)).fontWeight(.semibold)
                Spacer()
                Text(tr("Port", "پورت")).font(.caption).foregroundStyle(p.muted)
                TextField(type.name,text:value).textFieldStyle(.roundedBorder)
                    .monospacedDigit().frame(width:74).disabled(model.locked)
                    .environment(\.layoutDirection,.leftToRight)
                    .accessibilityLabel(type.name + " " + tr("Port","پورت"))
            }
            HStack(spacing:9) {
                Text(address ?? "127.0.0.1:—").font(.system(.caption,design:.monospaced))
                    .textSelection(.enabled).environment(\.layoutDirection,.leftToRight)
                Spacer()
                Button {
                    if let address {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(address,forType:.string)
                        copiedLocalType=type
                    }
                } label: {Image(systemName:copiedLocalType==type ? "checkmark" : "doc.on.doc")}
                .disabled(address == nil || configuredPorts == nil)
                .accessibilityLabel(tr("Copy address","کپی آدرس") + " " + type.name)
            }
        }
        .padding(9).background(p.panelBackground(p.panelAlt,radius:10))
    }

    private var activeSavedProfile:SavedProfile? {
        guard let row=library.selected,model.loadedLink==row.link else{return nil}
        return row
    }
    private func startProxy(credentials:OpenVPNCredentials?=nil,sshFingerprint:String?=nil,onReady:(() -> Void)?=nil) {
        guard let ports=configuredPorts else {showSettings=true;return}
        guard !library.busy,activeSavedProfile != nil else {synchronizeSelection();return}
        let source=originFeed.flatMap{URL(string:$0.url)}
        let customDirect:Bool
        if case let .xray(p)?=model.profile {customDirect=p.hasCustomDirect}else{customDirect=false}
        model.trafficSource=(!customDirect && source?.scheme?.lowercased()=="https" && !(model.profile?.kind == .xray && MacRoutingRules.saved().hasDirect)) ? source : nil
        var lan:MacLANProxy?
        if lanEnabled {
            do {lan=try MacLANProxy(address:lanAddress,socks:lanSOCKS,http:lanHTTP);lanError=false}
            catch {lanError=true;showSettings=true;return}
        }
        model.connect(useMacProxy:useMacProxy,manageDNS:dnsViaProxy && useMacProxy,credentials:credentials,sshFingerprint:sshFingerprint,ipv4Only:xrayIPv4Only,ports:ports,lan:lan,onReady:onReady)
    }

    private var selectedOpenConnectLogin: (id:UUID, profile:OpenConnectProfile)? {
        guard library.available, let row=library.selected,
              case let .openconnect(saved)?=row.parsed, case let .openconnect(active)?=model.profile,
              saved.endpoint==active.endpoint, saved.username==active.username else {return nil}
        return (row.id,saved)
    }

    private func startOpenConnectLogin(_ profile:OpenConnectProfile) {
        ocPasswordReadFailed=false
        // A failed attempt opens the manual prompt rather than repeatedly submitting a stale password.
        if !isFailed, let saved=selectedOpenConnectLogin {
            do {
                if let credentials=try library.openConnectPasswords.credentials(for:saved.id,profile:saved.profile) {
                    startProxy(credentials:credentials)
                    return
                }
            } catch {ocPasswordReadFailed=true}
        }
        ovpnUser=profile.username
        rememberOCPassword=false
        showOpenVPNLogin=true
    }

    private func power() {
        if model.locked || model.state == .failed("proxy-restore") {
            model.stop()
            if model.state == .idle { synchronizeSelection() }
        }
        else if library.busy { return }
        else if case let .ssh(p) = model.profile,p.passwordAuthentication { showSSHLogin=true }
        else if !isFailed, let credentials=activeSavedProfile?.feedCredentials?.runtime,
                let kind=model.profile?.kind,[.openconnect,.ikev2,.sstp,.openvpn].contains(kind) {
            startProxy(credentials:credentials)
        }
        else if case let .openconnect(p) = model.profile { startOpenConnectLogin(p) }
        else if case let .ikev2(p) = model.profile { ovpnUser = p.username; showOpenVPNLogin = true }
        else if case let .sstp(p) = model.profile { ovpnUser = p.username; showOpenVPNLogin = true }
        else if case let .openvpn(p) = model.profile, p.requiresCredentials { showOpenVPNLogin = true }
        else if model.profile != nil { startProxy() }
        else { showAdd = true }
        copied = false
    }

    var body: some View {
        let p = palette
        let hv = p.homeVisual
        VStack(spacing: 0) {
            header
            Divider().overlay(p.line.opacity(p.isNeon ? 0.55 : 0.9))
            GeometryReader { geo in
                let wide = geo.size.width >= 760
                let compact = geo.size.width < 480 || geo.size.height < 625
                let orbDiameter: CGFloat = wide
                    ? min(278, max(204, min(geo.size.width * 0.30, geo.size.height * 0.46)))
                    : (compact ? 204 : 236)
                let outerPadding: CGFloat = wide ? 28 : (compact ? 16 : 20)
                ScrollView {
                    Group {
                        if wide {
                            HStack(alignment: .center, spacing: 32) {
                                VStack(spacing: 14) {
                                    statusHeader(compact: compact)
                                    globeHero(diameter: orbDiameter)
                                    if model.recoveryPending || model.state == .failed("proxy-restore") {
                                        Button(tr("Restore", "بازیابی"), action: power).buttonStyle(.borderedProminent)
                                    }
                                }
                                .frame(maxWidth: .infinity)

                                VStack(spacing: 10) {
                                    if let feed = originFeed { subscriptionCard(feed) }
                                    if let code = library.feedback, !library.available {
                                        Button(errorMessage(code), action: library.readLibrary)
                                            .font(.caption).buttonStyle(.bordered)
                                    }
                                    TrafficCard(series: model.history, value: model.traffic, language: language, connected: isConnected, connecting: isConnecting, palette: p)
                                    serverCard
                                    dashboardTools
                                }
                                .frame(maxWidth: 420)
                            }
                            .frame(maxWidth: 960)
                        } else {
                            VStack(spacing: 10) {
                                if let feed = originFeed { subscriptionCard(feed) }
                                statusHeader(compact: compact)
                                if let code = library.feedback, !library.available {
                                    Button(errorMessage(code), action: library.readLibrary)
                                        .font(.caption).buttonStyle(.bordered)
                                }
                                Spacer(minLength: 4)
                                globeHero(diameter: orbDiameter)
                                if model.recoveryPending || model.state == .failed("proxy-restore") {
                                    Button(tr("Restore", "بازیابی"), action: power).buttonStyle(.borderedProminent)
                                }
                                Spacer(minLength: 4)
                                TrafficCard(series: model.history, value: model.traffic, language: language, connected: isConnected, connecting: isConnecting, palette: p)
                                serverCard
                                dashboardTools
                            }
                            .frame(maxWidth: 540)
                        }
                    }
                    .frame(minHeight: max(0, geo.size.height - (compact ? 24 : 32)))
                    .padding(.horizontal, outerPadding)
                    .padding(.vertical, compact ? 12 : 16)
                    .frame(maxWidth: .infinity)
                }
                .background {
                    ZStack {
                        DotWorld(country: country, palette: p)
                            .animation(reduceMotion ? nil : .easeInOut(duration: 0.65), value: country)
                        RadialGradient(
                            colors: [
                                hv.dashboardShade.opacity(p.isNeon ? 0.30 : 0.16),
                                hv.dashboardBg.opacity(0.04),
                                hv.dashboardBg.opacity(p.isNeon ? 0.36 : 0.24)
                            ],
                            center: UnitPoint(x: 0.5, y: 0.42),
                            startRadius: 20,
                            endRadius: max(geo.size.width, geo.size.height) * 0.72
                        )
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                    }
                }
            }
        }
        .background(p.page)
        .foregroundStyle(p.ink)
        .environment(\.layoutDirection, language.isRTL ? .rightToLeft : .leftToRight)
        .environment(\.locale, language.locale)
        .tint(p.accent)
        .onAppear(perform: synchronizeSelection)
        .task(id:originFeed?.id) {
            if let id=originFeed?.id {await library.refreshUsage(id)}
        }
        .onChange(of: library.data.selected) { _ in synchronizeSelection() }
        .onChange(of: library.selected?.link) { _ in synchronizeSelection() }
        .onChange(of: library.busy) { busy in if !busy { synchronizeSelection() } }
        .sheet(item: $libraryRoute) { route in
            LibrarySheet(library: library, locked: model.locked, language: language, palette: p, errorMessage: errorMessage, initialFeed: route.feed, initialKind: route.kind)
        }
        .sheet(isPresented: $showAdd, onDismiss: resetAdd) {
            addSheet.confirmationDialog(tr("Unencrypted subscription","اشتراک بدون رمزنگاری"),isPresented:$showHTTPWarning,titleVisibility:.visible) {
                Button(tr("Import over HTTP","ورود از طریق HTTP"),role:.destructive) {
                    if let value=pendingHTTPFeed {importSubscription(value,allowHTTP:true)};pendingHTTPFeed=nil
                }
                Button(tr("Cancel","لغو"),role:.cancel){pendingHTTPFeed=nil}
            } message: {Text(tr("HTTP can expose the subscription token and profiles. Only continue if you trust this connection; HTTPS is recommended.","در HTTP ممکن است توکن و کانفیگ‌های اشتراک دیده شوند. فقط اگر به اتصال اعتماد داری ادامه بده؛ HTTPS پیشنهاد می‌شود."))}
        }
        .sheet(isPresented: $showSettings) { settingsSheet }
        .sheet(isPresented: $showTrafficHistory) { MacTrafficHistoryView(model:model,language:language,palette:p) }
        .sheet(isPresented: $showSSHLogin) {
            if case let .ssh(profile)=model.profile,let row=activeSavedProfile {
                MacSSHLoginView(profile:profile,password:isFailed ? "" : row.feedCredentials?.password ?? "",language:language,palette:p,onConnect:{credential,pin in
                    showSSHLogin=false
                    guard activeSavedProfile?.id==row.id else{return}
                    startProxy(credentials:credential,sshFingerprint:pin)
                },onCancel:{showSSHLogin=false})
            }
        }
        .sheet(isPresented: $showProtocols) { protocolSheet }
        .sheet(isPresented: $showOpenVPNLogin, onDismiss: {
            ovpnUser=""; ovpnPassword=""; rememberOCPassword=false; ocPasswordReadFailed=false
        }) { openVPNLogin }
        .alert(tr("Connected, but the password wasn't saved", "وصل شد، ولی گذرواژه ذخیره نشد"), isPresented:$ocPasswordSaveFailed) {
            Button(tr("OK","باشه"),role:.cancel){}
        } message: {
            Text(tr("Check access to the macOS Keychain and try again.", "دسترسی به Keychain مک رو بررسی کن و دوباره امتحان کن."))
        }
    }

    private func statusHeader(compact: Bool) -> some View {
        let p = palette
        let hv = p.homeVisual
        let dotColor: Color = isConnected ? hv.connectedColor.color : isConnecting ? hv.connectingColor.color : isFailed ? hv.failedColor.color : p.muted
        let textColor: Color = isConnected ? hv.connectedColor.color : isConnecting ? hv.connectingColor.color : isFailed ? hv.failedColor.color : (p.isNeon ? p.muted : p.ink)
        return VStack(spacing: 6) {
            HStack(spacing: 8) {
                Circle()
                    .fill(dotColor)
                    .frame(width: 9, height: 9)
                    .opacity(!isConnected && !isConnecting && !isFailed ? 0.72 : 1.0)
                    .shadow(color: isConnected && p.isNeon ? hv.connectedColor.opacity(0.55) : .clear, radius: 5)
                    .accessibilityHidden(true)
                Text(status)
                    .font(.system(size: compact ? 20 : 22, weight: .bold, design: .rounded))
                    .foregroundStyle(textColor)
                    .multilineTextAlignment(.center)
            }

            Group {
                if !isFailed, let code = country, let place = EarthAssets.places[code] {
                    HStack(spacing: 6) {
                        Text(EarthAssets.flag(code))
                            .opacity(0.55)
                            .accessibilityHidden(true)
                        Text(language.countryName(code, english: place.en, persian: place.fa))
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(p.isNeon ? p.ink : p.muted)
                    }
                    .help(tr("Approximate destination from the profile flag, not your location.",
                             "مقصد تقریبی از پرچم کانفیگ است، نه موقعیت تو."))
                } else {
                    Text(stateDescription)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(isFailed ? hv.failedColor.color : (p.isNeon ? p.ink.opacity(0.88) : p.muted))
                        .multilineTextAlignment(.center)
                        .lineSpacing(language.isRTL ? 2 : 0)
                        .lineLimit(2)
                }
            }
            .padding(.horizontal, 13)
            .padding(.vertical, 5)
            .frame(minHeight: 26)
            .background(
                Capsule(style: .continuous)
                    .fill(p.isNeon ? hv.metaSurface.opacity(0.76) : hv.metaSurface.opacity(0.92))
                    .overlay(
                        Capsule(style: .continuous)
                            .strokeBorder(isFailed ? hv.failedColor.opacity(0.55) : hv.cardBorder.opacity(p.isNeon ? 0.42 : 0.85), lineWidth: 1)
                    )
            )
        }
        .frame(maxWidth: .infinity, minHeight: 68)
    }

    private func globeHero(diameter: CGFloat) -> some View {
        let p = palette
        return Button(action: power) {
            AvaEarthPowerCore(
                diameter: diameter, active: isConnected, connecting: isConnecting,
                failed: isFailed, located: country != nil, palette: p
            )
            .contentShape(Circle())
        }
        .buttonStyle(OrbPressButtonStyle(reduceMotion: reduceMotion))
        .accessibilityLabel(powerLabel)
        .disabled(isConnecting)
        .frame(minHeight: diameter + 8)
    }

    private var dashboardTools: some View {
        let p = palette
        return VStack(spacing: 8) {
            Button {
                showProtocols = true
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "point.3.connected.trianglepath.dotted")
                        .foregroundStyle(p.accent)
                    Text(tr("Connection type", "نوع اتصال") + " · " + (model.profile?.kind.name ?? "Xray"))
                        .font(.system(size: 13, weight: .semibold))
                }
                .frame(maxWidth: .infinity, minHeight: 42)
                .background(p.panelBackground(p.panelAlt, radius: 14))
                .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .buttonStyle(.plain)
            .keyboardShortcut("k", modifiers: .command)

            Button { openProfiles() } label: {
                Text(originFeed == nil
                     ? tr("Saved profiles", "کانفیگ‌های ذخیره‌شده")
                     : tr("Profiles in this subscription", "کانفیگ‌های این اشتراک"))
                    .font(.system(size: 13, weight: .semibold))
                    .frame(maxWidth: .infinity, minHeight: 42)
                    .background(p.panelBackground(p.panelAlt, radius: 14))
                    .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .buttonStyle(.plain)
        }
    }

    private func synchronizeSelection() {
        guard !model.locked else { return }
        if let row = library.selected { _ = model.load(row.link) }
        else { model.clear() }
    }

    private func openProfiles(kind: ClientKind? = nil) {
        libraryRoute = LibraryRoute(feed: kind == nil ? originFeed?.id : nil, kind: kind)
    }

    private func action(_ icon: String, _ label: String, highlight: Bool = false, run: @escaping () -> Void) -> some View {
        let p = palette
        return Button(action: run) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(highlight ? p.accent : p.ink)
                .frame(width: 34, height: 34)
                .background(
                    p.panelBackground(
                        highlight ? p.accentSoft : p.panelAlt,
                        radius: 13,
                        borderColor: highlight ? p.accent.opacity(p.isNeon ? 0.55 : 0.7) : nil
                    )
                )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .help(label)
    }

    private var header: some View {
        let p = palette
        return HStack(spacing: 6) {
            HStack(spacing: 6) {
                if let logo = Neon.image("avatun-logo") {
                    Image(nsImage: logo).resizable().scaledToFit().frame(width: 24, height: 24).accessibilityHidden(true)
                }
                Text("AvaRoute")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(p.isNeon ? p.accent : p.ink)
                    .lineLimit(1)
            }
            .fixedSize(horizontal:true,vertical:false)
            Spacer(minLength: 4)
            action("plus", tr("Add link or subscription", "افزودن لینک یا اشتراک"), highlight: true) { showAdd = true }
                .disabled(model.locked)
                .keyboardShortcut("n", modifiers: .command)
            action("list.bullet", tr("Subscriptions and profiles", "اشتراک‌ها و کانفیگ‌ها")) {
                libraryRoute = LibraryRoute(feed: nil, kind: nil)
            }
            .keyboardShortcut("l", modifiers: .command)
            action("chart.xyaxis.line", tr("Traffic monitor","پایش ترافیک")) { showTrafficHistory=true }
            action("gearshape", tr("Settings", "تنظیمات")) { showSettings = true }
                .keyboardShortcut(",", modifiers: .command)
        }
        .environment(\.layoutDirection, .leftToRight)
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(p.nav.opacity(0.96))
    }

    private var serverCard: some View {
        let p = palette
        let hv = p.homeVisual
        let protocolName = model.profile?.displayProtocol ?? "Xray"
        return HStack(spacing: 12) {
            Button {
                if model.profile == nil { showAdd = true } else { openProfiles() }
            } label: {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Text(tr("Server", "سرور"))
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(p.muted)
                            Text(protocolName)
                                .font(.system(size: 10.5, weight: .bold))
                                .lineLimit(1)
                                .minimumScaleFactor(0.75)
                                .foregroundStyle(isConnected ? hv.connectedColor.color : p.muted)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 1.5)
                                .background(
                                    Capsule(style: .continuous)
                                        .fill(p.isNeon ? hv.badgeSurface.opacity(0.14) : hv.badgeSurface.color)
                                        .overlay(
                                            Capsule(style: .continuous)
                                                .strokeBorder(hv.cardBorder.opacity(p.isNeon ? 0.35 : 0.75), lineWidth: 0.75)
                                        )
                                )
                                .environment(\.layoutDirection, .leftToRight)
                        }
                        Text(activeSavedProfile?.displayLabel ?? model.profile?.displayLabel ?? tr("No profile selected", "کانفیگ انتخاب نشده"))
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(p.ink)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: language.isRTL ? "chevron.left" : "chevron.right")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(p.muted)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tr("Choose profile", "انتخاب کانفیگ"))

            Toggle(isOn: Binding(get: { isConnected }, set: { _ in power() })) { EmptyView() }
                .labelsHidden()
                .toggleStyle(.switch)
                .tint(hv.connectedColor.color)
                .disabled(isConnecting)
                .accessibilityLabel(powerLabel)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(p.panelBackground(p.isNeon ? hv.serverSurface.opacity(0.86) : hv.serverSurface.color, radius: 18))
    }

    private func subscriptionCard(_ feed: SavedFeed) -> some View {
        let p = palette
        let usage = feed.usage
        let date = usage?.expires.map { Date(timeIntervalSince1970: Double($0)) }
        let remainder = usage?.remainder
        let quotaRatio: Double? = {
            guard let cap = usage?.total, cap > 0, let rem = remainder else { return nil }
            return min(1, max(0, Double(rem) / Double(cap)))
        }()
        let left = date.map { max(0, ceil($0.timeIntervalSinceNow / 86_400)) }
        let first = usage?.firstConnectionDays
        let days:String
        if usage?.expires == 0 {days="∞"}
        else if let left {days=Int(left).formatted(.number.locale(language.locale))+" "+tr("days","روز")}
        else if let first {days=first.formatted(.number.locale(language.locale))+" "+tr("days after first use","روز از اولین اتصال")}
        else {days="—"}
        let state = usage?.state
        let stateLabel: String? = switch state {
        case "active": tr("Active", "فعال")
        case "disabled": tr("Disabled", "غیرفعال")
        case "limited": tr("Limit reached", "سقف مصرف")
        case "on_hold": tr("Not started", "شروع نشده")
        case "expired": tr("Expired", "منقضی")
        default: nil
        }
        let expiredByDate = date.map { usage?.expires != 0 && $0 <= Date() } ?? false
        let attention = state == "disabled" || state == "limited" || state == "expired" || expiredByDate
        let statusColor: Color = attention ? p.danger : (state == "active" ? p.success : p.muted)
        let bytes = usage?.total == 0 ? "∞" :
            (remainder.map { ByteCountFormatter.string(fromByteCount: Int64(clamping: $0), countStyle: .file) } ?? "—")
        let loading=library.usageLoading.contains(feed.id)
        let failed=library.usageFailed.contains(feed.id)
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                ZStack {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(p.accentSoft)
                        .frame(width: 30, height: 30)
                    Image(systemName: "checkmark.shield")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(p.accent)
                }
                .accessibilityHidden(true)
                Text(feed.name)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(p.ink)
                    .lineLimit(1)
                Spacer()
                if let badge = stateLabel ?? (expiredByDate ? tr("Expired", "منقضی") : nil) {
                    HStack(spacing: 5) {
                        Circle().fill(statusColor).frame(width: 6, height: 6)
                        Text(badge).font(.system(size: 11.5, weight: .bold)).foregroundStyle(statusColor)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(
                        Capsule(style: .continuous)
                            .fill(attention ? p.dangerSoft : p.panelAlt)
                            .overlay(
                                Capsule(style: .continuous)
                                    .strokeBorder(attention ? p.danger : p.line, lineWidth: 1)
                            )
                    )
                }
            }
            HStack(spacing: 8) {
                metric(tr("Time left", "زمان باقی‌مانده"), days, icon: "clock", color: (left == 0 || expiredByDate) ? p.danger : p.ink, ratio: nil, valueDescription: days == "∞" ? tr("No expiry", "بدون انقضا") : nil)
                metric(tr("Data left", "حجم باقی‌مانده"), bytes, icon: "externaldrive", color: remainder == 0 ? p.danger : p.accent, ratio: quotaRatio, valueDescription: bytes == "∞" ? tr("Unlimited", "نامحدود") : nil)
            }
            if (try? FeedSupport.checkedURL(feed.url,allowHTTP:feed.allowsHTTP==true)) != nil {
                if loading {
                    ProgressView(tr("Updating subscription…", "در حال تازه‌سازی اشتراک…")).controlSize(.small)
                } else if failed {
                    Text(usage == nil
                         ? tr("Could not load subscription details.", "دریافت اطلاعات اشتراک انجام نشد.")
                         : tr("Could not refresh; showing the last known details.", "تازه‌سازی انجام نشد؛ آخرین اطلاعات ذخیره‌شده نمایش داده می‌شود."))
                        .font(.caption).foregroundStyle(p.muted)
                } else if usage?.quotaKnown != true || usage?.expiryKnown != true {
                    Text(tr("The server did not report all limits.", "سرور همهٔ محدودیت‌های اشتراک را گزارش نکرده."))
                        .font(.caption).foregroundStyle(p.muted)
                }
                HStack {
                    Button(tr("Refresh usage", "تازه‌سازی حجم و زمان")) {
                        Task {await library.refreshUsage(feed.id,force:true)}
                    }.disabled(loading)
                }.buttonStyle(.bordered)
            }
        }
        .padding(12)
        .background(p.panelBackground(radius: 18))
    }

    private func metric(_ label: String, _ value: String, icon: String, color: Color, ratio: Double?, valueDescription: String? = nil) -> some View {
        let p = palette
        return HStack(alignment: .top, spacing: 8) {
            Image(systemName: icon)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(color)
                .padding(.top, 2)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(label).font(.system(size: 11.5)).foregroundStyle(p.muted)
                Text(value)
                    .font(.system(size: 15, weight: .heavy).monospacedDigit())
                    .foregroundStyle(color)
                    .lineLimit(1)
                    .accessibilityLabel(valueDescription ?? value)
                if let ratio {
                    GeometryReader { bar in
                        let fillWidth = ratio > 0 ? max(bar.size.width * 0.03, bar.size.width * ratio) : 0
                        ZStack(alignment: .leading) {
                            Capsule(style: .continuous).fill(p.line)
                            Capsule(style: .continuous)
                                .fill(ratio <= 0.1 ? p.danger : p.accent)
                                .frame(width: fillWidth)
                        }
                    }
                    .frame(height: 4)
                    .padding(.top, 2)
                    .accessibilityHidden(true)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(p.panelBackground(p.panelAlt, radius: 13))
    }

    private var addSheet: some View {
        let p = palette
        return ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                sheetHeader(tr("Add link or profile", "افزودن لینک یا کانفیگ")) { showAdd = false; draft = ""; qrFailed = false }
                VStack(alignment: .leading, spacing: 11) {
                    Text(tr("Quick import", "ورود سریع لینک")).font(.headline)
                    Text(tr("Paste a supported link or HTTPS subscription. WireGuard uses a .conf file.", "لینک سازگار یا اشتراک HTTPS رو بچسبون. برای WireGuard فایل .conf رو انتخاب کن."))
                        .font(.caption).foregroundStyle(p.muted)
                    SecureField(tr("Private link…", "لینک خصوصی…"), text: $draft).textFieldStyle(.roundedBorder)
                        .onSubmit(importTyped)
                    Button(tr("Save", "ذخیره"), action: importTyped).buttonStyle(.borderedProminent)
                        .disabled(draft.isEmpty || model.locked || library.busy || !library.available)
                    HStack {
                        Button { if let s = NSPasteboard.general.string(forType: .string) { draft = s } } label: {
                            Label(tr("Paste from Clipboard", "چسباندن از حافظه"), systemImage: "clipboard")
                        }
                        Button { pickQR() } label: {
                            Label(tr("QR from image", "کد QR از تصویر"), systemImage: "qrcode")
                        }.disabled(library.busy || model.locked)
                        if library.busy { ProgressView().controlSize(.small) }
                    }
                    Button { openWireGuardFile() } label: {
                        Label(tr("Import .conf, .ovpn or JSON file", "ورود فایل .conf، .ovpn یا JSON"), systemImage: "doc.badge.plus")
                    }.disabled(library.busy || model.locked || !library.available)
                    if fileFailed {
                        Text(tr("Choose a readable .conf, .ovpn or JSON file within the size limit.", "فایل .conf، .ovpn یا JSON خوانا و در محدودهٔ حجم مجاز انتخاب کن."))
                            .font(.caption).foregroundStyle(p.danger)
                    }
                    if let wgFileError { Text(errorMessage(wgFileError)).font(.caption).foregroundStyle(p.danger) }
                    if qrFailed {
                        Text(tr("No single readable QR code found in that image.", "یک کد QR خوانا در این تصویر پیدا نشد."))
                            .font(.caption).foregroundStyle(p.danger)
                    }
                    if let code = library.feedback { Text(errorMessage(code)).font(.caption).foregroundStyle(p.danger) }
                }.padding(14).background(p.panelBackground(radius: 16))
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 9) {
                    protocolTile(.xray)
                    protocolTile(.dnsCarrier)
                    if MacSingProfile.available {protocolTile(.sing)}
                    Button { openWireGuardFile(expect: .wireguard) } label: { protocolTile(.wireguard) }.buttonStyle(.plain)
                        .disabled(library.busy || model.locked || !library.available)
                    Button { openWireGuardFile(expect: .amnezia) } label: { protocolTile(.amnezia) }.buttonStyle(.plain)
                        .disabled(library.busy || model.locked || !library.available)
                    Button { openWireGuardFile(expect: .openvpn) } label: { protocolTile(.openvpn) }.buttonStyle(.plain)
                        .disabled(library.busy || model.locked || !library.available)
                    Button { sshForm.toggle(); resetHTTPSEditor() } label: { protocolTile(.ssh) }.buttonStyle(.plain)
                        .disabled(library.busy || model.locked || !library.available)
                    Button { let open = !ocForm || sstpForm || ikeForm; resetHTTPSEditor(); ocForm = open; sshForm = false } label: { protocolTile(.openconnect) }.buttonStyle(.plain)
                        .disabled(library.busy || model.locked || !library.available)
                    Button { let open = !ocForm || !sstpForm; resetHTTPSEditor(); ocForm = open; sstpForm = open; sshForm = false }
                        label: { protocolTile(.sstp) }.buttonStyle(.plain)
                        .disabled(library.busy || model.locked || !library.available)
                    #if !AVA_MONTEREY
                    Button { let open = !ocForm || !ikeForm; resetHTTPSEditor(); ocForm = open; ikeForm = open; sshForm = false }
                        label: { protocolTile(.ikev2) }.buttonStyle(.plain)
                        .disabled(library.busy || model.locked || !library.available)
                    #endif
                    if L2tpProfile.isAvailable {
                        Button {l2tpForm.toggle();sshForm=false;resetHTTPSEditor()} label:{protocolTile(.l2tp)}.buttonStyle(.plain)
                            .disabled(library.busy || model.locked || !library.available)
                    }
                }
                if l2tpForm {MacL2tpEditor(language:language,palette:p,onSave:{ profile in
                    if library.addL2tpProfile(profile){showAdd=false;synchronizeSelection();return true};return false
                })}
                if sshForm { sshEditor }
                if ocForm { openConnectEditor }
            }
            .padding(18)
        }
        .frame(width: 420)
        .frame(minHeight: 480, maxHeight: 680)
        .background(p.page)
        .foregroundStyle(p.ink)
        .tint(p.accent)
        .preferredColorScheme(p.isDark ? .dark : .light)
        .environment(\.layoutDirection, language.isRTL ? .rightToLeft : .leftToRight)
        .environment(\.locale, language.locale)
    }

    private var settingsSheet: some View {
        let p = palette
        let isDefaultColor = colorScheme == .teal
        return ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                sheetHeader(tr("Settings", "تنظیمات")) { showSettings = false }

                // Appearance card (Neon / Atlas + 8 Color Palettes)
                VStack(alignment: .leading, spacing: 12) {
                    Text(tr("Appearance", "ظاهر و رنگ")).font(.headline)
                    Text(tr("Layout", "چیدمان")).font(.subheadline.weight(.semibold)).foregroundStyle(p.muted)
                    HStack(spacing: 10) {
                        layoutOptionCard(.neon, title: tr("Neon", "نئون"), subtitle: tr("Dark operational", "تیره و زنده"))
                        layoutOptionCard(.atlas, title: tr("Atlas", "اطلس"), subtitle: tr("Warm paper", "کاغذی و روشن"))
                        layoutOptionCard(.glass,title:tr("Glass","شیشه‌ای"),subtitle:tr("Frosted glass","تیره و نیمه‌شفاف"))
                    }

                    Text(tr("Color palette", "رنگ‌بندی")).font(.subheadline.weight(.semibold)).foregroundStyle(p.muted)
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                        ForEach(AvaColorScheme.allCases) { scheme in
                            let preset = AvaSchemePreset.preset(for: scheme)
                            let selected = colorScheme == scheme
                            Button {
                                colorSchemeRaw = scheme.rawValue
                            } label: {
                                VStack(spacing: 6) {
                                    HStack(spacing: 6) {
                                        HStack(spacing: 0) {
                                            preset.primary.color
                                            preset.secondary.color
                                        }
                                        .frame(height: 12)
                                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                        if selected {
                                            ZStack {
                                                Circle().fill(p.accent).frame(width: 16, height: 16)
                                                Image(systemName: "checkmark")
                                                    .font(.system(size: 9, weight: .bold))
                                                    .foregroundStyle(p.actionInk)
                                            }
                                        }
                                    }
                                    Text(tr(scheme.nameEn, scheme.nameFa))
                                        .font(.system(size: 12.5, weight: selected ? .bold : .semibold))
                                        .foregroundStyle(selected ? p.accent : p.ink)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 8)
                                .frame(maxWidth: .infinity)
                                .background(
                                    p.panelBackground(
                                        selected ? p.accentSoft : p.panelAlt,
                                        radius: 12,
                                        borderColor: selected ? p.accent : nil
                                    )
                                )
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(tr(scheme.nameEn, scheme.nameFa))
                            .accessibilityAddTraits(selected ? .isSelected : [])
                        }
                    }

                    Button {
                        colorSchemeRaw = AvaColorScheme.teal.rawValue
                    } label: {
                        Text(tr("Reset color", "بازگشت به رنگ پایه"))
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(isDefaultColor ? p.muted : p.accent)
                            .frame(maxWidth: .infinity, minHeight: 34)
                            .background(p.panelBackground(p.panelAlt, radius: 10))
                    }
                    .buttonStyle(.plain)
                    .disabled(isDefaultColor)
                    .opacity(isDefaultColor ? 0.55 : 1.0)
                }
                .padding(14)
                .background(p.panelBackground(radius: 16))

                // Connection & Mac proxy card
                VStack(alignment: .leading, spacing: 10) {
                    Text(tr("Connection", "اتصال")).font(.headline)
                    Text(tr("Proxy mode", "حالت پراکسی")).font(.subheadline).fontWeight(.semibold)
                    Picker(tr("Proxy mode", "حالت پراکسی"), selection:$useMacProxy) {
                        Text(tr("System Proxy", "پراکسی سیستم")).tag(true)
                        Text(tr("Selected Apps", "فقط برنامه‌های انتخابی")).tag(false)
                    }
                    .pickerStyle(.segmented).labelsHidden().disabled(model.locked)
                    if useMacProxy {
                        Text(tr("Apps that respect the macOS proxy use this connection; this is not a system-wide VPN.",
                                "برنامه‌هایی که از پراکسی macOS پیروی می‌کنند از این اتصال استفاده می‌کنند. VPN سراسری نیست."))
                            .font(.caption).foregroundStyle(p.muted)
                    } else {
                        selectedAppsControls(p)
                    }
                    Toggle(tr("Manage DNS through proxy","مدیریت DNS از طریق پراکسی"),isOn:$dnsViaProxy)
                        .toggleStyle(.switch).disabled(model.locked || !useMacProxy)
                    Text(model.managedDNSActive ? tr("Encrypted DNS is active · Cloudflare","DNS رمزگذاری‌شده فعال است · Cloudflare") : tr("Normal DNS uses encrypted HTTPS through the proxy. Only the gateway bootstrap uses previous DNS. Restores on disconnect.","DNS معمولی به‌صورت HTTPS رمزگذاری‌شده از پراکسی عبور می‌کند. فقط پیدا کردن آدرس سرور اتصال از DNS قبلی استفاده می‌کند. در قطع اتصال برمی‌گردد."))
                        .font(.caption).foregroundStyle(model.managedDNSActive ? p.accent:p.muted)
                    Toggle(tr("IPv4 only for Xray (test)", "فقط IPv4 برای Xray (آزمایشی)"), isOn: $xrayIPv4Only)
                        .toggleStyle(.switch).disabled(model.locked)
                    Text(tr("Applies at the next Xray connection. It does not change the Mac’s IPv6 settings.",
                            "از اتصال بعدی Xray اعمال می‌شود. تنظیمات IPv6 مک را عوض نمی‌کند."))
                        .font(.caption).foregroundStyle(p.muted)
                    Text(tr("Local proxy", "پراکسی محلی")).font(.subheadline).fontWeight(.semibold)
                    Text(readyPort != nil
                         ? tr("SOCKS5 and HTTP are listening on this Mac.", "SOCKS5 و HTTP روی همین مک فعال‌اند.")
                         : tr("Addresses below are ready to copy. They start listening when you connect.", "آدرس‌ها قابل کپی‌اند و بعد از اتصال فعال می‌شن."))
                        .font(.caption).foregroundStyle(p.muted)
                    localEndpointRow(.socks5,$localSOCKSPort,p)
                    localEndpointRow(.http,$localHTTPPort,p)
                    if let portError {Text(errorMessage(portError)).font(.caption).foregroundStyle(p.danger)}
                    Divider()
                    Toggle(tr("Authenticated LAN proxy","اشتراک پراکسی در شبکه محلی با رمز"),isOn:$lanEnabled).disabled(model.locked)
                    if lanEnabled {
                        Text(tr("Only trusted Wi-Fi/Ethernet. Other devices must configure the proxy manually. Standard proxy credentials are not encrypted on LAN.","فقط شبکه محلی مورد اعتماد. دستگاه دیگر باید پراکسی را دستی تنظیم کند؛ رمز در شبکه محلی رمزگذاری نمی‌شود.")).font(.caption).foregroundStyle(p.muted)
                        Picker(tr("Local interface address","آدرس شبکه محلی"),selection:$lanAddress){
                            Text(tr("Choose address","انتخاب آدرس")).tag("")
                            ForEach(MacLANProxy.availableAddresses(),id:\.self){Text($0).tag($0)}
                        }.disabled(model.locked)
                        HStack {
                            TextField("SOCKS5",text:$lanSOCKS)
                            TextField("HTTP",text:$lanHTTP)
                        }.textFieldStyle(.roundedBorder).disabled(model.locked)
                        if let active=model.lanProxy {
                            Text("SOCKS5: \(active.address):\(active.socks) · HTTP: \(active.http)").font(.caption.monospaced()).textSelection(.enabled)
                            Text("User: \(active.username)").font(.caption)
                            SecureField("Password",text:.constant(active.password)).disabled(true)
                            Button(tr("Copy session password","کپی رمز این اتصال")){
                                NSPasteboard.general.clearContents();NSPasteboard.general.setString(active.password,forType:.string)
                            }
                        }
                        if lanError {Text(tr("Choose a valid private interface and distinct ports.","آدرس شبکه خصوصی و پورت‌های معتبر و مجزا انتخاب کنید.")).font(.caption).foregroundStyle(p.danger)}
                    }

                }
                .padding(14)
                .background(p.panelBackground(radius: 16))

                MacRoutingSettings(language:language,palette:p,disabled:model.locked)
                MacProbeSettings(language:language,palette:p)
                MacExitLocation(port:readyPort != nil ? configuredPorts.map{Int($0.http)} : nil,language:language,palette:p)
                #if !AVA_MONTEREY
                VStack(alignment: .leading, spacing: 10) {
                    Text(tr("Just DNS", "فقط DNS")).font(.headline)
                    TextField(tr("DNS server addresses", "آدرس سرورهای DNS"), text: $dnsServers)
                        .textFieldStyle(.roundedBorder)
                        .environment(\.layoutDirection, .leftToRight)
                        .disabled(model.locked)
                        .accessibilityLabel(tr("DNS server addresses", "آدرس سرورهای DNS"))
                    Text(tr("Changes standard DNS on the active Wi-Fi or Ethernet only. No tunnel, proxy, or encrypted DNS. Your IP stays the same.",
                            "فقط DNS معمولی وای‌فای یا اترنت فعال را عوض می‌کند؛ بدون تونل، پراکسی یا DNS رمزگذاری‌شده. آی‌پی تغییر نمی‌کند."))
                        .font(.caption).foregroundStyle(p.muted)
                    if model.state == .dns {
                        Button(tr("Restore previous DNS", "برگرداندن DNS قبلی")) { model.stop() }
                    } else if !model.recoveryPending {
                        Button(tr("Turn on Just DNS", "روشن کردن فقط DNS")) { model.startDNS(dnsServers) }
                            .disabled(model.locked || (try? MacProxyLease.dnsServers(dnsServers)) == nil)
                    }
                    if case let .failed(code) = model.state {
                        Text(errorMessage(code)).font(.caption).foregroundStyle(p.danger)
                    }
                }
                .padding(14)
                .background(p.panelBackground(radius: 16))
                #endif

                VStack(alignment: .leading, spacing: 10) {
                    Text(tr("Language", "زبان")).font(.headline)
                    Picker(tr("Language", "زبان"), selection: languageSelection) {
                        ForEach(AvaLanguage.allCases) { choice in
                            Text(choice.label).tag(choice)
                        }
                    }
                    .pickerStyle(.menu)
                    .labelsHidden()
                    .accessibilityLabel(tr("Language", "زبان"))
                    #if AVA_MONTEREY
                    Text(tr("AvaClient 0.6.1 · Monterey Intel test", "AvaClient 0.6.1 · تست Monterey Intel")).font(.caption2).foregroundStyle(p.muted)
                    #else
                    Text("AvaRoute · "+(Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "0.13.0")).font(.caption2).foregroundStyle(p.muted)
                    #endif
                }
                .padding(14)
                .background(p.panelBackground(radius: 16))
            }
            .padding(18)
        }
        .frame(width: 430)
        .frame(minHeight: 520, maxHeight: 700)
        .background(p.page)
        .foregroundStyle(p.ink)
        .tint(p.accent)
        .preferredColorScheme(p.isDark ? .dark : .light)
        .environment(\.layoutDirection, language.isRTL ? .rightToLeft : .leftToRight)
        .environment(\.locale, language.locale)
    }

    private func layoutOptionCard(_ layout: AvaLayoutTheme, title: String, subtitle: String) -> some View {
        let p = palette
        let preview = AvaThemePalette.resolve(layout: layout, colorScheme: colorScheme)
        let selected = layoutTheme == layout
        return Button {
            layoutThemeRaw = layout.rawValue
        } label: {
            VStack(spacing: 6) {
                HStack(spacing: 6) {
                    ZStack {
                        Circle()
                            .fill(preview.panel)
                            .overlay(Circle().strokeBorder(layout == .neon ? preview.accent : preview.ink, lineWidth: 1.5))
                            .frame(width: 22, height: 22)
                        Circle().fill(preview.accent).frame(width: 7, height: 7)
                    }
                    RoundedRectangle(cornerRadius: 5, style: .continuous)
                        .fill(preview.panel)
                        .overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(preview.line, lineWidth: 1))
                        .frame(height: 14)
                }
                .padding(6)
                .frame(maxWidth: .infinity, minHeight: 38)
                .background(
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .fill(preview.page)
                        .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(preview.line, lineWidth: 1))
                )
                .accessibilityHidden(true)

                Text(title)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(selected ? p.accent : p.ink)
                Text(subtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(p.muted)
                    .lineLimit(1)
            }
            .padding(10)
            .frame(maxWidth: .infinity)
            .background(
                p.panelBackground(
                    selected ? p.accentSoft : p.panelAlt,
                    radius: 13,
                    borderColor: selected ? p.accent : nil
                )
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var openVPNLogin: some View {
        let p = palette
        return VStack(alignment: .leading, spacing: 12) {
            sheetHeader(model.profile?.kind == .ikev2 ? tr("IKEv2 sign-in", "ورود به IKEv2") :
                model.profile?.kind == .sstp ? tr("SSTP sign-in", "ورود به SSTP") :
                model.profile?.kind == .openconnect ? tr("OpenConnect sign-in", "ورود به OpenConnect") : tr("OpenVPN sign-in", "ورود به OpenVPN")) { showOpenVPNLogin = false }
            TextField(tr("Username", "نام کاربری"), text: $ovpnUser).textFieldStyle(.roundedBorder)
            SecureField(tr("Password", "گذرواژه"), text: $ovpnPassword).textFieldStyle(.roundedBorder)
            if let saved=selectedOpenConnectLogin, ovpnUser==saved.profile.username {
                Toggle(tr("Remember password in Keychain", "ذخیرهٔ گذرواژه در Keychain"), isOn:$rememberOCPassword)
                    .toggleStyle(.checkbox)
            } else {
                Text(tr("Credentials are used only for this connection and aren't saved.",
                        "اطلاعات ورود فقط برای همین اتصال استفاده می‌شن و ذخیره نمی‌شن."))
                    .font(.caption).foregroundStyle(p.muted)
            }
            if ocPasswordReadFailed {
                Text(tr("Couldn't read the saved password. Enter it manually.", "خواندن گذرواژهٔ ذخیره‌شده ممکن نبود. دستی واردش کن."))
                    .font(.caption).foregroundStyle(p.danger)
            }
            Button(tr("Connect", "اتصال")) {
                let credentials = OpenVPNCredentials(user: ovpnUser, password: ovpnPassword)
                let saved = rememberOCPassword ? selectedOpenConnectLogin : nil
                ovpnUser = ""; ovpnPassword = ""; rememberOCPassword=false
                showOpenVPNLogin = false
                if let saved, credentials.user==saved.profile.username {
                    startProxy(credentials:credentials) {
                        guard library.selected?.id==saved.id else {return}
                        do {try library.openConnectPasswords.remember(credentials,for:saved.id,profile:saved.profile)}
                        catch {ocPasswordSaveFailed=true}
                    }
                } else {
                    startProxy(credentials:credentials)
                }
            }
            .buttonStyle(.borderedProminent)
            .disabled(!OpenVPNCredentials.valid(ovpnUser) || !OpenVPNCredentials.valid(ovpnPassword) || model.locked)
        }
        .padding(17)
        .frame(width: 380)
        .background(p.page)
        .foregroundStyle(p.ink)
        .tint(p.accent)
        .preferredColorScheme(p.isDark ? .dark : .light)
        .environment(\.layoutDirection, language.isRTL ? .rightToLeft : .leftToRight)
        .environment(\.locale, language.locale)
    }

    private var protocolSheet: some View {
        let p = palette
        return VStack(alignment: .leading, spacing: 14) {
            sheetHeader(tr("Connection type", "نوع اتصال")) { showProtocols = false }
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                ForEach(ClientKind.allCases.filter{$0 != .l2tp || L2tpProfile.isAvailable}) { kind in
                    Button {
                        showProtocols = false
                        Task { @MainActor in
                            try? await Task.sleep(nanoseconds: 220_000_000)
                            openProfiles(kind: kind)
                        }
                    } label: { protocolTile(kind) }
                        .buttonStyle(.plain)
                }
            }
        }
        .padding(17)
        .frame(width: 410)
        .background(p.page)
        .foregroundStyle(p.ink)
        .tint(p.accent)
        .preferredColorScheme(p.isDark ? .dark : .light)
        .environment(\.layoutDirection, language.isRTL ? .rightToLeft : .leftToRight)
        .environment(\.locale, language.locale)
    }

    private func protocolTile(_ kind: ClientKind) -> some View {
        let p = palette
        let detail: String = switch kind {
        case .dnsCarrier: "DNSTT / VayDNS / CottenDNS / CottenMax / MasterDNS / Soar"
        case .sing: "AnyTLS / TUIC / ShadowTLS / Mieru / TrustTunnel / ShadowQUIC / Sudoku / WSTunnel"
        case .xray: "VLESS / VMess / Trojan / SS / SOCKS / Hy2 / MASQUE"
        case .wireguard, .amnezia: tr("Standard .conf file", "فایل استاندارد .conf")
        case .ssh: tr("Pinned host key · TCP", "کلید هویت سرور · TCP")
        case .openvpn: tr(".ovpn · TCP / UDP", ".ovpn · TCP / UDP")
        case .ikev2: tr("Certificate + password", "گواهی سرور و گذرواژه")
        case .l2tp: tr("Experimental · IKEv1/ESP","آزمایشی · IKEv1/ESP")
        case .sstp: tr("SSTP · HTTPS password login", "SSTP · ورود HTTPS")
        case .openconnect: tr("AnyConnect · HTTPS password login", "AnyConnect · ورود HTTPS")
        }
        let selected = model.profile?.kind == kind
        return VStack(spacing: 7) {
            if let image = Neon.image(kind.icon) {
                Image(nsImage: image).resizable().scaledToFit().frame(width: 30, height: 30).accessibilityHidden(true)
            } else {
                Image(systemName: kind.icon).font(.system(size: 26)).foregroundStyle(p.accent).accessibilityHidden(true)
            }
            Text(kind.name).font(.headline).foregroundStyle(p.ink)
            Text(detail).font(.caption2).foregroundStyle(p.muted).multilineTextAlignment(.center)
        }
        .padding(.horizontal, 6)
        .frame(maxWidth: .infinity, minHeight: 86)
        .background(
            p.panelBackground(
                selected ? p.accentSoft : p.panelAlt,
                radius: 14,
                borderColor: selected ? p.accent : nil
            )
        )
    }

    private func sheetHeader(_ title: String, close: @escaping () -> Void) -> some View {
        HStack {
            Text(title).font(.system(size: 20, weight: .bold))
            Spacer()
            Button(tr("Back", "بازگشت"), action: close).buttonStyle(.bordered).keyboardShortcut(.cancelAction)
        }
    }

    private func resetHTTPSEditor() { ocForm = false; sstpForm = false; ikeForm = false; ikeIdentity = ""; ocEndpoint = ""; ocUsername = ""; ocImportError = nil }

    private var openConnectEditor: some View {
        let p = palette
        return VStack(alignment: .leading, spacing: 8) {
            Text(ikeForm ? "IKEv2" : sstpForm ? "SSTP" : "OpenConnect").font(.headline)
            TextField(ikeForm ? tr("Server hostname or IP", "نام میزبان یا آی‌پی سرور") : tr("HTTPS server address", "آدرس HTTPS سرور"), text: $ocEndpoint).textFieldStyle(.roundedBorder)
            TextField(tr("Username", "نام کاربری"), text: $ocUsername).textFieldStyle(.roundedBorder)
            if ikeForm {
                TextField(tr("Server identity (optional)", "هویت سرور (اختیاری)"), text: $ikeIdentity).textFieldStyle(.roundedBorder)
            }
            Text(tr("The server certificate is verified. Password is requested when connecting.",
                    "اعتبار گواهی TLS بررسی می‌شه. گذرواژه موقع اتصال پرسیده می‌شه.")).font(.caption).foregroundStyle(p.muted)
            if let ocImportError { Text(errorMessage(ocImportError)).font(.caption).foregroundStyle(p.danger) }
            Button(ikeForm ? tr("Save IKEv2 profile", "ذخیره کانفیگ IKEv2") : sstpForm ? tr("Save SSTP profile", "ذخیرهٔ کانفیگ SSTP") : tr("Save OpenConnect profile", "ذخیرهٔ کانفیگ OpenConnect")) {
                do { importLink(try ikeForm ? IKEv2Profile.profileLink(address: ocEndpoint, username: ocUsername, identity: ikeIdentity) : OpenConnectProfile.profileLink(address: ocEndpoint, username: ocUsername, isSSTP: sstpForm)) }
                catch { ocImportError = ikeForm ? "ikev2-config" : sstpForm ? "sstp-config" : "openconnect-config" }
            }.buttonStyle(.borderedProminent)
                .disabled(ocEndpoint.isEmpty || ocUsername.isEmpty || library.busy || model.locked || !library.available)
        }.padding(12).background(p.panelBackground(radius: 14))
    }

    private var sshEditor: some View {
        let p = palette
        return VStack(alignment: .leading, spacing: 8) {
            Text(tr("SSH Proxy", "پراکسی SSH")).font(.headline)
            HStack {
                TextField(tr("Server", "سرور"), text: $sshHost)
                TextField(tr("Port", "پورت"), text: $sshPort).frame(width: 64)
            }.textFieldStyle(.roundedBorder)
            TextField(tr("Username", "نام کاربری"), text: $sshUser).textFieldStyle(.roundedBorder)
            Picker(tr("SSH authentication","احراز هویت SSH"),selection:$sshPasswordMode){
                Text(tr("SSH key","کلید SSH")).tag(false)
                Text(tr("Password","گذرواژه")).tag(true)
            }.pickerStyle(.segmented).onChange(of:sshPasswordMode){_ in sshPin=""}
            TextField(sshPasswordMode ? tr("Trusted SHA256 host fingerprint","اثر انگشت معتبر SHA256 سرور") : tr("Trusted host key (type and Base64)", "کلید معتبر سرور (نوع و Base64)"), text: $sshPin)
                .textFieldStyle(.roundedBorder)
            Text(sshPasswordMode ? tr("You will verify the host and enter the password before connecting.","پیش از اتصال، اثر انگشت سرور را تأیید و گذرواژه را وارد می‌کنی.") : tr("Uses your macOS SSH key or agent. The host key must come from a trusted source.",
                    "از کلید SSH مک استفاده می‌کنه. کلید هویت سرور رو از منبع معتبر بگیر."))
                .font(.caption).foregroundStyle(p.muted)
            if let sshError { Text(errorMessage(sshError)).font(.caption).foregroundStyle(p.danger) }
            Button(tr("Save SSH profile", "ذخیرهٔ کانفیگ SSH"), action: saveSSH).buttonStyle(.borderedProminent)
                .disabled(sshHost.isEmpty || sshUser.isEmpty || (!sshPasswordMode && sshPin.isEmpty) || library.busy || model.locked || !library.available)
        }.padding(12).background(p.panelBackground(radius: 14))
    }

    private func saveSSH() {
        let host = sshHost.trimmingCharacters(in: .whitespacesAndNewlines)
        let user = sshUser.trimmingCharacters(in: .whitespacesAndNewlines)
        let pin = sshPin.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let port = Int(sshPort), (1...65535).contains(port) else { sshError = "ssh-link"; return }
        if sshPasswordMode {
            do {importLink(try SSHProfile.passwordLink(host:host,port:port,username:user,label:"",fingerprint:pin.isEmpty ? nil : pin))}
            catch {sshError=(error as? ProfileError)?.code ?? "ssh-link"}
            return
        }
        var link = URLComponents()
        link.scheme = "ssh"; link.user = user
        link.host = host.contains(":") && !host.hasPrefix("[") ? "[" + host + "]" : host
        link.port = port
        link.queryItems = [URLQueryItem(name: "hostKey", value: pin)]
        guard let raw = link.string else { sshError = "ssh-link"; return }
        do { _ = try SSHProfile(link: raw) } catch { sshError = (error as? ProfileError)?.code ?? "ssh-link"; return }
        importLink(raw)
    }

    private func resetAdd() {
        draft = ""; qrFailed = false; fileFailed = false; wgFileError = nil
        sshForm = false; sshHost = ""; sshPort = "22"; sshUser = ""; sshPin = ""; sshError = nil;sshPasswordMode=false;pendingHTTPFeed=nil;l2tpForm=false
        resetHTTPSEditor()
    }

    private func openWireGuardFile(expect: ClientKind? = nil) {
        let picker = NSOpenPanel()
        picker.canChooseDirectories = false
        picker.allowsMultipleSelection = false
        let extensions = expect == .openvpn ? ["ovpn"] : expect == nil ? ["conf", "ovpn", "json"] : ["conf"]
        picker.allowedContentTypes = extensions.map { UTType(filenameExtension: $0) ?? .plainText }
        picker.begin { response in
            guard response == .OK, let url = picker.url else { return }
            Task { @MainActor in
                let value = await Task.detached(priority: .userInitiated) { () -> String? in
                    let ext = url.pathExtension.lowercased()
                    guard extensions.contains(ext), let handle = try? FileHandle(forReadingFrom: url) else { return nil }
                    defer { try? handle.close() }
                    let limit = ext == "ovpn" ? 96_000 : 16_384
                    guard let data = try? handle.read(upToCount: limit + 1), data.count <= limit else { return nil }
                    return String(data: data, encoding: .utf8)
                }.value
                fileFailed = value == nil
                wgFileError = nil
                guard var value else { return }
                if value.first == "\u{FEFF}" { value.removeFirst() }
                do {
                    let candidate = try ClientProfile(link: value)
                    let ovpnFile = url.pathExtension.lowercased() == "ovpn"
                    let jsonFile=url.pathExtension.lowercased()=="json"
                    guard ovpnFile ? candidate.kind == .openvpn : jsonFile ? candidate.kind == .xray : (candidate.kind == .wireguard || candidate.kind == .amnezia),
                          expect == nil || expect == candidate.kind else {
                        throw ProfileError(ovpnFile ? "openvpn-config" : (expect == .amnezia ? "amnezia-config" : "wireguard-config"))
                    }
                } catch { wgFileError = (error as? ProfileError)?.code ?? "wireguard-config"; return }
                importLink(value)
            }
        }
    }

    private func pickQR() {
        let picker = NSOpenPanel()
        picker.canChooseDirectories = false
        picker.allowsMultipleSelection = false
        picker.allowedContentTypes = [.image]
        picker.begin { response in
            guard response == .OK, let url = picker.url else { return }
            Task { @MainActor in
                let value = await Task.detached(priority: .userInitiated) { LinkQR.scan(url) }.value
                qrFailed = value == nil
                if let value { draft = value }
            }
        }
    }

    private func importTyped() { importLink(draft) }
    private func importSubscription(_ value:String,allowHTTP:Bool) {
        Task { @MainActor in
            if await library.importFeed(value,allowHTTP:allowHTTP) {
                draft="";showAdd=false;synchronizeSelection()
            }
        }
    }
    private func importLink(_ text: String) {
        guard !model.locked, !library.busy else { return }
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.lowercased().hasPrefix("http://") {
            pendingHTTPFeed=value;showHTTPWarning=true
        } else if value.lowercased().hasPrefix("https://") {
            importSubscription(value,allowHTTP:false)
        } else if library.addProfile(value) {
            draft = ""
            showAdd = false
            synchronizeSelection()
        }
    }
}
