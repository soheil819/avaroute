# Rebecca extended protocols — historical Android development audit

> **Current release 3.0.1:** this document records earlier subscription samples and lab validation, not the current release capability matrix. Published builds now include NaiveProxy HTTPS/Cronet, independent DNS tunnel engines and compatible WSTunnel, Stunnel/Stealth and SoftEther/SSTP entries. See the [complete current matrix](README.md) and [release validation](RELEASE-3.0.1.md).
Baseline: AvaRoute 2.1.1. No production release or server changes made by this branch.
The supplied test subscription was inspected without copying real credentials,
endpoints or tokens into this repository. Ordinary encoded body contains 18
links; /info separately exposes 10 native/auxiliary records. GRE array is empty.
The initial audit predated the new server engines. The follow-up below uses
both released custom.5 tags; the original sample was obtained before that
release and does not establish live custom.5 gateway compatibility.

| Protocol | Existing or candidate client | Evidence / limitation |
|---|---|---|
| SS, VLESS, MASQUE | Xray | Existing documented runtime; profiles present |
| AnyTLS, TUIC, ShadowTLS | AvaSing | Existing runtime |
| Hysteria 2 (two links) | Native Hysteria/Xray as appropriate | Existing runtime; pinned export must match |
| WireGuard Xray and native, AmneziaWG | Xray/native | Existing separate engines; standalone WG import now shares the native validator |
| SSH | MMD SSH native | New standard URI parser; both single import and Rebecca; host key confirmation remains mandatory. Actual subscription link parsed; no live auth sent |
| OpenVPN, AnyConnect, IKEv2, L2TP/IPsec, SSTP | Existing native engines | /info profiles present, individual native gateway compatibility varies |
| MTProto | Telegram-only, not system VPN | Validated deep link from /info or standalone; explicit user tap to open Telegram |
| SmartDNS | Just DNS | DNS-only custom hostname/port, no account IP slot changes; endpoint format and redirect tests pass, sample UDP query did not answer |
| Mieru | Official Mieru v3.41.0 in separate AvaSing worker | Compact and official simple URI adapters; synthetic authenticated TCP/UDP underlay + UDP payload tests pass; supplied link lacks a password and is rejected |
| NaïveProxy | Official sing-box Chromium-based outbound | Tagged development integration: host H2 roundtrip passed, H3 failed. Android tagged build blocked by Cronet relocation requiring a newer NDK; disabled in current APK. Supplied URI lacks password. |
| WSS | WebSocket carrier (not a complete proxy by itself) | Need server's WebSocket subprotocol/path/framing and inner proxy contract; URI gives no authentication/framing |
| Stunnel TLS | TLS carrier (not a standalone VPN) | Need inner stream protocol and authentication contract; do not assume SOCKS or SSH |
| SoftEther | Separate SoftEther protocol | Hub path present; username/password or other authentication missing |
| TrustTunnel / TT | AvaSing adapter, sing-trusttunnel v0.3.3 | Synthetic authenticated H2/H3 TCP and UDP data roundtrips passed; supplied URI lacks credentials |
| ShadowQUIC | AvaSing adapter, Mihomo v1.19.36 JLS transport | Authenticated synthetic TCP and UDP payload tests passed; supplied URI lacks credentials; exact RB variant unverified |
| Sudoku | AvaSing adapter, Mihomo v1.19.36 v1 KIP | Synthetic TCP and UDP tests passed with unmasked and legacy HTTP mask; compact and compatible official short links require key; supplied link lacks key; not Xray finalmask Sudoku |
| PPTP | Unsupported / insecure legacy | Metadata only, Android system VPN support removed; no raw PPP credentials are used by app |
| GRE | No sample | /info list is empty; not a standard user-space VPN share link |

## RawlineMobile reference
Reviewed upstream `ttrroyy/RawlineMobile` dev (commit 7e54d47, GPL-3.0).
Its additional client families are MRTT, qWDTT, CSQTT, WDTT Plus, FreeTurn,
olcRTC, OpenFlux; DNSTT, VayDNS, SlipStream, MasterDNS/StormDNS, CottenDNS,
Soar; WireGuard carriers wg-obfuscator, Phobos and wgobfs; and S3 Bypass.
It also advertises standard proxies plus SSR, Naive, Mieru, Snell, Juicity
and TrustTunnel. These are separate client implementations, not aliases
for the eight new Rebecca share schemes. Review each pinned upstream
transport and corresponding license before integration; the app's complete
GPL client code is not being silently copied into AvaRoute.

## Validation rule
Only claim a protocol is supported after strict profile parsing, appropriate
engine selection, protected socket/no direct fallback, synthetic data flow
and (where supplied) actual gateway testing. A subscription listing or
unreachable/incomplete URI alone is not proof of working VPN connectivity.

