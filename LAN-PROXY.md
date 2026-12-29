# Optional authenticated hotspot / LAN proxy (Android)

Default: disabled. In **Settings → App traffic → Local proxy**, enable the
local proxy and the **Hotspot / LAN access** switch, then save. With a routed
VPN connected and an eligible private Wi-Fi/hotspot interface available, the
screen displays its IPv4 address, HTTP and SOCKS5 port, and temporary username
and password. Configure those values manually as a proxy on the other device.
SOCKS5 CONNECT and HTTP proxy/CONNECT are TCP-only; there is no transparent
tethering, automatic hotspot route, UDP relay, NAT/iptables, root requirement,
or support for Just DNS as a traffic tunnel.

The extra listener is separate from the existing 127.0.0.1 proxy. It uses
only exact identified RFC1918 Wi-Fi/tether IPv4 addresses with a bounded
subnet, not wildcard, public WAN, cellular, USB or arbitrary VPN interfaces.
It rejects sources outside the matching private subnet (and network/broadcast
addresses). Every LAN client must use the generated per-session RFC1929 SOCKS5
or HTTP Basic credential; no anonymous fallback. The generated password lives
in runtime memory, rotates across VPN lease/address changes, and is never
forwarded upstream or written to settings. Those standard proxy authentication
methods are not encrypted on the local network: use only trusted Wi-Fi/hotspot.

Network egress is the actual app-owned VPN, identified by Android's public
owner UID API (Android 11+). The existing VPN route and DNS lease checks
apply to every native engine, Xray and its Sing/Hysteria/DNS-carrier bridges.
If AvaRoute itself is excluded by a VPN app filter, LAN access fails closed
rather than modifying the filter or bypassing the tunnel. Xray's existing
native 127.0.0.1 local inbounds are preserved independently. With a custom
full Xray profile, explicitly enabled local inbounds are added to the runtime
copy only if ports/tags are unused or already exactly match the managed
inbounds; conflicts are rejected rather than rewriting the user's config.

Wi-Fi station interfaces must be identified by Android connectivity data.
Android 16's public tethering API additionally identifies active Wi-Fi
hotspot interfaces. On older builds or OEMs without tethering callbacks only
dedicated AP-named interfaces (`apN`, `softapN`, `swlanN`) are recognized, so
some phones may show no eligible interface instead of binding a guessed
`wlan0`/WAN address. Discovery is refreshed during active LAN sessions and
listeners/clients are stopped when the VPN lease or available LAN interfaces
change. The main app process owns this optional listener; if Android kills
it the LAN proxy stops rather than continuing outside a VPN.

## Tests

`tests/check-local-proxy.sh`: scope/auth checks, all nine native engine
upstream routes, DNS, route exclusions, ownership/lease disconnect,
Xray/DNS isolation. `tests/check-xray-local-proxy.sh`: full JSON exact
inbound reuse, append, conflict rejection without modifying existing entries.
The LAN fixture does not open a real private Wi-Fi/hotspot listener on the
development Mac. Final validation on a physical Android hotspot and a
separate client device remains necessary; do not claim transparent hotspot
VPN routing or verified device-to-device throughput from these fixtures.
