# Independent DNS tunnel engines

> **3.0.1 release:** packaged APKs include all five independent JNI families and SlipStream native binaries for all four ABIs. The earlier ARM64-only lab build is historical. Subsequent representative physical-device CottenMax, MasterDNS and Soar traffic tests passed; DNSTT, VayDNS and SlipStream have lab validation but no equivalent live Rebecca gateway verification. See [release scope](../../RELEASE-3.0.1.md).

AvaRoute keeps each upstream transport in a separate package/module and Android
worker process: DNSTT/VayDNS (DNSTT wire compatible mode where advertised),
SlipStream, MasterDNS/StormDNS, CottenDNS, and Soar. Their authenticated local
SOCKS bridge is consumed by the existing VPN TUN and traffic accounting; Xray
does not impersonate any DNS tunnel protocol. CottenDNS has an authenticated generic UDP association. Other families use
the TCP-only routing guard; client DNS is sent through the tunnel via TCP
and other application UDP is blocked, not sent directly.

The Android worker provides a per-session abstract Unix socket for protected
resolver FDs. Each independent native engine must synchronously obtain the
one-byte ACK before allowing underlay network traffic. Imported links cannot
provide executable paths, protection paths or listener credentials. An
explicit resolver list wins; only when absent may the app supply actual
verified underlay resolver IPs, not an arbitrary public default.

Build individually with a verified API-24 NDK and pinned Go toolchain:
`scripts/build-avadns.sh FAMILY ABI OUTPUT_SO`. Stage the resulting
`libavadns_FAMILY.so` under the corresponding Android jniLibs ABI directory.
SlipStream additionally requires the pinned Rust executable as
`libslipstream_client.so`. Per-family source notes give source pins and any
additional prerequisites. The Gradle flag `-PavaDnsFamilies=...` checks every
packaged ABI's native marker and refuses missing artifacts. No import is
advertised as selectable when that family is not built.

A successful parse or local SOCKS bind is not evidence that a remote tunnel
works. Test encrypted local real data, Android protected-socket behavior, and
a real provisioned gateway independently. Unsupported variants must fail
closed; no silent direct path or weakened TLS/key checks.

## Lab verification (2026-12-29)

- All seven import labels (DNSTT, VayDNS, SlipStream, MasterDNS, StormDNS,
  CottenDNS, Soar), strict standalone formats and a synthetic HTTPS Rebecca
  subscription passed the Kotlin production parser; TypeScript selection and
  quick import checks passed. The current live Rebecca test subscription does
  not yet contain their server configurations.
- Real local upstream-server payload fixtures passed for all five independent
  families; DNSTT/VayDNS used UDP, authenticated DoH and authenticated DoT;
  CottenDNS exercised TCP and generic UDP payload; MasterDNS/StormDNS exercised
  TCP and DNS payload; Soar DNS/UDP and DNS/TCP; SlipStream bidirectional TCP,
  certificate-pin rejection and zero DNS packets on denied protection.
- All five independent JNI families built against API 24 for all four Go ABIs
  with native markers and 16 KiB ELF alignment. The additional official
  SlipStream Rust Android executable built and verified **ARM64 only**;
  remaining Rust ABIs are mapped but not built or runtime-tested.
- ARM64 lab APK (package `com.avatun.mobile.lab`, version
  `2.1.1-protocol-lab`, code 43) built, signature verified, and installed on
  the test phone. The debug-only
  `ProtocolLabInstrumentation -e dnsSmoke yes` reported native loaded for
  all five workers and SlipStream executable ready. This does not start
  a VPN or establish remote data transfer. Full live rb endpoint testing
  and public release remain separate.

APK SHA-256:
`823ed4587894197705147cf8ba03d79d20e412bedf1d5c127f53fd3651112643`

## CottenMax live Rebecca sample (2026-12-29)

The rb subscription subsequently exported the readable
`cottendns://<tunnel-domain>:53?key=<shared-key>&mode=SOCKS5&tunnel_mode=cottenmax`
form. CottenMax is distinct from legacy CottenDNS: it uses the upstream Max
authenticated wire mode, accepts the existing shared key (not an invented
legacy cipher selection), supports TCP egress and rejects generic UDP.
Profile parsing keeps the tunnel domain separate from resolver IPs and
retains no implicit public resolver. The actual rb node's UDP listener,
wire mode and matching shared key were independently verified without
printing credentials. With its verified authoritative resolver explicitly
selected, the actual upstream client passed Google and Cloudflare HTTPS
204 from the Mac's existing network. Recursive phone resolver and live
Android payload tests are separate.

CottenDNS worker marker was advanced to `avadns/cottendns/2` and all four
Go ABI builds were regenerated. ARM64 updated lab APK was signed and
installed; all five isolated JNI workers loaded, SlipStream executable
ready, and production parser on the physical phone imported 29 live rb
rows, including one selectable CottenDNS/CottenMax row. The main app
was not changed. Updated lab APK SHA-256:
`ce9dd5e86d8daf38f523901ad3b7b6d1143ad0abc602f33d77ee29301ceb0672`.

The actual readable standalone CottenMax URI also saved successfully on
the device with its original, complete shared key. The profile without
explicit resolvers selected the mobile network DNS endpoints and failed
readiness after roughly 35 seconds despite successful FD protection.
A separate canonical profile with the **verified node resolver explicitly
supplied** was saved without hardcoding it into the application; the
user then confirmed working traffic on the physical phone. This profile
specific result does not imply other networks' recursive resolvers work.

### Persistent user resolver edits

The DNS-specific resolver input in the long-press profile editor supports all
seven DNS-carrier labels. Literal IPv4/IPv6 resolver endpoints (optional port)
are validated by each native parser; compatible secure resolver URLs remain
limited to DNSTT/VayDNS. CottenDNS additionally exposes its verified auto/UDP/TCP
resolver transport. The resolver preference is stored independently from the
subscription cache in a separate Keystore-encrypted atomic file, scoped to the
saved subscription and stable DNS profile identity. Refresh keeps new server
credentials and other upstream profile fields while reapplying only the user
resolver preference; standalone profiles retain their saved settings normally.
Duplicate ambiguous identities are not redirected to another profile. No
default public or authoritative resolver is hardcoded into any core.

Dec 29 live diagnostic: the refreshed Rebecca export still contained a readable
CottenMax link with no resolver field or accompanying resolver list. The same
fresh profile with an explicitly chosen verified authoritative resolver over TCP
completed readiness in 1.353 s and two tunneled HTTP 204 requests in about
1.6 s each on the Mac. The Android instrumentation verified the encrypted
resolver override survives subscription refresh, reordering and credential
rotation without altering unrelated rows; standalone persistence and invalid
resolver rejection passed. This does not constitute a new physical-phone live
tunnel test using the user's own selected resolver.
