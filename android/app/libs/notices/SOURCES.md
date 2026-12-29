# avaTUN local Xray preview

This folder records the original ARM64 dependency pins and patches. The multi-ABI build reuses the same source and patch set. See docs/NATIVE-BUILDS.md.

- libXray (MIT): https://github.com/XTLS/libXray/tree/69def19be2028c4f7f2b638dc46c359808bae525
- Xray-core (MPL-2.0): https://github.com/XTLS/Xray-core/tree/676eaf66f8f0
- Integrity: `14aa1db308b836860a02f784471dffaecbd5678cf9b2d30b8f4dd207f7055cef` SHA-256 for the checked local AAR.
- Go 1.27.4, Android NDK r27.1.12297006, Java 17, Android API 24,
  x/mobile and transitive dependencies pinned in the upstream go.mod/go.sum.
- Build from the libXray checkout with Go, the SDK and NDK on the build environment:
  `go install golang.org/x/mobile/cmd/gomobile golang.org/x/mobile/cmd/gobind`
  then `gomobile bind -target android/arm64 -androidapi 24 -trimpath '-ldflags=-checklinkname=0 -s -w -buildid= -extldflags=-Wl,-z,max-page-size=16384' -o libxray-arm64.aar .`.
- Complete transitive notices and distribution review are required before public release.

The current avaTUN AAR additionally applies source patch `avatun-ping-modes.patch` to the exact libXray commit above. It adds validated GET and HEAD methods and repeat modes without changing the proxy core pin. Current patched AAR SHA-256: `d5e4b14e6a3c35d7b9c7b3c6c9ef29bbb24d51ca056d5f836669de8bf8cf7e05`.

For the live Xray notification, apply the avatun-vpn-traffic.patch after
the ping-modes patch. The added in-process v3 Invoke snapshot reads only
payload byte totals for the existing Xray TUN inbound tagged vpn. It does not
expose a stats listener, count global device traffic, reset counters, or retain
samples. Current AAR SHA-256 with both patches:
204814951408cb124986edd7d3bfb8ac8c1881263f003016010cfd813faf2900.

Current shared AAR also includes the avaTUN authenticated OpenSSH
point-to-point client. See ssh-tun/REBUILD.md for the pinned x/crypto
BSD-licensed patch, exact rebuild steps, tests, and current checksum.

Local latency-queue hotfix: the updated ping-modes patch validates response
status (2xx/3xx; a /generate_204 endpoint must return 204) before reporting
latency. Built from the same pinned source and all four Android ABIs with the
existing traffic and SSH patches. Local candidate AAR SHA-256:
080f12dacd112d86694e3c944612ebb825179774b87e3d4c4548c1a1f56d7053.
