# Rebecca / rb-panel subscription contract for DNS carriers

AvaRoute accepts the same supported DNS profile as an individual link, a line
of a text/base64 subscription, and the canonical share list negotiated from a
Rebecca/rb HTTPS `/info` response. The backend need not output an Xray JSON
outbound for these transports: they have their own native clients. Unknown
or missing fields must not be manufactured. A profile requires a running
matching server and actual delegation/resolver reachability.

## Recommended canonical encoding

Emit one `dnst://<base64url-without-padding>` line per profile, where the bytes
are UTF-8 JSON with these fields:

```json
{
  "tag": "DNS tunnel profile",
  "transport": {
    "type": "dnstt",
    "domain": "tunnel.example.test",
    "pubkey": "<actual 32-byte server public key in 64 hexadecimal characters>"
  },
  "backend": { "type": "socks" },
  "resolvers": ["192.0.2.53:53"]
}
```

The example is intentionally not an operational profile. Replace its domain,
server key and resolver with the real matching values; never publish example
credentials on a live subscription. Optional upstream SOCKS credentials must
be supplied as a paired `user` and `password` only where that backend is used.
The `resolvers` field may be empty only to explicitly use the verified current
physical network's DNS servers. There is no public resolver fallback.

| Type | Required transport-specific fields | Supported backend |
|---|---|---|
| `dnstt` | `pubkey` = real 64-hex Noise public key; TXT framing | SOCKS |
| `vaydns` | `pubkey` = real 64-hex Noise public key; optional `record_type`, `dnstt_compat` | SOCKS |
| `slipstream` | `cert` = actual server certificate in PEM or base64 DER; optional `congestion_control`, `keep_alive_interval`, `authoritative` | SOCKS |
| `masterdns`, `stormdns` | `mkey` = configured server key; `encryption`: numeric 1 (explicit weak legacy XOR) or 3, 4, 5 (authenticated AES-GCM) | Native SOCKS, omit backend credentials |
| `cottendns` | `mkey` = configured server key; `encryption`: numeric 1 (explicit weak legacy XOR) or 3, 4, 5; supported legacy options only | Native SOCKS, omit backend credentials |
| `soar` | `pubkey` = real 32-byte base64 Ed25519 public key; optional supported `soar` parameters | Native SOCKS, omit backend credentials |

All require the true DNS tunnel domain. MasterDNS/StormDNS/CottenDNS may use
comma-separated matching domains as permitted by the native schema. DNSTT and
VayDNS also support explicit verified `https://resolver.example/dns-query`
and `tls://resolver.example:853` resolver endpoints; the app resolves the
authority on the verified physical network and keeps TLS name verification.
Never export app-internal fields such as `resolver_ips`, `system_resolvers`,
listener addresses, FD paths, filesystem paths or executables.

The strict app parser accepts supported existing readable `dnst://` and
SlipNet/WhiteDNS variants as documented by the import tests. Prefer the
canonical envelope above for new rb-panel output. No license to downgrade
encryption or certificate verification is implied by a subscription.

Tests cover standalone/canonical parsing and a synthetic actual HTTPS Rebecca
feed, including supplementary DNS rows in a same-sized negotiated feed.
The current production rb test subscription supplies WhiteDNS v1 for CottenDNS, MasterDNS and Soar; see verified results below.

The live backend now also exports readable
`cottendns://<tunnel-domain>:53?key=<shared-key>&mode=SOCKS5&tunnel_mode=cottenmax`.
For Max, omit the legacy encryption number; the shared key authenticates
the upstream Max protocol, and the optional server public key is independent.
The domain may have only an authoritative SOA and no A record. Port 53 is the
DNS tunnel service port, not proof that the domain resolves as a proxy
endpoint. When an explicit authoritative resolver is required, provide its
numeric address separately in the canonical `resolvers` field. Max is distinct
from legacy and never automatically downgrades.

## WhiteDNS v1 native import

Rebecca can emit a base64url-without-padding JSON object under the matching
`cottendns://`, `masterdns://`, or `soar://` scheme:
`schema: "whitedns.profile"`, `version: 1`, nested `profile`. The client
uses `profile.id` as stable identity within a saved subscription, its name
as a validated label, and validates `profile.engine` if supplied against
the scheme. A raw JSON profile can infer Soar from its public-key server
and Soar settings. The actual raw/base64 feed and `/info` canonical links
are parsed through the same engine-specific boundary. No credentials
are fabricated or logged.

- The exact numeric `server.encryption_method` is honored by the native
  MasterDNS and legacy CottenDNS clients; explicitly requested XOR (1)
  is weak/unauthenticated compatibility only. Methods 0 and 2 are not
  supported and no downgrade is attempted. AES-GCM methods 3–5 remain.
- For CottenMax, include explicit `server.tunnel_mode: "cottenmax"` or
  `profile.cottenSettings.tunnelMode: "cottenmax"`. The current Rebecca
  WhiteDNS export omits the discriminator but uses the documented
  CottenMax-prefixed label; AvaRoute recognizes that compatibility hint
  only when no explicit wire mode is supplied. Explicit mode wins;
  no runtime mode fallback occurs. CottenMax's own authenticated wire
  scheme is distinct from the legacy cipher field.
- MasterDNS uses `MICRO_BURST_TEST_ENABLED: false` by default, including
  requalification, with explicit protected UDP or RFC1035 framed TCP DNS
  transport; the option can be edited in the native configuration.
  TCP does not support UDP microburst testing.
- Soar's `soarSettings` parameters include discovery, discoveryWant,
  discoveryConcurrency, discoveryPaceMs and country. Discovery probes
  only the user's or provider's explicit resolver list (or verified
  physical network resolver list when absent), not bundled public IP
  ranges. No network-wide resolver scanning is performed.

Resolver overrides are stored independently, scoped to subscription and
stable profile ID (migrating earlier DNS identities where unambiguous).
Clearing a user's override restores the original `profile.resolvers` or
the physical network's resolvers if the provider supplied none. Other
local edits still reset to the new provider profile on refresh.

### Live shared-port verification (2026-12-29)

The authorized Rebecca raw feed and /info both yielded all three native
WhiteDNS profiles. All three native engines were rebuilt for ARM64, ARMv7,
x86 and x86_64; the ARM64 Lab APK built and its signature verified. The
parser test used the actual private exports without displaying credentials.

The live IR-Beta CottenRouter owns both UDP and TCP port 53. Its routes are
CottenDNS -> loopback 5357, MasterDNS -> loopback 5356, Soar -> loopback 5358.
The Cotten server explicitly advertises Max and normal modes on the same
listener. MasterDNS's server is UDP-only on 5356; the configured cipher 1
and key were independently matched to the live subscription, with no
credential disclosure. Soar listens on TCP and UDP 5358.

| Engine | Local same-port interoperability | Live UDP port 53 | Live TCP port 53 |
|---|---|---|---|
| CottenMax | Protected UDP and TCP passed | HTTP 204 | HTTP 204 |
| MasterDNS explicit XOR / microburst off | Real 32 KiB bidirectional data + tunneled DNS, both transports passed | Startup timeout | Startup timeout |
| Soar bounded discovery | Real 15,360 bytes, UDP/TCP/auto passed | HTTP 204 twice | Timeout |

Cotten legacy mode 3 also returned HTTP 204 over live TCP, while legacy UDP
and auto timed out; the current named CottenMax profile selects authenticated
Max. Live MasterDNS and Soar TCP are not declared working: router/backend
or network-path diagnostics remain necessary. No server configuration or
service was changed. Android device was disconnected during this build.
