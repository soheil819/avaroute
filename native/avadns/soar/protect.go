// SPDX-License-Identifier: GPL-3.0-or-later
package soar

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"runtime"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

func validateProtectPath(path string) error {
	if len(path) < 2 || len(path) > 100 || strings.ContainsRune(path, 0) {
		return errors.New("Soar requires a socket-protection endpoint")
	}
	if runtime.GOOS == "android" && !strings.HasPrefix(path, "@ava-sb-") {
		return errors.New("invalid Android protection endpoint")
	}
	return nil
}

// Pass the freshly created socket FD to AvaRoute's existing VpnService broker.
// A missing, malformed or denied acknowledgement fails closed before any dial.
func protectControl(path string) func(string, string, syscall.RawConn) error {
	return func(_, _ string, conn syscall.RawConn) error {
		var protectionErr error
		err := conn.Control(func(fd uintptr) { protectionErr = protectFD(path, int(fd)) })
		if err != nil {
			return err
		}
		return protectionErr
	}
}
func protectFD(path string, fd int) error {
	sock, err := unix.Socket(unix.AF_UNIX, unix.SOCK_STREAM, 0)
	if err != nil {
		return err
	}
	defer unix.Close(sock)
	unix.CloseOnExec(sock)
	timeout := unix.NsecToTimeval((3 * time.Second).Nanoseconds())
	if err = unix.SetsockoptTimeval(sock, unix.SOL_SOCKET, unix.SO_RCVTIMEO, &timeout); err != nil {
		return err
	}
	if err = unix.SetsockoptTimeval(sock, unix.SOL_SOCKET, unix.SO_SNDTIMEO, &timeout); err != nil {
		return err
	}
	if err = unix.Connect(sock, &unix.SockaddrUnix{Name: path}); err != nil {
		return err
	}
	if err = unix.Sendmsg(sock, []byte{1}, unix.UnixRights(fd), nil, 0); err != nil {
		return err
	}
	b := []byte{0}
	n, err := unix.Read(sock, b)
	if err != nil || n != 1 || b[0] != 1 {
		return errors.New("Soar resolver socket protection denied")
	}
	return nil
}

type guardedPacketConn struct {
	net.PacketConn
	allow map[netip.AddrPort]struct{}
}

func (g *guardedPacketConn) WriteTo(p []byte, a net.Addr) (int, error) {
	u, ok := a.(*net.UDPAddr)
	if !ok {
		return 0, errors.New("invalid Soar resolver endpoint")
	}
	addr := u.AddrPort()
	addr = netip.AddrPortFrom(addr.Addr().Unmap(), addr.Port())
	if _, ok = g.allow[addr]; !ok {
		return 0, errors.New("unconfigured Soar resolver")
	}
	return g.PacketConn.WriteTo(p, a)
}

func resolverHooks(sessionCtx context.Context, path string, allow map[netip.AddrPort]struct{}) (func(context.Context, string, string) (net.PacketConn, error), func(context.Context, string, string) (net.Conn, error)) {
	ctrl := protectControl(path)
	listen := func(ctx context.Context, network, address string) (net.PacketConn, error) {
		if network != "udp" || address != ":0" || sessionCtx.Err() != nil {
			return nil, errors.New("invalid Soar resolver socket request")
		}
		lc := net.ListenConfig{Control: ctrl}
		pc, err := lc.ListenPacket(ctx, network, address)
		if err != nil {
			return nil, err
		}
		if sessionCtx.Err() != nil {
			pc.Close()
			return nil, sessionCtx.Err()
		}
		return &guardedPacketConn{pc, allow}, nil
	}
	dial := func(ctx context.Context, network, address string) (net.Conn, error) {
		if network != "tcp" || sessionCtx.Err() != nil {
			return nil, errors.New("invalid Soar resolver dial request")
		}
		addr, err := netip.ParseAddrPort(address)
		if err != nil {
			return nil, errors.New("invalid Soar resolver dial address")
		}
		addr = netip.AddrPortFrom(addr.Addr().Unmap(), addr.Port())
		if _, ok := allow[addr]; !ok {
			return nil, errors.New("unconfigured Soar resolver")
		}
		dialCtx, cancel := context.WithCancel(ctx)
		stop := context.AfterFunc(sessionCtx, cancel)
		defer stop()
		defer cancel()
		d := net.Dialer{Timeout: 5 * time.Second, Control: ctrl}
		c, err := d.DialContext(dialCtx, network, addr.String())
		if err == nil && sessionCtx.Err() != nil {
			c.Close()
			return nil, sessionCtx.Err()
		}
		return c, err
	}
	return listen, dial
}
