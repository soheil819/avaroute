# AvaRoute for macOS — 0.14.1 Universal preview

Download the [macOS 0.14.1 preview](https://github.com/soheil819/avaroute/releases/tag/macos-v0.14.1) for Apple Silicon and Intel on macOS 13+. This is a separate SwiftUI desktop client and does not change the official Android release.

- Expanded native protocol support: AnyTLS, TUIC, ShadowTLS, Mieru, TrustTunnel, ShadowQUIC, Sudoku, WSTunnel, HTTPS NaiveProxy, official Hysteria2, DNSTT/VayDNS, CottenDNS/CottenMax, MasterDNS/StormDNS, Soar, SlipStream, plus Xray, WireGuard (Native and Xray), AmneziaWG, OpenVPN, SSH, AnyConnect, SSTP/SoftEther, IKEv2 and experimental L2TP/IPsec.
- Mixed Rebecca/PasarGuard/MMD-compatible imports, independent profile and advanced Xray configuration editor, DNS resolver editing, Keychain storage, separated informational/unavailable rows, and seven language interface with Neon/Atlas/Glass themes. Real inventory parity checked for two subscriptions: 79 entries, 75 selectable.
- Isolated connection tests, local traffic history and comparison, explicit authenticated LAN sharing, optional system proxy/DNS, and exit location/time-zone display. Local SOCKS5 and HTTP CONNECT default to 127.0.0.1:10808/10809.
- **Proxy client, not full-device VPN.** Apps must honor macOS proxy settings or use a supported isolated browser/manual proxy. Device-wide VPN, system Kill Switch and system GPS/time-zone spoof are not implemented. MTProto (Telegram only), SmartDNS (DNS only), PPTP and unusable loopback gateway entries are not treated as connectable VPNs.
- Local payload fixtures and source-matched Universal packaging tested. Physical Intel and every live remote gateway are not certified. This is an ad-hoc-signed, **not notarized** preview. The preview identity is separate from the older public desktop client; install alongside it if needed. No credentials or private subscriptions are included.

See [the parity report](ANDROID-PARITY.md) and [third-party source and notices](THIRD-PARTY-0.14.1.md) for detailed limitations, engine sources, build instructions, and corresponding-source availability. All corresponding-source and checksum assets are available on the same release page.

## فارسی

نسخه آزمایشی یونیورسال ۰.۱۴.۱ آواروت برای مک، مستقل از ریلیز اندروید. پشتیبانی گسترده از پروتکل‌های VPN و تونل DNS، وارد کردن اشتراک ربکا و پاسارگاد، ویرایش کانفیگ و رزولور، تست تکی و گروهی، پراکسی محلی و LAN با رمز و گزارش ترافیک. شمارش دو اشتراک واقعی روی گوشی و مک یکسان شد: ۷۹ مورد و ۷۵ کانفیگ قابل انتخاب. این نسخه پراکسی برنامه‌هاست، نه VPN سراسری macOS؛ Kill Switch سراسری و جعل GPS و منطقه زمانی سیستم در این نسخه فعال نیست. بیلد آزمایشی هنوز Apple-notarized نیست.
