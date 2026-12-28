// Copyright (c) AvaRoute contributors. SPDX-License-Identifier: Apache-2.0
// Injected into the pinned Apache-2.0 SlipStream client during build.
// This UDP socket has only been bound; do not emit any DNS packet until the
// owner VpnService has protected and bound the descriptor to its underlay.
use std::io::{self, Read};
use std::os::fd::{AsRawFd, FromRawFd, RawFd};
use std::os::unix::net::UnixStream;
use std::time::Duration;

fn invalid() -> io::Error { io::Error::new(io::ErrorKind::PermissionDenied, "resolver protector rejected") }

#[cfg(any(target_os = "android", target_os = "linux"))]
fn abstract_stream(path: &str) -> io::Result<UnixStream> {
    let name = path.strip_prefix('@').ok_or_else(invalid)?.as_bytes();
    if name.is_empty() || name.len() > 106 || name.contains(&0) { return Err(invalid()); }
    let fd = unsafe { libc::socket(libc::AF_UNIX, libc::SOCK_STREAM | libc::SOCK_CLOEXEC, 0) };
    if fd < 0 { return Err(io::Error::last_os_error()); }
    // Rust now owns and closes fd even when connect fails.
    let stream = unsafe { UnixStream::from_raw_fd(fd) };
    let mut address: libc::sockaddr_un = unsafe { std::mem::zeroed() };
    address.sun_family = libc::AF_UNIX as libc::sa_family_t;
    for (i, byte) in name.iter().enumerate() { address.sun_path[i + 1] = *byte as libc::c_char; }
    let bytes = std::mem::offset_of!(libc::sockaddr_un, sun_path) + 1 + name.len();
    let result = unsafe { libc::connect(stream.as_raw_fd(), (&address as *const libc::sockaddr_un).cast(), bytes as libc::socklen_t) };
    if result != 0 { return Err(io::Error::last_os_error()); }
    Ok(stream)
}

fn protector(path: &str) -> io::Result<UnixStream> {
    #[cfg(target_os = "android")]
    { return abstract_stream(path); }
    #[cfg(not(target_os = "android"))]
    {
        #[cfg(target_os = "linux")]
        if path.starts_with('@') { return abstract_stream(path); }
        // Filesystem socket exists only for isolated host regression fixtures.
        if !path.starts_with('/') { return Err(invalid()); }
        UnixStream::connect(path)
    }
}

pub(crate) fn protect_udp(fd: RawFd) -> io::Result<()> {
    let path=match std::env::var("AVA_SLIPSTREAM_PROTECT_PATH") {
        Ok(value) if !value.is_empty() => value,
        // Android always fails closed. Host-only synthetic fixtures may opt out.
        _ if !cfg!(target_os = "android") => return Ok(()),
        _ => return Err(invalid()),
    };
    let mut stream = protector(&path)?;
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    stream.set_write_timeout(Some(Duration::from_secs(3)))?;
    let marker: [u8; 1] = [1];
    let mut io_vector = libc::iovec { iov_base: marker.as_ptr() as *mut libc::c_void, iov_len: 1 };
    let size = std::mem::size_of::<RawFd>() as libc::c_uint;
    let space = unsafe { libc::CMSG_SPACE(size) } as usize;
    // Allocate aligned native control buffer, not a byte array with alignment 1.
    let mut control = vec![0usize; space.div_ceil(std::mem::size_of::<usize>())];
    let mut message: libc::msghdr = unsafe { std::mem::zeroed() };
    message.msg_iov = &mut io_vector;
    message.msg_iovlen = 1;
    message.msg_control = control.as_mut_ptr().cast();
    message.msg_controllen = space as _;
    unsafe {
        let header = libc::CMSG_FIRSTHDR(&message);
        if header.is_null() { return Err(invalid()); }
        (*header).cmsg_level = libc::SOL_SOCKET;
        (*header).cmsg_type = libc::SCM_RIGHTS;
        (*header).cmsg_len = libc::CMSG_LEN(size) as _;
        std::ptr::write_unaligned(libc::CMSG_DATA(header).cast::<RawFd>(), fd);
        if libc::sendmsg(stream.as_raw_fd(), &message, 0) != 1 { return Err(io::Error::last_os_error()); }
    }
    let mut ack = [0u8;1];
    stream.read_exact(&mut ack)?;
    if ack != [1] { return Err(invalid()); }
    Ok(())
}
