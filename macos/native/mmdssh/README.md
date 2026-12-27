# MMD SSH VPN transport for Android
This is separate from the existing OpenSSH TUN implementation. The SSH session uses `direct-tcpip`, not an OpenSSH `tun@openssh.com` channel. The existing Xray TUN routes to a private per-session authenticated SOCKS5 listener; UDP ASSOCIATE goes through the upstream Sir-MmD VPN-UI UDPGW handler, using the stream framing and port 7300 in its SSH service. There is no direct network fallback. The IPv4 DNS servers follow the same tunnel. The SSH control socket alone is protected from the VPN routing. The bridge stops when the negotiated SSH transport dies. An authenticated connection does not guarantee destination egress or UDP availability on any particular server.

User-provided trust is required before password authentication. Fingerprint discovery does not send an authentication request and is not server authentication. Verify with a trusted source; the same discovered fingerprint alone is not evidence that the remote is authentic. The bridge holds credentials only in memory and rejects invalid or mismatched pins.

## Rebuild
Use Go 1.26.9, Android SDK NDK 27.1.12297006, from this directory. The pinned Go modules are in go.mod/go.sum. The macOS arm64 Go toolchain SHA-256 from go.dev is f9bb7c0a02506c5d9bf0d1eb1f7ee6c7684f844ae49558308a0427b830e022cc.

```sh
go test -race .
NDK="${ANDROID_HOME:?}/ndk/27.1.12297006"
CC="$(find "$NDK/toolchains/llvm/prebuilt" -type f -name aarch64-linux-android26-clang | head -1)"
test -x "$CC"
CGO_ENABLED=1 GOOS=android GOARCH=arm64 CC="$CC" go build -buildmode=c-shared -trimpath \
    -ldflags '-s -w -extldflags=-Wl,-z,max-page-size=16384' \
    -o /tmp/libavammdssh.so ./cmd/android
cp /tmp/libavammdssh.so ../../android/app/src/main/jniLibs/arm64-v8a/
```

Host regression uses synthetic SSH and checks zero auth attempts during discovery and bad-pin calls, real authenticated SSH direct-tcpip, and binary UDPGW echo. This is not a test of the Android VPN routing or a production VPN server.
