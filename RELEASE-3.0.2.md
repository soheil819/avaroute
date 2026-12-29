# AvaRoute 3.0.2 — Android stability hotfix

## English

- Passive status and traffic polling no longer starts inactive Xray, SSH, MMD SSH or AmneziaWG workers. Explicit connections still start their required engine.
- Improved handling of unavailable native VPN services and clearer startup diagnostics without logging credentials or configurations.
- Addresses a suspected contributor to Android process-manager pressure observed on Xiaomi devices, including the "process is bad" startup failure.

Verified on a physical Daria Android 16 device: two explicit VLESS connections with real traffic, disconnect, cached-process cleanup and repeated idle polling without reviving inactive engines. The affected Xiaomi was recovered by reboot before this fix; this hotfix has not been independently retested on that model. Other protocol capabilities and limitations are unchanged from [3.0.1](RELEASE-3.0.1.md).

## فارسی

- بررسی دوره‌ای وضعیت و ترافیک دیگر هسته‌های غیرفعال Xray، SSH، MMD SSH و AmneziaWG را بی‌دلیل اجرا نمی‌کند.
- مدیریت خطای سرویس‌های VPN و نمایش خطای شروع اتصال بهتر شده است؛ اطلاعات حساس در لاگ ثبت نمی‌شود.
- هدف کاهش فشار روی مدیریت پردازه‌های اندروید و جلوگیری از یکی از عوامل احتمالی خطای شروع VPN در گوشی‌های شیائومی است.

روی گوشی واقعی داریا (Android 16) اتصال و عبور ترافیک VLESS دو بار، قطع اتصال و عدم اجرای مجدد هسته‌های غیرفعال تأیید شد. اصلاح جدید روی مدل شیائومی گزارش‌دهنده هنوز تست نشده است. امکانات و محدودیت‌های پروتکل‌ها همان نسخهٔ [3.0.1](RELEASE-3.0.1.md) هستند.

## Downloads

ARM, ARM64, x86, x86_64 and Universal APKs. Version code 45; updates from 1.6.23 and later use the existing release identity. The matching native-engine source/notice archives are unchanged from 3.0.1 and accompany this release. See [SHA256SUMS.txt](https://github.com/soheil819/avaroute/releases/download/v3.0.2/SHA256SUMS.txt) and [third-party notices](THIRD_PARTY_NOTICES.md).

[Complete seven-language documentation](README.md) · [Official website](https://soheil819.github.io/avaroute/)
