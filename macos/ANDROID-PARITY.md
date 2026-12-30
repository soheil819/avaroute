# AvaRoute macOS 0.14.0 — local Android 3.0.2 parity preview

**Local test build, not a public release.** Android reference `d5e9dcb` (3.0.2 plus isolated latency queue). The existing desktop app, Android branch and signing materials remain untouched. New bundle and Keychain service: `ir.hostava.avaroute.mac.parity`. The shared system-proxy ownership journal intentionally remains shared to prevent competing instances from modifying the same network settings.

## Implemented

- Independent authenticated loopback bridges using the same pinned native engines as Android: AnyTLS, TUIC, ShadowTLS, Mieru, TrustTunnel, ShadowQUIC, Sudoku, WSTunnel, and NaiveProxy HTTPS/H2. Naive QUIC is intentionally not accepted (Android parity; synthetic H3 also failed on this Mac).
- Native Hysteria2 for supported pinned URIs (or explicitly selected `hy2-native://`); existing Xray Hysteria2 and hop-port path retained. No insecure-without-pin fallback.
- Independent DNSTT, VayDNS (including explicit TLS/HTTPS resolvers), SlipStream (requires X.509 pin), MasterDNS/StormDNS, CottenDNS/CottenMax and Soar. Readable/encoded provider profiles, WhiteDNS v1, per-profile resolver editing and preservation across subscription refresh. Missing explicit resolver uses eligible existing network resolvers, never an invented public default.
- Strict Stunnel/Stealth-compatible TCP SOCKS bridge, and local Xray JSON support for native encrypted VLESS and Xray WireGuard. A trusted same-origin Rebecca native-profile export may disambiguate the legacy Stunnel link. Standalone requires `inner=socks5`.
- Prior Swift client support (Xray, WireGuard/AWG, SSH with verified server key, OpenVPN TCP/UDP profiles, SSTP/compatible SoftEther, AnyConnect, IKEv2, experimental L2TP/IPsec), subscriptions/HWID, seven languages, three themes, local 60-day traffic/debug/CSV/manual comparison retained.
- Edit profile name and link. Explicit advanced Xray editor supports validated outbound/DNS/routing JSON; app manages local listeners, stats, logging and environment. Ordinary subscription JSON is still constrained to the safe projection and cannot activate an advanced config. Subscription refresh restores provider configuration; DNS override persists where the original provider ID/domain identifies a unique profile.
- Local SOCKS5/HTTP plus opt-in authenticated LAN sharing on a selected private interface, fresh random session password, no wildcard listener, no UDP forwarding claim. LAN counters included. Ordinary Xray rules remain in effect.
- Isolated single/bulk HTTPS test, native helper lifecycle, separate startup/request timeout, bounded cancellation and retry of failed rows only after the first pass. Missing credentials/pin or unavailable engines are explicitly unsupported rather than silently tested on direct Internet.
- Explicit exit location/time-zone lookup through the live app proxy, showing exit-local time without mutating system clock/location.

## Native platform boundaries

- This remains a **local/application proxy**, not a full-device NetworkExtension VPN. Selected-app mode provides isolated browser instances and manual per-app proxy settings, not an arbitrary per-app packet filter. A real system-wide VPN, exclude/include app mode, true OS Kill Switch and fail-closed device traffic require a separately signed/provisioned macOS NetworkExtension or privileged network architecture, a security review and physical testing. This build never labels proxy behavior as a full VPN.
- Android Mock Location, ADB time-zone sync and Quick Settings/APK installer APIs do not run on macOS. Exit location/time is display-only. Public auto-update installer and notarization are not implemented here; no GitHub release was published. System DNS opt-in remains unchanged by default.
- TCP proxy egress is not Android TUN UDP. SmartDNS is DNS-only; MTProto is Telegram-only; PPTP is not an Android-supported app VPN. Missing trusted gateway credentials or incompatible formats must fail explicitly.
- No physical Intel or live provider-account connectivity certification; Universal slices are built and checked, and Apple Silicon local runtime fixtures execute. Do not interpret fixtures as proof that all remote gateways are healthy.

## Verification

- Universal arm64/x86_64 for application and all 17 bundled helpers (including native Cronet HTTPS, SlipStream client and Hysteria).
- Local parser and Keychain-memory tests: nine AvaSing profiles, Hysteria leaf-pin positive/unsafe negative, seven DNS profiles, mixed feed, resolver retention, advanced Xray core construction, encrypted VLESS negative, Stunnel and LAN scope.
- Native loopback TCP/UDP payload fixtures: core AvaSing protocols, WSTunnel official server, Naive H2 and Basic Auth; Naive H3 did not pass and is not advertised. Official Hysteria, DNSTT/VayDNS UDP/DoH/DoT, CottenDNS/CottenMax, MasterDNS/StormDNS, Soar, official SlipStream passed. Existing MasterDNS protected API test continues to reject missing protection path; the separate desktop entry is Darwin-only.
- Localization coverage: 426 static UI translation calls. Swift type check, Universal build, strict local ad-hoc signature, app launch, original stage signature, and before/after macOS proxy and DNS settings verified.
- Private local preview uses no user secrets and no public distribution. Complete corresponding-source/license bundle and signing/notarization review must precede public packaging.

Build using `macos/scripts/build-parity-local.sh <verified-existing-stage.app> <desktop-engine-slices-dir> <fresh-output-dir>`. The existing stage includes L2TP experimental helper/runtime; source pins are in each native directory. Native payload builds and tests are independent of Android APK signing.

### 0.14.1 subscription parity follow-up

Compared actual saved Android 3.0.2 subscriptions against the live Mac library. Rebecca: 31 entries, exactly 27 selectable and four non-connection entries (loopback Hysteria2, PPTP, MTProto, SmartDNS). Pasarguard: 48 connection profiles; one quota/time banner excluded from the count. Fixed the provider's empty TCP path parameter for native encrypted VLESS, SoftEther's explicit SSTP hub mapping, password SSH import with independently verified host-key requirement, separate Xray and native WireGuard entries/engines, and non-selectable metadata. Both real subscriptions imported through the app, verified 79 entries / 75 selectable; phone selection restored without connecting. Counts do not certify gateway connectivity.

### Public macOS 0.14.1 preview packaging

The public preview supersedes the earlier macOS 0.13.5 preview, preserving the tested isolated preview bundle identity. The associated release branch is based on the published Android 3.0.2 source; the unreleased Android latency change was not included. The public app is the same tested Swift client build, with updated Intel **and arm64** L2TP JVM runtime packaging using matching verified Temurin 17.0.21.1+2 and a separately rebuilt native L2TP helper. Both native arm64 and Rosetta x86_64 loopback IKE/ESP/L2TP/PPP chained fixtures passed. The new release includes corresponding source and complete dependency notices as described in [THIRD-PARTY-0.14.1.md](THIRD-PARTY-0.14.1.md). It remains a public preview, not notarized or a system-wide VPN.
