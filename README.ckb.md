<img src="assets/avatun-logo.png" alt="AvaRoute" width="104">

# ئاڤاڕوت 3.0.3 — VPNی ئەندرۆید، تونێلی DNS و پرۆکسی

[English](README.md) · [فارسی](README.fa.md) · [Türkçe](README.tr.md) · [لری خرم‌آبادی](README.lrc.md) · **کوردیی موکریانی** · [Русский](README.ru.md) · [简体中文](README.zh-Hans.md) · [داگرتنی APK](https://github.com/soheil819/avaroute/releases/latest) · [ماڵپەڕی فەرمی](https://soheil819.github.io/avaroute/ckb/)

> 3.0.3: جووڵەی دەستپێک و قەبارەی جێگیری گۆ، چاککردنی بازدانی کارتی ئابوونە، باشترکردنی Test All و نوێکردنەوەی ناو بەرنامە بە یەک دوگمە. [3.0.3](RELEASE-3.0.3.md) · [APK](https://github.com/soheil819/avaroute/releases/tag/v3.0.3).

ئاڤاڕوت (AvaRoute، ناوی پێشووی Avaclient) کلایەنتێکی بەخۆڕایی و سەرچاوەکراوەی VPN و پرۆکسییە بۆ ئەندرۆید، بە چەند موتۆڕی سەربەخۆ. کۆنفگی خۆت یان لینکی بەشداریت بەکاربهێنە؛ بەرنامە ئەکاونت، سابسکریپشن یان سێرڤەری VPN نادات. بەڕێوەبردنی پەنێڵی [AvaMeshSystem](https://github.com/soheil819/avameshsystem) ئارەزوومەندانەیە.

## 3.0.1: هەموو پرۆتۆکۆڵەکان و شێوازەکانی گواستنەوە

| موتۆڕ | کۆنفگە گونجاوەکان و سنوورەکان |
| --- | --- |
| **Xray / V2Ray** | VLESS (لەوانە VLESSی کۆدکراوی گونجاو)، VMess، Trojan، Shadowsocks (SS)، SOCKS/SOCKS5، Hysteria2 (Hy2)، MASQUE و Xray WireGuard. بە پێی کۆنفگ: TCP/RAW، WebSocket، gRPC، XHTTP/SplitHTTP، HTTP Upgrade، HTTP/2، mKCP، TLS و REALITY. MASQUEی Rebecca/rb-panel بە HTTP/2 پشتڕاستکراوە کار دەکات؛ هاوردەی تر ALPNی خۆی دەپارێزێت. |
| **WireGuard، AmneziaWG، Hysteria2** | موتۆڕی ناوخۆیی سەربەخۆ؛ کۆنفگی Xray WireGuardیش جیاوازە. Hysteria2ی ناوخۆیی پشتڕاستکردنەوەی TLS و پینی بڕوانامە و Salamander هەیە. |
| **AvaSing** | AnyTLS، TUIC، ShadowTLS (لەگەڵ هەڵگری Shadowsocks)، Mieru، TrustTunnel (H2/H3)، ShadowQUIC و Sudoku. |
| **NaiveProxy** | Cronet HTTPS/TCP؛ DNS بە TCP لەناو تونێل دەڕوات. QUIC لە ئەندرۆید چالاک نییە. |
| **WSTunnel / Stunnel / Stealth** | پردی TCP SOCKSی گونجاو بە پشتڕاستکردنەوەی TLS؛ تونێلی ناوخۆی دڵخواز یان UDPی جگە لە DNS پشتگیری ناکرێت. |
| **تونێلەکانی DNS** | DNSTT، VayDNS، SlipStream، MasterDNS/StormDNS، CottenDNS/CottenMax و Soar سەربەخۆن. WhiteDNS v1 Base64URL JSON بۆ CottenDNS، MasterDNS و Soar؛ IPی چارەسەرکەر، DoH/DoT بۆ DNSTT/VayDNS، auto/UDP/TCP بۆ CottenDNS. CottenMax هەموو جۆرە UDPێک ناگوازێتەوە. |
| **OpenVPN** | فایلێکی تەواوی TUN `.ovpn`، TCP/UDP؛ TAP پشتگیری ناکرێت. |
| **AnyConnect** | OpenConnect بۆ Cisco AnyConnectی گونجاو، CSTP لەسەر HTTPS؛ SSOی وێبگەڕ یان بڕوانامەی کلایەنت پشتگیری ناکرێت. |
| **IKEv2/IPsec و L2TP/IPsec** | IKEv2ی سیستەمی ئەندرۆید ۱۱+، EAP-MSCHAPv2 و پشتڕاستکردنەوەی بڕوانامە. L2TP/IPsec موتۆڕێکی جیاوازی تاقیکاری IKEv1/PSKە بێ root بۆ ئەندرۆید ۸+؛ L2TPی بێ IPsec نییە. |
| **SSTP / SoftEther** | SSTP لەسەر TLSی پشتڕاستکراوە؛ SoftEther تەنیا شێوازی گونجاوی SSTP بە ناوی Hub و زانیاری چوونەژوورەوە، نە پرۆتۆکۆڵی ناوخۆیی SoftEther. |
| **SSH** | OpenSSH IP TUN بە مۆڵەتی تونێلی سێرڤەر و پشتڕاستکردنەوەی پەنجەمۆری کلیلی میواندار؛ SSH SOCKS+UDPGWی جیاواز بۆ کۆنفگی تەواوی تاک یان Rebecca/MMD. |

**Just DNS و SmartDNS** تەنیا DNSن؛ **MTProto** تەنیا بۆ تێلەگرامە؛ **PPTP پشتگیری ناکرێت**. کۆنفگی ناتەواو یان ناگونجاو لە لیستدا دەردەکەوێت، بەڵام نابێتە هۆی پەیوەستبوون. TUIC و ShadowQUIC لە ڕێڕەوی تۆڕی مۆبایلی تاقیکراوەدا بەدڵنیایی کار نەکردن؛ DNSTT، VayDNS و SlipStream تاقیکردنەوەی تاقیگەیان هەیە، نە هاوتای تاقیکردنەوە لە سێرڤەری ڕاستەقینەی Rebecca. پشتگیریی پرۆتۆکۆڵ بەڵێنی کارکردنی هەموو سێرڤەر، تۆڕ و ABIێک نییە.

## تایبەتمەندییەکان

- **GPS Spoof:** شوێنی دەستکردی هاوتا لەگەڵ دەرچووی VPN، ئارەزوومەندانە و بە بنەڕەت ناچالاک. لە Developer optionsی ئەندرۆید، AvaRoute وەک Mock location هەڵبژێرە و مۆڵەت بدە. هەندێک بەرنامە شوێنی دەستکرد وەرناگرن؛ شاراوەبوونی دڵنیایی نییە.
- **Time Spoof (هاوکاتکردنی ناوچەی کاتی تاقیکاری):** تەنیا ناوچەی کات دەگۆڕێت، نە کاتژمێر و بەرواری سیستەم. Wi-Fi، Wireless debugging، جووتکردنی ڕوون و پۆرتی ناوخۆیی پشتڕاستکراو پێویستە. تەنیا بە داتای مۆبایل خۆکار کار ناکات. کاتێک VPN دەبڕێتەوە یان هەڵبژاردنەکە ناچالاک دەکەیت، ئەگەر دەستڕاگەیشتن هەبێت ناوچەی پێشوو دەگەڕێتەوە. [ڕێبەر و سنوورەکان](TIMEZONE-KILL-PROXY-PREVIEW.md).
- **ڕێڕەوی بەرنامەکان:** هەموو، تەنیا هەڵبژێردراوەکان، یان هەموو جگە لە هەڵبژێردراوەکان لە موتۆڕی گونجاو. Xray یاسای ڕاستەوخۆ، پرۆکسی یان بلۆککردن بۆ دۆمەین/IP هەیە. IKEv2ی سیستەم فلتەری دڵخوازی بەرنامە نییە.
- **پرۆکسی ناوخۆ و LAN/هۆتسپۆت:** پۆرتی دیاریکراوی SOCKS5 و HTTP CONNECT لە `127.0.0.1`، بەشکردنی تۆڕی تایبەتی بە ناوی بەکارهێنەر و تێپەڕەوشەی کاتی؛ بە بنەڕەت ناچالاکە. لە ئامێری دووەم پرۆکسی بەدەست ڕێکبخە. LAN و پرۆکسیی موتۆڕی نە-Xray پێویستی بە Android 11+ و ڕێڕەوی VPNی پشتڕاستکراو هەیە؛ AvaRoute لە فلتەری بەرنامەکاندا بێت. هۆتسپۆتی تەواو بە شێوازی نەبینراو ناگوازێتەوە، UDP relay و گەڕانەوە بۆ ڕێڕەوی ڕاستەوخۆ نییە. هەندێک ئامێر هۆتسپۆت دەستنیشان ناکەن. [ڕێبەری LAN](LAN-PROXY.md).
- **Kill Switch:** Android Always-on VPN / Block connections without VPN، ئارەزوومەندانە و بنەڕەت ناچالاک. لە ڕێکخستنەکانی سیستەم پشتڕاستی بکە؛ VPN کە بڕایەوە ڕەنگە ئینتەرنێت بلۆک بمێنێت؛ هەندێک ئامێر دۆخی بلۆک ڕاناگەیەنێت.
- **هاوردە و بەشداری:** لینکی تاک، بەشداریی HTTPS، Xray JSONی گونجاو، سکان/هەناردەکردنی QR. Rebecca/rb-panel (دەق/Base64/JSON و /info)، MMD، فۆرماتی PasarGuard، و هەناردەی گونجاوی Remnawave، 3x-ui و پەنێڵەکانی تر. بە فۆرمات و سێرڤەرەکەوە بەستراوەتەوە؛ Clash یان sing-boxی دڵخواز جێبەجێ ناکرێت.
- **دەستکاریکردن:** پەنجە لەسەر کۆنفگی تاک یان ناو بەشداری ڕابگرە؛ ناو، ناونیشان، پۆرت و Xray JSONی تەواو (DNS، ڕێڕەو، outbounds، loopback inbounds) دەستکاری بکە. VPN، ئامار و لۆگ لەژێر پاراستنی بەرنامەن. دەستکاریی ئاسایی بەشداری لە نوێکردنەوەدا دەگەڕێتەوە بۆ سەرەتا؛ هەڵبژاردەی چارەسەرکەر و گواستنەوەی DNS دەمێنێتەوە.
- **Test all، ترافیک و هەڵەدۆزی:** تاقیکردنەوەی دواخستنی HTTP بۆ موتۆڕە گونجاوەکان (نە ICMP)، Quick Settings، ترافیکی زیندوو، مێژووی تایبەتی ۶۰ ڕۆژ لە ئامێر، هێڵکاری هاوتای تەلەفۆن و سێرڤەر، ڕێژەی جیاوازی، ماوەی دڵخواز، CSV، ڕاپۆرتی دەستی و سڕینەوەی بەراوردی سەربەخۆ. کارتی بەشداری بڕ و کاتی ماوەی زانراو نوێ دەکاتەوە؛ زانیاری کۆن/نادیار دیارە. [هەڵەدۆزی](DEBUG-TRAFFIC.md) · [ڕاپۆرتی دەستی](MANUAL-TRAFFIC.md). بەڵگەی حیسابی دارایی نییە.
- **HWID و تایبەتمەندی:** ناسنامەی خوازراوی جێگیر بۆ هەر دامەزراندن و دابینکەر، سەردێڕە ستانداردەکانی Remnawave، PasarGuard و 3x-ui، بێ IMEI، ژمارەی زنجیرەیی و Android ID. سنووری ژمارەی ئامێر تێناپەڕێنێت. [ڕێبەری HWID](HWID.md).
- **ڕووکاری بەرنامە:** ڕووناک/تاریک و تەم، کارت و هێڵکاری و دەستکاریکەر، کەمتر لەرزین و پشتگیری RTL. ئینگلیزی، فارسی، تورکی، لوری خۆڕەمابادی، کوردیی موکریانی، ڕووسی و چینی سادەکراو.
- **بەڕێوەبەری AvaMeshSystem:** بە ئەکاونتی مۆڵەتپێدراوی پەنێڵ، سێرڤەر، سەرچاوە، Mesh، تونێل، گواستنەوەی TCPی HAProxy، پرۆکسی و ئەکاونتەکانی بەڕێوەبەر. VPNی ئاسایی پێویستی بە پەنێڵ نییە.

## دامەزراندن و نوێکردنەوە

Android 7+ (API 24)، هەندێک موتۆڕ پێداویستی زیاتر هەیە. [3.0.3 (46)](https://github.com/soheil819/avaroute/releases/tag/v3.0.3) بۆ ARM/armeabi-v7a، ARM64/arm64-v8a، x86، x86_64 یان Universal دابگرە؛ SHA256SUMS.txt بپشکنە. کۆنفگ یان بەشداریی متمانەپێکراو هاوردە بکە و مۆڵەتی VPNی ئەندرۆید پشتڕاست بکە. 1.6.23/2.1.1 ڕاستەوخۆ نوێ دەکرێنەوە. بۆ 1.6.22 و کۆنتر سەرەتا لینک، کۆنفگ، زانیاری چوونەژوورەوە و ڕێکخستنەکان بە ئاسایشی پاشەکەوت بکە، ئینجا بەرنامەی کۆن بسڕەوە و نوێیەکە دابمەزرێنە.

[macOS 0.13.5 Preview](https://github.com/soheil819/avaroute/releases/tag/macos-v0.13.5) جیاوازە؛ بۆ macOS 13+ و Intel/Apple Silicon، پرۆکسیی ناوخۆ بەکاردێنێت نە VPN بۆ هەموو ئامێر. [ڕێبەری Mac](macos/README.md).

## بەڵگەنامەی تەکنیکی

[وەشان و ڕادەی تاقیکردنەوە](RELEASE-3.0.1.md) · [گونجانی ئەندرۆید](docs/ANDROID-COMPATIBILITY.md) · [موتۆڕەکانی DNS](native/avadns/README.md) · [پرۆتۆکۆڵی زیاتر](ADDITIONAL-PROTOCOLS.md) · [L2TP/IPsec](L2TP-IPSEC-NOTES.md) · [WireGuard](WIREGUARD-CLIENT.md) · [AnyConnect](ANYCONNECT-PREVIEW.md) · [دروستکردن لە سەرچاوە](README.md#build-from-source) · [پێداویستییە ناوخۆییەکان](docs/NATIVE-BUILDS.md) · [نوێکردنەوە](ANDROID-UPDATES.md).

کۆدی ڕەسەنی ئاڤاڕوت [MIT](LICENSE)ە؛ بەشەکانی دیکە مۆڵەتی خۆیان هەیە. [مۆڵەتەکان](THIRD_PARTY_NOTICES.md) · [ڕێبەری ئاسایش](SECURITY.md). کۆنفگی ڕاستەقینە، لینکی تایبەتی، تێپەڕەوشە و کلیل لە Issueی گشتی دانەنێ.
