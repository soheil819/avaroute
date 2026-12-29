# AvaRoute independent CottenDNS native core

This is the actual **CottenDNS legacy and CottenMax client**, not Xray DNS emulation, and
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

Legacy profiles use the exact explicitly supplied method ID. Authenticated
AES-GCM methods 3, 4 or 5 are recommended; explicit method 1 (legacy XOR) is
accepted for server interoperability only. XOR is weak, unauthenticated,
and does **not** provide meaningful tunnel confidentiality or integrity; use
AES-GCM for new accounts. Plaintext method 0 and unauthenticated ChaCha20
method 2 are rejected. There is no cipher probing or automatic downgrade.
A CottenMax profile
sets `options.TUNNEL_MODE=cottenmax` and may omit the legacy encryption
field entirely. It uses the unchanged existing shared credential for its
upstream authenticated ephemeral wire protocol; optional
`options.COTTENMAX_SERVER_PUBLIC_KEY` is a validated Ed25519 public key pin.
WhiteDNS v1 ciphertext metadata alone does not distinguish CottenMax from
legacy (they share the same domain and credential). The normalized native
profile defaults to the upstream legacy mode when no wire-mode discriminator
is supplied; to request Max explicitly, supply
`options.TUNNEL_MODE=cottenmax` from a verified mode field, never from a
display name. Max uses its own authenticated ephemeral wire protocol even if
the envelope contains an explicit legacy cipher number. Max is never
automatically downgraded after a failed handshake. The current Rebecca node
accepts both modes at the same domain and resolver. Literal resolver IPs and
optional ports are required. If the profile omits resolvers, AvaRoute must
supply `system_resolvers` from its verified physical network. There is no
hardcoded public DNS, DNS discovery, CIDR scan or hostname resolver fallback.

Supported resolver underlays in both modes: UDP, TCP or auto (same
explicit resolver pool; legacy tries UDP then TCP, Max uses its own path
selection). Encrypted DNS resolver transports DoT/DoH/DoH3/DoQ, unknown
advanced options and unprotected routes are intentionally not selectable.
The official Max SOCKS implementation supports TCP payloads; generic
SOCKS UDP ASSOCIATE is explicitly unsupported and rejected, not silently
routed directly. Legacy supports both TCP and UDP payloads.

The upstream client owns an authenticated loopback SOCKS5 listener; startup
waits for its session handshake and listener readiness (35s deadline,
also cancellable through the caller context). This readiness is not proof of
an externally reachable gateway or successful traffic. The Android worker
must transfer each socket via SCM_RIGHTS to the VpnService's per-session
abstract Unix socket; only its positive acknowledgement permits use. FD
protection applies to all supported outbound probe, pooled, data and closing
UDP/TCP sockets before connect or bind, including CottenMax's independent
engine ListenPacket and DialTCP hooks. Max additionally constrains packets
and TCP dials to the selected literal resolver endpoints. Rejection/missing
path fails closed.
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
- `cottenmax.go`: protected, allowlisted resolver packet and TCP factories;
  Max startup reports readiness only after both authenticated transfer probe
  and listener start, with no legacy downgrade.
- `tcp_listener.go` and `socks_manager.go`: track and close embedded local
  connections across async handoff/teardown; preserve TCP half-close; bind UDP
  association to loopback.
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
TCP and UDP payload with explicit legacy method 1, 3 and 5, SOCKS auth rejection, positive protection acknowledgements and
zero packets emitted on protection denial. They also verify bridge teardown.
The Max tests also run the official CottenMax server (distinct from legacy)
and verified real encrypted TCP egress over UDP and framed TCP DNS resolver
paths, protected FD acknowledgements, explicit rejection of unsupported
generic UDP and no network packets on denied protection.

Live interoperability, 2026-12-28/29: the user-authorized rb subscription's
actual CottenMax profile (no legacy method field) was tested from the Mac
over its existing route and the verified authoritative DNS endpoint, supplied
explicitly for the test. Official Max authenticated transfer probe and
listener were ready in 1.354s; real tunneled Google HTTP 204 in 1.602s and
Cloudflare HTTP 204 in 1.173s. No credentials were logged or retained in
the repository. This is not a physical underlay or Android device test;
the client app must use a verified selected underlay resolver if the
profile omits it.

The parent Android JNI shared-library build links this module; the host and
ARM64 package compilation alone do not prove Android VpnService interoperability.
