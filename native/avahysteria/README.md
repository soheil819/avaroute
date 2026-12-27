# AvaRoute official Hysteria 2 engine

Uses the upstream MIT-licensed Hysteria core/extras v2.14.1, not the Xray
Hysteria outbound and not sing-box. The upstream SOCKS5 relay implementation is
adapted from app/v2.14.1/internal/socks5/server.go, with the original MIT license
included. All core and transitive Go dependency versions are locked in go.mod
and go.sum. The Xray Android TUN remains the routing/traffic-accounting layer;
the official Hysteria core runs in an independent :avahysteria worker process.

The user-provided URI is strictly validated. Normal CA verification stays on;
a pinned profile may use exact SHA-256 leaf certificate verification, but
insecure without a pin is rejected. Both plain and Salamander-obfuscated
connections are supported; neither fails over to direct. The remote UDP socket
is protected through the private same-UID descriptor socket. The local SOCKS5
relay binds only localhost and uses per-session random credentials. TCP and
UDP data are relayed by the official core, with bounded local listeners.

Use `go test ./...` for synthetic end-to-end TCP and UDP, authentication,
certificate pin and Salamander tests. Build via scripts/build-native-abi.sh
with the project's Android NDK. This implementation does not yet support port
hopping, Gecko/ECH URI parameters, or arbitrary client JSON.
