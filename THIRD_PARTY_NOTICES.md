# Third-party notices and corresponding source map

The root license covers original files only; retaining these notices does not
relicense vendored files, data or libraries.

| Component | Origin and terms | Local changes / notices |
| --- | --- | --- |
| Optional Naive / Cronet | [sing-box](https://github.com/SagerNet/sing-box), [cronet-go](https://github.com/SagerNet/cronet-go) and Chromium third-party notices | Candidate source is build-tagged; exact Cronet module pins in native/avasing/go.mod and go.sum. Cronet-enabled lab builds are explicit. Before distributing a Cronet-enabled build, include its full corresponding license/notice inventory. |
| Mihomo ShadowQUIC and Sudoku v1.19.36 | [Upstream](https://github.com/MetaCubeX/mihomo/tree/v1.19.36/transport), GPL-3.0; JLS TLS/QUIC dependencies have their respective licenses | Native protocol candidate through AvaSing, pinned module versions and corresponding sources required for redistribution. |
| sing-trusttunnel v0.3.3 | [Upstream](https://github.com/xchacha20-poly1305/sing-trusttunnel/tree/v0.3.3), GPL-3.0-or-later | Independent TrustTunnel adapter in AvaSing; matching sources and license accompany redistribution. |
| erebe/wstunnel v11.1.0 and gobwas/ws v1.4.0 | [WSTunnel protocol reference](https://github.com/erebe/wstunnel/tree/v11.1.0), BSD-3-Clause; [gobwas/ws](https://github.com/gobwas/ws/tree/v1.4.0), MIT | Independently implemented TLS-only WSTunnel TCP client; official upstream binary used as test server, not shipped. Uses existing pinned gobwas/ws module. |
| Mieru v3.41.0 | [Mieru upstream](https://github.com/enfein/mieru/tree/v3.41.0), GPL-3.0-or-later | Official client API integrated into the separate AvaSing worker; matching source and notices must accompany redistribution. |
| LibADB Android 3.1.1 | [Upstream](https://github.com/MuntashirAkon/libadb-android/tree/3.1.1), Apache-2.0 option, copyright 2021 Muntashir Al-Islam | Unmodified Android library for locally paired, opt-in time zone control. |
| SPAKE2 Android 2.2.1 | [Upstream source and build files](https://github.com/MuntashirAkon/spake2-java/tree/2.2.1), LGPL-3.0, copyright 2021 Muntashir Al-Islam | Transitive dependency of LibADB Android. Replace its dependency in Gradle and rebuild the APK to relink. |
| Conscrypt Android 2.5.3 | [Upstream](https://github.com/google/conscrypt/tree/2.5.3), Apache-2.0 | Unmodified Maven artifact for local pairing. |
| Bouncy Castle 1.81 | [Upstream license](https://www.bouncycastle.org/about/license/) | Transitive dependency of LibADB Android. |
| Google Play services Location 21.3.0 | [Google APIs terms](https://developers.google.com/terms) | GPS sync and Location Accuracy status. |
| libXray and Xray-core | [libXray MIT](https://github.com/XTLS/libXray/tree/69def19be2028c4f7f2b638dc46c359808bae525); [Xray-core MPL 2.0](https://github.com/XTLS/Xray-core/tree/676eaf66f8f0) | Pins, patches and wrapped SSH source in `android/app/libs/notices/`. Patched x/crypto retains its BSD license. |
| OpenConnect 9.21 | [OpenConnect LGPL 2.1 library](https://gitlab.com/openconnect/openconnect/-/tree/8b702bf2dbaf11302ed98629214b1df5d50a12aa) | Source archive checksum and patch in `android/app/libs/notices/openconnect/`. Android packages the JNI library separately; see native-build instructions for rebuilding/replacing it. Full APK redistribution requires matching source and applicable relinking compliance. |
| OpenVPN 3 Core | [Pinned upstream source](https://github.com/OpenVPN/openvpn3/tree/285291ace90774c8fc9ba971b632a84666deee14), used under the MPL 2.0 option | App JNI bridge under `android/app/src/main/openvpn-native/`; notices include upstream Core, OpenSSL, Asio and fmt under `android/app/src/main/assets/openvpn-notices/`. |
| AvaSing / sing-box | [sing-box v1.14.11](https://github.com/SagerNet/sing-box/tree/v1.14.11), GPL-3.0-or-later | Independent native worker and bridge in native/avasing/; Go module dependency pins and checksums, license, source bundle and rebuild instructions provided. |
| DNSTT / VayDNS | [VayDNS v0.2.8](https://github.com/net2share/vaydns/tree/a0ff70110d5e96686ab8f4c8e1c44cd09be07a75), CC0-1.0; dependencies retain their respective licenses | Independent protected DNS/KCP/Noise/smux client and original DNSTT-compatible framing in `native/avadns/dnstun`; exact module pins and upstream notices. |
| MasterDNS / StormDNS | [MasterDnsVPN](https://github.com/masterking32/MasterDnsVPN/tree/7198b45b86c7def2e226e41bcca3eca8ca2ea502), MIT | Pinned bundled source and separate authenticated protected bridge in `native/avadns/masterdns`; exact upstream notice. |
| Soar | [Lantern Soar](https://github.com/getlantern/soar/tree/8e947a7733796954418fbc0027d6f81ea8ec71fb), Apache-2.0; [RawlineMobile reference](https://github.com/ttrroyy/RawlineMobile/tree/7e54d4796d8af9e43ec81e214c0afaecabd6e7d9), GPL-3.0 | Protected independent client, module pins and notices in `native/avadns/soar`. |
| CottenDNS | [CottenDNS upstream](https://github.com/TaJirax/cottenDNS/tree/ac8e86ed83a5006ab320468daaebe759d9574da6), MIT, included upstream third-party notices for QUIC, QPACK and Soar | Independent protected authenticated client and vendored corresponding source in `native/avadns/cottendns`. |
| SlipStream | [SlipStream Rust](https://github.com/Mygod/slipstream-rust/tree/7de506b222c83ae97a19a618e33fe26899af1bd5), Apache-2.0; pinned picoquic, picotls and OpenSSL | Independent Rust executable and private Unix-stream/protected FD bridge, verified certificate pin, corresponding source pins, patches and notices in `native/avadns/slipstream`. |
| Hysteria 2 | [Official Hysteria v2.14.1](https://github.com/apernet/hysteria/tree/app/v2.14.1), MIT | Source and modified SOCKS5 relay in native/avahysteria/; exact Go pins and upstream notices. |
| WireGuard Android Tunnel | [WireGuard Android source](https://git.zx2c4.com/wireguard-android/); Maven coordinate `com.wireguard.android:tunnel:1.0.20260102` | Upstream POM identifies Apache-2.0. Audit the native artifacts and embedded notices as well before APK release. |
| AmneziaWG | [Pinned Android sources](https://github.com/amnezia-vpn/amneziawg-android/tree/ff15093bf3856fea0947923474870b86efb682f0); Go engine pinned in `native/amneziawg/go.mod` | Android bridge, upstream terms and local changes in `native/amneziawg/` and `android/app/src/main/assets/amneziawg-notices/`. |
| Flo354 L2TP/IPsec Kotlin core | [MIT, pinned revision](https://github.com/Flo354/L2TP-IPSec-VPN-for-Android/tree/33370f7bf2a1ba5119c8107a08961d9949b0d0c2) | Original MIT notice and pin in `android/app/src/main/assets/l2tp-notices/`; protocol core only, modified for app-owned protected transport and payload accounting. Experimental until independent live tests pass. |
| Open-SSTP-Client | [Upstream](https://github.com/kittoku/Open-SSTP-Client) | Vendored modified Kotlin subset in `android/app/src/main/java/kittoku/`; pinned source and original license in `android/app/src/main/assets/sstp-notices/`. |
| ZXing and JourneyApps | [ZXing](https://github.com/zxing/zxing), [JourneyApps](https://github.com/journeyapps/zxing-android-embedded) | Pinned Maven artifacts; notices in `android/app/src/main/assets/qr-notices/`. |
| DB-IP and Natural Earth | [DB-IP Country Lite, CC BY 4.0](https://db-ip.com/db/download/ip-to-country-lite), [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) | Attribution, dates and transformations in `android/app/src/main/assets/geoip/NOTICE.txt`. |
| Noto Sans Arabic | SIL Open Font License 1.1 | License in `assets/NotoSansArabic-OFL.txt` and Android font notices. |

Dependencies resolved via npm, Maven, Go and the SDK also retain their upstream
licenses; see the dependency lockfiles and package notices. Before public
binary distribution, produce a per-release inventory of the exact bundled
components and publish corresponding source, changes and build/relink steps
as applicable. No third-party product logos are included in this candidate.

The Android 1.6.23 combined distribution incorporating AvaSing is conveyed under GPL-3.0-or-later where required; original MIT-covered files retain MIT terms, and other components retain their applicable licenses. The full GPL text and upstream notices are also packaged in the Android assets. The release tag and source bundle include the corresponding source of new native engines and their exact module dependencies, plus source pins and build/relink instructions for other components.

## Android 3.0.1 / 3.0.2 / 3.0.3 release materials

The release includes the matching Go module proxy archive, the SPAKE2 source
archive, and dependency notices. The optional Cronet engine is enabled in the
release APKs. The separate Cronet/Chromium notice ZIP contains license and
README.chromium files from the exact pinned NaiveProxy tree, Chromium
154.0.8037.49, including a conservative superset of components. The exact
[cronet-go wrapper](https://github.com/SagerNet/cronet-go/tree/ccefd17767e7b91299e0d54a6b1bb0468cf9173f),
[Android archives](https://github.com/SagerNet/cronet-go/tree/2767273ce7abe85a7a09a81f89eaabfdd356028d),
and [NaiveProxy/Chromium source](https://github.com/SagerNet/naiveproxy/tree/467414d80e1158e1a98dbd8b5b315ea860ec30f8)
are pinned. The Go source archive includes the replacement net2share KCP
module; MasterDNS and Soar local replacements are part of the release tag.
The SlipStream executable source and rebuild instructions are linked from
[native/avadns/slipstream](native/avadns/slipstream/README.md).

The 3.0.3 tag contains the updated Xray latency probe patch and regression test in `android/app/libs/notices/`. The underlying module versions and corresponding Go module archive remain unchanged.
