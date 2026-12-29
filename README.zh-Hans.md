<img src="assets/avatun-logo.png" alt="AvaRoute" width="104">

# AvaRoute 3.0.2 — Android VPN、DNS 隧道、分应用路由与代理

[English](README.md) · [فارسی](README.fa.md) · [Türkçe](README.tr.md) · [لری خرم‌آبادی](README.lrc.md) · [کوردیی موکریانی](README.ckb.md) · [Русский](README.ru.md) · **简体中文** · [下载 APK](https://github.com/soheil819/avaroute/releases/latest) · [官方网站](https://soheil819.github.io/avaroute/zh-Hans/)

> 3.0.2 稳定性修复：状态轮询不再启动未启用的 VPN 引擎。已在 Daria 上验证 VLESS 重连和流量；尚未在出现问题的 Xiaomi 机型上复测。 [3.0.2](RELEASE-3.0.2.md) · [APK](https://github.com/soheil819/avaroute/releases/tag/v3.0.2).

AvaRoute（原名 Avaclient）是免费、开源的 Android 多引擎 VPN 与代理客户端。请使用自己的连接配置或订阅链接；应用不附带 VPN 账号、订阅或中转服务器。也可选择管理自己的 [AvaMeshSystem](https://github.com/soheil819/avameshsystem) 面板。

## 3.0.1：完整协议与传输支持

| 引擎 | 支持的配置与限制 |
| --- | --- |
| **Xray / V2Ray** | VLESS（包括兼容的加密 VLESS）、VMess、Trojan、Shadowsocks (SS)、SOCKS/SOCKS5、Hysteria2 (Hy2)、MASQUE、Xray WireGuard。根据配置支持 TCP/RAW、WebSocket、gRPC、XHTTP/SplitHTTP、HTTP Upgrade、HTTP/2、mKCP、TLS、REALITY。Rebecca/rb-panel 的 MASQUE 使用已验证的 HTTP/2，其他导入保留各自的 ALPN。 |
| **WireGuard、AmneziaWG、Hysteria2** | 独立原生引擎；另有 Xray WireGuard 配置。原生 Hysteria2 支持 TLS 验证、证书固定与 Salamander。 |
| **AvaSing** | AnyTLS、TUIC、ShadowTLS（Shadowsocks 载体）、Mieru、TrustTunnel (H2/H3)、ShadowQUIC、Sudoku。 |
| **NaiveProxy** | Cronet HTTPS/TCP；DNS 通过隧道内 TCP 传输，Android QUIC 模式未启用。 |
| **WSTunnel / Stunnel / Stealth** | 兼容的 TLS 验证 TCP SOCKS 桥接；不支持任意内层隧道或非 DNS UDP。 |
| **DNS 隧道** | 独立 DNSTT、VayDNS、SlipStream、MasterDNS/StormDNS、CottenDNS/CottenMax、Soar。CottenDNS、MasterDNS、Soar 可导入 WhiteDNS v1 Base64URL JSON。支持兼容的 IP 解析器，DNSTT/VayDNS 支持 DoH/DoT，CottenDNS 支持 auto/UDP/TCP；CottenMax 不转发任意 UDP。 |
| **OpenVPN** | 完整内嵌 TUN `.ovpn` 文件，TCP/UDP；不支持 TAP。 |
| **AnyConnect** | 通过 OpenConnect 连接兼容 Cisco AnyConnect 的 CSTP/HTTPS 网关；不支持浏览器 SSO 或客户端证书登录。 |
| **IKEv2/IPsec、L2TP/IPsec** | Android 11+ 系统 IKEv2，EAP-MSCHAPv2 及服务器证书验证。Android 8+ 独立免 root IKEv1/PSK L2TP/IPsec 为实验功能；不支持裸 L2TP。 |
| **SSTP / SoftEther** | TLS 验证 SSTP；SoftEther 仅兼容 SSTP 模式，需 Hub 与凭据，不是原生 SoftEther 协议。 |
| **SSH** | OpenSSH IP TUN 需服务端授权及核验主机密钥指纹；兼容 Rebecca/MMD 与完整单独配置可使用独立 SSH SOCKS+UDPGW。 |

**Just DNS 和 SmartDNS** 仅处理 DNS；**MTProto** 仅供 Telegram 使用；**PPTP 不支持**。不完整或不兼容的条目可能可见，但不可连接。TUIC、ShadowQUIC 在已测试的蜂窝网络路径上未能稳定验证；DNSTT、VayDNS、SlipStream 仅有实验室测试，未进行等效的真实 Rebecca 网关验证。支持协议不等于保证所有网关、ABI 和网络都可连接。

## 主要功能

- **GPS spoof（模拟位置）**：可选且默认关闭，需在 Android 开发者选项中明确指定 AvaRoute 为模拟位置信息应用并授权，可将模拟位置与 VPN 出口位置同步。某些应用不接收模拟位置，不保证无法检测。
- **Time spoof（实验性时区同步）**：仅调整出口对应的时区，不修改系统时钟或日期。需 Wi-Fi、Wireless debugging、明确本地配对并验证连接端口；仅使用蜂窝网络时不支持自动同步。断开或关闭后，若本地连接仍有效，则恢复此前时区。[设置和限制](TIMEZONE-KILL-PROXY-PREVIEW.md)。
- **分应用路由**：兼容引擎支持全部、仅选定或排除选定应用；Xray 还支持按域名/IP 直连、代理或阻止。Android 系统 IKEv2 不支持自定义应用过滤。
- **本地代理、局域网/热点**：可配置 `127.0.0.1` SOCKS5 与 HTTP CONNECT 端口；默认关闭的私有 LAN/热点共享使用临时用户名和密码，第二台设备须手动设置代理。LAN 和非 Xray VPN 绑定代理需要 Android 11+、有效 VPN 路由且 AvaRoute 本身包含在应用过滤中。无透明热点转发、UDP 转发或直连回退；部分设备无法识别热点网卡。[LAN 指南](LAN-PROXY.md)。
- **Kill Switch**：利用 Android Always-on VPN 和 Block connections without VPN，默认关闭，需在系统设置确认。VPN 断开后网络可能保持阻断；部分设备无法报告锁定状态。
- **导入与订阅**：单独分享链接、HTTPS 订阅、兼容 Xray JSON、QR 扫描与导出。Rebecca/rb-panel 文本/Base64/JSON 与 /info、MMD、PasarGuard 格式，以及 Remnawave、3x-ui 等兼容面板导出。实际兼容性依赖配置格式；不允许运行任意 Clash 或 sing-box 配置。
- **配置编辑**：长按单独或订阅内配置，修改名称、地址、端口与完整 Xray JSON（DNS、路由、outbounds、loopback inbounds），VPN、统计和日志管理仍受保护。普通订阅编辑在刷新时重置，但用户选定的 DNS 隧道解析器/传输设置会保留。
- **Test all、诊断和流量**：混合引擎批量 HTTP 延迟测试（非 ICMP）、Quick Settings 快捷开关、实时流量、设备私有 60 天历史、手机/服务器匹配图表、差异百分比、自定义日期、CSV、手动服务器报告、独立重置对比记录。首页订阅卡刷新已知剩余额度/时间并标记过时或未知数据。[流量诊断](DEBUG-TRAFFIC.md) · [手动报告](MANUAL-TRAFFIC.md)，不作为账单审计证据。
- **HWID 与隐私**：为每个订阅提供方生成稳定安装伪标识，支持 Remnawave、PasarGuard、3x-ui 标准标头；不使用 IMEI、硬件序列号、Android ID，也不绕过设备数量限制。[HWID 详情](HWID.md)。
- **界面**：浅色/深色外观及主题、自适应卡片、图表与编辑器、更稳定的状态更新和 RTL。英语、波斯语、土耳其语、霍拉马巴德卢尔语、穆克里亚尼库尔德语、俄语、简体中文。
- **AvaMeshSystem 管理**：使用获授权的面板账号查看服务器、资源、Mesh、隧道、HAProxy TCP 转发、代理线路及管理员。普通 VPN 不依赖面板。

## 安装与更新

Android 7+（API 24），部分引擎有额外要求。[3.0.2 (45)](https://github.com/soheil819/avaroute/releases/tag/v3.0.2) 提供 ARM/armeabi-v7a、ARM64/arm64-v8a、x86、x86_64 和 Universal APK，按 Android 系统 ABI 选择，检查 SHA256SUMS.txt。导入可信配置/订阅并确认 Android VPN 授权。1.6.23/2.1.1 可直接更新；1.6.22 及更旧版本需先安全备份订阅链接、配置、凭据、设置，再卸载安装新 APK 并重新导入。

另有适用于 macOS 13+、Intel 与 Apple Silicon 的 [macOS 0.13.5 预览版](https://github.com/soheil819/avaroute/releases/tag/macos-v0.13.5)；使用本地代理引擎，不是 Android 式全设备 VPN。[Mac 文档](macos/README.md)。

## 技术文档

[版本说明与验证范围](RELEASE-3.0.1.md) · [Android 兼容性](docs/ANDROID-COMPATIBILITY.md) · [DNS 引擎](native/avadns/README.md) · [其他协议](ADDITIONAL-PROTOCOLS.md) · [L2TP/IPsec](L2TP-IPSEC-NOTES.md) · [WireGuard](WIREGUARD-CLIENT.md) · [AnyConnect](ANYCONNECT-PREVIEW.md) · [源码构建](README.md#build-from-source) · [原生依赖](docs/NATIVE-BUILDS.md) · [APK 更新](ANDROID-UPDATES.md)。

原始 AvaRoute 源文件采用 [MIT](LICENSE)；第三方组件采用各自许可证，见[第三方声明](THIRD_PARTY_NOTICES.md)。不要在公开 Issue 中提交真实配置、私有订阅链接、访问凭据或密钥；见[安全政策](SECURITY.md)。
