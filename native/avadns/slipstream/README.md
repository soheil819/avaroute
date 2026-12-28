# Independent AvaRoute SlipStream engine

The Go bridge supervises **Mygod/slipstream-rust** `0.1.1`, pinned source
commit `7de506b222c83ae97a19a618e33fe26899af1bd5` (Apache-2.0), picoquic
submodule `d4a865c54929cfeb2a61902a0340b8758ad5492e`, and picotls CMake
FetchContent pin `5a4461d8a3948d9d26bf861e7d90cb80d8093515` (see upstream
picoquic CMakeLists.txt). [Source](https://github.com/Mygod/slipstream-rust/tree/7de506b222c83ae97a19a618e33fe26899af1bd5).
RawlineMobile's GPL-compatible private Unix-listener pattern was used as a
reference; no Rawline binary or remote service is required. The Rust client
protocol, QUIC, DNS framing and X509 certificate pin verification are upstream.
The patch adds a private Unix listener and a mandatory Android resolver FD
protection handshake before the sole UDP socket can transmit.

## Worker contract

```go
session, err := slipstream.StartWithRuntime(ctx, configJSON, protectPath,
  port, username, password, executable, privateDir)
```

`executable` is an absolute **trusted service-owned** path to the packaged
`libslipstream_client.so` executable (not a Go shared library). `privateDir`
is the app's private cache/session root; keep paths short for Unix sockets.
The executable/path are never loaded from imported JSON. On Android the
protect path must be an abstract `@ava-…` socket. The real Rust UDP descriptor
is passed using SCM_RIGHTS with marker byte 1; VpnService must protect and bind
it to the verified underlay and acknowledge byte 1. Missing/rejected protection
fails closed. Host fixtures use a filesystem Unix socket to verify the same FD
handshake. No local UDP relay accessible to other applications is opened.

Configuration fields (unknown keys rejected):

```json
{"type":"slipstream","domain":"dns.example.test","cert":"BASE64URL_DER_PIN",
 "resolvers":["192.0.2.1:53"],"system_resolvers":[],"congestion_control":"bbr",
 "keep_alive_interval":1000,"authoritative":false,
 "backend":{"type":"socks","user":"","password":""}}
```

The X509 leaf certificate is mandatory: a single PEM certificate or base64url
DER, parsed and date-validated before invoking the Rust client's `--cert`
verified pin. No trust-all mode. At least one explicitly configured or verified
system numeric UDP resolver is required; no DNS/HTTP/direct fallback.
The SOCKS backend is either no-auth or paired RFC 1929 credentials. Custom,
SSH and Shadowsocks inner backends are not supported by this initial adapter.
The localhost app-facing SOCKS5 listener has independent required random
credentials and only supports TCP CONNECT. Ordinary UDP is rejected. The Xray
owner may use its TCP DNS routing policy, not direct or raw UDP fallback.
The Start call confirms a real tunneled stream and backend authentication before
opening the local listener; close cancels/waits for child, closes connections
and removes the private session directory.

## Rebuild and validation

Use Rust 1.97.1, Android NDK 27.1.12297006, CMake ≥3.22, pkg-config (verified
pkgconf 3.0.11), Perl and make. Configure `RUSTUP_HOME`, `CARGO_HOME` and PATH
as desired without installing into the user's shell. Cargo `--locked` verifies
its dependency lock; the vendored OpenSSL feature avoids host library linkage.
The official source/picoquic commits are checked before the local patch.

```sh
./build_upstream.sh host /path/to/isolated-work
AVA_SLIPSTREAM_CLIENT=/path/to/isolated-work/artifacts/slipstream-client \
AVA_SLIPSTREAM_SERVER=/path/to/isolated-work/artifacts/slipstream-server go test -v ./...
rustup target add --toolchain 1.97.1 aarch64-linux-android
ANDROID_NDK_HOME=/path/to/ndk/27.1.12297006 \
  ./build_upstream.sh android-arm64 /path/to/isolated-work
```

The root integration packages the Android executable and licenses alongside the
separate Go worker. Android artifacts are written to `artifacts/<ABI>/libslipstream_client.so`. ARM64 has been built and ELF-verified from this pinned source; `android-armv7`, `android-x86`, and `android-x86_64` build mappings are provided, but the other three ABIs have not been built or tested. Install their Rust std targets (`armv7-linux-androideabi`, `i686-linux-android`, `x86_64-linux-android`) and build separately, not concurrently. Do not select the protocol until the pinned native executable
and worker are present. Android phone/real backend verification is separate.
