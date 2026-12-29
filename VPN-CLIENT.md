# avaTUN client mode: historical integration and verification

> **Current release (3.0.1):** This document records successive development previews and their historical test scopes. For the complete current protocol matrix, storage behavior, subscriptions, app routing, proxy and release validation, see [README.md](README.md) and [RELEASE-3.0.1.md](RELEASE-3.0.1.md). Earlier “not integrated” rows are not current status.
A cold start opens the VPN home directly without connecting automatically. The Manager button opens the existing panel and authentication flow. Returning to VPN via the manager header does not disconnect an active session.

| Protocol | Implementation status | Next step |
|---|---|---|
| WireGuard | Android native bridge using upstream Android tunnel AAR 1.0.20260102 | Test actual peer handshake, DNS/UDP and routes on device |
| IKEv2 | Android VpnManager/feature gate, EAP-MSCHAPv2, system trust, no validation bypass | Run on a trusted-certificate IKEv2 test server; PSK and certificate client auth not implemented |
| Xray | Not integrated | Pin compatible libXray and route TUN packets through isolated native engine, verify DNS and all supported Xray profile types |
| Cisco AnyConnect | Not integrated | Evaluate OpenConnect AnyConnect interoperability (not Cisco SDK); TLS/MFA/cert and site variants need test endpoints |
| OpenVPN | Not integrated | Pin a licensed core and add strict profile/cert validation |
| L2TP/IPsec | Not integrated | Modern platform cannot fall back to legacy IKEv1; requires user-space IPsec/PPP stack and dedicated endpoint testing |
| SSTP | Not integrated | Evaluate Android SSTP/PPP upstream with standard certificate and authentication policy |
| AmneziaWG | Not integrated | Match server protocol generation and isolate its native backend from other Go runtimes |
| SSH VPN | Not integrated | Specify a real SSH TUN remote gateway; TCP-only SOCKS forwarding is not IP VPN |

No VPN config, user passwords or VPN keys are written by the app. WireGuard inputs are transit memory only. Android's system IKEv2 API temporarily provisions the app-owned OS profile; cancel, failure and explicit disconnect attempt to remove it. OS state may outlive process termination; the OS profile can be managed from Android VPN settings. This does not claim support for strict memory-only system provisioning or production release on an app store.

Upstream references:
- https://www.wireguard.com/embedding/
- https://central.sonatype.com/artifact/com.wireguard.android/tunnel/1.0.20260102
- https://developer.android.com/reference/android/net/VpnManager
- https://github.com/XTLS/libXray
- https://gitlab.com/openconnect/openconnect
- https://github.com/OpenVPN/openvpn3
- https://github.com/kittoku/Open-SSTP-Client
- https://github.com/amnezia-vpn/amneziawg-android
- https://man.openbsd.org/ssh.1

## Verified on Mac Android API 35
- APK built locally with JDK 17; signed test APK installed. The original build’s startup and admin panel were exercised.
- WireGuard used a disposable key pair and loopback UDP server: Android showed a current handshake and received HTTP 200 inside its test-only route. Disconnect removed the fixture route.
- No production gateway was contacted for VPN testing. IKEv2 live authentication not verified.

## Local Xray preview

Use a single VLESS share link with REALITY and XHTTP or TCP on ARM64. The app
parses the link with libXray, constructs its own TUN-only client config and starts
Xray in the private `:xray` process. WireGuard's Go runtime stays in the main
process. Upload/download split XHTTP and other Xray transports are not supported
in this preview; IKEv2 and WireGuard remain separate engines. No credentials,
VPN share links or imported Xray profiles are persisted by this implementation.
The UI shows the local VPN interface state, not a verified remote handshake.
Source revisions and build recipe: `android/app/libs/notices/SOURCES.md`.

Android 15 ARM64 emulator: local VLESS + REALITY + XHTTP fixture produced HTTP
200 through the installed app VPN (not merely a connectivity ping). Disconnect
removed the Android TUN. Servers outside the local fixture, real device
interoperability, TCP REALITY traffic, IPv6 traffic, network switching and
AnyConnect have not been verified by this fixture.

## Subscription and direct mode switch

The Android Xray form opens on the **Subscription link** tab; **Single
configuration** remains available. The list preserves the order and names of
V2Ray/Xray share links (plain UTF-8 or Base64), and the profiles in a PasarGuard-style
Xray JSON array. Unsupported entries stay visible without an enabled connect
action. Selecting a supported row does not connect automatically. The Xray
JSON importer extracts its independent VLESS outbound; it does not run
subscription-defined listeners, environment values or routing.
Scope: VLESS + REALITY over XHTTP/TCP; split upload/download, proxy chains and
additional protocol families are not enabled by subscription import.

Import makes a one-time HTTPS request with system trust, no cookie jar/cache,
same-origin HTTPS redirects only, and limits response size and entry count.
Subscription URLs and loaded rows live in memory only. They are cleared when
switching into admin mode; they are not synced, saved or refreshed in the
background. The direct switch appears at the top of both modes; a VPN must
be disconnected before switching to server management.

