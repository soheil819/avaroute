# AvaRoute 2.1.1 — optional features

Time-zone sync, exit GPS and Kill Switch are optional. Automatic exit time-zone adjustment is experimental and may not work on every Android device.

## Time zone

- The system clock and date are not modified; the time-zone ID and automatic-zone setting are saved for restoration. Android location-based time-zone detection can independently follow the mock GPS location when it is on.
- The built-in, loopback-only Wireless debugging pairing path uses explicit user pairing. The pairing dialog port and the normal connection port are different. Keep the dialog open while entering its code (split-screen or the optional pairing notification). Notification pairing accepts the temporary pairing port and six-digit code separated by a space, uses a five-minute, one-shot explicit reply intent, and never saves the pairing code. The app does not persist the pairing code. Pairing and verification now report progress, success, and safe error categories beside their buttons and in an alert.
- Physical-device validation passed for notification pairing, local access, Tehran → Helsinki on VPN connect and Tehran restoration on disconnect. To repeat: pair, verify the connection port, connect to a different time zone, verify automatic zone is disabled only when the app actually applies an override, switch exits, then disconnect or disable sync and verify restoration. If access disappears during restore, reconnect or use the manual instructions.

**Important:** automatic time-zone changes require Wi-Fi and Wireless debugging to remain enabled. Disabling Wi-Fi can disable Wireless debugging and reopening Wi-Fi does not necessarily restart it; the normal connection port may also change. Turn Wireless debugging back on, enter the new connection port and verify access. The paired identity can normally be reused. Cellular-only automatic time-zone operation is not supported. If local access is lost before restoration, restore the previous zone in Android settings.

## Kill Switch

- Optional, initially off; the app opens Android VPN settings and reads the real Always-on VPN / Block connections without VPN state from the OS. There is no app-only flag pretending the network is locked.
- User confirmation is required in Android settings. While enabled, the OS blocks non-VPN app traffic; intentionally disconnecting can leave the phone offline. Turn off Block connections without VPN to restore ordinary connectivity. Split-route and Just DNS behavior differs under lockdown; use full-tunnel VPN.
- Android may restart an always-on service. The coordinator attempts only supported previously saved full VPN profiles, never toggles a connected tunnel off, and prompts the user to connect manually if the profile cannot be restored. It does not create a fake connected interface.
- Platform lock enforcement, reboot behavior, and multi-core physical-device behavior require real Android validation. No automatic changes are made to the user's system security policy during installation.

## Local proxy

- The settings are now under App traffic. Xray retains its existing integrated inbounds. Non-Xray full VPN engines use a loopback-only SOCKS5 + HTTP CONNECT listener, with outgoing DNS/socket access explicitly bound to a verified app-owned VPN. If ownership, DNS or routing cannot be verified, requests fail closed and live connections are closed on VPN change.
- Generic proxy requires Android 11 or later. Include AvaRoute in per-app routing; destinations and any used DNS server must be covered by VPN routes. Just DNS is not a full VPN and is excluded. No arbitrary direct-network fallback is used by this generic proxy. Xray’s configured routing rules still apply.
- A focused JVM integration fixture covers the nine non-Xray engine labels and tests actual loopback echo sockets using a simulated Android Network API; it is not proof of live connectivity through every remote gateway.
