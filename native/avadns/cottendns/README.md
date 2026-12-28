# AvaRoute independent CottenDNS native core

This is the actual **CottenDNS legacy client**, not Xray DNS emulation, and
not a generic direct SOCKS proxy. It embeds the official Go implementation from
[TaJirax/cottenDNS](https://github.com/TaJirax/cottenDNS/tree/ac8e86ed83a5006ab320468daaebe759d9574da6),
pinned at commit `ac8e86ed83a5006ab320468daaebe759d9574da6`. The upstream
`internal/` source and module lockfiles are included for reproducibility;
official MIT copyright and included Soar/QUIC/QPACK notices are preserved.
Our embedding/bridge code is GPL-3.0-or-later with the surrounding AvaRoute
combined native distribution as applicable.

## Integration

The nested Go module is `cottendns-go`; the parent `native/avadns` module
should require `cottendns-go v0.0.0` and replace it with `./cottendns`.
Package `cottendns` exports:

```go
Start(ctx context.Context, configJSON []byte, protectPath string,
      port int, username, password string) (io.Closer, error)
```

Profile example (synthetic values):

```json
{"type":"cottendns","domain":"t.example.test","mkey":"synthetic-key-for-fixture-only","encryption":5,"resolvers":["192.0.2.1:53"],"options":{"RESOLVER_TRANSPORT":"auto"}}
```

Only AES-GCM profile methods 3, 4 and 5 are accepted. Methods 0–2
(none/XOR/unauthenticated ChaCha20) are rejected. Literal resolver IPs and
optional ports are required. If the profile omits resolvers, AvaRoute must
supply `system_resolvers` from its verified physical network. There is no
hardcoded public DNS, DNS discovery, CIDR scan or hostname resolver fallback.

Supported underlays: legacy resolver UDP, TCP or auto (first UDP, then TCP
using the same explicitly selected resolver pool). CottenMax, encrypted
DNS resolver transports DoT/DoH/DoH3/DoQ, unknown advanced options and
unprotected routes are intentionally not selectable. Upstream code for these
retained modes is included as source dependency, not exposed to imported
profiles.

The upstream client owns an authenticated loopback SOCKS5 listener; startup
waits for its session handshake and listener readiness (35s deadline,
also cancellable through the caller context). This readiness is not proof of
an externally reachable gateway or successful traffic. The Android worker
must transfer each socket via SCM_RIGHTS to the VpnService's per-session
abstract Unix socket; only its positive acknowledgement permits use. FD
protection applies to all supported outbound probe, pooled, data and closing
UDP/TCP sockets before connect or bind. Rejection/missing path fails closed.
On non-Android hosts a blank protect path is allowed only for development
fixtures; Android requires it. The bridge never writes secrets to disk,
logs raw profile values, or bypasses a failed tunnel. The local UDP association
is also bound to loopback. Closing the session cancels the real engine and
closes listeners, resolver sockets and accepted local connections.

## Changes relative to the upstream pin

- `internal/config/client.go`: explicit in-memory TOML and resolver input;
  no session config/resolver file required.
- Client files `client.go`, `embedded_socket_control.go`, `transport.go`,
  `tunnel_runtime.go`, `tcp_data.go`, `async_runtime.go`:
  per-client socket control used on all supported remote paths.
- `tcp_listener.go` and `socks_manager.go`: track and close embedded local
  connections across async handoff/teardown; bind UDP association to loopback.
- `dispatcher.go`: clear a stale selected ping stream when choosing the
  pending reset instead, avoiding a ping incorrectly labelled as reset stream
  (same one-line issue identified by the RawlineMobile reference).
- Our bridge enforces parameter bounds and a narrow set of explicitly supported
  advanced transport options.

## Verification/build

Use the project's pinned Go toolchain (upstream requires Go 1.26 or later).
Run from this directory:

```sh
go test -v -count=1 .
GOOS=android GOARCH=arm64 CGO_ENABLED=0 go build -trimpath .
```

The self-contained host tests run the official embedded server's wire protocol
over locally framed UDP and TCP DNS resolvers; the only synthetic target egress
is an explicit fixture-local mapper. They exercise real encrypted tunneled
TCP and UDP payload, SOCKS auth rejection, positive protection acknowledgements and
zero packets emitted on protection denial. They also verify bridge teardown.
No live endpoint, device, or public server is required. Actual Android APK and
gateway tests must be reported separately.

The parent Android JNI shared-library build links this module; the host and
ARM64 package compilation alone do not prove Android VpnService interoperability.
