#!/usr/bin/env bash
# Build the independent official SlipStream engine with the local private
# listener and VpnService socket-protection patch. No app installation.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mode=${1:?host or android-arm64 required}
work=$(mkdir -p "${2:?isolated output directory required}" && cd "$2" && pwd)
revision=7de506b222c83ae97a19a618e33fe26899af1bd5
picoquic=d4a865c54929cfeb2a61902a0340b8758ad5492e
# The pinned picoquic CMake FetchContent references picotls
# 5a4461d8a3948d9d26bf861e7d90cb80d8093515.
if [ ! -e "$work/source/.git" ]; then
  git init -q "$work/source"
  git -C "$work/source" fetch -q --depth=1 https://github.com/Mygod/slipstream-rust.git "$revision"
  git -C "$work/source" checkout -q --detach FETCH_HEAD
  git -C "$work/source" submodule update -q --init --recursive --depth 1
  python3 "$here/prepare_upstream.py" "$work/source"
fi
test "$(git -C "$work/source" rev-parse HEAD)" = "$revision"
test "$(git -C "$work/source/vendor/picoquic" rev-parse HEAD)" = "$picoquic"
# Build permits the mobile patch only in this isolated upstream checkout.
cmp "$here/protect.rs" "$work/source/crates/slipstream-client/src/runtime/protect.rs"
mkdir -p "$work/target" "$work/no-pkgconfig" "$work/artifacts"
# rustup-managed Rust 1.97.1, cmake, pkg-config, make, perl and native compiler
# must be installed. Keep all caches in the supplied work directory if desired.
export CARGO_TARGET_DIR="$work/target" CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-2}
export CMAKE_BUILD_PARALLEL_LEVEL=${CMAKE_BUILD_PARALLEL_LEVEL:-2}
export MAKEFLAGS=${MAKEFLAGS:--j2}
# Disable optional host brotli discovery; avoid accidentally linking it into Android.
export PKG_CONFIG_LIBDIR="$work/no-pkgconfig" PKG_CONFIG_PATH=
cd "$work/source"
case "$mode" in
 host)
   export PICOQUIC_BUILD_DIR="$work/picoquic-host"
   if [ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ]; then export CMAKE_OSX_ARCHITECTURES=arm64; fi
   cargo +1.97.1 build --locked -p slipstream-client -p slipstream-server --features openssl-vendored,picoquic-minimal-build
   cp "$work/target/debug/slipstream-client" "$work/artifacts/slipstream-client"
   cp "$work/target/debug/slipstream-server" "$work/artifacts/slipstream-server"
   ;;
 android-arm64)
   : "${ANDROID_NDK_HOME:?Android NDK 27.1.12297006 path required}"
   case "$(uname -s)" in Darwin) host=darwin-x86_64;; Linux) host=linux-x86_64;; *) exit 2;; esac
   ndk="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/$host/bin"
   export ANDROID_ABI=arm64-v8a ANDROID_PLATFORM=android-24 PICOQUIC_BUILD_DIR="$work/picoquic-android-arm64"
   export AVA_SLIPSTREAM_ANDROID_CC="$ndk/aarch64-linux-android24-clang"
   export CC_aarch64_linux_android="$AVA_SLIPSTREAM_ANDROID_CC" AR_aarch64_linux_android="$ndk/llvm-ar" RANLIB_aarch64_linux_android="$ndk/llvm-ranlib"
   export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$AVA_SLIPSTREAM_ANDROID_CC"
   export CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS='-C link-arg=-Wl,-z,max-page-size=16384'
   export CARGO_PROFILE_RELEASE_LTO=thin
   cargo +1.97.1 build --release --locked --target aarch64-linux-android -p slipstream-client --features openssl-vendored,picoquic-minimal-build
   cp "$work/target/aarch64-linux-android/release/slipstream-client" "$work/artifacts/libslipstream_client.so"
   chmod 755 "$work/artifacts/libslipstream_client.so"
   "$ndk/llvm-readelf" -h "$work/artifacts/libslipstream_client.so" | grep -q AArch64
   "$ndk/llvm-readelf" -l "$work/artifacts/libslipstream_client.so" | grep -q /system/bin/linker64
   ;;
 *) echo 'Unknown build mode' >&2;exit 2;;
esac
cp "$here"/licenses/* "$work/artifacts/"
(cd "$work/artifacts" && shasum -a256 * > "$work/SHA256SUMS")
printf 'Official SlipStream %s\nPicoquic %s\nRust 1.97.1\n' "$revision" "$picoquic" > "$work/SOURCES.txt"
