# AvaRoute 3.0.1 — Android

A major multi-engine update: more VPN and DNS tunnel protocols, standalone and Rebecca/rb-panel subscription imports, an editable profile library, optional GPS spoofing, local proxy sharing, and a refined interface. No VPN accounts or servers are included.

## New and expanded protocol support

| Family | What is included |
| --- | --- |
| Xray | VLESS, VMess, Trojan, Shadowsocks, SOCKS5, Hysteria 2 and MASQUE; both Xray and native WireGuard profiles remain separate. Rebecca/rb-panel MASQUE uses verified HTTP/2; other imports retain their own ALPN. |
| AvaSing | AnyTLS, TUIC, ShadowTLS (with Shadowsocks carrier), Mieru, TrustTunnel (H2/H3), ShadowQUIC and Sudoku. TUIC and ShadowQUIC remain network-dependent: real Android data was not reliably demonstrated on the tested cellular path. |
| NaiveProxy | Native Cronet HTTPS client, TCP-only; DNS goes through tunneled TCP. |
| WSTunnel / Stunnel / Stealth | TLS-verified compatible TCP SOCKS bridge profiles; standalone and Rebecca subscription imports. No arbitrary unconfigured inner tunnel or non-DNS UDP fallback. |
| DNS tunnel engines | Independent DNSTT, VayDNS, SlipStream, MasterDNS / StormDNS, CottenDNS / CottenMax and Lantern Soar. Import supported standalone profiles and Rebecca subscriptions. WhiteDNS v1 Base64URL JSON support for CottenDNS, MasterDNS and Soar; preserve explicit resolver, cipher, transport and engine settings. |
| Native VPN engines | WireGuard, AmneziaWG, Hysteria 2, OpenVPN (inline TUN), IKEv2/IPsec, L2TP/IPsec (experimental), SSTP and AnyConnect via OpenConnect. SoftEther is supported through its compatible SSTP mode, not the native SoftEther protocol. |
| SSH | OpenSSH IP TUN with verified host key, plus separate SOCKS+UDPGW mode for complete compatible standalone and Rebecca/MMD profiles. |
| Special profiles | SmartDNS is DNS-only; MTProto is Telegram-only. PPTP is not supported on Android. Incomplete or unsupported entries are marked rather than silently connected. |

## Other changes

- **Edit configuration:** long-press a standalone or subscription profile to edit its name, endpoint, port or compatible full configuration; edit full Xray JSON including DNS, routes, outbounds and loopback inbounds. Local subscription edits reset on refresh; user-selected DNS tunnel resolvers and transport overrides persist. Protected VPN, statistics and logging controls remain managed by the app.
- **GPS spoof / exit location:** optional Android mock-location integration can synchronize GPS with the VPN exit. Requires explicit Developer options / mock location setup and permission; off unless enabled. Experimental exit time-zone sync uses locally paired Wireless debugging on Wi-Fi; the system clock is unchanged.
- **Local proxy / hotspot sharing:** configurable SOCKS5 and HTTP CONNECT; optional authenticated private Wi-Fi/LAN/hotspot access, off by default. Configure a proxy manually on the other device. This is not transparent tethering or UDP forwarding. Non-Xray proxy egress requires Android 11+ and a verified VPN route.
- **Per-app routing:** all apps, selected apps, or all except selected apps where supported; corrected native WireGuard, SSTP and Quick Settings routing. Android's system IKEv2 profile cannot provide custom app filters; the app rejects that combination instead of silently bypassing policy.
- **Kill Switch:** optional Android Always-on VPN / Block connections without VPN; default off; reporting may be unavailable on some devices.
- **Subscription and test all:** improved mixed-core imports, canonical Rebecca raw/Base64/JSON and /info parsing, redacted errors, complete test queue and serialized VPN cleanup.
- **UI/UX:** smoother settings polling, less flicker, better JSON editor layout, responsive profile cards, language and RTL improvements, refined charts, touch targets, accessibility and existing themes.

## Validation and downloads

ARM64, ARM (32-bit), x86, x86_64 and Universal APKs, all version 3.0.1 (44). The ARM64 device smoke test verified the new interface and AnyTLS HTTP traffic through the local proxy. Real device testing also verified representative WhiteDNS engines (CottenMax, MasterDNS and Soar), native VPN protocols and L2TP with an independent test client; not every protocol, network or ABI was tested on a physical device. TUIC and ShadowQUIC may time out on some networks; DNSTT, VayDNS and SlipStream have lab validation but no equivalent live Rebecca gateway verification. Verify each gateway and its supported transport. Use Universal if unsure. Existing 1.6.23/2.1.1 release installations can update normally; back up profiles before migrating from 1.6.22 or older.

## فارسی

نسخهٔ ۳.۰.۱ آواروت برای اندروید، با پشتیبانی گسترده از پروتکل‌ها به صورت تکی و تحت اشتراک ربکا / rb-panel.

- **پروتکل‌ها:** AnyTLS، TUIC، ShadowTLS، Mieru، TrustTunnel، ShadowQUIC، Sudoku، NaiveProxy (Cronet)، WSTunnel، Stunnel/Stealth، SoftEther از مسیر SSTP، SSH SOCKS+UDPGW، MASQUE و موتورهای قبلی Xray، WireGuard بومی و تحت Xray، AmneziaWG، Hysteria 2، OpenVPN، IKEv2، L2TP/IPsec، SSTP و AnyConnect.
- **تونل‌های DNS:** DNSTT، VayDNS، SlipStream، MasterDNS/StormDNS، CottenDNS/CottenMax و Soar با موتورهای مستقل. پشتیبانی WhiteDNS v1 برای CottenDNS، MasterDNS و Soar و حفظ رزولور انتخابی کاربر هنگام رفرش ساب.
- **ویرایش کانفیگ:** نگه‌داشتن انگشت روی کانفیگ تکی یا داخل ساب، ویرایش نام و تنظیمات، ویرایش JSON کامل Xray؛ تغییرات محلی ساب با رفرش به اصل برمی‌گردد ولی انتخاب رزولور DNS حفظ می‌شود.
- **GPS Spoof:** همگام‌سازی اختیاری موقعیت گوشی با خروجی VPN از طریق Mock location اندروید؛ نیازمند تنظیم دستی Developer options. همگام‌سازی آزمایشی منطقهٔ زمانی نیز با جفت‌سازی محلی و وای‌فای.
- **پروکسی محلی و هات‌اسپات:** SOCKS5 و HTTP CONNECT، اشتراک‌گذاری اختیاری و دارای نام کاربری/رمز در شبکهٔ محلی؛ دستگاه دوم باید دستی به پروکسی وصل شود. اشتراک‌گذاری شفاف کل هات‌اسپات نیست.
- **مسیر‌دهی برنامه‌ها، کیل‌سوییچ اختیاری، تست همهٔ کانفیگ‌ها، طراحی بازبینی‌شده:** کاهش پرش صفحه، اصلاح چیدمان ویرایشگر، RTL، تم‌ها و نمودارها.
- TUIC و ShadowQUIC روی مسیر دیتای تست‌شده پایدار نبودند. SmartDNS فقط DNS، MTProto مختص تلگرام و PPTP در اندروید غیرقابل اتصال است. پشتیبانی کلاینت به معنی تضمین اتصال هر سرور نیست.

پنج فایل APK برای ARM، ARM64، x86، x86_64 و Universal. تمامی فایل‌ها از نظر نسخه، معماری و هش بررسی شده‌اند.
