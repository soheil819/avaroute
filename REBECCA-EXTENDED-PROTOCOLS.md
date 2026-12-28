# Rebecca extended protocols — Android development audit
Baseline: AvaRoute 2.1.1. No production release or server changes made by this branch.
The supplied test subscription was inspected without copying real credentials,
endpoints or tokens into this repository. Ordinary encoded body contains 18
links; /info separately exposes 10 native/auxiliary records. GRE array is empty.
The current public/private RB panel/node main commits predate the new server
engines, so exact implementation details for unpublished carriers are not
available from GitHub yet.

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