## Local lab checkpoint
ARM64 debug lab package com.avatun.mobile.lab, version 2.1.1-protocol-lab (43).
All four non-Cronet AvaSing Android ABI libraries built; Android lab APK assembled and signature verified. Combined host protocol roundtrips and Kotlin/TypeScript import/rejection fixtures passed. No phone installation or live RB gateway validation performed.

## custom.5 server-contract follow-up

Reviewed exact tags `rb-node v1.10.2-custom.5` (8a03101) and
`rb-panel v1.14.0-custom.5` (e1dc4a5). No private server source or real
credentials are copied into this repository.

* Mieru's exported `mtu` now reaches the client transport config, with the
  node's 1200–1500 range. The Go integration test uses MTU 1280 on both TCP
  and UDP. The optional `traffic-pattern` is not accepted as an arbitrary
  protobuf field: the node builds this value as a string, while upstream
  Mieru v3.41.0 expects a structured TrafficPattern.
* TrustTunnel's `h3=1` is mapped to native QUIC; conflicts with the existing
  `quic` option are rejected. ShadowQUIC's `zero_rtt` capability is accepted
  without sending replayable application data before authenticated handshake.
* The panel's share constructors can format complete links, but its
  `runtimeProxySettings` credential derivation does not include Naive,
  Mieru, TrustTunnel, ShadowQUIC or SoftEther. `resolveInbound` also omits
  extra tunnel settings such as the Sudoku master key. The node independently
  chooses usernames/credentials and caches a generated Sudoku key when none
  is supplied. Therefore a missing password/key is not recoverable by a
  legitimate subscription client; the panel/node must export the same
  authorized per-profile credentials and settings. Do not synthesize them
  or borrow credentials from unrelated profiles.
* WSS is the actual erebe/wstunnel wrapper; stunnel is an OpenVPN TCP TLS
  wrapper by default. Both need an explicit compatible inner configuration
  with authentication, not merely a carrier URL. SoftEther is a native VPN
  server with optional SSTP/OpenVPN/L2TP compatibility; flags alone do not
  supply a complete authenticated inner profile. Keep these profiles visible
  but unconnectable until the actual supported contract is available.
* Naive still requires a successful Cronet-compatible Android build; the
  normal lab build does not advertise it as connectable.

Validation here: Kotlin parser fixtures + host Go transport test suite;
actual custom.5 gateway handshakes remain to be verified with a complete
subscription and the appropriate client engines.

Fresh same-account `/info` validation after custom.5 was published still
returns 18 share links and 10 auxiliary profile records with the same missing
credential fields above. Negotiating Xray JSON returned only five records;
AvaRoute now uses the larger canonical, validated same-origin `user.links`
feed in that case, preserving ordinary raw feeds and complete JSON responses.
This does not confer connectivity on incomplete profiles.

## Rebecca stunnel / WSTunnel compatibility follow-up

The later authorized Rebecca export identifies server-local Xray SOCKS5
bridges as `target=127.0.0.1:<port>`. The target is not a client endpoint.
The actual Stunnel carrier verified its TLS certificate and accepted SOCKS5
TCP connections; pinned Xray raw/TLS SOCKS returned HTTP 204. The client now
accepts the proven TCP-only bridge contract for canonical HTTPS Rebecca `/info`
links; standalone `stunnel+tls` must declare `inner=socks5`. In both cases
SNI is required, the certificate is verified, and the server-side target is
never retained as an outbound. User-configured DNS resolvers use TCP through
the same tunnel (A/AAAA; non-IP DNS types are not forwarded). Non-DNS UDP is
blocked before routing rules; no UDP, QUIC or general UDP VPN claim is made.

WSTunnel remains visible but unavailable: its erebe WebSocket tunnel protocol
requires a compatible client engine and explicit inner protocol contract; raw
Xray WebSocket transport is not equivalent. The prefix and server-local
target alone cannot substitute for that engine. Generic Stunnel/Stealth
profiles may instead wrap OpenVPN or other streams: they require an explicit
inner profile and must not be interpreted as arbitrary SOCKS endpoints.

## Updated live subscription review (2026-12-28)

The current same-origin account feed still has 18 share links and 10 auxiliary records;
Xray JSON exports only five. No user credentials or subscription tokens are recorded here.
Tests used isolated local proxies on a Mac with its existing VPN active, without
changing the operating-system VPN or the remote services. Live failure can reflect
that network path; successful HTTP 204 or verified DNS/ICMP proves real data flow.

* AnyTLS, Mieru, TrustTunnel and Sudoku: real HTTPS and UDP DNS returned valid
  answers through AvaSing. Sudoku now maps the exported `mask=1` to legacy HTTP
  masking; the supplied key is present and valid. TUIC explicitly preserves valid
  congestion control, h3, native UDP mode, heartbeat and zero-RTT settings.
