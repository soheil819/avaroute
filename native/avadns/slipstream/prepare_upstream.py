#!/usr/bin/env python3
"""Apply narrowly scoped Android/mobile patches to pinned official Slipstream.

Based on the documented private Unix-listener pattern in RawlineMobile's
prepare_mobile_slipstream.py; independently adds authenticated FD protection.
No DNS encoding, QUIC or certificate verification changes.
"""
from pathlib import Path
import subprocess, sys
root = Path(sys.argv[1]).resolve()
revision = "7de506b222c83ae97a19a618e33fe26899af1bd5"
assert subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip() == revision
client = root / "crates/slipstream-client/src"
def patch(path, changes):
    p = root / path
    s = p.read_text()
    for old,new in changes:
        if s.count(old) != 1:
            raise SystemExit(f"upstream patch mismatch: {path}: {old[:80]}")
        s = s.replace(old,new)
    p.write_text(s)
base="crates/slipstream-client/src/"
patch(base+"runtime/setup.rs", [
 ("    bind_first_resolved_with_ipv4_fallback, bind_tcp_listener_addr, bind_udp_socket_addr,", "    bind_first_resolved_with_ipv4_fallback, bind_udp_socket_addr,"),
 ("use tokio::net::{TcpListener as TokioTcpListener, UdpSocket as TokioUdpSocket};", "use tokio::net::{UnixListener as TokioTcpListener, UdpSocket as TokioUdpSocket};\nuse std::os::fd::AsRawFd;\n#[path = \"protect.rs\"]\nmod protect;"),
 ("    bind_first_resolved_with_ipv4_fallback(\n        \"::\",", "    let socket = bind_first_resolved_with_ipv4_fallback(\n        \"::\","),
 ("    .map_err(map_io)\n}", "    .map_err(map_io)?;\n    protect::protect_udp(socket.as_raw_fd()).map_err(map_io)?;\n    Ok(socket)\n}"),
 ("    bind_first_resolved_with_ipv4_fallback(host, port, bind_tcp_listener_addr, \"TCP listener\").await", "    let _ = port;\n    // The parent creates and owns a fresh mode-0700 session directory.\n    let listener = TokioTcpListener::bind(host)?;\n    Ok((listener, host.to_owned()))")])
for path,old,new in [
 ("streams/acceptor.rs","use tokio::net::TcpListener as TokioTcpListener;","use tokio::net::UnixListener as TokioTcpListener;"),
 ("streams/state.rs","use tokio::net::TcpStream as TokioTcpStream;","use tokio::net::UnixStream as TokioTcpStream;"),
 ("streams/io_tasks.rs","tokio::net::tcp::OwnedReadHalf","tokio::net::unix::OwnedReadHalf"),
 ("streams/io_tasks.rs","tokio::net::tcp::OwnedWriteHalf","tokio::net::unix::OwnedWriteHalf"),
 ("streams/command_dispatch.rs","            let _ = stream.set_nodelay(true);\n","")]: patch(base+path,[(old,new)])
(client/"runtime/protect.rs").write_text((Path(__file__).parent/"protect.rs").read_text())
# CMake can find vendored OpenSSL outside the NDK sysroot. Apple's /bin/bash
# is 3.2 and does not support lowercasing expansions; use POSIX tr instead.
patch("scripts/build_picoquic.sh", [
 ('case "${CARGO_FEATURE_PICOQUIC_MINIMAL_BUILD,,}" in', 'case "$(printf %s "$CARGO_FEATURE_PICOQUIC_MINIMAL_BUILD" | tr "[:upper:]" "[:lower:]")" in'),
 ('  CMAKE_ARGS+=("-DCMAKE_TOOLCHAIN_FILE=${TOOLCHAIN_FILE}")\n', '  CMAKE_ARGS+=("-DCMAKE_TOOLCHAIN_FILE=${TOOLCHAIN_FILE}")\n  CMAKE_ARGS+=("-DCMAKE_FIND_ROOT_PATH_MODE_LIBRARY=BOTH" "-DCMAKE_FIND_ROOT_PATH_MODE_INCLUDE=BOTH" "-DCMAKE_FIND_ROOT_PATH_MODE_PACKAGE=BOTH")\n')])
patch("crates/slipstream-ffi/build/cc.rs",[(
 '            env::var("RUST_ANDROID_GRADLE_CC")\n                .or_else(|_| env::var("CC"))',
 '            env::var("AVA_SLIPSTREAM_ANDROID_CC")\n                .or_else(|_| env::var("RUST_ANDROID_GRADLE_CC"))\n                .or_else(|_| env::var("CC"))')])
