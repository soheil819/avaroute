<img src="assets/avatun-logo.png" alt="AvaRoute logo, Android VPN with per-app split tunneling and SOCKS5 proxy" width="104">

# AvaRoute 3.0.2 — Android VPN, DNS tunnels, Split Tunneling & Proxy

**English** · [فارسی](README.fa.md) · [Türkçe](README.tr.md) · [لری خرم‌آبادی](README.lrc.md) · [کوردیی موکریانی](README.ckb.md) · [Русский](README.ru.md) · [简体中文](README.zh-Hans.md) · [Download APK](https://github.com/soheil819/avaroute/releases/latest) · [Official website](https://soheil819.github.io/avaroute/)

> Stability hotfix 3.0.2: idle status polling no longer starts inactive VPN engines. VLESS reconnect and traffic verified on Daria; the affected Xiaomi model has not yet been retested. [3.0.2](RELEASE-3.0.2.md) · [APK](https://github.com/soheil819/avaroute/releases/tag/v3.0.2).

AvaRoute (formerly Avaclient) is a free, open-source Android VPN and proxy client with multiple independent engines, DNS tunnels, per-app split tunneling, a built-in SOCKS5 and HTTP proxy, and optional mobile management for [AvaMeshSystem](https://github.com/soheil819/avameshsystem). Use your own VPN or proxy configuration, or sign in to a compatible AvaMeshSystem panel you operate. No VPN accounts, subscriptions, or relay servers are included.

## macOS preview

The separate [macOS client](https://github.com/soheil819/avaroute/blob/macos-v0.14.1/macos/README.md) supports Apple Silicon and Intel Macs running macOS 13 or later. [Download the macOS 0.14.1 preview](https://github.com/soheil819/avaroute/releases/tag/macos-v0.14.1). The Mac client uses local proxy engines rather than a full-device VPN; Android releases remain separate.

## Important: update from Android 1.6.22 or older

**Android releases up to 1.6.22 use the retired signing key.** Back up or write down your subscription URLs, profiles, credentials and settings **before uninstalling** the old AvaRoute/Avaclient Android app. Uninstall the old app, download the matching APK below, install the current 3.0.1 APK and import your subscriptions again. A direct update across the signing-key change is not possible. Later releases using the new signing identity can update normally. The macOS application is unaffected.

## What’s new in 3.0.1

- Expanded standalone and Rebecca/rb-panel subscription support: AnyTLS, TUIC, ShadowTLS, Mieru, TrustTunnel, ShadowQUIC, Sudoku, NaiveProxy, WSTunnel, Stunnel/Stealth, SoftEther (SSTP compatibility), SSH SOCKS+UDPGW and MASQUE.
- Independent DNS tunnel engines: DNSTT, VayDNS, SlipStream, MasterDNS/StormDNS, CottenDNS/CottenMax and Soar. WhiteDNS v1 profile import and persistent user resolver settings.
- Long-press configuration editing, including full Xray JSON. Subscription edits reset on refresh except persistent DNS tunnel resolver/transport overrides.
- Optional GPS spoofing (Android mock location), experimental exit time-zone sync, optional Kill Switch, authenticated LAN/hotspot proxy sharing and improved per-app routing.
- UI refinements, reduced flicker, better profile/editor layout and RTL, and improved mixed-core Test all workflow.

[Full 3.0.1 release details, protocol limits and validation](RELEASE-3.0.1.md) · [Download](https://github.com/soheil819/avaroute/releases/tag/v3.0.1)

## Earlier release history: 2.1.1

- Optional exit GPS (requires Android mock-location setup) and experimental VPN exit time-zone sync; the system clock is not changed. Automatic time-zone sync requires Wi-Fi, Wireless debugging and a verified local connection port. It cannot automatically change the time zone over cellular-only connections.
- Optional Android Kill Switch (off by default); configured through Android's Always-on VPN and Block connections without VPN controls. Some devices cannot report the lockdown status to the app.
- Local SOCKS5 and HTTP CONNECT settings moved to App traffic. Full non-Xray engines now support a VPN-bound local proxy on Android 11+; Just DNS is excluded. Individual remote gateways have not all been device-tested.
- [Setup and limitations](TIMEZONE-KILL-PROXY-PREVIEW.md). Existing 1.6.23 installations can update normally.

## Earlier release history: 1.6.23

- Independent official Hysteria 2 client engine with TLS validation, certificate pinning and Salamander.
- Separate Xray and native WireGuard profiles from compatible Rebecca subscriptions.
- Additional AnyTLS, TUIC and ShadowTLS profiles via an independent native engine; Telegram MTProto is a Telegram-only proxy, not a full VPN.
- Improved Rebecca subscription selection, encrypted VLESS profiles, SSTP and AnyConnect import. PPTP is not supported. New protocol engines remain in preview; gateway/device compatibility varies.

## Earlier release history: 1.6.22

AvaRoute 1.6.22 includes the following updates. L2TP/IPsec remains experimental.

- **Android compatibility:** fixes startup on pre-Android 11, restores Xray ARM support and removes obsolete ARM64-only restrictions for bundled engines. Native IKEv2 requires Android 11+.
- **Reset usage comparison:** clears automatic matched history and establishes a new live baseline without deleting on-device traffic records, manual reports or your subscription.

- [Debug and traffic monitoring](DEBUG-TRAFFIC.md): live and 60-day local history, matched phone/server charts and percentage differences, custom date ranges and [manual server usage](MANUAL-TRAFFIC.md). Server comparison requires matching observations; it is not a billing audit.
- [Subscription HWID](HWID.md): a stable pseudonymous installation ID scoped to the subscription server; no IMEI, serial or Android ID.
- OpenVPN file and subscription import fixes; technical links and endpoints use Latin digits without rewriting the underlying values.
- [Experimental L2TP/IPsec](L2TP-IPSEC-NOTES.md): direct IKEv1/PSK engine without root, compatible MMD and Rebecca import, and local payload accounting. At the time of 1.6.22, synthetic tests and Rebecca import passed but the tested gateway timed out. Since then a separate live IKE/ESP/L2TP/PPP gateway probe passed; 3.0.1 remains experimental, not universal gateway verification.

## Complete protocol and transport matrix (Android 3.0.1)

| Engine | Supported protocols and profiles |
| --- | --- |
| **Xray / V2Ray-compatible profiles** | VLESS (including compatible encrypted VLESS), VMess, Trojan, Shadowsocks (SS), SOCKS/SOCKS5, Hysteria2 (Hy2), MASQUE and Xray WireGuard. Compatible profiles can use TLS or REALITY and transports such as XHTTP/SplitHTTP, TCP/RAW, WebSocket, gRPC, HTTP Upgrade, HTTP/2 and mKCP. The supported combinations depend on the protocol and profile; TLS verification remains enabled. Rebecca/rb-panel MASQUE uses verified HTTP/2; other imports retain their own ALPN. |
| **WireGuard and AmneziaWG** | Independent native engines plus separate WireGuard through Xray. Use the profile that matches the server. |
| **Hysteria 2 (native)** | Independent official client core; supported pinned TLS and Salamander profiles. |
| **AvaSing** | AnyTLS, TUIC, ShadowTLS (Shadowsocks carrier), Mieru, TrustTunnel (H2/H3), ShadowQUIC, Sudoku. TUIC and ShadowQUIC remain network-dependent. |
| **NaiveProxy** | Cronet HTTPS/TCP; DNS through tunneled TCP. Android QUIC mode is not enabled. |
| **WSTunnel / Stunnel / Stealth** | Complete TLS-verified TCP SOCKS bridges; WSTunnel uses its native adapter and Stunnel the Xray path. Non-DNS UDP and arbitrary inner tunnels are not supported. |
| **DNS tunnel engines** | Independent DNSTT, VayDNS, SlipStream, MasterDNS/StormDNS, CottenDNS/CottenMax and Soar. WhiteDNS v1 Base64URL JSON import for CottenDNS, MasterDNS and Soar; compatible literal resolvers, secure DoH/DoT for DNSTT/VayDNS, and CottenDNS auto/UDP/TCP resolver selection. TCP-carried DNS and per-engine traffic limits apply; CottenMax does not relay arbitrary UDP. |
| **OpenVPN** | Compatible self-contained TUN `.ovpn` profiles (TCP/UDP). TAP is not supported. |
| **AnyConnect via OpenConnect** | Compatible Cisco AnyConnect gateways using CSTP over HTTPS. This client does not use Cisco's SDK; browser SSO and client-certificate login are not supported. |
| **IKEv2/IPsec** | Android's native IKEv2 support on Android 11+ with EAP-MSCHAPv2, standard certificate validation and required platform feature. System IKEv2 does not support custom per-app filters. L2TP/IPsec is a separate experimental rootless IKEv1/PSK engine on Android 8+; complete credentials and standard ports are required, not bare L2TP. |
| **SSTP** | SSTP over TLS with certificate validation; compatible SoftEther profiles via SSTP with hub and credentials, **not** the native SoftEther protocol. |
| **SSH VPN** | OpenSSH IP TUN requires an authorized server-side tunnel and verified host fingerprint; separate SSH SOCKS+UDPGW for complete Rebecca/MMD and standalone profiles. |

**Just DNS** and SmartDNS are DNS-only, not full VPN traffic relays. MTProto is Telegram-only; PPTP is unsupported. Incomplete/unsupported entries may be listed without being selectable. A supported protocol does not guarantee a particular gateway, ABI, or network will work. See [3.0.1 validation](RELEASE-3.0.1.md#validation-and-downloads): representative live tests passed, TUIC and ShadowQUIC were not reliably verified on the tested cellular path, and DNSTT, VayDNS and SlipStream have lab rather than live Rebecca gateway validation.

## Key features

- **GPS spoof / exit location:** optional Android mock-location setup and permissions let AvaRoute supply location matching the VPN exit. It is off unless enabled. Some Android apps and devices do not accept mock locations; there is no guarantee of undetectability.
- **Time spoof (experimental exit time zone):** aligns only the time-zone ID with the VPN exit, not the clock or date. Set up Wireless debugging on Wi-Fi, explicitly pair and verify the actual connection port; disconnect/disable restores the saved zone if access remains available. Cellular-only automatic operation is not supported. See [setup and limitations](TIMEZONE-KILL-PROXY-PREVIEW.md).
- **Kill Switch:** optional Android Always-on VPN and Block connections without VPN, off by default. Configure and confirm in system settings; deliberately disconnecting may leave networking blocked. Some devices cannot report lockdown status.

- **Per-app split tunneling:** Route all apps, only selected apps, or all apps except the ones you select, with compatible engines. For Xray, also set direct, proxy or blocked routes by domain or IP. System IKEv2 cannot provide custom app filters and rejects that combination; AvaRoute must be included in app traffic for its VPN-bound proxy.
- **Built-in local proxy:** Use configurable SOCKS5 and HTTP/HTTP CONNECT ports at `127.0.0.1` for apps that accept a proxy. Optional authenticated LAN/hotspot access can share the TCP proxy with manually configured nearby devices; it is off by default. Private network only, temporary credentials, Android 11+ actual VPN-bound egress for LAN and non-Xray proxy; no transparent tethering, UDP forwarding or direct fallback. Some devices cannot expose the hotspot interface. Xray’s configured routing rules still apply. See [LAN proxy setup](LAN-PROXY.md).
- **Profile and subscription import:** Paste a share link, load an HTTPS subscription, import compatible Xray outbound JSON, or scan a QR code. Save profiles locally, long-press to edit (including full Xray JSON DNS, routes, outbounds and loopback inbounds; protected VPN/statistics/logging stay app-managed), and export QR when appropriate. Ordinary subscription edits reset on refresh; user DNS resolver/transport overrides persist. Compatible subscriptions from Rebecca/rb-panel (raw/Base64/JSON and companion /info), MMD, PasarGuard-style JSON/plain/Base64 feeds and other panels that export supported formats (including Remnawave and 3x-ui). Panel compatibility varies; no arbitrary Clash or sing-box config import. Do not share real QR codes publicly.
- **Connection tools:** Measure HTTP latency for a profile or compatible subscription list (mixed-core Test all, not ICMP; unsupported rows remain labeled); live traffic, 60-day private on-device history and matched phone/server comparison with custom ranges, percentage differences, CSV, manual server reports and independent comparison reset. The subscription card refreshes known quota/expiry; stale/unknown data is labeled. [Diagnostics and traffic](DEBUG-TRAFFIC.md) · [Manual reporting](MANUAL-TRAFFIC.md). Server comparison is not billing proof. Toggle supported saved connections through Android Quick Settings.
- **AvaMeshSystem management:** Open the **Manager** to view servers, resources, mesh topology and link health. Depending on your role and panel version, manage server tunnels, HAProxy TCP port forwards, proxy lines and admin accounts from Android. A compatible panel and authorized login are required; the VPN client itself does not require the panel.
- **HWID and privacy:** local per-install secret and per-provider pseudonymous HWID; standard Remnawave, PasarGuard and 3x-ui-compatible headers; no IMEI, serial number or Android ID. No attempt to bypass provider device restrictions. [HWID details](HWID.md).
- **Interface:** light/dark appearance and existing themes, responsive cards, refined charts, locale and RTL support, improved editor and status stability. Persian, English, Turkish, Khorramabadi Luri, Mokriyani Kurdish, Russian and Simplified Chinese.

## Install on Android

1. Download a matching APK (ARM/armeabi-v7a, ARM64/arm64-v8a, x86, x86_64) or Universal from [GitHub Releases](https://github.com/soheil819/avaroute/releases/latest), version 3.0.2 (45); check SHA256SUMS.txt. Existing 1.6.23/2.1.1 release installations can update normally. Android 7.0 (API 24) or newer is required; individual engines can have additional requirements. See the [Android compatibility matrix](docs/ANDROID-COMPATIBILITY.md).
2. Open AvaRoute and import a profile or HTTPS subscription from a provider you trust. Choose a supported connection and accept Android's VPN prompt.
3. For per-app routing or the loopback proxy, open settings in the app. For panel administration, open **Manager** and sign in to your AvaMeshSystem instance.

## Documentation

[Release 3.0.1](RELEASE-3.0.1.md) · [DNS engines](native/avadns/README.md) · [Additional protocols](ADDITIONAL-PROTOCOLS.md) · [Rebecca protocol audit and history](REBECCA-EXTENDED-PROTOCOLS.md) · [Android compatibility](docs/ANDROID-COMPATIBILITY.md) · [Time-zone/GPS/Kill Switch](TIMEZONE-KILL-PROXY-PREVIEW.md) · [LAN proxy](LAN-PROXY.md) · [WireGuard](WIREGUARD-CLIENT.md) · [AnyConnect](ANYCONNECT-PREVIEW.md) · [Experimental L2TP/IPsec](L2TP-IPSEC-NOTES.md) · [Traffic & diagnostics](DEBUG-TRAFFIC.md) · [HWID](HWID.md). Older development notes describe their historical test scope.

## Frequently asked questions

**Can I use a VPN for only one Android app?** Yes. On a compatible engine, choose per-app split tunneling and include just that app.

**Can I use AvaRoute without an AvaMeshSystem panel?** Yes. Bring a compatible VPN configuration or proxy subscription. The panel is only needed for server and mesh management.

**Do older APKs still say Avaclient?** Yes. Existing releases keep their original names. When moving to 3.0.1 from an Android version through 1.6.22, first securely back up profiles and settings. The old Android application identity cannot update in place.

## Build from source

Requirements: Node.js 24 and npm, JDK 17, Android SDK platform 36, Build
Tools 36.0.0, NDK 27.1.12297006 and CMake 3.22.1. Supported app ABIs are
armeabi-v7a, arm64-v8a, x86 and x86_64. The app requires Android API 24+.
The Gradle wrapper is pinned in the checkout.

1. Install JS dependencies with `npm ci`.
2. Run `python3 scripts/fetch-android-dependencies.py` to materialize the pinned
   Maven artifacts. The repository excludes downloaded/generated dependency binaries.
3. Follow [native builds](docs/NATIVE-BUILDS.md) to build the networking
   libraries, or materialize a verified dependency bundle built from those sources.
4. From `android/`, run `./gradlew -PreactNativeArchitectures=arm64-v8a :app:assembleDebug`
   for a device-local test. Use `./gradlew -PavaSplitAbis=true :app:assembleRelease`
   for per-ABI standalone packages and a universal APK. See
   `app/build/outputs/apk/release/output-metadata.json` for the outputs.

Release builds are unsigned unless the build operator supplies
`AVACLIENT_RELEASE_KEYSTORE`, `AVACLIENT_RELEASE_STORE_PASSWORD`,
`AVACLIENT_RELEASE_KEY_ALIAS` and `AVACLIENT_RELEASE_KEY_PASSWORD`. Never check
these values or key files in. The Android installer requires a matching app
signing identity to update an installed package in place. Switching from an old
test key to a new release key is a separate migration; don't uninstall until
the user's profiles have been safely accounted for.

## License and security

The [MIT license](LICENSE) covers original AvaRoute files only. Vendored source,
engines, fonts and data retain their terms. See [Third-party notices](THIRD_PARTY_NOTICES.md).
Do not file real configurations, tokens, private URLs or credentials in public
issues. See the [security policy](SECURITY.md) for reporting instructions.

## GitHub updates

For APKs distributed directly through GitHub, opt in with
`-PavaDirectUpdates=true`. The app shows a newer stable release and can verify
and download a matching APK before opening the Android installer. Keep this
flag off for Play builds. See [the publishing contract](ANDROID-UPDATES.md)
for exact release asset names, versions, and signing checks.
