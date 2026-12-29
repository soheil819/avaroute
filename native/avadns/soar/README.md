# AvaRoute independent Soar DNS client

This package links Lantern's official **Soar** engine (`github.com/getlantern/soar`) into the AvaRoute DNS core, rather than emulating its protocol using Xray or an ordinary SOCKS connection.

## Source pin and licenses

- Official upstream: [getlantern/soar](https://github.com/getlantern/soar), commit `8e947a7733796954418fbc0027d6f81ea8ec71fb`; exact Go pseudo-version `v0.2.7-0.20261201192710-8e947a773379`. The upstream source is locally pinned in `upstream/` with one opt-in resolver discovery scope control; see `upstream/AVA-UPSTREAM.md` and the module replacement in `go.mod`. Upstream is Apache-2.0; see `licenses/Soar-Apache-2.0.txt`.
- Carrier integration reference: [ttrroyy/RawlineMobile](https://github.com/ttrroyy/RawlineMobile), commit `7e54d4796d8af9e43ec81e214c0afaecabd6e7d9`, `carriers/soar` and its source pin in `scripts/build_dns_engines.sh`. The reference is GPL-3.0; see `licenses/RawlineMobile-GPL-3.0.txt`. This AvaRoute wrapper is GPL-3.0-or-later.

## Integration

Module `avaroute/avadns/soar`; the parent module can use `require avaroute/avadns/soar v0.0.0` and `replace avaroute/avadns/soar => ./soar`. The top-level module must also add `replace github.com/getlantern/soar => ./soar/upstream` (Go does not inherit dependency-module replacements). The entry point is:

```go
Start(ctx context.Context, configJSON []byte, protectPath string,
      port int, username, password string) (io.Closer, error)
```

The local SOCKS5 listener binds only `127.0.0.1`, requires per-session RFC1929 username/password, and supports TCP CONNECT including unresolved application domain names. The requested destination is sent through the authenticated Soar stream; there is **no direct application traffic fallback**. UDP ASSOCIATE receives SOCKS5 `command not supported`.

Both upstream `ListenPacket` (DNS/UDP) and `DialTCP` (DNS/TCP) use a mandatory Unix FD-passing protection broker. On Android `protectPath` must be a non-empty AvaRoute abstract socket name of the form `@ava-sb-…`; an FD is acknowledged by the VPN service only after socket protection/binding succeeds. A missing or denied acknowledgement stops the dial. TCP dials and UDP writes are restricted to the configured resolver IPs and ports. Discovery may probe additional explicitly supplied resolver addresses only; no automatic public resolver, DNS hostname resolution, external discovery feeds or arbitrary IP sampling is performed. The sole unprotected socket is the authenticated loopback listener itself.

Canonical JSON example (placeholder public key; replace with the server's real base64 Ed25519 public key):

```json
{
  "type": "soar",
  "domain": "t.example.com",
  "pubkey": "<base64 Ed25519 public key (32 bytes)>",
  "resolvers": ["192.0.2.1:53"],
  "soar": {
    "transport": "auto",
    "discovery": true,
    "discoveryWant": 2,
    "discoveryConcurrency": 2,
    "discoveryPaceMs": 1000,
    "country": "IR",
    "safeQName": 101,
    "maxQName": 253,
    "maxAnswer": 1232,
    "holdMs": 500,
    "maxInflight": 128,
    "maxPathWindow": 32,
    "maxStreams": 128,
    "streamWindowKiB": 256,
    "sendBufferKiB": 64,
    "sessionIdleSeconds": 90,
    "dialTimeoutSeconds": 90
  }
}
```

`server_public_key` is a compatible alias. `resolvers` must be explicit, numeric IPv4/IPv6 addresses, optionally with a port (default 53); at most 16. The app can explicitly pass its verified underlying network's numeric DNS list as `system_resolvers` **only when the profile does not specify a resolver list**. There is no implicit fallback. `transport` values are the upstream `auto`, `on` (UDP+TCP paths), `only` (TCP only), `off` (UDP only), or aliases `tcp` and `udp`. Optional Rawline-style advanced settings are strictly bounded: `safeQName`, `maxQName`, `maxAnswer`, `holdMs`, `maxInflight`, `maxPathWindow`, `maxStreams`, `streamWindowKiB`, `sendBufferKiB`, `sessionIdleSeconds`, `dialTimeoutSeconds`. Set zero or omit to use engine defaults. With `discovery:true`, the first approved resolver is an immediately available path and additional approved resolvers are candidates for the official Soar background discovery scheduler. Discovery will not automatically contact country-specific bundled resolvers, public resolvers or scanned ranges. `country` accepts a two-letter ASCII code as metadata (uppercased); it never expands the approved resolver scope. `discoveryWant` and `discoveryConcurrency` accept 1..16; `discoveryPaceMs` accepts 1..60000; omit or set zero to use engine defaults. A single approved resolver remains sufficient; discovery does not require the requested target count to exist.

The official client uses lazy authenticated handshakes: successful `Start` proves only that the local services and protection broker initialized. Real TCP payload transfer confirms the remote tunnel; a successful import or local SOCKS bind does **not** establish connectivity.

## Verification

```sh
cd native/avadns/soar
GOTOOLCHAIN=local go test -v -count=1 -timeout 65s ./...
```

The local tests run an actual official Soar server with an ephemeral Ed25519 key, secure loopback SOCKS, an FD-passing broker, and a DNS/TCP-to-UDP resolver fixture. DNS/UDP, DNS/TCP, and auto transport each deliver 15,360 bytes from an intentionally unresolvable direct target through the server, using the same numeric UDP and TCP port. Bounded automatic discovery authenticated a second explicitly approved resolver despite a silent initial path and transferred 4,352 additional bytes. A separate upstream regression test verifies that even when a country and range sampling are requested, explicit-only discovery enumerates exclusively the approved endpoints. They also verify protected resolver sockets, refusal of missing/denied protection, wrong-key rejection, invalid profile rejection, UDP ASSOCIATE rejection and cancellation. The host broker only validates IPC/FD acknowledgement; Android `VpnService.protect` and network binding must be exercised separately on a device.

In a separately authorized host check with a live WhiteDNS profile, forced DNS/UDP produced two HTTP 204 responses (4.381s and 1.760s); forced DNS/TCP timed out after 32 seconds. Live TCP remains unverified even though the same-port local fixture passed.

ARM64 cross-compile check with installed Android NDK (adjust path for host):

```sh
export GOOS=android GOARCH=arm64 CGO_ENABLED=1
export CC="$ANDROID_HOME/ndk/27.1.12297006/toolchains/llvm/prebuilt/darwin-x86_64/bin/aarch64-linux-android24-clang"
GOTOOLCHAIN=local go test -c -buildmode=pie -o /tmp/ava-soar-test-arm64
```

The parent AvaRoute DNS core links this package into its native ARM64 library; the test binary is not distributed.
