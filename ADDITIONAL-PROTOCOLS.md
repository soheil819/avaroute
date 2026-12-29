# Additional Android VPN engines

> Android 3.0.1 includes the following implementations when native capability checks pass. For the full release matrix and actual validation scope, see [README.md](README.md) and [RELEASE-3.0.1.md](RELEASE-3.0.1.md). The earlier preview notes below retain historical validation boundaries.

The client only offers a protocol when its native capability check succeeds.
Only one Android VPN is started at a time. Configuration and login fields in
these additional engines are transient; this work does not change the separate
Xray or explicitly requested AnyConnect storage behavior.

| Client | Configuration and compatibility boundary |
|---|---|
| OpenVPN | OpenVPN 3 client core. Import or paste one self-contained TUN `.ovpn`. CA, certificate and key material should be inline, and server certificate verification remains enabled. TAP, external plugins/scripts, compression and external browser authentication are not enabled. |
| SSTP | SSTP over verified TLS (TLS 1.2/1.3), with the pinned upstream SSTP/PPP engine. Enter the endpoint and credentials. This is not plain PPP or an HTTP proxy. |
| AmneziaWG | Official pinned AmneziaWG Android and Go core, in its own application process. Insert a compatible AmneziaWG `.conf` with the parameters from the actual gateway. The regular WireGuard engine is unchanged. |
| SSH VPN (manual IP TUN) | True OpenSSH point-to-point IP TUN. The expected SSH host-key SHA-256 fingerprint is mandatory. The server must already allow the authenticated account to open a tunnel and must provision its tunnel address and forwarding. |
| SSH proxy (MMD/Rebecca subscriptions and standalone `ssh://`) | Separate SSH `direct-tcpip` SOCKS+UDPGW engine, not PermitTunnel. The negotiated host fingerprint must be independently verified before authentication. TCP and UDPGW (server loopback port 7300) are exercised by the synthetic native bridge test. |
| SoftEther via SSTP | Explicitly labeled compatibility mode, not the native SoftEther protocol. Import a complete `softether://` link advertising `sstp=1` and credentials with the actual hub; PPP receives `username@hub`. The current engine requires the endpoint DNS name to match any exported SNI and must verify the server certificate. No insecure or self-signed fallback. |
| L2TP/IPsec | Experimental app-owned IKEv1/ESP transport over UDP NAT-T with L2TP/PPP and a native VPN TUN (Android 8+). Manual or complete validated Rebecca/MMD profiles with PSK and standard ports. No bare L2TP fallback. An independent real IKE/ESP/L2TP/PPP gateway probe passed later; still experimental and not a guarantee of other gateways, devices or long-session stability. See `L2TP-IPSEC-NOTES.md`. |

Builds are local previews; no gateway is changed or deployed. A visible
Android VPN interface is not independent proof of a functioning remote gateway.
