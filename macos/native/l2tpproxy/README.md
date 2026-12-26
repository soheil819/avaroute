# Experimental macOS L2TP/IPsec (stage only)

This is the Android experimental core from AvaRoute d005037, copied without alteration
from `android/app/src/main/java/com/arcansecurity/vpn/l2tpipsec/core`. The pinned upstream
license/commit and Android hardening description are in `notices/`. It is not a new
implementation of IKE/ESP crypto.

## Scope
- IKEv1 Main Mode PSK, AES-256/SHA-256/MODP2048; authenticated AES-256 ESP transport
  inside UDP 4500 (NAT-T); L2TPv2/PPP after authentication.
- User-supplied IPv4 or hostname, validated complete PPP credentials and PSK; fixed
  IKE/NAT-T/inner L2TP ports. Cleartext UDP/1701 fallback, weak IKE/ESP downgrade,
  raw sockets and system VPN/routes changes are not allowed.
- Mac uses the existing application's loopback-only proxy architecture: a Kotlin
  worker owns the encrypted protocol, while the Go helper owns an isolated IPv4
  TCP/IP netstack and HTTP CONNECT listener. Xray connects to this helper. It is
  **not** a system VPN, not full-device IP forwarding, and not an implementation
  of arbitrary app UDP traffic. App proxy-level measurements are not Android's
  inner IPv4 or server billing counters.
- Initial DNS resolution of the chosen gateway uses the OS; the resolved IPv4
  peer is frozen for the worker and socket destinations restricted to it. Once
  connected, proxy-target DNS goes exclusively through the negotiated resolvers
  in netstack. Missing or invalid negotiated DNS fails closed, no fallback.
- Go and Kotlin communicate via bounded anonymous pipe frames. The localhost
  listener is created only after the actual core has authenticated IKE+ESP+PPP
  and supplied validated IPv4 configuration plus DNS. On successful exclusive bind
  the helper writes exactly `READY\n` to its private parent stdout pipe; no port
  probing alone is a connection-success signal. Parent stdin EOF or
  termination closes the helper; no fallback to direct target connections.
- Credentials travel over private stdin, not environment/argv/logs. Imported
  `l2tp-ipsec://` representation is permitted only in the existing protected
  Keychain-backed profile vault; never emit it as a QR, share, clipboard or log.
  Manually entered credentials should remain transient by default.

## Reproduce stage
All scripts use already-installed/cached dependencies, not downloads.
From the Mac staged source root:
```bash
scripts/build-l2tpproxy.sh /absolute/path/go /fresh/output /arm64/jdk/home /x64/jdk/home
scripts/test-l2tpproxy-worker.sh /path/to/Android/repo
scripts/test-l2tpproxy-chain.sh /path/to/Android/repo /absolute/path/go /fresh/output
scripts/check-l2tpproxy-package.sh /path/to/reference.app /fresh/output /fresh/package-check
```
For the experimental UI build, place `ava-l2tpproxy` under Contents/MacOS,
`l2tp-runtime` under Contents/Resources, and `l2tp-notices` under
Contents/Resources/L2TP-Notices. Explicitly sign all copied runtime Mach-O
files before signing the app; the package verifier does this on a reference copy.
Use the runtime's availability check and the stage-only compile flag before
making any L2TP connection selectable.

## Tests and release gate
- Swift import validation (canonical internal link, exact credentials,
  standard Rebecca ports, no bare L2TP, malformed inputs, redacted description).
- Production Kotlin worker against the independent in-memory synthetic server
  from Android tests: authenticated IKE/ESP/L2TP/PPP and bidirectional IPv4 packet.
- Go packet bridge, negotiated DNS and actual HTTP CONNECT to an isolated
  userspace TCP peer.
- Combined test: real helper binary launches a **test-only** fixture JAR with
  the production worker against the Android synthetic IKE/ESP/L2TP/PPP server;
  the fake server forwards authenticated PPP IP packets to an isolated peer
  netstack. Private readiness marker, CONNECT through negotiated DNS and an
  actual HTTP response succeed. A second authenticated fixture on the occupied
  listen port fails without emitting a readiness marker.
  The test-only JAR never goes into staged runtime resources. No real gateway
  or external DNS is touched.
- Package verification: both arm64/x86_64 staged runtime loaders on this M1,
  nested code ad-hoc signing and strict verification on a baseline app COPY,
  malformed credential fails before listener. Physical Intel Mac and other macOS
  versions not tested. No notarization/public release or installation.

The public-distribution gate is **not met**: the stage uses locally available
Temurin 17.0.21.1+2 arm64 and Microsoft OpenJDK 25.0.1+8-LTS amd64. The latter is
older, should be replaced with a current same-version security-patched JDK
before release. JDK legal directories, exact vendor release/source metadata,
Kotlin POM/license and the actual Go dependency notices are preserved.
OpenJDK GPLv2 with Classpath Exception and other JRE portions require verification
of exact corresponding sources and redistribution terms; local src.zip alone
does not establish complete redistribution compliance. No external source
retrieval or remote license verification was done in this stage. Independently
review those obligations, obtain equivalent current runtimes, notarize if
appropriate, test actual gateways and disconnect/rekey/recovery on Apple Silicon
and Intel before enabling any general distribution. This local work must not be
presented as verified real-world gateway access.
