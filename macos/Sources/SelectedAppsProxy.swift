import AppKit
import Combine

enum ScopedBrowser: String, CaseIterable, Identifiable {
    case chrome = "com.google.Chrome"
    case edge = "com.microsoft.edgemac"
    case brave = "com.brave.Browser"
    case chromium = "org.chromium.Chromium"

    var id:String { rawValue }
    var name:String {
        switch self {case .chrome:"Google Chrome";case .edge:"Microsoft Edge";case .brave:"Brave";case .chromium:"Chromium"}
    }

    @MainActor var installedURL:URL? {
        guard let url=NSWorkspace.shared.urlForApplication(withBundleIdentifier:rawValue),
              Bundle(url:url)?.bundleIdentifier == rawValue else { return nil }
        return url
    }
}

enum ScopedBrowserArguments {
    static func make(port:Int,profile:URL,proxyProtocol:LocalProxyProtocol = .socks5) -> [String]? {
        guard profile.isFileURL, (1024...65535).contains(port) else { return nil }
        return [
            "--user-data-dir=" + profile.path,
            "--proxy-server=\(proxyProtocol.browserScheme)://127.0.0.1:\(port)",
            "--proxy-bypass-list=<-loopback>",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
            "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
            "--disable-quic",
            "--disable-background-networking",
            "--disable-extensions",
            "--no-first-run",
            "--no-default-browser-check",
            "--incognito",
            "about:blank"
        ]
    }
}

/// Starts a separate browser instance; never changes the ordinary browser profile or system network.
@MainActor final class SelectedAppsProxy:ObservableObject {
    @Published private(set) var sessions:[ScopedBrowser:NSRunningApplication]=[:]
    @Published private(set) var launching:Set<ScopedBrowser>=[]
    @Published private(set) var error:Bool=false
    private var profiles:[ScopedBrowser:URL]=[:]
    private var poll:Timer?

    func open(_ browser:ScopedBrowser,port:Int,proxyProtocol:LocalProxyProtocol = .socks5) {
        sweep()
        guard let appURL=browser.installedURL,sessions[browser]==nil,!launching.contains(browser) else {return}
        let folder=FileManager.default.temporaryDirectory.appendingPathComponent("ir.hostava.avaclient.browser-"+UUID().uuidString,isDirectory:true)
        guard let args=ScopedBrowserArguments.make(port:port,profile:folder,proxyProtocol:proxyProtocol) else {return}
        error=false
        do {
            try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        } catch {self.error=true;return}
        let previous=Set(NSRunningApplication.runningApplications(withBundleIdentifier:browser.rawValue).map(\.processIdentifier))
        launching.insert(browser)
        let config=NSWorkspace.OpenConfiguration()
        config.arguments=args
        config.createsNewApplicationInstance=true
        config.addsToRecentItems=false
        NSWorkspace.shared.openApplication(at:appURL,configuration:config){ [weak self] app, failure in
            Task { @MainActor in
                guard let self else {return}
                self.launching.remove(browser)
                guard failure==nil,let app,app.bundleIdentifier==browser.rawValue,!previous.contains(app.processIdentifier),!app.isTerminated else {
                    try? FileManager.default.removeItem(at:folder)
                    self.error=true
                    return
                }
                self.sessions[browser]=app
                self.profiles[browser]=folder
                if self.poll == nil {
                    self.poll=Timer.scheduledTimer(withTimeInterval:1,repeats:true){ [weak self] _ in
                        Task { @MainActor in self?.sweep() }
                    }
                }
            }
        }
    }

    func close(_ browser:ScopedBrowser) {
        // Only the dedicated instance started by this launcher, never the default app.
        guard let instance=sessions[browser],!instance.isTerminated else {sweep();return}
        if !instance.terminate() {error=true}
    }

    private func sweep() {
        for browser in Array(sessions.keys) where sessions[browser]?.isTerminated == true {
            sessions.removeValue(forKey:browser)
            if let folder=profiles.removeValue(forKey:browser) {try? FileManager.default.removeItem(at:folder)}
        }
        if sessions.isEmpty {poll?.invalidate();poll=nil}
    }
}
