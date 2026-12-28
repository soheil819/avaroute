# DNSTT and VayDNS native bridge

Independent native client family, not a DNS-only resolver profile. Both
protocol modes use the pinned upstream `github.com/net2share/vaydns v0.2.8`
(commit `a0ff70110d5e96686ab8f4c8e1c44cd09be07a75`, CC0 1.0; see
`UPSTREAM-COPYING`). The original DNSTT wire compatibility mode uses an
8-byte client ID, TXT records and original padding, while VayDNS uses its
own framing and selectable DNS record type. Both carry TCP streams over
DNS/KCP, authenticate the remote Noise server public key, and multiplex
using smux v2 before connecting to an explicit remote SOCKS5 backend.
The VayDNS upstream KCP fork is pinned in the nested `go.mod` replacement;
`go.sum` records module checksums. AvaRoute glue is GPL-3.0-or-later.

`Start(ctx, configJSON, protectPath, port, username, password)` exposes an
authenticated SOCKS5 listener on 127.0.0.1 only. Android requires the private
abstract Unix FD broker; every resolver socket must be protected and bound
by that broker before sending, with an explicit positive acknowledgement.
All destinations are sent over the authenticated tunnel, never directly
from the client. No fallback resolver, credentials file, or user-facing
raw log is emitted. A backend must be SOCKS5 with either no auth or an
explicit username/password pair; SSH/Shadowsocks are not enabled. The
caller must forward DNS over tunneled TCP and deny other UDP, because
SOCKS UDP ASSOCIATE is deliberately unavailable.

Validated Android-facing JSON fields: `type` (`dnstt` or `vaydns`), `domain`,
`pubkey` (64 hex chars), `resolvers` (explicit numeric UDP endpoints),
`system_resolvers` (the caller may populate this only from its selected
underlying network if no resolver was given), `record_type`,
`dnstt_compat`, `clientid_size`, `idle_timeout`, `keepalive`, and `backend`
(`type: socks`, optional paired `user`, `password`). Internal protected
DoH/DoT transports require an explicitly pre-resolved numeric IP in
`resolver_ips` keyed by resolver URI, with verified TLS authority retained;
DoH and DoT are tested against local TLS DNS relays with the actual pinned
upstream server in both wire modes, including rejection of an incorrect TLS
hostname; production uses the system trust store and cannot accept a
profile-provided CA or bypass TLS verification. The enclosing Android
parser/network layer must inject that IP mapping by resolving on the
selected underlying network; it must not trust a mapping from the share.
No host DNS lookup, redirect, or proxy environment fallback is allowed.

Host fixture and pinned upstream actual-server test:

```sh
export GOTOOLCHAIN=go1.27.4
cd native/avadns/dnstun
go build -mod=mod -trimpath -o /tmp/ava-vaydns-server github.com/net2share/vaydns/vaydns-server
AVA_VAYDNS_SERVER=/tmp/ava-vaydns-server go test -count=1 -v -timeout 80s ./...
```

This runs UDP DNS underlay roundtrips against actual VayDNS server v0.2.8
in both native and original DNSTT-compatible modes, verifies protected FD
acknowledgements, real TCP payload and a valid DNS-over-TCP A response
through the remote SOCKS5 backend, and rejects unauthenticated/invalid
profiles. Also verifies TCP payloads through DoH/DoT TLS DNS relays and wrong-hostname rejection in both wire modes. Local fixture success does not establish a live rb-node endpoint
or actual Android device success. The ARM64 Go package cross-compiles with
NDK 27.1 Android API 24; the enclosing app builds the separate JNI worker.
