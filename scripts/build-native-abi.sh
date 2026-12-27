#!/bin/bash
set -euo pipefail
export LC_ALL=C
d=${AVACLIENT_NATIVE_WORK:?Set AVACLIENT_NATIVE_WORK}
app=$(cd "$(dirname "$0")/.." && pwd)
n="$app/android/app/libs/notices"
export ANDROID_NDK_ROOT="${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME}"
host_os=$(uname -s | tr '[:upper:]' '[:lower:]')
tool="$ANDROID_NDK_ROOT/toolchains/llvm/prebuilt/$host_os-x86_64"
export PATH="$tool/bin:$PATH" GOMAXPROCS="${GOMAXPROCS:-2}"
fetch(){
 local url="$1" name="$2" sum="$3"
 if [[ ! -f "$d/$name" ]]; then curl --fail --location --silent --show-error --retry 2 --max-time 120 "$url" -o "$d/$name.part"; mv "$d/$name.part" "$d/$name"; fi
 printf '%s  %s\n' "$sum" "$d/$name" | shasum -a 256 -c -
}
pin(){
 local repo="$1" dir="$2" rev="$3"
 if [[ ! -d "$dir/.git" ]]; then git init -q "$dir"; fi
 if ! git -C "$dir" cat-file -e "$rev^{commit}" 2>/dev/null; then git -C "$dir" fetch -q --depth 1 "$repo" "$rev"; fi
 git -C "$dir" checkout -q "$rev"
 [[ $(git -C "$dir" rev-parse HEAD) == "$rev" ]]
}
case "${1:?abi}" in
arm64-v8a) triple=aarch64-linux-android; host=$triple; ossl=android-arm64; garch=arm64;;
armeabi-v7a) triple=armv7a-linux-androideabi; host=arm-linux-androideabi; ossl=android-arm; garch=arm; export GOARM=7;;
x86_64) triple=x86_64-linux-android; host=$triple; ossl=android-x86_64; garch=amd64;;
x86) triple=i686-linux-android; host=$triple; ossl=android-x86; garch=386;;
*) exit 2;;
esac
out="$d/native/$1"; mkdir -p "$out"; src="$out/src"; mkdir -p "$src"
prefix="$out/cross"
 fetch https://github.com/openssl/openssl/releases/download/openssl-3.5.10/openssl-3.5.10.tar.gz openssl-3.5.10.tar.gz 809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03
 fetch https://download.gnome.org/sources/libxml2/2.15/libxml2-2.15.4.tar.xz libxml2-2.15.4.tar.xz 98087fd181d9070724f3fbc65c7377db03038eb92bd882374daff44940138821
 fetch https://www.infradead.org/openconnect/download/openconnect-9.21.tar.gz openconnect-9.21.tar.gz 5b32369467db6e5f317aa1ed12cfcbb81ed00bdbc765450b6bfcbdc300944a58
 mkdir -p "$d/ovpn"
 (pin https://github.com/OpenVPN/openvpn3.git "$d/ovpn/core" 285291ace90774c8fc9ba971b632a84666deee14; pin https://github.com/chriskohlhoff/asio.git "$d/ovpn/asio" 231cb29bab30f82712fcd54faaea42424cc6e710; pin https://github.com/fmtlib/fmt.git "$d/ovpn/fmt" 407c905e45ad75fc29bf0f9bb7c5c2fd3475976f)
echo "Building MMD SSH $1"
(cd "$app/native/mmdssh" && CC="$tool/bin/${triple}24-clang" CGO_ENABLED=1 GOOS=android GOARCH="$garch" go build -buildmode=c-shared -trimpath -ldflags '-s -w -extldflags=-Wl,-z,max-page-size=16384' -o "$out/libavammdssh.so" ./cmd/android)
echo "Building AvaSing $1"
(cd "$app/native/avasing" && CC="$tool/bin/${triple}24-clang" CGO_ENABLED=1 GOOS=android GOARCH="$garch" go build -tags 'with_quic,with_utls' -buildmode=c-shared -trimpath -ldflags '-s -w -extldflags=-Wl,-z,max-page-size=16384' -o "$out/libavasing.so" ./cmd/android)
echo "Building official Hysteria $1"
(cd "$app/native/avahysteria" && CC="$tool/bin/${triple}24-clang" CGO_ENABLED=1 GOOS=android GOARCH="$garch" go build -buildmode=c-shared -trimpath -ldflags '-s -w -extldflags=-Wl,-z,max-page-size=16384' -o "$out/libavahysteria.so" ./cmd/android)
echo "Building OpenSSL $1"
if [[ ! -f "$prefix/lib/libcrypto.a" ]]; then
 tar xzf "$d/openssl-3.5.10.tar.gz" -C "$src"
 (cd "$src/openssl-3.5.10" && ANDROID_NDK_HOME="$ANDROID_NDK_ROOT" ./Configure "$ossl" -D__ANDROID_API__=24 -fPIC no-shared no-tests --prefix="$prefix" --libdir=lib && make -j3 build_libs && make install_dev)
fi
echo "Building libxml2 $1"
export PKG_CONFIG="$d/host/bin/pkgconf" PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig"
export CC="$tool/bin/${triple}24-clang" CXX="$tool/bin/${triple}24-clang++" AR="$tool/bin/llvm-ar" RANLIB="$tool/bin/llvm-ranlib" STRIP="$tool/bin/llvm-strip"
export CFLAGS='-O2 -fPIC' LDFLAGS='-Wl,-z,max-page-size=16384 -Wl,--exclude-libs,ALL'
if [[ ! -f "$prefix/lib/libxml2.a" ]]; then
 tar xJf "$d/libxml2-2.15.4.tar.xz" -C "$src"
 (cd "$src/libxml2-2.15.4" && ./configure --host="$host" --prefix="$prefix" --disable-shared --enable-static --without-python --without-zlib --without-iconv --without-icu && make -j3 && make install)
fi
echo "Building OpenConnect $1"
if [[ ! -d "$src/openconnect-9.21" ]]; then
 tar xzf "$d/openconnect-9.21.tar.gz" -C "$src"
 (cd "$src/openconnect-9.21" && patch -s -p1 < "$n/openconnect/android-safety.patch")
fi
mkdir -p "$out/oc-build"
(
 cd "$out/oc-build"
 export OPENSSL_CFLAGS="-I$prefix/include" OPENSSL_LIBS="$prefix/lib/libssl.a $prefix/lib/libcrypto.a -ldl"
 export LIBXML2_CFLAGS="-I$prefix/include/libxml2" LIBXML2_LIBS="$prefix/lib/libxml2.a"
 export ZLIB_CFLAGS=' ' ZLIB_LIBS=-lz PKG_CONFIG="$d/host/bin/pkgconf"
 "$src/openconnect-9.21/configure" --host="$host" --disable-nls --disable-symvers --disable-static --enable-shared --without-gnutls --without-lz4 --without-stoken --without-libproxy --with-java="$tool/sysroot/usr/include" --enable-jni-standalone --with-vpnc-script=/etc/vpnc/vpnc-script --disable-insecure-debugging --prefix="$prefix"
 make -j3 libopenconnect.la
 cp .libs/libopenconnect.so "$out/libopenconnect.so"
)
echo "Building OpenVPN $1"
ov="$app/android/app/src/main/openvpn-native"
OPENSSL_ANDROID_PREFIX="$prefix" OPENVPN_ANDROID_CLANG="$tool/bin/${triple}24-clang++" \
  bash "$ov/build-openvpn.sh" "$d/ovpn" "$out/libavaopenvpn.so"
for so in "$out"/lib*.so; do "$tool/bin/llvm-readelf" -h -d "$so" | grep -E 'Machine:|NEEDED|SONAME'; done
