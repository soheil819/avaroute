# AvaRoute MasterDNS / StormDNS

The real official [MasterDnsVPN](https://github.com/masterking32/MasterDnsVPN)
Go client is pinned to commit
[`7198b45b86c7def2e226e41bcca3eca8ca2ea502`](https://github.com/masterking32/MasterDnsVPN/tree/7198b45b86c7def2e226e41bcca3eca8ca2ea502).
The original MIT notice is in `upstream/LICENSE`. The source was obtained as
a Git archive of that exact commit, containing `internal/`, `cmd/`,
`go.mod`, `go.sum`, and `LICENSE`. RawlineMobile was consulted for the
profile contract and matching upstream revision, not copied. StormDNS uses
the same MasterDnsVPN wire protocol and retains its separate profile label.

## Runtime contract

Module `avaroute/masterdns`; its `Start(ctx, configJSON, protectPath, port,
username, password) (io.Closer, error)` starts an authenticated loopback
SOCKS5 bridge only after the DNS core's actual session and listener are ready.
The dispatcher must replace both nested modules:

```go
require avaroute/masterdns v0.0.0
replace avaroute/masterdns => ./masterdns
replace masterdnsvpn-go => ./masterdns/upstream
```

Profile data is in memory only, never written to disk:

```json
{"type":"masterdns","domain":"vpn.example.test","mkey":"configured-server-key","encryption":5,"resolvers":["192.0.2.1:53"],"options":{"BASE_ENCODE_DATA":false}}
```

- Type: `masterdns` or `stormdns`. Up to eight DNS domains and 16 explicit
  literal resolver endpoints; `system_resolvers` is used only if provided
  by the trusted outer Android network when the profile has no explicit
  resolver. No invented/public/system fallback or resolver range scan.
- Explicit encryption IDs 1 (legacy XOR), 3/4/5 (AES-128/192/256-GCM). XOR
  provides neither modern confidentiality nor authentication; choose it only
  when an existing server explicitly requires it. IDs 0/2 and missing IDs
  are rejected. No automatic downgrade. Upstream key derivation is preserved.
- Optional bounded dial/multiplex options: BASE_ENCODE_DATA (boolean),
  UPLOAD_COMPRESSION_TYPE/DOWNLOAD_COMPRESSION_TYPE (0..3),
  RESOLVER_BALANCING_STRATEGY (0..9), MICRO_BURST_TEST_ENABLED (boolean,
  default false for multiplexed UDP port 53), RESOLVER_TRANSPORT (exact
  "udp" default or "tcp"). TCP uses RFC1035 framing on one protected socket
  per exchange, no automatic fallback; UDP-only burst qualification is
  disabled on TCP and explicitly enabling it is rejected. File, listener,
  logging, stdin and persistence overrides are prohibited.
- Every upstream resolver socket goes through upstream's official
  FD_CONTROL_UNIX_SOCKET `SCM_RIGHTS` protection handshake, requiring the
  success status byte. Android supplies the existing abstract Unix protect
  endpoint. Only literal configured resolver addresses are dialed.
- SOCKS username/password are per-session private credentials controlled by
  AvaRoute. Arbitrary TCP works through the DNS tunnel. MasterDnsVPN's native
  UDP service supports DNS/53 only; non-DNS UDP never falls back to direct
  transport. Android TUN, actual provider compatibility and throughput remain
  separate tests.

## Local integration changes to upstream

- `internal/client/client.go`: publish ready signal from the actual
  initialized session/listener, avoid creating a new session after cancel.
- `internal/client/socks_manager.go`: restrict app-facing authenticated UDP
  associate to loopback and its control peer; close relay on TCP control
  teardown/cancellation; wait for cache-miss DNS replies over the core instead
  of discarding the initial association. This is DNS-only, no direct fallback.
- `internal/arq/arq.go`: preserve the writer's actual packet-dequeue
  generation across retransmission enqueue; a lost retry cannot become
  permanently unsendable.
- `internal/client/dispatcher.go`: use the selected queue ID instead of a
  stale stream reference when preferring an orphan reset over a keepalive.
  Both defects have independently authored deterministic regression tests.
- `avaroutebridge/`: AvaRoute-owned strict profile, in-memory configuration,
  protected lifecycle, and integration tests.
- No upstream crypto or server target-validation rules weakened.

Reproduce the exact upstream source in a temporary directory, then review
the local changes above:

```sh
git init /tmp/masterdns-source
git -C /tmp/masterdns-source fetch --depth 1 \
  https://github.com/masterking32/MasterDnsVPN.git \
  7198b45b86c7def2e226e41bcca3eca8ca2ea502
git -C /tmp/masterdns-source archive FETCH_HEAD LICENSE go.mod go.sum internal cmd | tar -xf - -C /tmp/masterdns-source
```

## Validation

From this directory (Go 1.25 or newer):

```sh
go test ./...
(cd upstream && go test -count=1 -v ./avaroutebridge)
GOOS=android GOARCH=arm64 CGO_ENABLED=0 go build ./...
```

The host integration tests launch the pinned official server bound to
loopback and use a local-only synthetic server-side SOCKS+DNS fixture.
No system routing, VPN or external service is changed. Both import kinds
exercise actual encrypted TCP (32 KiB bidirectional) and UDP DNS requests
matched to the synthetic upstream. The same-port TCP/UDP front-door fixture
checks real framed DNS TCP transport and official upstream interoperability
with explicit XOR. The tests reject missing/negative protection (including
TCP), incorrect SOCKS authentication, and unsupported or missing cipher IDs.