* ShadowTLS's `proxy` Shadowsocks -> `carrier` ShadowTLS chain and TUIC passed
  synthetic TCP/UDP as applicable; both time out/return EOF with independent
  official sing-box as well. ShadowQUIC JLS authenticated repeatedly on the live
  gateway; stream payload and UDP DNS then stalled in AvaSing and the independent
  official client. Node relay/egress logs are needed for attribution.
* NaiveProxy's HTTP Basic username must not contain a colon. The official
  Cronet client/inbound loopback test succeeds with colon-free names and fails
  with the node's colon-bearing format. Android Cronet remains disabled pending
  a compatible NDK/toolchain build; no pretend support.
* SSTP-compatible SoftEther imports `username@hub` and requires verified TLS;
  the real endpoint currently presents an untrusted/self-signed certificate.
  Standard SSH subscription links use the SOCKS+UDPGW engine, not manual IP TUN;
  host-key confirmation is mandatory. The complete inline OpenVPN UDP import
  succeeds, but live data flow remains unverified. L2TP/IPsec passed a live
  encrypted IKEv1/ESP/L2TP/PPP ICMP roundtrip through an in-memory TUN.
* Stunnel TCP + strict TLS + server-side SOCKS5 works with the pinned Xray
  core, including DNS via tunneled TCP. Non-DNS UDP is deliberately blocked.
  Generic WSTunnel remains visible but disabled without its compatible engine.
* Independent pinned Xray: Shadowsocks, VLESS and first Hysteria returned HTTP
  204. The native Hysteria engine also returned HTTP 204. The second Hysteria
  export was accidentally included according to the owner; it is excluded
  from the compatibility issue list, with no Hysteria change requested.
  MASQUE's identical projected client and official Xray configurations fail
  CONNECT-IP on this path. The endpoint and TLS/relay logs need checking.
* HWID preserves the standard Android Build.MODEL header unchanged (including
  a hyphenated model code), with per-install/provider pseudonymous identity.

## Android device follow-up (2026-12-28 23:36 local)

* TrustTunnel H3 created an Android VPN, but application exit probes failed.
  The bridge logs confirmed successful resolution, core start, and protected
  UDP sockets. An isolated ARM64 CLI using the same actual bridge and strict
  TLS on the phone's cellular underlay (no active VPN) returned H3 timeout/EOF;
  the H2 variant on the same endpoint returned HTTPS 204 twice (1.027s, 451ms).
  The parser already supports explicit H2 (`h3=0`, optional `alpn=h2`); do not
  silently rewrite a subscription requesting H3.
* Native SSTP reached TLS/HTTP acceptance, SSTP REQUEST, LCP, CHAP, IPCP,
  TUN_SETUP and CONNECTED on the phone. The remote requested disconnect after
  about 1.65 seconds. The same production SSTP controller on macOS reproduced
  normal peer CALL_DISCONNECT (status 0) even after a successful DNS reply.
  Investigate the node's post-IPCP `vpn_admit`/session callback and accel-ppp
  management logs, including hard interface termination. No TLS bypass.
* MASQUE on phone showed Connected but no application exit response. Direct
  Android strict HTTPS to 14954 failed certificate verification (curl 60).
  Official Xray confirms exported SNI ir.jixibixi.ir does not match the
  certificate valid for new.jixibixi.ir. The diagnostic corrected SNI still
  failed CONNECT-IP/data plane; backend must fix identity and relay/egress.
* Fixed a separately verified Android service connection leak in probe
  teardown; native service sessions are closed before replying, native sockets
  are protected and bound to the chosen underlying network. Added redacted
  diagnostics to AvaSing and SSTP. Lab build installed; no production release.

## Follow-up after backend SNI correction (2026-12-28 23:59 local)

* Backend SSTP instrumentation matched the exact phone disconnect at
  20:25:43 UTC: `peer_set=1 ifname_set=0 ipremote_set=0 calling_sid_set=1
  rc=32`, followed by `TERMINATE_HARD reason=vpn_admit_rc_32`.
  The node callback endpoint returned HTTPS HEAD 405 in 0.36s with valid TLS,
  so general DNS/TCP/TLS reachability is healthy. The actual POST response
  status or timeout still needs redacted logging; this is not an MPPE issue.
* Compared checksum-verified official Xray 26.10.31 and 26.11.9 on Mac and
  the phone's cellular underlay. Both fail with the current `h3,h2` export.
  On the phone, 26.11.9 with ALPN only h2 returned repeat HTTP 204 (1.20s,
  0.78s); VLESS positive control also returned 204. A standalone MASQUE H2
  profile with verified corrected SNI was connected in the actual Android
  app and reported Germany / 242ms. No downgrade or certificate bypass.
  Export H2 explicitly for networks where H3 fails, preserving H3 options.
