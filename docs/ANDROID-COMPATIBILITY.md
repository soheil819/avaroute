# Android compatibility

AvaRoute requires Android 7.0 (API 24) or newer. Install the APK matching the **OS ABI**, not the CPU marketing specification: ARM is `armeabi-v7a`, ARM64 is `arm64-v8a`, and X86/X86_64 are the Intel ABIs. The Universal APK contains all four. A 64-bit CPU can run a 32-bit Android OS (for example Galaxy J7 2016).

| Feature / engine | Minimum platform policy |
|---|---|
| Xray / Just DNS | API 24, all four packaged ABIs |
| WireGuard / AmneziaWG | API 24; AmneziaWG also checks its native runtime |
| OpenVPN / AnyConnect / SSTP | API 24; native engines must successfully report capability |
| SSH TUN / MMD SSH | API 26; all packaged ABIs, MMD SSH checks its isolated runtime |
| Experimental L2TP/IPsec | API 26; later real-gateway IKE/ESP/L2TP/PPP probe passed, still experimental ([scope](../L2TP-IPSEC-NOTES.md)) |
| System IKEv2 | API 30 and platform IPsec tunnel feature; detailed platform status requires API 33 |
| Verified VPN exit-country lookup | API 33; hidden on earlier versions rather than guessing |
| Generic VPN-bound proxy and private LAN/hotspot proxy | API 30+; compatible app-owned VPN and verified routing; hotspot interface availability depends on OS/device |
| GPS spoof / experimental exit time-zone sync | Optional Android mock-location setup and permissions; automatic time-zone sync needs Wi-Fi and local Wireless debugging with verified port (not cellular only) |

The 1.6.22 changes guard platform IKEv2 registration before Java reflection, remove outdated ARM64-only checks, backport standard Java time APIs used by WireGuard/AWG and restrict VPN owner-UID inspection to API 30+. Native library loading and server settings can still differ by device. No claim is made that every protocol has been live-tested on every ABI and Android version.

## Regression coverage

- `tests/check-legacy-ikev2.cjs`: pre-API-30 native lookup is never attempted, modern lookup preserved.
- `tests/check-xray-capabilities.sh`: all four packaged ABIs, unsupported ABI and API 23 boundary.
- `tests/check-comparison-monitor.sh` and `tests/check-daily-traffic-db.py`: active comparison reset, stale sample fencing, preservation of phone/manual history.
- Physical Galaxy J7 (SM-J710F, Android 8.1, 32-bit ARM): startup, subscription import and Xray connection were verified during development of this fix. The phone reached a validated VPN and completed a latency measurement.