Subscription preview verification: the Android 15 ARM64 emulator imported a
Base64 list with two selectable entries and one unsupported entry. Selecting
the second entry passed traffic via VLESS + REALITY/XHTTP (HTTP 200). Importing
and selecting a separate Xray JSON entry also passed traffic. Both direct mode
switches were tested. The HTTPS loopback fixture used an emulator-only trust
variant; the delivered APK uses Android's standard certificate checks and
contains no fixture certificate or subscription credentials.

## Saved profiles and list probes

Xray share links and subscription URLs can be named, opened, edited or deleted
from the saved-items menu. A successful subscription import saves its URL
automatically; a single link or individual subscription row can be saved on
request. The Android Keystore encrypts the local library with AES-GCM; its
atomic file is in Android's no-backup directory. The store does not retain
server-management credentials or cache the whole downloaded subscription, and
has no cloud synchronization. Exact duplicate sources retain their saved name.

The full-list action probes every compatible row, not just the visible page.
Native batches are limited to five, report completed/unreachable entries, and can
be cancelled between batches. The default is proxy GET with KeepAlive against
`https://www.gstatic.com/generate_204` (7 s, adjustable 5–15 s). KeepAlive and
Double report the better successful result of two requests; one request or HEAD
can also be selected. These are HTTP measurements, not ICMP.

## Local QR and saved AnyConnect editing

- In Xray, **اسکن QR** reads the camera; **QR از تصویر** reads a selected
  image via the Android picker. The scanner only fills in the subscription
  URL or single-profile field; it does not fetch, save or connect on its own.
- **خروجی QR** opens a preview. The share action exports a PNG through the
  Android Sharesheet, with temporary local cache storage. It never uploads the
  configuration itself. A QR code carries the link/configuration in plaintext
  and should be shared only with an authorized recipient.
- Subscription URLs are HTTPS only. Profile QR supports the existing share
  schemes or a sole, independent Xray outbound; a config too large for one
  QR symbol is rejected without truncation. Internally saved outbound JSON
  exports as an ordinary single-outbound JSON object.
- **ویرایش اتصال AnyConnect** edits the one remembered profile without
  connecting. If the server address (including port/group path) or username
  changes, enter a password explicitly; the stored password is never
  migrated to a different destination or account implicitly.

## Android Quick Settings tile

Short-press toggles the last available VPN in the background without opening an
activity. Long-press opens AvaRoute. Android's normal one-time VPN authorization
must already have been granted. Just DNS, saved OpenVPN/AnyConnect, an authorized
linked WireGuard file, and the last saved Xray selection with matching options
can reconnect in the background. A missing or changed profile never falls back
to a different route; the tile asks the user to open the app instead. After an
upgrade, Xray needs one successful manual connection to record its exact options.
Verified on Android API 35: real Quick Settings click connected and disconnected
Just DNS without foregrounding AvaRoute; a long-press opened it without changing VPN state.

### Rebecca subscription links

An HTTPS Rebecca subscription combines its standard configuration list with
the documented companion `/info` route. OpenVPN files are retrieved only
from the same subscription path and HTTPS origin. WireGuard entries already
present in the standard feed aren't duplicated. Supported native profiles are
validated using the existing clients. Unsupported protocols such as legacy
L2TP/IPsec remain visible in the library but cannot be selected as active
profiles. Certificate checks stay enabled; a Hysteria 2 export that requests
insecure verification is not made connectable by itself. When Rebecca
publishes an equivalent Xray JSON outbound with an explicit certificate pin,
AvaRoute can use that authenticated exporter output without enabling trust-all.

### Hysteria 2 configuration compatibility

AvaRoute uses the Hysteria 2 implementation in its bundled Xray engine.
Use a standard `hysteria2://` or `hy2://` link, a plain or Base64 subscription
containing these links, or an independent Hysteria 2 outbound in Xray JSON.
The same validation is applied regardless of which panel generated the link.
Compatible Salamander and port-hopping settings stay with the imported profile
rather than being dropped. This does not import arbitrary Clash YAML or
sing-box configuration, Hysteria 1, Gecko, or Realm mode. If an export includes
`insecure=1` or Hysteria's separate leaf-pin option, obtain a compatible standard
TLS profile rather than assuming a different pin or disabling verification.

### Rebecca MASQUE

AvaRoute can use Rebecca’s `masque://` CONNECT-IP profiles and independent
MASQUE/Xray JSON outbounds. Only TLS over HTTP/3 or HTTP/2 is supported in
this importer. A Rebecca export with a legacy insecure flag is accepted
only with a valid SHA-256 certificate pin; the app passes the explicit pin
to Xray and leaves trust-all off. Profiles without a pin use ordinary TLS
verification. WARP keys and custom request headers are not imported.