* Exact server Xray JSON now safely accepts and strips `show=false`, without
  enabling diagnostics or weakening TLS. Regression tests and Lab build pass.

## SSTP panel callback correction verified (2026-12-29 00:07 local)

The backend maintainer identified the `rc=32` cause: panel session-event
validation rejected `sstp` with HTTP 400 unsupported protocol. After the
reported backend deployment, the actual Android app negotiated SSTP and
reported Germany; it remained connected for at least 54 seconds without
peer disconnect. Read-only node inspection confirmed an active SSTP session
for the authorized test account. The same-origin subscription now exports
TrustTunnel `h3=0&alpn=h2`; the phone subscription picker reported 244ms.
MASQUE still exports `h3,h2`; its explicit H2 single-profile test succeeded.
The client does not silently rewrite H3 profiles. No production release.

## WSTunnel native compatibility follow-up

The previous unsupported WSTunnel row is superseded by a native AvaSing
adapter tested against official erebe/wstunnel v11.1.0 (the Rebecca node's
version). It uses the official `/<prefix>/events` upgrade, `v1` subprotocol
and route JWT; the remote target is always an explicitly supplied server-side
127.0.0.1 SOCKS5 bridge port, never a local endpoint. The upstream TLS mode
defaults to unmasked WebSocket frames, which the adapter implements using
pinned gobwas/ws v1.4.0. Generic WSS and plaintext WS are not accepted.
Standalone Rebecca-style WSS links and subscription imports use the same
strict parser; the carrier hostname certificate is verified. No UDP ASSOCIATE
is attempted, DNS uses remote TCP and all other UDP is blocked before direct
routing rules. Local official server testing passed large bidirectional TCP
data, target/prefix/certificate rejection and UDP no-fallback tests; live
authorized Rebecca native client returned HTTP 204 on two independent
HTTPS destinations. Android on-device verification remains a separate step.

### WSTunnel Android verification (2026-12-29 00:31 local)

The deployed node version is 11.1.0, confirmed read-only. The Android Lab
ARM64 APK was built and installed; all four ABI native libraries were rebuilt
with the matching WSTunnel capability version. The refreshed real Rebecca
subscription now shows 23 selectable profiles (up from 22). WSTunnel selected
from the subscription established the protected TLS connection and the app
reported Germany / 208ms. The same real link imported individually also
connected, transferred data, and returned 147ms on the second latency probe.
Other UDP is deliberately blocked, DNS is sent through TCP, no direct fallback.
The phone test VPN was stopped afterward. No production release.

## NaiveProxy Cronet and renewed SoftEther checks (2026-12-29 00:49 local)

The current Rebecca Naive export uses a colon-free HTTP Basic username. The
pinned official Cronet H2 engine verified real HTTPS 204/200 and DNS-over-TCP
responses from two resolvers. The Android Cronet-enabled AvaSing library was
cross-compiled for all four ABIs using a separately integrity-verified newer
LLD with the pinned Android API 24 NDK sysroot. ARM64 Lab was installed and the
actual phone gave Germany / 147ms for the individual profile and Germany /
135ms for the refreshed Rebecca subscription, with protected TCP sockets and
real data. The subscription now has 24 selectable profiles. Other UDP is
blocked; DNS travels in tunneled TCP. Non-ARM64 native libraries were compiled
but not executed on physical devices. Builds with tagged native libraries must
use `-PavaNaive=true`; a mismatch now fails at configuration rather than
silently disabling AvaSing. Complete Cronet/Chromium distribution notices
before a public release. The previous non-Cronet build remains reproducible.

SoftEther's replaced RSA Let's Encrypt certificate verifies with TLS on the
phone and independent host. However, the standard SSTP_DUPLEX_POST HTTP request
is still unanswered before CHAP/auth, reproducing a TLS_HTTP timeout in both
production client code and independent probes. The backend must verify the
actual server-global SstpEnable state and protocol handling. TrustTunnel's
current subscription exports H2 and the phone picker reported 218ms.
No backend changes or public release were made by the client work.

## Rebecca/rb-panel-only MASQUE H2 policy (2026-12-29 00:56 local)

At the owner's request, successful Rebecca/rb-panel subscription detection
now normalizes imported MASQUE outbounds to ALPN `["h2"]`, including raw
shares, the canonical `/info` fallback and full JSON exports. Standalone
MASQUE and other panels retain their supplied ALPN. TLS validation, SNI,
credentials and certificate pins remain unchanged. Actual fresh live import
verified `MASQUE client ALPN: ["h2"]`; updated SNI passed strict phone TLS.
Official Xray 26.11.9 on the phone with the same H2 config returned HTTP 204
on both test destinations on retry (0.66s and 0.57s; one earlier Google
probe timed out). Updated Lab installed; the app's post-refresh connection
UI was not tested because the handset was asleep. No production release.
