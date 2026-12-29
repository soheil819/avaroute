# AvaRoute 3.0.1 — Android

**Complete documentation in seven languages:** [English](https://github.com/soheil819/avaroute/blob/main/README.md) · [فارسی](https://github.com/soheil819/avaroute/blob/main/README.fa.md) · [Türkçe](https://github.com/soheil819/avaroute/blob/main/README.tr.md) · [لری خرم‌آبادی](https://github.com/soheil819/avaroute/blob/main/README.lrc.md) · [کوردیی موکریانی](https://github.com/soheil819/avaroute/blob/main/README.ckb.md) · [Русский](https://github.com/soheil819/avaroute/blob/main/README.ru.md) · [简体中文](https://github.com/soheil819/avaroute/blob/main/README.zh-Hans.md)

A major multi-engine update: more VPN and DNS tunnel protocols, standalone and Rebecca/rb-panel subscription imports, an editable profile library, optional GPS spoofing, local proxy sharing, and a refined interface. No VPN accounts or servers are included.

## New and expanded protocol support

| Family | What is included |
| --- | --- |
| Xray | VLESS (including compatible encrypted VLESS), VMess, Trojan, Shadowsocks, SOCKS5, Hysteria 2, MASQUE and Xray WireGuard; native WireGuard is separate. Compatible transport/security combinations include XHTTP/SplitHTTP, TCP/RAW, WebSocket, gRPC, HTTP Upgrade, HTTP/2, mKCP, TLS and REALITY. Rebecca/rb-panel MASQUE uses verified HTTP/2; other imports retain their own ALPN. |
| AvaSing | AnyTLS, TUIC, ShadowTLS (with Shadowsocks carrier), Mieru, TrustTunnel (H2/H3), ShadowQUIC and Sudoku. TUIC and ShadowQUIC remain network-dependent: real Android data was not reliably demonstrated on the tested cellular path. |
| NaiveProxy | Native Cronet HTTPS client, TCP-only; DNS goes through tunneled TCP. Android QUIC mode is not enabled. |
| WSTunnel / Stunnel / Stealth | TLS-verified compatible TCP SOCKS bridge profiles; standalone and Rebecca subscription imports. No arbitrary unconfigured inner tunnel or non-DNS UDP fallback. |
| DNS tunnel engines | Independent DNSTT, VayDNS, SlipStream, MasterDNS / StormDNS, CottenDNS / CottenMax and Lantern Soar. Import supported standalone profiles and Rebecca subscriptions. WhiteDNS v1 Base64URL JSON support for CottenDNS, MasterDNS and Soar; preserve explicit resolver, cipher, transport and engine settings. |
| Native VPN engines | WireGuard, AmneziaWG, Hysteria 2, OpenVPN TCP/UDP (inline TUN, not TAP), system IKEv2/IPsec (Android 11+ EAP-MSCHAPv2), L2TP/IPsec (experimental IKEv1/PSK, Android 8+, not bare L2TP), SSTP and AnyConnect via OpenConnect (CSTP/HTTPS; no browser SSO or client-certificate login). SoftEther is supported through its compatible SSTP mode, not the native SoftEther protocol. |
| SSH | OpenSSH IP TUN with verified host key, plus separate SOCKS+UDPGW mode for complete compatible standalone and Rebecca/MMD profiles. |
| Special profiles | SmartDNS is DNS-only; MTProto is Telegram-only. PPTP is not supported on Android. Incomplete or unsupported entries are marked rather than silently connected. |

## Other changes

- **Edit configuration:** long-press a standalone or subscription profile to edit its name, endpoint, port or compatible full configuration; edit full Xray JSON including DNS, routes, outbounds and loopback inbounds. Local subscription edits reset on refresh; user-selected DNS tunnel resolvers and transport overrides persist. Protected VPN, statistics and logging controls remain managed by the app.
- **GPS spoof / exit location:** optional Android mock-location integration can synchronize GPS with the VPN exit. Requires explicit Developer options / mock location setup and permission; off unless enabled. Some apps/devices do not accept mock GPS; undetectability is not promised.
- **Time spoof (experimental exit time-zone sync):** requires explicit local Wireless debugging pairing on Wi-Fi and a verified normal connection port. It changes the time-zone ID only, never system clock/date; cellular-only automatic operation is unsupported. Saved zone restored on disconnect/disable if paired local access is still available.
- **Local proxy / hotspot sharing:** configurable SOCKS5 and HTTP CONNECT; optional authenticated private Wi-Fi/LAN/hotspot access, off by default. Configure a proxy manually on the other device. This is not transparent tethering or UDP forwarding. LAN and non-Xray proxy egress require Android 11+ with a verified app-owned VPN route and AvaRoute included in the app-traffic filter. Some Android devices cannot expose eligible hotspot interfaces. Standard local proxy credentials are not encrypted on the LAN; use only trusted networks. Xray’s configured routing rules remain in effect.
- **Per-app routing:** all apps, selected apps, or all except selected apps where supported; corrected native WireGuard, SSTP and Quick Settings routing. Android's system IKEv2 profile cannot provide custom app filters; the app rejects that combination instead of silently bypassing policy.
- **Kill Switch:** optional Android Always-on VPN / Block connections without VPN; default off; reporting may be unavailable on some devices.
- **Subscription and test all:** improved mixed-core imports, canonical Rebecca raw/Base64/JSON and /info parsing, redacted errors, complete test queue and serialized VPN cleanup.
- **Traffic and diagnostics:** live on-device traffic, private 60-day daily history, matched phone/server chart, percentage differences, CSV, custom ranges, manual reports and separate comparison reset; known account quota/expiry refreshed, stale or unknown values labeled. HTTP tests are not ICMP, and comparison is not billing proof.
- **HWID:** per-install, per-provider pseudonymous ID and standard subscription headers compatible with Remnawave, PasarGuard and 3x-ui; no IMEI, serial or Android ID.
- **Subscriptions and standalone profiles:** compatible Rebecca/rb-panel, MMD, PasarGuard-style and other standard Xray exports (including Remnawave/3x-ui); format-dependent, no arbitrary Clash/sing-box configuration. QR import/export and supported Quick Settings connections.
- **UI/UX:** smoother settings polling, less flicker, better JSON editor layout, responsive profile cards, language and RTL improvements, refined charts, touch targets, accessibility and existing themes in English, Persian, Turkish, Khorramabadi Luri, Mokriyani Kurdish, Russian and Simplified Chinese.

## Validation and downloads

ARM64, ARM (32-bit), x86, x86_64 and Universal APKs, all version 3.0.1 (44). The ARM64 device smoke test verified the new interface and AnyTLS HTTP traffic through the local proxy. Real device testing also verified representative WhiteDNS engines (CottenMax, MasterDNS and Soar), native VPN protocols and L2TP with an independent test client; not every protocol, network or ABI was tested on a physical device. TUIC and ShadowQUIC may time out on some networks; DNSTT, VayDNS and SlipStream have lab validation but no equivalent live Rebecca gateway verification. Verify each gateway and its supported transport. Use Universal if unsure. Existing 1.6.23/2.1.1 release installations can update normally; back up profiles before migrating from 1.6.22 or older.

## فارسی

نسخهٔ ۳.۰.۱ آواروت برای اندروید، با پشتیبانی گسترده از پروتکل‌ها به صورت تکی و تحت اشتراک ربکا / rb-panel. [راهنمای کامل فارسی و جدول پروتکل‌ها](https://github.com/soheil819/avaroute/blob/main/README.fa.md).

- **پروتکل‌ها:** AnyTLS، TUIC، ShadowTLS، Mieru، TrustTunnel، ShadowQUIC، Sudoku، NaiveProxy (Cronet)، WSTunnel، Stunnel/Stealth، SoftEther از مسیر SSTP، SSH SOCKS+UDPGW، MASQUE و VLESS، VMess، Trojan، Shadowsocks، SOCKS/SOCKS5 تحت Xray، WireGuard بومی و تحت Xray، AmneziaWG، Hysteria 2، OpenVPN، IKEv2، L2TP/IPsec، SSTP و AnyConnect. ترنسپورت‌های سازگار: TCP/RAW، WebSocket، gRPC، XHTTP/SplitHTTP، HTTP Upgrade، HTTP/2، mKCP، TLS و REALITY.
- **تونل‌های DNS:** DNSTT، VayDNS، SlipStream، MasterDNS/StormDNS، CottenDNS/CottenMax و Soar با موتورهای مستقل. پشتیبانی WhiteDNS v1 برای CottenDNS، MasterDNS و Soar و حفظ رزولور انتخابی کاربر هنگام رفرش ساب.
- **ویرایش کانفیگ:** نگه‌داشتن انگشت روی کانفیگ تکی یا داخل ساب، ویرایش نام و تنظیمات، ویرایش JSON کامل Xray؛ تغییرات محلی ساب با رفرش به اصل برمی‌گردد ولی انتخاب رزولور DNS حفظ می‌شود.
- **GPS Spoof:** همگام‌سازی اختیاری موقعیت گوشی با خروجی VPN از طریق Mock location اندروید؛ نیازمند تنظیم دستی Developer options.
- **Time Spoof:** همگام‌سازی آزمایشی منطقهٔ زمانی با جفت‌سازی محلی Wireless debugging روی وای‌فای و تأیید پورت اتصال؛ فقط منطقهٔ زمانی تغییر می‌کند، نه ساعت و تاریخ اصلی. با اینترنت صرفاً سیم‌کارت خودکار نیست.
- **پروکسی محلی و هات‌اسپات:** SOCKS5 و HTTP CONNECT، اشتراک‌گذاری اختیاری و دارای نام کاربری/رمز در شبکهٔ محلی؛ دستگاه دوم باید دستی به پروکسی وصل شود. اشتراک‌گذاری شفاف کل هات‌اسپات یا UDP forwarding نیست. LAN و پروکسی غیر Xray نیازمند Android 11+ و مسیر VPN تأییدشده‌اند، خود آواروت باید داخل فیلتر باشد.
- **مسیر‌دهی برنامه‌ها (همه/فقط انتخابی/همه به‌جز انتخابی، IKEv2 سیستمی فاقد فیلتر اختصاصی)، کیل‌سوییچ اختیاری و پیش‌فرض خاموش، تست همهٔ کانفیگ‌ها، طراحی بازبینی‌شده:** کاهش پرش صفحه، اصلاح چیدمان ویرایشگر، RTL، تم‌ها و نمودارها.
- **دیباگ و ترافیک:** تاریخچهٔ محلی ۶۰روزه، نمودار گوشی/سرور، بازهٔ دلخواه، درصد اختلاف، CSV، گزارش دستی و ریست مقایسه، کارت مصرف و اعتبار اشتراک.
- **HWID و اشتراک:** شناسهٔ مستعار ارائه‌دهنده بدون IMEI یا Android ID؛ ربکا، MMD، PasarGuard و خروجی‌های سازگار Remnawave و 3x-ui؛ هفت زبان فارسی، انگلیسی، ترکی، لری خرم‌آبادی، کوردی مکریانی، روسی و چینی ساده‌شده.
- TUIC و ShadowQUIC روی مسیر دیتای تست‌شده پایدار نبودند. SmartDNS فقط DNS، MTProto مختص تلگرام و PPTP در اندروید غیرقابل اتصال است. پشتیبانی کلاینت به معنی تضمین اتصال هر سرور نیست.

پنج فایل APK برای ARM، ARM64، x86، x86_64 و Universal. تمامی فایل‌ها از نظر نسخه، معماری و هش بررسی شده‌اند.


## Türkçe

Bağımsız VPN/DNS motorları, genişletilmiş Rebecca/rb-panel ve tekil profil desteği, kalıcı DNS çözümleyici tercihleri, tam Xray JSON düzenleme, GPS spoof, deneysel Time Spoof, yerel/LAN proxy, uygulamaya göre yönlendirme, isteğe bağlı Kill Switch, trafik karşılaştırması ve yenilenen arayüz. [Tüm protokoller, kurulum ve sınırlar](https://github.com/soheil819/avaroute/blob/main/README.tr.md).

## لری خرم‌آبادی

نسخهٔ تازه با موتورای مستقل VPN و DNS، کانفیگ تکی و اشتراک ربکا، ویرایش JSON، نگه‌داری رزولور انتخابی، GPS Spoof، Time Spoof آزمایشی، پروکسی محلی/هات‌اسپات، مسیر برنامه‌ها، Kill Switch اختیاری و رصد حجم. [همهٔ امکانات و محدودیت‌ها](https://github.com/soheil819/avaroute/blob/main/README.lrc.md).

## کوردیی موکریانی

موتۆڕە سەربەخۆکانی VPN و DNS، کۆنفگی تاک و بەشداریی Rebecca، دەستکاری JSON، پاراستنی چارەسەرکەری DNS، GPS Spoof، Time Spoofی تاقیکاری، پرۆکسی ناوخۆ/LAN، ڕێڕەوی بەرنامەکان، Kill Switchی ئارەزوومەندانە و چاودێری ترافیک. [هەموو پرۆتۆکۆڵەکان و سنوورەکان](https://github.com/soheil819/avaroute/blob/main/README.ckb.md).

## Русский

Независимые VPN/DNS-движки, расширенный импорт одиночных профилей и Rebecca/rb-panel, сохранение DNS-резолвера, редактирование Xray JSON, GPS Spoof и экспериментальный Time Spoof, локальный/LAN-прокси, маршрутизация приложений, опциональный Kill Switch и сравнение трафика. [Полный список протоколов, установка и ограничения](https://github.com/soheil819/avaroute/blob/main/README.ru.md).

## 简体中文

独立 VPN/DNS 引擎，单独配置及 Rebecca/rb-panel 订阅扩展，保留 DNS 解析器设置，完整 Xray JSON 编辑，GPS Spoof、实验性 Time Spoof、本地/LAN 代理、分应用路由、可选 Kill Switch、流量对比和界面优化。[全部协议、安装与限制](https://github.com/soheil819/avaroute/blob/main/README.zh-Hans.md)。
