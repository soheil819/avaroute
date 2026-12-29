<img src="assets/avatun-logo.png" alt="AvaRoute" width="104">

# آواروت 3.0.2 — VPN اندروید، تونل DNS وَ پروکسی

[English](README.md) · [فارسی](README.fa.md) · [Türkçe](README.tr.md) · **لری خرم‌آبادی** · [کوردیی موکریانی](README.ckb.md) · [Русский](README.ru.md) · [简体中文](README.zh-Hans.md) · [گرفتنِ APK](https://github.com/soheil819/avaroute/releases/latest) · [سایت رسمی](https://soheil819.github.io/avaroute/lrc/)

> اصلاح پایداری 3.0.2: بررسی وضعیت دیگه موتورای غیرفعال ره روشن نمی‌کنه. وصل شدن دوباره و ترافیک VLESS رو داریا تست شد؛ گوشی شیائومی هنوز دوباره تست نشده. [3.0.2](RELEASE-3.0.2.md) · [APK](https://github.com/soheil819/avaroute/releases/tag/v3.0.2).

آواروت (AvaRoute، نوم قبلیش آواکلاینت)، یه برنامهٔ رایگان و متن‌باز سی VPN و پروکسی اندرویده، با چند موتور اتصال جدا. کانفیگ یا لینک اشتراک خوتو وارد کو؛ برنامه حساب VPN، اشتراک یا سرور بهت نِمِده. اِگر پنل [AvaMeshSystem](https://github.com/soheil819/avameshsystem) داری، مِتونی از گوشی مدیریتش کنی.

## نسخهٔ 3.0.1: پروتکل‌ها و روشای انتقال

| موتور | کانفیگ‌های سازگار و محدودیت‌ها |
| --- | --- |
| **Xray / V2Ray** | VLESS (VLESS رمزگذاری‌شدهٔ سازگار هم)، VMess، Trojan، Shadowsocks (SS)، SOCKS/SOCKS5، Hysteria2 (Hy2)، MASQUE وَ WireGuard تحت Xray. بسته به کانفیگ: TCP/RAW، WebSocket، gRPC، XHTTP/SplitHTTP، HTTP Upgrade، HTTP/2، mKCP، TLS و REALITY. MASQUE ربکا/rb-panel اَ HTTP/2 چِک‌شده استفاده مِکنه؛ کانفیگای دیگه ALPN خُدشونو نگه مِدارن. |
| **WireGuard، AmneziaWG، Hysteria2** | موتورای مستقل؛ WireGuard تحت Xray هم جدا هَس. هستهٔ Hysteria2 پین و چِکِ گواهی TLS و Salamander داره. |
| **AvaSing** | AnyTLS، TUIC، ShadowTLS (با حامل Shadowsocks)، Mieru، TrustTunnel (H2/H3)، ShadowQUIC و Sudoku. |
| **NaiveProxy** | Cronet HTTPS/TCP؛ DNS اَ راه TCP توی تونل مِره. حالت QUIC توی اندروید روشن نیس. |
| **WSTunnel / Stunnel / Stealth** | پلای سازگار SOCKS روی TCP با چِک TLS؛ تونل داخلی دلخواه و UDP غیر DNS پشتیبانی نِمِبو. |
| **تونل DNS** | DNSTT، VayDNS، SlipStream، MasterDNS/StormDNS، CottenDNS/CottenMax، Soar با موتورای جدا. WhiteDNS v1 Base64URL JSON سی CottenDNS، MasterDNS وَ Soar؛ رزولور IP سازگار، DoH/DoT سی DNSTT/VayDNS وَ auto/UDP/TCP سی CottenDNS. CottenMax هر نوع UDP دلخواهی ره رد نِمِکنه. |
| **OpenVPN** | فایل کامل TUN `.ovpn`، TCP/UDP؛ TAP پشتیبانی نِمِبو. |
| **AnyConnect** | OpenConnect با سرورای سازگار Cisco AnyConnect از راه CSTP/HTTPS؛ ورود SSO مرورگر یا گواهی کلاینت نداره. |
| **IKEv2/IPsec وَ L2TP/IPsec** | IKEv2 سیستمی اندروید ۱۱ به بالا، EAP-MSCHAPv2، چِک گواهی. L2TP/IPsec موتور جدا و آزمایشی IKEv1/PSK بی‌روت سی اندروید ۸ به بالا؛ L2TP بی IPsec نیس. |
| **SSTP / SoftEther** | SSTP با TLS چِک‌شده؛ SoftEther فقط اَ راه SSTP سازگار با نوم Hub وَ اطلاعات ورود، نه پروتکل اصلی SoftEther. |
| **SSH** | OpenSSH IP TUN با مجوز تونل رو سرور و چِک اثرانگشت کلید میزبان؛ SSH SOCKS+UDPGW جدا سی کانفیگ کامل تکی یا اشتراک Rebecca/MMD. |

**Just DNS وَ SmartDNS** فقط DNSن؛ **MTProto** فقط سی تلگرامه؛ **PPTP پشتیبانی نِمِبو**. کانفیگ ناقص یا ناسازگار ممکنه توی لیست بیاد، ولی وصل نِبو. TUIC و ShadowQUIC روی مسیر سیم‌کارت آزمایش‌شده مطمئن نَبوئن؛ DNSTT، VayDNS وَ SlipStream آزمایش آزمایشگاهی دارن، نه چِک اتصال معادل رو سرور زندهٔ ربکا. پشتیبانی یه پروتکل تضمین اتصال همهٔ سرورها و گوشیا نیس.

## امکانات برنامه

- **GPS Spoof:** موقعیت ساختگی اختیاری مطابق خروجی VPN؛ اولش خاموشه. توی تنظیمات توسعه‌دهندهٔ اندروید AvaRoute ره سی Mock location انتخاب کو و مجوز بده. بعضی برنامه‌ها ای موقعیت ره قبول نِمِکنن؛ تضمین نبیِنَس که کسی تشخیص نده.
- **Time Spoof (منطقهٔ زمانی آزمایشی):** فقط منطقهٔ زمانی ره با خروجی VPN هماهنگ مِکنه، ساعت و تاریخ اصلی عوض نِمِبو. وای‌فای، Wireless debugging، جفت‌سازی دستی و پورت محلی چِک‌شده لازم داره. فقط رو اینترنت سیم‌کارت خودکار کار نِمِکنه. موقع قطع VPN یا خاموش کردن گزینه، اَگَر دسترسی برقرار بو، منطقهٔ قبلی برمِگرده. [راهنما](TIMEZONE-KILL-PROXY-PREVIEW.md).
- **مسیر دادن برنامه‌ها:** همهٔ برنامه‌ها، فقط برنامه‌های انتخابی، یا همه غیر اَ اونایی که انتخاب کِردی؛ توی Xray، مسیر مستقیم، پروکسی یا مسدود سی دامنه/IP. IKEv2 سیستمی فیلتر برنامهٔ دلخواه نداره.
- **پروکسی محلی وَ هات‌اسپات/LAN:** SOCKS5 وَ HTTP CONNECT با پورت دلخواه روی `127.0.0.1`؛ دسترسی شبکهٔ خصوصی اختیاری، اولش خاموش، با نوم کاربری و رمز موقت. رو دستگاه دیگه باید پروکسی ره دستی تنظیم کنی. Android 11+ سی LAN و پروکسی غیر Xray با مسیر VPN چِک‌شده لازمه؛ خو آواروت باید توی فیلتر باشه. نه هات‌اسپات شفاف داخل تونل، نه UDP relay و نه برگشت به مسیر مستقیم. بعضی گوشیا رابط هات‌اسپات ره نشون نِمِدن. [راهنمای LAN](LAN-PROXY.md).
- **Kill Switch:** گزینهٔ اختیاری اندروید Always-on VPN / Block connections without VPN اولش خاموشه؛ تو تنظیمات سیستم تأییدش کو. اَگَر VPN قطع بو ممکنه اینترنت هم قطع بمونه؛ بعضی گوشیا وضعیت قفل ره گزارش نِمِدن.
- **ورود کانفیگ و اشتراک:** لینک تکی، ساب HTTPS، JSON سازگار Xray، اسکن و ساخت QR. Rebecca/rb-panel (متن/Base64/JSON و /info)، MMD، قالب PasarGuard و خروجی سازگار Remnawave، 3x-ui و پنلای دیگه. بستگی به نوع خروجی و سرور داره؛ فایل دلخواه Clash یا sing-box اجرا نِمِبو.
- **ویرایش کانفیگ:** انگشتتو رو کانفیگ تکی یا داخل ساب نگه دار؛ نوم، آدرس، پورت و JSON کامل Xray (DNS، مسیرها، outbounds، loopback inbounds) ره عوض کو. VPN، آمار و لاگ دست برنامه مِمونه. تغییر معمول ساب با رفرش به اصل برمِگرده، ولی رزولور/روش انتقال تونل DNS که خودت انتخاب کردی پاک نِمِبو.
- **Test all و رصد حجم:** تست تأخیر HTTP همهٔ کانفیگ‌های سازگار با موتورای مختلف (نه ICMP)، دکمهٔ تنظیم سریع، ترافیک زنده، تاریخچهٔ خصوصی ۶۰روزهٔ گوشی، نمودارای متناظر گوشی و سرور، درصد اختلاف، بازهٔ زمانی، CSV، گزارش دستی و ریست مقایسه. کارت اشتراک حجم و زمان اعتبار شناخته‌شده ره تازه مِکنه؛ دادهٔ قدیمی یا نامعلوم مشخصه. [دیباگ](DEBUG-TRAFFIC.md) · [گزارش دستی](MANUAL-TRAFFIC.md). مقایسه مدرک قطعی حساب مالی نیس.
- **HWID:** شناسهٔ مستعار ثابت سی هر نصب و ارائه‌دهنده، با هدر استاندارد Remnawave، PasarGuard وَ 3x-ui؛ بی IMEI، شماره سریال و Android ID. محدودیت دستگاه دور زده نِمِبو. [راهنمای HWID](HWID.md).
- **ظاهر:** روشن/تیره و تمای برنامه، کارت و نمودار و ویرایشگر بهتر، پرش کمتر و راست‌چین. لری خرم‌آبادی، فارسی، انگلیسی، ترکی، کوردی مکریانی، روسی و چینی ساده.
- **مدیر AvaMeshSystem:** با حساب مجاز پنل، سرور، منابع، مش، تونل، فوروارد TCP HAProxy، خطوط پروکسی و حساب مدیر ره مدیریت کو. سی VPN معمولی پنل لازم نیس.

## نصب و آپدیت

اندروید ۷ به بالا (API 24)؛ بعضی موتورا اندروید تازه‌تر مِخوان. [3.0.2 (45)](https://github.com/soheil819/avaroute/releases/tag/v3.0.2) ره با ARM/armeabi-v7a، ARM64/arm64-v8a، x86، x86_64 یا Universal بگیر؛ SHA256SUMS.txt ره چِک کو. کانفیگ یا لینک اشتراک مطمئن ره وارد و مجوز VPN اندروید ره تأیید کو. نسخه‌های 1.6.23/2.1.1 مستقیم آپدیت مِبن. اَ نسخه 1.6.22 و قدیمی‌تر، اول لینک و کانفیگ و رمز و تنظیماتتو سیف کو، بعد برنامهٔ قبلی ره پاک، تازه ره نصب و اشتراک ره وارد کو.

[نسخهٔ آزمایشی macOS 0.13.5](https://github.com/soheil819/avaroute/releases/tag/macos-v0.13.5) جداست؛ سی macOS 13 به بالا، Intel و Apple Silicon، با پروکسی محلی نه VPN همهٔ مک. [راهنمای مک](macos/README.md).

## راهنمای فنی

[نسخهٔ تازه و نتیجهٔ تستا](RELEASE-3.0.1.md) · [سازگاری اندروید](docs/ANDROID-COMPATIBILITY.md) · [موتورای DNS](native/avadns/README.md) · [پروتکلای بیشتر](ADDITIONAL-PROTOCOLS.md) · [L2TP/IPsec](L2TP-IPSEC-NOTES.md) · [WireGuard](WIREGUARD-CLIENT.md) · [AnyConnect](ANYCONNECT-PREVIEW.md) · [ساخت برنامه اَ سورس](README.md#build-from-source) · [وابستگی‌ها](docs/NATIVE-BUILDS.md) · [آپدیت APK](ANDROID-UPDATES.md).

سورس اصلی آواروت [MIT](LICENSE) هَس؛ اجزای دیگه مجوز خُدشونو دارن. [مجوزها](THIRD_PARTY_NOTICES.md) · [گزارش امنیتی](SECURITY.md). کانفیگ واقعی، لینک خصوصی، رمز و کلیدتو تو Issue عمومی نذار.
