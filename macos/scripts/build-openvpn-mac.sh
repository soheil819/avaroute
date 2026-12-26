#!/bin/bash
set -euo pipefail
out="${1:?Usage: build-openvpn-mac.sh directory-containing-verified-ssl.tar.gz-and-ovpn.tar.gz}"
out="$(cd "$out" && pwd)"
cd "$out"
printf '%s  %s\n' 0584613ade97a5ab67bf3e7b99feaaf6a70d50f8a2600a66cc32ed2458d64d63 "$out/ovpn.tar.gz" 809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03 "$out/ssl.tar.gz" | shasum -c
sdk="$(xcrun --sdk macosx --show-sdk-path)"
export MACOSX_DEPLOYMENT_TARGET=13.0
do_build() (
    set -e
    arch="$1"
    ssl="$out/openssl-$arch"
    vpn="$out/openvpn-$arch"
    mkdir -p "$ssl" "$vpn"
    tar -xzf "$out/ssl.tar.gz" -C "$ssl" --strip-components=1
    tar -xzf "$out/ovpn.tar.gz" -C "$vpn" --strip-components=1
    cd "$ssl"
    ./Configure "darwin64-$arch-cc" no-shared no-tests no-module --prefix=/usr/local -mmacosx-version-min=13.0
    make -j 4 build_libs
    cd "$vpn"
    env CC="$(xcrun -f clang)" CFLAGS="-O2 -arch $arch -isysroot $sdk -mmacosx-version-min=13.0" \
      LDFLAGS="-arch $arch -isysroot $sdk -mmacosx-version-min=13.0" \
      OPENSSL_CFLAGS="-I$ssl/include" OPENSSL_LIBS="$ssl/libssl.a $ssl/libcrypto.a" \
      ./configure --host="$arch-apple-darwin" --disable-dco --disable-lzo --disable-lz4 \
        --disable-plugins --disable-plugin-auth-pam --disable-plugin-down-root --disable-unit-tests \
        --disable-management --disable-dns-updown-by-default --disable-port-share
    make -j 4
    cp src/openvpn/openvpn "$out/ava-openvpn-$arch"
)
do_build arm64 >"$out/arm64-build.log" 2>&1 & arm=$!
do_build x86_64 >"$out/x86_64-build.log" 2>&1 & intel=$!
wait "$arm"
wait "$intel"
xcrun lipo -create "$out/ava-openvpn-arm64" "$out/ava-openvpn-x86_64" -output "$out/ava-openvpn"
xcrun lipo "$out/ava-openvpn" -verify_arch arm64 x86_64
mkdir -p "$out/openvpn-notices"
cp "$out/openvpn-arm64/COPYING" "$out/openvpn-notices/OpenVPN-COPYING"
cp "$out/openssl-arm64/LICENSE.txt" "$out/openvpn-notices/OpenSSL-LICENSE.txt"
cp "$out/ovpn.tar.gz" "$out/openvpn-notices/openvpn-2.7.10.tar.gz"
cp "$0" "$out/openvpn-notices/build-openvpn-mac.sh"
cat > "$out/openvpn-notices/SOURCE.txt" <<'NOTICE'
OpenVPN 2.7.10 (GPL-2.0 with the upstream OpenSSL exception).
https://github.com/OpenVPN/openvpn/releases/tag/v2.7.10
OpenSSL 3.5.10 (Apache-2.0).
https://github.com/openssl/openssl/releases/tag/openssl-3.5.10
Locally built from unmodified release archives with the source-provided
AvaClient build script. AvaClient's proxy executes the OpenVPN binary
as a separate process and uses its documented Unix datagram device.
NOTICE
