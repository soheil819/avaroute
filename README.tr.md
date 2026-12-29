<img src="assets/avatun-logo.png" alt="AvaRoute" width="104">

# AvaRoute 3.0.2 — Android VPN, DNS tünelleri, bölünmüş tünelleme ve proxy

[English](README.md) · [فارسی](README.fa.md) · **Türkçe** · [لری خرم‌آبادی](README.lrc.md) · [کوردیی موکریانی](README.ckb.md) · [Русский](README.ru.md) · [简体中文](README.zh-Hans.md) · [APK indir](https://github.com/soheil819/avaroute/releases/latest) · [Resmî web sitesi](https://soheil819.github.io/avaroute/tr/)

> 3.0.2 kararlılık düzeltmesi: durum sorguları artık etkin olmayan VPN motorlarını başlatmıyor. Daria’da VLESS yeniden bağlantısı ve trafik doğrulandı; ilgili Xiaomi modeli yeniden test edilmedi. [3.0.2](RELEASE-3.0.2.md) · [APK](https://github.com/soheil819/avaroute/releases/tag/v3.0.2).

AvaRoute (eski adıyla Avaclient), bağımsız bağlantı motorlarına sahip ücretsiz ve açık kaynaklı bir Android VPN/proxy istemcisidir. Kendi profilinizi veya abonelik bağlantınızı kullanın; uygulama VPN hesabı, abonelik veya aktarma sunucusu sağlamaz. [AvaMeshSystem](https://github.com/soheil819/avameshsystem) yönetimi isteğe bağlıdır.

## 3.0.1: protokoller ve taşıma yöntemleri

| Motor | Desteklenen profiller ve sınırlar |
| --- | --- |
| **Xray / V2Ray** | VLESS (uyumlu şifreli VLESS dahil), VMess, Trojan, Shadowsocks (SS), SOCKS/SOCKS5, Hysteria2 (Hy2), MASQUE, Xray WireGuard. Profile göre TCP/RAW, WebSocket, gRPC, XHTTP/SplitHTTP, HTTP Upgrade, HTTP/2, mKCP; TLS ve REALITY. Rebecca/rb-panel MASQUE doğrulanmış HTTP/2 kullanır, diğer dışa aktarımlar ALPN'lerini korur. |
| **WireGuard, AmneziaWG, Hysteria2** | Ayrı yerel motorlar; ayrıca Xray WireGuard profili. Hysteria2 yerel motorunda TLS doğrulaması, sertifika sabitleme ve Salamander. |
| **AvaSing** | AnyTLS, TUIC, ShadowTLS (Shadowsocks taşıyıcısı), Mieru, TrustTunnel (H2/H3), ShadowQUIC, Sudoku. |
| **NaiveProxy** | Cronet HTTPS/TCP; DNS tünel içinden TCP ile gider. Android QUIC modu etkin değildir. |
| **WSTunnel / Stunnel / Stealth** | TLS doğrulamalı uyumlu TCP SOCKS köprüleri; rastgele iç tünel ve DNS dışı UDP yok. |
| **DNS tünelleri** | Bağımsız DNSTT, VayDNS, SlipStream, MasterDNS/StormDNS, CottenDNS/CottenMax, Soar. CottenDNS, MasterDNS ve Soar için WhiteDNS v1 Base64URL JSON. Uyumlu IP çözümleyici, DNSTT/VayDNS için DoH/DoT, CottenDNS için auto/UDP/TCP. CottenMax genel UDP aktaramaz. |
| **OpenVPN** | İçeriği tam TUN `.ovpn`, TCP/UDP; TAP yok. |
| **AnyConnect** | OpenConnect ile uyumlu Cisco AnyConnect CSTP/HTTPS; tarayıcı SSO ya da istemci sertifikasıyla giriş yok. |
| **IKEv2/IPsec ve L2TP/IPsec** | Sistem IKEv2, Android 11+, EAP-MSCHAPv2 ve sertifika doğrulaması. IKEv1/PSK tabanlı ayrı L2TP/IPsec motoru Android 8+'da deneysel; yalın L2TP yok. |
| **SSTP / SoftEther** | TLS doğrulamalı SSTP; SoftEther yalnızca uyumlu SSTP modu, hub ve kimlik bilgileri ile. Yerel SoftEther protokolü değildir. |
| **SSH** | OpenSSH IP TUN, tünel yetkisi ve doğrulanmış host anahtarı gerekir. Uyumlu tekil/Rebecca/MMD profilleri için ayrı SSH SOCKS+UDPGW. |

**Just DNS ve SmartDNS** yalnızca DNS'tir; **MTProto** yalnızca Telegram içindir; **PPTP desteklenmez**. Eksik/uyumsuz profil listede görülse bile bağlantı için seçilemeyebilir. TUIC ve ShadowQUIC test edilen mobil ağda güvenilir değildi; DNSTT, VayDNS ve SlipStream laboratuvarda doğrulandı, eşdeğer canlı Rebecca sunucusu doğrulaması yoktur. Belirli bir profilin desteklenmesi her sunucu, ABI ve ağda bağlantı garantisi değildir.

## Özellikler

- **GPS spoof:** İsteğe bağlı, varsayılan kapalı. Android geliştirici seçeneklerinde AvaRoute'u sahte konum uygulaması olarak seçip izin vererek konumu VPN çıkışıyla eşleştirin. Bazı uygulamalar sahte konumu kabul etmeyebilir; algılanamaz olduğu iddia edilmez.
- **Time spoof (deneysel saat dilimi):** VPN çıkışına göre yalnızca saat dilimini ayarlar; sistemin saati/tarihi değişmez. Wi-Fi üzerinde Wireless debugging, açık eşleştirme ve doğrulanmış yerel bağlantı portu gerekir; yalnızca mobil veriyle otomatik çalışmaz. Erişim sürüyorsa bağlantıyı kesme/devre dışı bırakma eski saat dilimini geri yükler. [Kurulum ve sınırlar](TIMEZONE-KILL-PROXY-PREVIEW.md).
- **Uygulamaya göre yönlendirme:** Uyumlu motorlarda tümü, yalnızca seçilenler veya seçilenler hariç tüm uygulamalar; Xray alan/IP için doğrudan, proxy ve engelleme kuralları. Sistem IKEv2 özel uygulama filtrelerini desteklemez.
- **Yerel proxy ve hotspot/LAN:** `127.0.0.1` üzerinde ayarlanabilir SOCKS5 ve HTTP CONNECT; isteğe bağlı özel ağ erişimi kapalı gelir, geçici kullanıcı/parola kullanır. İkinci cihazda proxy elle ayarlanır. Android 11+ LAN ve Xray dışı VPN bağlantısı doğrulanmış egress gerektirir; AvaRoute filtreye dahil olmalıdır. Şeffaf tethering, UDP aktarımı veya doğrudan bypass yok; bazı cihazlar hotspot arayüzünü göstermez. [LAN rehberi](LAN-PROXY.md).
- **Kill Switch:** Android Always-on VPN / Block connections without VPN, isteğe bağlı ve kapalı; sistem ayarlarında onaylayın. VPN kesilirse internet bloke kalabilir; bazı cihazlar kilit durumunu bildiremez.
- **Profil ve abonelik:** Tekil paylaşım linki, HTTPS aboneliği, uyumlu Xray JSON, QR tara/oluştur. Rebecca/rb-panel ham/Base64/JSON + /info, MMD, PasarGuard biçimi ve Remnawave, 3x-ui gibi uyumlu dışa aktarımlar. Sunucu biçimine bağlıdır; rastgele Clash veya sing-box dosyaları çalıştırılmaz.
- **Düzenleme:** Tekil/abonelik profilini uzun basarak isim, uç nokta, port ve tam Xray JSON (DNS, rotalar, outbounds, loopback inbounds) düzenleyin; VPN, istatistik ve log kontrolleri korunur. Normal abonelik değişiklikleri yenilemede sıfırlanır; seçilen DNS tüneli çözümleyici/taşıma ayarı korunur.
- **Test all ve trafik:** Karma motorlarda toplu HTTP gecikmesi (ICMP değil), Quick Settings, canlı trafik, cihazda 60 günlük özel geçmiş, eşleştirilmiş telefon/sunucu grafikleri, yüzde farkı, özel tarih aralığı, CSV, manuel sunucu raporu ve karşılaştırmayı sıfırlama. Aboneliğin bilinen kota/süre kartı güncellenir; eski/bilinmeyen veri işaretlenir. [Tanılama](DEBUG-TRAFFIC.md) ve [manuel rapor](MANUAL-TRAFFIC.md); fatura kanıtı değildir.
- **HWID:** Abonelik sağlayıcısına özgü sabit takma kimlik; IMEI, seri numarası ve Android ID kullanılmaz. Remnawave, PasarGuard ve 3x-ui standart başlıklarıyla uyumlu; cihaz sınırı aşılmaz. [HWID rehberi](HWID.md).
- **Arayüz:** Açık/koyu görünüm ve temalar, sağdan sola diller, daha kararlı durum ekranı, duyarlı kart ve grafikler. İngilizce, Farsça, Türkçe, Khorramabadi Lorcası, Mukriyan Kürtçesi, Rusça ve Basitleştirilmiş Çince.
- **AvaMeshSystem Manager:** Yetkili panel hesabıyla sunucu, kaynak, Mesh, tünel, HAProxy TCP yönlendirmeleri ve yönetici hesabı yönetimi; VPN için panel şart değildir.

## Kurulum ve güncellemeler

Android 7+ (API 24); motorların ek gereksinimleri olabilir. [3.0.2 (45)](https://github.com/soheil819/avaroute/releases/tag/v3.0.2) için ARM/armeabi-v7a, ARM64/arm64-v8a, x86, x86_64 veya Universal APK seçin; SHA256SUMS.txt'yi kontrol edin. Güvenilir profil/abonelik içe aktarın, Android VPN iznini onaylayın. 1.6.23/2.1.1 sürümleri doğrudan güncellenebilir. 1.6.22 veya daha eski sürümde uygulama kimliği değiştiğinden silmeden önce link, profil, ayar ve kimlik bilgilerini güvenli şekilde yedekleyin; sonra yeni APK'yı kurup aboneliği tekrar ekleyin.

macOS 13+ Intel ve Apple Silicon için ayrı [macOS 0.13.5 önizleme](https://github.com/soheil819/avaroute/releases/tag/macos-v0.13.5) yerel proxy kullanır; cihaz çapında Android VPN değildir. [Mac belgeleri](macos/README.md).

## Teknik belgeler

[Sürüm notları ve test kapsamı](RELEASE-3.0.1.md) · [Android uyumluluğu](docs/ANDROID-COMPATIBILITY.md) · [DNS motorları](native/avadns/README.md) · [Ek protokoller](ADDITIONAL-PROTOCOLS.md) · [L2TP/IPsec](L2TP-IPSEC-NOTES.md) · [WireGuard](WIREGUARD-CLIENT.md) · [AnyConnect](ANYCONNECT-PREVIEW.md) · [Kaynak koddan derleme](README.md#build-from-source) · [Yerel bağımlılıklar](docs/NATIVE-BUILDS.md) · [Güncelleme sözleşmesi](ANDROID-UPDATES.md).

AvaRoute'un özgün kaynakları [MIT](LICENSE), üçüncü taraf bileşenler kendi lisansları altındadır. [Bildirimler](THIRD_PARTY_NOTICES.md) ve [güvenlik politikası](SECURITY.md). Gerçek profil, abonelik linki, parola veya anahtarları herkese açık Issue'da paylaşmayın.
