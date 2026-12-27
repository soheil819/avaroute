# AvaRoute for macOS — 0.13.5 preview

A separate native SwiftUI client for macOS 13+, with a universal arm64/x86_64 build. Download the preview from the [macOS release](https://github.com/soheil819/avaroute/releases/tag/macos-v0.13.5). The Android app, build, and APK releases are unaffected.

- Imports VLESS, VMess, Trojan, Shadowsocks, SOCKS, Hysteria2, MASQUE and compatible Xray transports, plus WireGuard/AmneziaWG, OpenVPN, AnyConnect, SSTP, IKEv2 and MMD SSH.
- Supports subscription imports for compatible Rebecca, MMD, PasarGuard and WG Panel feeds, profile storage in Keychain, profile latency, seven languages, three themes and local 60-day traffic reporting.
- Local SOCKS5 and HTTP/HTTPS CONNECT listeners default to 127.0.0.1:10808/10809. System Proxy applies only to applications that respect macOS proxy settings; Selected Apps is not Android-style per-app VPN. This is not a full-device VPN.
- The system DNS override is opt-in. Ordinary profiles keep the Mac's existing DNS by default. Xray IPv4-only mode has its own routed DoH. Optional system DNS uses the authenticated loopback DoH relay and restores previous settings on a graceful disconnect; it is not a blanket DNS-leak guarantee.
- L2TP/IPsec source is included for development, but its experimental runtime is **not included or enabled** in this public preview. Real-gateway compatibility, physical Intel testing, and production notarization are not certified. No credentials, real subscriptions or provider accounts are included.
- The public preview has its own bundle identifier and profile vault; it does not overwrite the private local stage. Only one instance can own the system proxy at a time.

## Build

The native engine code and dependency pins are under `native/`; the scripts in `scripts/` describe the corresponding engine builds. The release packaging script requires a verified engine bundle containing the named universal executables and matching third-party notices. Build the helpers from their sources and use the exact Xray upstream release described in the notices. The local-only L2TP scripts are not part of this public package.

```bash
./scripts/build-public-preview.sh /path/to/verified-engine.app /path/to/new-output
```

Xcode Command Line Tools with Swift, macOS SDK, and the engine build toolchains are required. The resulting package contains source/license notices for independent native executables. The release's additional corresponding-source archive contains native dependency source, including the patched GPL OpenConnect helper. The desktop app source is MIT except separately licensed upstream components.
