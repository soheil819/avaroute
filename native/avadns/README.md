# Independent DNS tunnel engines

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
