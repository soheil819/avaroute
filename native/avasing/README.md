# AvaSing experimental Android engine

> **3.0.1 release:** all four packaged Android ABIs include the Cronet-enabled NaiveProxy HTTPS/TCP profile. QUIC mode for NaiveProxy remains disabled. Source build options and earlier lab tests below retain their original scope; see the [current release](../../RELEASE-3.0.1.md).

A separate native library and Android worker process using sing-box v1.14.11.
The current registry supports AnyTLS, TUIC, ShadowTLS with a Shadowsocks
carrier, Mieru (official v3.41.0), TrustTunnel, ShadowQUIC, Sudoku and
WSTunnel (erebe v11.1.0, TLS / TCP / remote SOCKS5).
NaiveProxy registration requires the separate `with_naive_outbound` build
with Cronet; it is not enabled in the ordinary Android lab build. Stunnel
uses Xray directly, not AvaSing. Complete credentials and validated
transport settings are required; imported profile visibility does not imply
engine availability. The original AvaRoute Xray TUN still handles VPN
consent, application routing and traffic counters. Xray's selected outbound
connects to a per-session authenticated loopback SOCKS5 listener. AnyTLS and
TUIC support TCP and UDP; ShadowTLS carries Shadowsocks over TCP only. The
application does not fall back to a direct route when a protocol fails.

Only validated share links are accepted. Server DNS resolution happens on
the selected non-VPN Android network; the original TLS server name remains.
The sing-box worker never loads libXray; the Xray VPN process never loads libavasing. Each remote socket uses a private protect socket, and an Android VpnService
must successfully protect the received file descriptor before the dial can
continue. No credentials are written by the native bridge.

Rebuild (Go 1.26.0 or project's pinned toolchain; NDK 27.1.12297006):

```sh
go test -tags 'with_quic,with_utls' ./...
CC="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/darwin-x86_64/bin/aarch64-linux-android24-clang" \
CGO_ENABLED=1 GOOS=android GOARCH=arm64 go build -tags 'with_quic,with_utls' \
  -buildmode=c-shared -trimpath -ldflags '-s -w -extldflags=-Wl,-z,max-page-size=16384' \
  -o ../../android/app/src/main/jniLibs/arm64-v8a/libavasing.so ./cmd/android
```

### Optional Android Cronet / NaiveProxy HTTPS lab build

Use the verified, checksum-pinned Go modules from `go.mod` and `go.sum`. The
ordinary Android build leaves Naive disabled. To build just the arm64 native
library while preserving the other engines, use `scripts/build-avasing.sh`
with `AVA_NAIVE=1` and a verified NDK r29+ (or a separately verified modern
LLD with the existing NDK r27.1 Android API 24 sysroot). For the latter path,
the following macOS arm64 linker was tested: Zig 0.15.2 (LLVM LLD 20.1.2),
release archive SHA256
`3cc2bab367e185cdfb27501c4b30b1b0653c28d9f73df8dc91488e66ece5fa6b` from
https://ziglang.org/download/index.json. Obtain it from the official release,
verify the checksum, and create an executable wrapper named `ld.lld` invoking
`zig ld.lld "$@"` using its absolute installed path. Set `AVA_LLD` to that
wrapper's absolute path. No replacement of the actual NDK is necessary.

```sh
export ANDROID_NDK_HOME=/path/to/verified/android/ndk
# Only required if using the separately verified LLD instead of NDK r29+:
export AVA_LLD=/absolute/path/to/ld.lld
AVA_NAIVE=1 bash scripts/build-avasing.sh arm64-v8a /absolute/path/to/libavasing.so
```

Run the native HTTPS fixture using the same pinned Go toolchain:

```sh
cd native/avasing
go test -tags 'with_quic,with_utls,with_naive_outbound' \
  -run 'TestNaiveHTTPBasicCredentials|TestNaiveRoundTrip/h2' -count=1 -v .
```

For an ARM64-only **lab** APK, copy the resulting library into
`android/app/src/main/jniLibs/arm64-v8a/libavasing.so`, then build with
`-PavaLab=true -PavaNaive=true -PreactNativeArchitectures=arm64-v8a`. The
Gradle gate checks all requested ABIs for the matching tagged native marker.
A universal Cronet build needs matching libraries for all four ABIs. The
HTTPS profile is supported by the tagged engine; QUIC remains disabled in
Android selection because the host H3 roundtrip has not passed. Naive uses
HTTP Basic: username must not contain a colon (a colon in the password is
valid). Publish only after actual device validation and full Chromium,
Cronet, and transitive license/notice inventory is prepared.

The native module and its upstream dependency are GPL-3.0-or-later.
Upstream source: https://github.com/SagerNet/sing-box/tree/v1.14.11.
Original AvaRoute source files retain their MIT license. The Android combined distribution with AvaSing is distributed under GPL-3.0-or-later where required. The exact upstream module sources, notices and native rebuild instructions accompany the Android release. See THIRD_PARTY_NOTICES.md and the release source bundle.

Tests use synthetic TLS/AnyTLS, TUIC, chained ShadowTLS, and official Mieru TCP/UDP-underlay server fixtures;
successful loopback round trips do not prove a production gateway is reachable.

The WSTunnel fixture also runs the verified official erebe v11.1.0 binary,
using its default unmasked **TLS-only** WebSocket route descriptor and fixed
remote SOCKS5 bridge. Set `AVA_WSTUNNEL_SERVER` to that pinned upstream
executable for `go test -tags 'with_quic,with_utls' -run TestWstunnel`.
Its DNS is sent through tunneled TCP by Xray, and all other UDP is blocked.
