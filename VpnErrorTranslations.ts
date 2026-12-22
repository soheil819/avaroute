import type {AppLanguage} from './AppLanguage';

export const vpnErrorTranslations: Record<string, Partial<Record<Exclude<AppLanguage,'fa'>,string>>> = {
  "دسترسی به سرور L2TP/IPsec برقرار نشد.": {en:"The L2TP/IPsec server could not be reached."},
  "سرور با تنظیمات رمزنگاری مجاز L2TP/IPsec موافقت نکرد.": {en:"The server did not agree to the allowed L2TP/IPsec encryption settings."},
  "احراز هویت IPsec یا PPP تأیید نشد.": {en:"IPsec or PPP authentication was not verified."},
  "کانال رمزگذاری‌شدهٔ L2TP/IPsec قابل تأیید نیست.": {en:"The encrypted L2TP/IPsec channel could not be verified."},
  "آغاز موتور L2TP/IPsec ناموفق بود.": {en:"The L2TP/IPsec engine could not start."},
  "مذاکرهٔ L2TP/IPsec کامل نشد.": {en:"L2TP/IPsec negotiation did not complete."},

  "آدرس سرور، نام کاربری، گذرواژه و PSK را بررسی کن.": {en:"Check the server address, username, password and PSK."},
  "اتصال رمزگذاری‌شدهٔ L2TP/IPsec برقرار نشد.": {en:"The encrypted L2TP/IPsec connection could not be established."},
  "مهلت اتصال L2TP/IPsec تمام شد.": {en:"L2TP/IPsec connection timed out."},
  "یک درخواست L2TP/IPsec در جریان است.": {en:"An L2TP/IPsec request is already in progress."},

  "سرور OpenVPN ورود را رد کرد؛ رمز، وضعیت حساب و محدودیت اتصال را بررسی کن.": {en:"The OpenVPN server rejected sign-in. Check the credentials, account status, or session limits."},
  "سرور OpenVPN تأیید اضافی خواست که این نسخه پشتیبانی نمی‌کند.": {en:"The OpenVPN server requested additional verification that this app does not support."},
  "گواهی HTTPS سرور SSTP قابل تأیید نیست.": {en:"The SSTP server certificate could not be verified."},
  "سرور SSTP اطلاعات ورود را نپذیرفت.": {en:"The SSTP server rejected the credentials."},
  "دسترسی به سرور SSTP برقرار نشد.": {en:"The SSTP server could not be reached."},
  "سرور مذاکرهٔ SSTP یا PPP را کامل نکرد.": {en:"The server did not complete SSTP or PPP negotiation."},
  "سرور مسیر یا آدرس لازم برای تونل SSTP را نداد.": {en:"The SSTP server did not provide the required VPN address or routes."},
  "ساب، لینک تکی یا QR": {
    "en": "Subscription, single link, or QR",
    "tr": "Abonelik, tek bağlantı veya QR",
    "lrc": "اشتراک، لینک تکی یا QR",
    "ckb": "ئابوونە، بەستەری تاک یان QR",
    "ru": "Подписка, отдельная ссылка или QR-код",
    "zh-Hans": "订阅、单条链接或二维码"
  },
  "آدرس سرور و اطلاعات ورود": {
    "en": "Server address and credentials",
    "tr": "Sunucu adresi ve giriş bilgileri",
    "lrc": "نشونی سرور و اطلاعات ورود",
    "ckb": "ناونیشانی سێرڤەر و زانیاریی چوونەژوورەوە",
    "ru": "Адрес сервера и данные для входа",
    "zh-Hans": "服务器地址和登录信息"
  },
  "فایل، متن کانفیگ یا QR": {
    "en": "File, configuration text, or QR",
    "tr": "Dosya, yapılandırma metni veya QR",
    "lrc": "فایل، متن کانفیگ یا QR",
    "ckb": "پەڕگە، دەقی ڕێکخستن یان QR",
    "ru": "Файл, текст конфигурации или QR-код",
    "zh-Hans": "文件、配置文本或二维码"
  },
  "فایل یا متن .ovpn": {
    "en": ".ovpn file or text",
    "tr": ".ovpn dosyası veya metni",
    "lrc": "فایل یا متن .ovpn",
    "ckb": "پەڕگە یان دەقی .ovpn",
    "ru": "Файл или текст .ovpn",
    "zh-Hans": ".ovpn 文件或文本"
  },
  "آدرس HTTPS و اطلاعات ورود": {
    "en": "HTTPS address and credentials",
    "tr": "HTTPS adresi ve giriş bilgileri",
    "lrc": "نشونی HTTPS و اطلاعات ورود",
    "ckb": "ناونیشانی HTTPS و زانیاریی چوونەژوورەوە",
    "ru": "Адрес HTTPS и данные для входа",
    "zh-Hans": "HTTPS 地址和登录信息"
  },
  "فایل یا متن .conf": {
    "en": ".conf file or text",
    "tr": ".conf dosyası veya metni",
    "lrc": "فایل یا متن .conf",
    "ckb": "پەڕگە یان دەقی .conf",
    "ru": "Файл или текст .conf",
    "zh-Hans": ".conf 文件或文本"
  },
  "سرور SSH با تونل TUN": {
    "en": "SSH server with a TUN tunnel",
    "tr": "TUN tünelli SSH sunucusu",
    "lrc": "سرور SSH وا تونل TUN",
    "ckb": "سێرڤەری SSH بە تونێلی TUN",
    "ru": "Сервер SSH с туннелем TUN",
    "zh-Hans": "支持 TUN 隧道的 SSH 服务器"
  },
  "وی‌پی‌ان وصل است": {
    "en": "VPN connected",
    "tr": "VPN bağlı",
    "lrc": "وی‌پی‌ان وصله",
    "ckb": "VPN بەستراوە",
    "ru": "VPN подключён",
    "zh-Hans": "VPN 已连接"
  },
  "در انتظار برقراری اتصال…": {
    "en": "Waiting for connection…",
    "tr": "Bağlantı bekleniyor…",
    "lrc": "منتظر وصل بیین…",
    "ckb": "چاوەڕێی بەستنەوە…",
    "ru": "Ожидание подключения…",
    "zh-Hans": "正在等待连接…"
  },
  "در حال تلاش برای اتصال مجدد…": {
    "en": "Trying to reconnect…",
    "tr": "Yeniden bağlanılıyor…",
    "lrc": "داره دوواره وصل موشه…",
    "ckb": "هەوڵی بەستنەوەی دووبارە…",
    "ru": "Повторное подключение…",
    "zh-Hans": "正在尝试重新连接…"
  },
  "قطع است": {
    "en": "Disconnected",
    "tr": "Bağlantı kesildi",
    "lrc": "قطع هه",
    "ckb": "پەیوەندی پچڕاوە",
    "ru": "Отключено",
    "zh-Hans": "已断开"
  },
  "اتصال برقرار نشد": {
    "en": "Connection failed",
    "tr": "Bağlantı kurulamadı",
    "lrc": "وصل نی‌وِی",
    "ckb": "پەیوەندی نەبەسترا",
    "ru": "Не удалось подключиться",
    "zh-Hans": "连接失败"
  },
  "در این دستگاه در دسترس نیست": {
    "en": "Unavailable on this device",
    "tr": "Bu cihazda kullanılamıyor",
    "lrc": "رو ای دستگاه نیه",
    "ckb": "لەم ئامێرەدا بەردەست نییە",
    "ru": "Недоступно на этом устройстве",
    "zh-Hans": "此设备不可用"
  },
  "وضعیت اتصال تأیید نشده": {
    "en": "Connection status unconfirmed",
    "tr": "Bağlantı durumu doğrulanamadı",
    "lrc": "وضعیت اتصال تأیید نی‌وِی",
    "ckb": "دۆخی پەیوەندی پشتڕاست نەکراوەتەوە",
    "ru": "Состояние подключения не подтверждено",
    "zh-Hans": "连接状态未确认"
  },
  "یه درخواست AmneziaWG هنوز در جریانه.": {
    "en": "An AmneziaWG request is already in progress.",
    "tr": "Bir AmneziaWG isteği zaten işleniyor.",
    "lrc": "یه درخواست AmneziaWG هنوز در جریونه.",
    "ckb": "داواکارییەکی AmneziaWG هێشتا بەردەوامە.",
    "ru": "Запрос AmneziaWG уже выполняется.",
    "zh-Hans": "已有 AmneziaWG 请求正在处理。"
  },
  "کانفیگ AmneziaWG معتبر نیست یا با این هسته سازگار نیست.": {
    "en": "The AmneziaWG configuration is invalid or incompatible with this core.",
    "tr": "AmneziaWG yapılandırması geçersiz veya bu çekirdekle uyumsuz.",
    "lrc": "کانفیگ AmneziaWG معتبر نیه یا وا ای هسته سازگار نیه.",
    "ckb": "ڕێکخستنی AmneziaWG نادروستە یان لەگەڵ ئەم ناوەکەدا ناگونجێت.",
    "ru": "Конфигурация AmneziaWG неверна или несовместима с этим ядром.",
    "zh-Hans": "AmneziaWG 配置无效或与此内核不兼容。"
  },
  "اجازهٔ VPN داده نشد.": {
    "en": "VPN permission was not granted.",
    "tr": "VPN izni verilmedi.",
    "lrc": "اجازه VPN دانه نی‌وِی.",
    "ckb": "مۆڵەتی VPN نەدرا.",
    "ru": "Разрешение VPN не предоставлено.",
    "zh-Hans": "未授予 VPN 权限。"
  },
  "رابط AmneziaWG آماده نشد.": {
    "en": "The AmneziaWG interface could not be initialized.",
    "tr": "AmneziaWG arayüzü başlatılamadı.",
    "lrc": "رابط AmneziaWG آماده نی‌وِی.",
    "ckb": "ڕووکاری AmneziaWG ئامادە نەکرا.",
    "ru": "Не удалось запустить интерфейс AmneziaWG.",
    "zh-Hans": "无法初始化 AmneziaWG 接口。"
  },
  "فایل .ovpn یا تنظیمات امنیتی اون در این نسخه پشتیبانی نمی‌شه.": {
    "en": "This version doesn't support the .ovpn file or its security settings.",
    "tr": "Bu sürüm .ovpn dosyasını veya güvenlik ayarlarını desteklemiyor.",
    "lrc": "ای نسخه فایل .ovpn یا تنظیمات امنیتیش ره پشتیبانی نموکنه.",
    "ckb": "ئەم وەشانە پشتگیری پەڕگەی .ovpn یان ڕێکخستنەکانی ئاسایشی ناکات.",
    "ru": "Эта версия не поддерживает файл .ovpn или его настройки безопасности.",
    "zh-Hans": "此版本不支持该 .ovpn 文件或其安全设置。"
  },
  "نام کاربری و گذرواژه رو کامل وارد کن.": {
    "en": "Enter the full username and password.",
    "tr": "Kullanıcı adını ve parolayı eksiksiz gir.",
    "lrc": "نام کاربری و رمز ره کامل بنویس.",
    "ckb": "ناوی بەکارهێنەر و تێپەڕەوشەکە بە تەواوی بنووسە.",
    "ru": "Введите имя пользователя и пароль полностью.",
    "zh-Hans": "请输入完整的用户名和密码。"
  },
  "سرور OpenVPN اطلاعات ورود رو نپذیرفت.": {
    "en": "The OpenVPN server rejected the credentials.",
    "tr": "OpenVPN sunucusu giriş bilgilerini reddetti.",
    "lrc": "سرور OpenVPN اطلاعات ورود ره قبول نه‌کرد.",
    "ckb": "سێرڤەری OpenVPN زانیاریی چوونەژوورەوەی ڕەت کردەوە.",
    "ru": "Сервер OpenVPN отклонил данные для входа.",
    "zh-Hans": "OpenVPN 服务器拒绝了登录凭据。"
  },
  "گواهی سرور OpenVPN قابل تأیید نیست.": {
    "en": "The OpenVPN server certificate could not be verified.",
    "tr": "OpenVPN sunucusunun sertifikası doğrulanamadı.",
    "lrc": "گواهی سرور OpenVPN تأیید نی‌وِی.",
    "ckb": "بڕوانامەی سێرڤەری OpenVPN پشتڕاست نەکرایەوە.",
    "ru": "Не удалось проверить сертификат сервера OpenVPN.",
    "zh-Hans": "无法验证 OpenVPN 服务器证书。"
  },
  "مهلت اتصال OpenVPN تموم شد.": {
    "en": "The OpenVPN connection timed out.",
    "tr": "OpenVPN bağlantısı zaman aşımına uğradı.",
    "lrc": "مهلت وصل OpenVPN تموم وَی.",
    "ckb": "کاتی بەستنی OpenVPN تەواو بوو.",
    "ru": "Время подключения OpenVPN истекло.",
    "zh-Hans": "OpenVPN 连接超时。"
  },
  "مسیرهای اعلام‌شدهٔ OpenVPN یا رابط تونل پذیرفته نشد.": {
    "en": "The OpenVPN routes or tunnel interface were rejected.",
    "tr": "OpenVPN rotaları veya tünel arayüzü kabul edilmedi.",
    "lrc": "مسیرای OpenVPN یا رابط تونل قبول نی‌وِی.",
    "ckb": "ڕێڕەوەکانی OpenVPN یان ڕووکاری تونێل پەسەند نەکرا.",
    "ru": "Маршруты OpenVPN или интерфейс туннеля отклонены.",
    "zh-Hans": "OpenVPN 路由或隧道接口未被接受。"
  },
  "آدرس سرور، نام کاربری و گذرواژهٔ SSTP رو بررسی کن.": {
    "en": "Check the SSTP server address, username, and password.",
    "tr": "SSTP sunucu adresini, kullanıcı adını ve parolayı kontrol et.",
    "lrc": "نشونی سرور، نام کاربری و رمز SSTP ره چک بکو.",
    "ckb": "ناونیشانی سێرڤەر، ناوی بەکارهێنەر و تێپەڕەوشەی SSTP بپشکنە.",
    "ru": "Проверьте адрес сервера, имя пользователя и пароль SSTP.",
    "zh-Hans": "请检查 SSTP 服务器地址、用户名和密码。"
  },
  "مهلت اتصال SSTP تموم شد.": {
    "en": "The SSTP connection timed out.",
    "tr": "SSTP bağlantısı zaman aşımına uğradı.",
    "lrc": "مهلت وصل SSTP تموم وَی.",
    "ckb": "کاتی بەستنی SSTP تەواو بوو.",
    "ru": "Время подключения SSTP истекло.",
    "zh-Hans": "SSTP 连接超时。"
  },
  "آدرس، اثرانگشت سرور و آدرس TUN یا اطلاعات ورود SSH رو بررسی کن.": {
    "en": "Check the SSH address, server fingerprint, and TUN address or credentials.",
    "tr": "SSH adresini, sunucu parmak izini ve TUN adresini veya giriş bilgilerini kontrol et.",
    "lrc": "نشونی، اثر انگشت سرور و نشونی TUN یا اطلاعات ورود SSH ره چک بکو.",
    "ckb": "ناونیشان، پەنجەمۆری سێرڤەر و ناونیشانی TUN یان زانیاریی چوونەژوورەوەی SSH بپشکنە.",
    "ru": "Проверьте адрес SSH, отпечаток сервера, а также адрес TUN или данные для входа.",
    "zh-Hans": "请检查 SSH 地址、服务器指纹以及 TUN 地址或登录凭据。"
  },
  "اثر انگشت کلید سرور SSH با مقدار واردشده یکی نیست.": {
    "en": "The SSH server key fingerprint does not match.",
    "tr": "SSH sunucu anahtarı parmak izi eşleşmiyor.",
    "lrc": "اثر انگشت کلید سرور SSH وا مقدار داده‌شده یکی نیه.",
    "ckb": "پەنجەمۆری کلیلی سێرڤەری SSH لەگەڵ بەهای نووسراو یەک ناگرێتەوە.",
    "ru": "Отпечаток ключа сервера SSH не совпадает.",
    "zh-Hans": "SSH 服务器密钥指纹不匹配。"
  },
  "کلید خصوصی SSH معتبر نیست یا رمزگذاری‌شده است.": {
    "en": "The SSH private key is invalid or encrypted.",
    "tr": "SSH özel anahtarı geçersiz veya şifreli.",
    "lrc": "کلید خصوصی SSH معتبر نیه یا رمز شده.",
    "ckb": "کلیلی تایبەتی SSH نادروستە یان شفرە کراوە.",
    "ru": "Закрытый ключ SSH недействителен или зашифрован.",
    "zh-Hans": "SSH 私钥无效或已加密。"
  },
  "سرور کانال TUN رو نپذیرفت؛ تنظیمات PermitTunnel و دسترسی حساب رو بررسی کن.": {
    "en": "The server rejected the TUN channel. Check PermitTunnel and account permissions.",
    "tr": "Sunucu TUN kanalını reddetti. PermitTunnel ayarını ve hesap izinlerini kontrol et.",
    "lrc": "سرور کانال TUN ره قبول نه‌کرد. PermitTunnel و دسترسی حساب ره چک بکو.",
    "ckb": "سێرڤەر کەناڵی TUNی ڕەت کردەوە. PermitTunnel و مۆڵەتەکانی هەژمار بپشکنە.",
    "ru": "Сервер отклонил канал TUN. Проверьте PermitTunnel и права учётной записи.",
    "zh-Hans": "服务器拒绝了 TUN 通道。请检查 PermitTunnel 设置和账户权限。"
  },
  "مهلت اتصال SSH تموم شد.": {
    "en": "The SSH connection timed out.",
    "tr": "SSH bağlantısı zaman aşımına uğradı.",
    "lrc": "مهلت وصل SSH تموم وَی.",
    "ckb": "کاتی بەستنی SSH تەواو بوو.",
    "ru": "Время подключения SSH истекло.",
    "zh-Hans": "SSH 连接超时。"
  },
  "آدرس HTTPS سرور، نام کاربری و گذرواژه را بررسی کنید.": {
    "en": "Check the server's HTTPS address, username, and password.",
    "tr": "Sunucunun HTTPS adresini, kullanıcı adını ve parolayı kontrol et.",
    "lrc": "نشونی HTTPS سرور، نام کاربری و رمز ره چک بکو.",
    "ckb": "ناونیشانی HTTPSی سێرڤەر، ناوی بەکارهێنەر و تێپەڕەوشە بپشکنە.",
    "ru": "Проверьте адрес HTTPS, имя пользователя и пароль сервера.",
    "zh-Hans": "请检查服务器的 HTTPS 地址、用户名和密码。"
  },
  "گواهی یا نام میزبان سرور قابل تأیید نیست.": {
    "en": "The certificate or server hostname could not be verified.",
    "tr": "Sertifika veya sunucu ana makine adı doğrulanamadı.",
    "lrc": "گواهی یا نام میزبان سرور تأیید نی‌وِی.",
    "ckb": "بڕوانامە یان ناوی خانەخوێی سێرڤەر پشتڕاست نەکرایەوە.",
    "ru": "Не удалось проверить сертификат или имя хоста сервера.",
    "zh-Hans": "无法验证证书或服务器主机名。"
  },
  "ورود پذیرفته نشد یا سرور مرحلهٔ دیگری از احراز هویت می‌خواهد.": {
    "en": "Sign-in was rejected, or the server requires another authentication step.",
    "tr": "Giriş reddedildi veya sunucu ek bir kimlik doğrulama adımı istiyor.",
    "lrc": "ورود قبول نی‌وِی یا سرور یه مرحله دیگه تأیید هویت مخواد.",
    "ckb": "چوونەژوورەوە ڕەت کرایەوە یان سێرڤەر هەنگاوێکی تری سەلماندنی ناسنامە دەوێت.",
    "ru": "Вход отклонён или сервер требует дополнительной проверки.",
    "zh-Hans": "登录被拒绝，或服务器要求额外的身份验证步骤。"
  },
  "فرم ورود این سرور در پیش‌نمایش AnyConnect پشتیبانی نمی‌شود.": {
    "en": "This server's sign-in form isn't supported in the AnyConnect preview.",
    "tr": "Bu sunucunun giriş formu AnyConnect önizlemesinde desteklenmiyor.",
    "lrc": "فرم ورود ای سرور تو پیش‌نمایش AnyConnect پشتیبانی نموشه.",
    "ckb": "فۆڕمی چوونەژوورەوەی ئەم سێرڤەرە لە پێشبینینی AnyConnect پشتگیری ناکرێت.",
    "ru": "Предварительная версия AnyConnect не поддерживает форму входа этого сервера.",
    "zh-Hans": "AnyConnect 预览版不支持此服务器的登录表单。"
  },
  "اتصال به سرور AnyConnect برقرار نشد.": {
    "en": "Could not connect to the AnyConnect server.",
    "tr": "AnyConnect sunucusuna bağlanılamadı.",
    "lrc": "وصل به سرور AnyConnect برقرار نی‌وِی.",
    "ckb": "پەیوەندی بە سێرڤەری AnyConnect نەبەسترا.",
    "ru": "Не удалось подключиться к серверу AnyConnect.",
    "zh-Hans": "无法连接 AnyConnect 服务器。"
  },
  "تنظیمات IP یا مسیرهای اعلام‌شدهٔ سرور در این نسخه پشتیبانی نمی‌شود.": {
    "en": "This version doesn't support the server's IP settings or advertised routes.",
    "tr": "Bu sürüm sunucunun IP ayarlarını veya bildirdiği rotaları desteklemiyor.",
    "lrc": "ای نسخه تنظیمات IP یا مسیرایی که سرور داده پشتیبانی نموکنه.",
    "ckb": "ئەم وەشانە پشتگیری ڕێکخستنەکانی IP یان ڕێڕەوە ڕاگەیەندراوەکان ناکات.",
    "ru": "Эта версия не поддерживает настройки IP или маршруты сервера.",
    "zh-Hans": "此版本不支持服务器的 IP 设置或通告的路由。"
  },
  "اجازهٔ VPN داده نشد یا مهلت تأیید تمام شد.": {
    "en": "VPN permission was denied or approval timed out.",
    "tr": "VPN izni reddedildi veya onay süresi doldu.",
    "lrc": "اجازه VPN دانه نی‌وِی یا مهلت تأیید تموم وَی.",
    "ckb": "مۆڵەتی VPN نەدرا یان کاتی پەسەندکردن تەواو بوو.",
    "ru": "В доступе к VPN отказано или время подтверждения истекло.",
    "zh-Hans": "VPN 权限被拒绝或确认超时。"
  },
  "مهلت اتصال به سرور AnyConnect تمام شد.": {
    "en": "The AnyConnect server connection timed out.",
    "tr": "AnyConnect sunucusu bağlantısı zaman aşımına uğradı.",
    "lrc": "مهلت وصل به سرور AnyConnect تموم وَی.",
    "ckb": "کاتی بەستن بە سێرڤەری AnyConnect تەواو بوو.",
    "ru": "Время подключения к серверу AnyConnect истекло.",
    "zh-Hans": "连接 AnyConnect 服务器超时。"
  },
  "آماده‌سازی VPN اندروید انجام نشد.": {
    "en": "Android VPN setup failed.",
    "tr": "Android VPN kurulumu başarısız oldu.",
    "lrc": "VPN اندروید آماده نی‌وِی.",
    "ckb": "ئامادەکردنی VPNی ئەندرۆید سەرکەوتوو نەبوو.",
    "ru": "Не удалось настроить VPN Android.",
    "zh-Hans": "Android VPN 设置失败。"
  },
  "خواندن یا ذخیرهٔ امن اطلاعات AnyConnect انجام نشد.": {
    "en": "Could not securely read or save AnyConnect credentials.",
    "tr": "AnyConnect bilgileri güvenli şekilde okunamadı veya kaydedilemedi.",
    "lrc": "اطلاعات AnyConnect امن خونده یا ذخیره نی‌وِی.",
    "ckb": "زانیاریی AnyConnect بە شێوەی پارێزراو نەخوێندرایەوە یان پاشەکەوت نەکرا.",
    "ru": "Не удалось безопасно прочитать или сохранить данные AnyConnect.",
    "zh-Hans": "无法安全读取或保存 AnyConnect 凭据。"
  },
  "اطلاعات ذخیره‌شده برای این آدرس و نام کاربری نیست. رمز را وارد کن.": {
    "en": "Saved credentials don't match this address and username. Enter the password.",
    "tr": "Kayıtlı bilgiler bu adres ve kullanıcı adıyla eşleşmiyor. Parolayı gir.",
    "lrc": "اطلاعات ذخیره‌شده مال ای نشونی و نام کاربری نیه. رمز ره بنویس.",
    "ckb": "زانیاریی پاشەکەوتکراو بۆ ئەم ناونیشان و ناوی بەکارهێنەرە نییە. تێپەڕەوشە بنووسە.",
    "ru": "Сохранённые данные не подходят для этого адреса и имени пользователя. Введите пароль.",
    "zh-Hans": "已保存的凭据与此地址和用户名不匹配。请输入密码。"
  },
  "دسترسی به ذخیره‌سازی رمزگذاری‌شده ممکن نبود.": {
    "en": "Encrypted storage is unavailable.",
    "tr": "Şifreli depolamaya erişilemedi.",
    "lrc": "دسترسی به جای ذخیرهٔ رمز‌شده ممکن نی‌وِی.",
    "ckb": "دەستڕاگەیشتن بە هەڵگرتنی شفرەکراو نەگونجا.",
    "ru": "Нет доступа к зашифрованному хранилищу.",
    "zh-Hans": "无法访问加密存储。"
  },
  "نام یا محتوای مورد ذخیره معتبر نیست.": {
    "en": "The saved item's name or content is invalid.",
    "tr": "Kaydedilen öğenin adı veya içeriği geçersiz.",
    "lrc": "نام یا محتوای مورد ذخیره معتبر نیه.",
    "ckb": "ناو یان ناوەڕۆکی شتی پاشەکەوتکراو نادروستە.",
    "ru": "Имя или содержимое сохранённого элемента недействительно.",
    "zh-Hans": "保存项的名称或内容无效。"
  },
  "لینک ساب باید با http:// یا https:// شروع شود.": {
    "en": "The subscription link must start with http:// or https://.",
    "tr": "Abonelik bağlantısı http:// veya https:// ile başlamalı.",
    "lrc": "لینک اشتراک بایس وا http:// یا https:// شروع بوه.",
    "ckb": "بەستەری ئابوونە دەبێ بە http:// یان https:// دەست پێ بکات.",
    "ru": "Ссылка подписки должна начинаться с http:// или https://.",
    "zh-Hans": "订阅链接必须以 http:// 或 https:// 开头。"
  },
  "سرور ساب لینک را نپذیرفت. اعتبار لینک را بررسی کنید.": {
    "en": "The subscription server rejected the link. Check that the link is valid.",
    "tr": "Abonelik sunucusu bağlantıyı reddetti. Bağlantının geçerliliğini kontrol et.",
    "lrc": "سرور اشتراک لینک ره قبول نه‌کرد. اعتبارش ره چک بکو.",
    "ckb": "سێرڤەری ئابوونە بەستەرەکەی ڕەت کردەوە. دروستیی بەستەر بپشکنە.",
    "ru": "Сервер подписки отклонил ссылку. Проверьте её действительность.",
    "zh-Hans": "订阅服务器拒绝了该链接。请检查链接是否有效。"
  },
  "اتصال HTTPS به سرور ساب برقرار نشد.": {
    "en": "The subscription server's HTTPS connection failed.",
    "tr": "Abonelik sunucusunun HTTPS bağlantısı başarısız oldu.",
    "lrc": "اتصال HTTPS سرور اشتراک جور نه‌بو.",
    "ckb": "پەیوەندی HTTPSی سێرڤەری ئابوونە سەرکەوتوو نەبوو.",
    "ru": "Не удалось установить HTTPS-соединение с сервером подписки.",
    "zh-Hans": "无法与订阅服务器建立 HTTPS 连接。"
  },
  "دسترسی به سرور ساب برقرار نشد.": {
    "en": "The subscription server could not be reached.",
    "tr": "Abonelik sunucusuna ulaşılamadı.",
    "lrc": "به سرور اشتراک دسترسی نی‌وِی.",
    "ckb": "دەست بە سێرڤەری ئابوونە نەگەیشت.",
    "ru": "Сервер подписки недоступен.",
    "zh-Hans": "无法访问订阅服务器。"
  },
  "لینک ساب به یک آدرس دیگر هدایت شد. لینک مستقیم HTTP یا HTTPS را بزنید.": {
    "en": "The subscription link redirected. Use a direct HTTP or HTTPS link.",
    "tr": "Abonelik bağlantısı yönlendirildi. Doğrudan bir HTTP veya HTTPS bağlantısı kullan.",
    "lrc": "لینک اشتراک وِ نشونی دیگه رفت. لینک مستقیم HTTP یا HTTPS ره بزن.",
    "ckb": "بەستەری ئابوونە ئاراستەی ناونیشانێکی تر کرا. بەستەری ڕاستەوخۆی HTTP یان HTTPS بەکار بێنە.",
    "ru": "Ссылка подписки перенаправляет. Используйте прямую ссылку HTTP или HTTPS.",
    "zh-Hans": "订阅链接发生重定向。请使用直接的 HTTP 或 HTTPS 链接。"
  },
  "فهرست ساب بزرگ‌تر از حد مجاز است.": {
    "en": "The subscription list exceeds the size limit.",
    "tr": "Abonelik listesi boyut sınırını aşıyor.",
    "lrc": "لیست اشتراک از اندازهٔ مجاز گپ‌تره.",
    "ckb": "لیستی ئابوونە لە قەبارەی ڕێگەپێدراو زیاترە.",
    "ru": "Список подписки превышает допустимый размер.",
    "zh-Hans": "订阅列表超出大小限制。"
  },
  "قالب ساب پشتیبانی نمی‌شود. لینک خروجی V2Ray یا Xray JSON را امتحان کنید.": {
    "en": "Unsupported subscription format. Try a V2Ray export link or Xray JSON.",
    "tr": "Abonelik biçimi desteklenmiyor. V2Ray dışa aktarma bağlantısını veya Xray JSON biçimini dene.",
    "lrc": "قالب اشتراک پشتیبانی نموشه. لینک خروجی V2Ray یا Xray JSON ره امتحان بکو.",
    "ckb": "شێوازی ئابوونە پشتگیری ناکرێت. بەستەری دەرکردنی V2Ray یان Xray JSON تاقی بکەوە.",
    "ru": "Формат подписки не поддерживается. Попробуйте ссылку экспорта V2Ray или Xray JSON.",
    "zh-Hans": "不支持此订阅格式。请尝试 V2Ray 导出链接或 Xray JSON。"
  },
  "هیچ کانفیگی در این ساب پیدا نشد.": {
    "en": "No profiles were found in this subscription.",
    "tr": "Bu abonelikte profil bulunamadı.",
    "lrc": "هیچ کانفیگی تو ای اشتراک پیدا نی‌وِی.",
    "ckb": "هیچ پرۆفایلێک لەم ئابوونەدا نەدۆزرایەوە.",
    "ru": "В этой подписке нет профилей.",
    "zh-Hans": "此订阅中未找到配置。"
  },
  "نوع لینک یا تنظیمات امنیتی این کانفیگ پشتیبانی نمی‌شود.": {
    "en": "This profile's link type or security settings aren't supported.",
    "tr": "Bu profilin bağlantı türü veya güvenlik ayarları desteklenmiyor.",
    "lrc": "نوع لینک یا تنظیمات امنیتی ای کانفیگ پشتیبانی نموشه.",
    "ckb": "جۆری بەستەر یان ڕێکخستنەکانی ئاسایشی ئەم پرۆفایلە پشتگیری ناکرێت.",
    "ru": "Тип ссылки или настройки безопасности этого профиля не поддерживаются.",
    "zh-Hans": "不支持此配置的链接类型或安全设置。"
  },
  "هستهٔ Xray نتوانست لینک را بخواند. لینک کامل را بررسی کنید.": {
    "en": "Xray could not read the link. Check the full link.",
    "tr": "Xray bağlantıyı okuyamadı. Bağlantının tamamını kontrol et.",
    "lrc": "Xray نتونِس لینک ره بخونه. لینک کامل ره چک بکو.",
    "ckb": "Xray نەیتوانی بەستەرەکە بخوێنێتەوە. بەستەری تەواو بپشکنە.",
    "ru": "Xray не смог прочитать ссылку. Проверьте её полностью.",
    "zh-Hans": "Xray 无法读取链接。请检查完整链接。"
  },
  "لینک خوانده شد، ولی این ترکیب تنظیمات هنوز پشتیبانی نمی‌شود.": {
    "en": "The link was read, but this combination of settings isn't supported yet.",
    "tr": "Bağlantı okundu ancak bu ayar birleşimi henüz desteklenmiyor.",
    "lrc": "لینک خونده وَی، ولی ای ترکیب تنظیمات هنوز پشتیبانی نموشه.",
    "ckb": "بەستەر خوێندرایەوە، بەڵام ئەم تێکەڵەی ڕێکخستنە هێشتا پشتگیری ناکرێت.",
    "ru": "Ссылка прочитана, но такое сочетание настроек пока не поддерживается.",
    "zh-Hans": "链接已读取，但暂不支持此设置组合。"
  },
  "تنظیمات شبکه، برنامه‌ها یا قوانین مسیریابی معتبر نیست.": {
    "en": "The network settings, apps, or routing rules are invalid.",
    "tr": "Ağ ayarları, uygulamalar veya yönlendirme kuralları geçersiz.",
    "lrc": "تنظیمات شبکه، برنامه‌ها یا قانونای مسیریابی معتبر نین.",
    "ckb": "ڕێکخستنەکانی تۆڕ، بەرنامەکان یان یاساکانی ڕێڕەو نادروستن.",
    "ru": "Настройки сети, приложения или правила маршрутизации недействительны.",
    "zh-Hans": "网络设置、应用或路由规则无效。"
  },
  "یکی از پورت‌های پروکسی محلی در حال استفاده‌ست. در تنظیمات پورت رو تغییر بده و دوباره وصل شو.": {
    "en": "A local proxy port is in use. Change the port in Settings and reconnect.",
    "tr": "Bir yerel proxy bağlantı noktası kullanımda. Ayarlardan bağlantı noktasını değiştirip tekrar bağlan.",
    "lrc": "یه پورت پروکسی محلی در حال استفاده‌س. تو تنظیمات پورت ره عوض بکو و دوواره وصل بو.",
    "ckb": "یەکێک لە پۆرتەکانی پرۆکسیی ناوخۆیی بەکار دێت. لە ڕێکخستنەکان پۆرت بگۆڕە و دووبارە ببەستەوە.",
    "ru": "Порт локального прокси занят. Смените порт в настройках и подключитесь снова.",
    "zh-Hans": "本地代理端口已被占用。请在设置中更改端口并重新连接。"
  },
  "درخواست آزمایشی از این مسیر پاسخ نداد.": {
    "en": "No response to the test request over this route.",
    "tr": "Bu rotadaki test isteği yanıtlanmadı.",
    "lrc": "درخواست تست از ای مسیر جواب نه‌دا.",
    "ckb": "داواکاریی تاقیکردنەوە لەم ڕێڕەوە وەڵامی نەدا.",
    "ru": "Тестовый запрос по этому маршруту остался без ответа.",
    "zh-Hans": "此路由未响应测试请求。"
  },
  "برای تست کانفیگ، اول تونل را قطع کنید.": {
    "en": "Disconnect the tunnel before testing the profile.",
    "tr": "Profili test etmeden önce tüneli kes.",
    "lrc": "واسه تست کانفیگ اول تونل ره قطع بکو.",
    "ckb": "پێش تاقیکردنەوەی پرۆفایل تونێلەکە بپچڕێنە.",
    "ru": "Отключите туннель перед проверкой профиля.",
    "zh-Hans": "请先断开隧道，再测试配置。"
  },
  "کانفیگ WireGuard معتبر نیست.": {
    "en": "The WireGuard configuration is invalid.",
    "tr": "WireGuard yapılandırması geçersiz.",
    "lrc": "کانفیگ WireGuard معتبر نیه.",
    "ckb": "ڕێکخستنی WireGuard نادروستە.",
    "ru": "Конфигурация WireGuard недействительна.",
    "zh-Hans": "WireGuard 配置无效。"
  },
  "اطلاعات پروفایل معتبر نیست.": {
    "en": "The profile details are invalid.",
    "tr": "Profil bilgileri geçersiz.",
    "lrc": "اطلاعات پروفایل معتبر نیه.",
    "ckb": "زانیارییەکانی پرۆفایل نادروستن.",
    "ru": "Данные профиля недействительны.",
    "zh-Hans": "配置信息无效。"
  },
  "این پروتکل در این دستگاه در دسترس نیست.": {
    "en": "This protocol is unavailable on this device.",
    "tr": "Bu protokol bu cihazda kullanılamıyor.",
    "lrc": "ای پروتکل رو ای دستگاه نیه.",
    "ckb": "ئەم پرۆتۆکۆلە لەم ئامێرەدا بەردەست نییە.",
    "ru": "Этот протокол недоступен на данном устройстве.",
    "zh-Hans": "此设备不支持该协议。"
  },
  "یک درخواست VPN هنوز در حال انجام است.": {
    "en": "A VPN request is already in progress.",
    "tr": "Bir VPN isteği zaten işleniyor.",
    "lrc": "یه درخواست VPN هنوز در جریونه.",
    "ckb": "داواکارییەکی VPN هێشتا بەردەوامە.",
    "ru": "Запрос VPN уже выполняется.",
    "zh-Hans": "已有 VPN 请求正在处理。"
  },
  "اول VPN فعلی را قطع کنید.": {
    "en": "Disconnect the current VPN first.",
    "tr": "Önce mevcut VPN bağlantısını kes.",
    "lrc": "اول VPN فعلی ره قطع بکو.",
    "ckb": "سەرەتا VPNی ئێستا بپچڕێنە.",
    "ru": "Сначала отключите текущий VPN.",
    "zh-Hans": "请先断开当前 VPN。"
  },
  "مهلت تأیید VPN تمام شد.": {
    "en": "VPN approval timed out.",
    "tr": "VPN onay süresi doldu.",
    "lrc": "مهلت تأیید VPN تموم وَی.",
    "ckb": "کاتی پەسەندکردنی VPN تەواو بوو.",
    "ru": "Время подтверждения VPN истекло.",
    "zh-Hans": "VPN 确认超时。"
  },
  "حذف پروفایل تأیید نشد؛ در تنظیمات VPN اندروید بررسی کنید.": {
    "en": "Profile removal was not confirmed. Check Android VPN settings.",
    "tr": "Profilin kaldırıldığı doğrulanamadı. Android VPN ayarlarını kontrol et.",
    "lrc": "پاک کردن پروفایل تأیید نی‌وِی. تنظیمات VPN اندروید ره چک بکو.",
    "ckb": "سڕینەوەی پرۆفایل پشتڕاست نەکرایەوە. ڕێکخستنەکانی VPNی ئەندرۆید بپشکنە.",
    "ru": "Удаление профиля не подтверждено. Проверьте настройки VPN Android.",
    "zh-Hans": "未确认已删除配置。请检查 Android VPN 设置。"
  }
};
