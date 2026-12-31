# AvaRoute 3.0.3 — smoother startup, subscription refresh and in-app updates

## English

- The startup logo animation covers the initial dashboard measurement so the connection globe appears at its final size, without the initial jump. Reduced Motion is respected.
- Subscription refresh keeps the timestamp and loading indicator on a fixed row, avoiding layout flicker while quota and expiry data are retrieved.
- Test All uses bounded latency probes, isolates slower protocol engines and continues through the remaining queue. The Xray HTTP probe checks the expected response status before reporting success.
- One-tap in-app updating downloads and verifies the APK, requests Android's per-app installation permission when needed, and opens the platform installer. Android still requires the user's confirmation; refusing permission leaves the verified APK available for retry.

Verified: TypeScript, subscription and startup-motion regression checks, mixed-core queue tests, HTTP/permission lifecycle tests, and an ARM64 Android 16 physical-device upgrade and cold-launch smoke test. Existing subscription data was preserved. The real end-to-end in-app permission/install flow needs a newer stable release for live verification; other ABI variants were built and checked but not tested on physical devices in this pass.

## فارسی

- موشن یک‌ثانیه‌ای لوگو تا آماده شدن چیدمان اولیه؛ کره از اولین نمایش با اندازهٔ نهایی دیده می‌شود. تنظیم کاهش حرکت رعایت شده است.
- ردیف زمان آخرین به‌روزرسانی و نشانگر دریافت اشتراک ثابت می‌ماند تا صفحه هنگام رفرش پرش نکند.
- بهبود Test All: محدودیت زمانی مستقل، ادامهٔ صف پس از موتور کند و کنترل وضعیت پاسخ HTTP برای نتیجهٔ معتبرتر.
- آپدیت درون‌برنامه‌ای با یک دکمه، بررسی فایل APK، درخواست مجوز نصب از Android در صورت نیاز و باز کردن نصب‌کنندهٔ رسمی. تأیید آخر با کاربر است؛ در صورت رد مجوز، فایل برای تلاش مجدد باقی می‌ماند.

تست‌های کد و نصب و اجرای سرد روی گوشی ARM64 با Android 16 موفق بودند و اشتراک حفظ شد. مسیر کامل آپدیت درون‌برنامه‌ای با انتشار نسخهٔ پایدار بالاتر قابل آزمون عملی است؛ سایر معماری‌ها در این مرحله روی گوشی واقعی آزمایش نشده‌اند.

## Downloads

Android version code 46. ARM, ARM64, x86, x86_64 and Universal APKs. Updates from 1.6.23 and later use the existing release identity. The exact modified Xray probe patch and its test are included in this tag; unchanged Go module dependencies, SPAKE2 sources and Cronet notices accompany the release. See [SHA256SUMS.txt](https://github.com/soheil819/avaroute/releases/download/v3.0.3/SHA256SUMS.txt) and [third-party notices](THIRD_PARTY_NOTICES.md).

[Previous 3.0.2 hotfix](RELEASE-3.0.2.md) · [Complete documentation](README.md) · [Official website](https://soheil819.github.io/avaroute/)
