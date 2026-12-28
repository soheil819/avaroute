// SPDX-License-Identifier: GPL-3.0-or-later
package dnstun

import (
	"context"
	"crypto/tls"
	"errors"
	"github.com/net2share/vaydns/client"
	"github.com/net2share/vaydns/turbotunnel"
	"golang.org/x/sys/unix"
	"io"
	"net"
	"net/http"
	"runtime"
	"strings"
	"syscall"
	"time"
)

var protectionDenied = errors.New("DNS resolver socket protection denied")

func verifyProtectPath(path string) error {
	if runtime.GOOS == "android" && !strings.HasPrefix(path, "@ava-") {
		return protectionDenied
	}
	if len(path) > 100 || strings.ContainsRune(path, 0) {
		return protectionDenied
	}
	return nil
}

// All resolver sockets must be protected and bound to the Android network by
// the existing app's authenticated Unix FD broker, before a packet is sent.
// A missing/failed acknowledgement aborts socket creation rather than falling
// back to the VPN, system dialer, or another implicit network.
func protectedControl(ctx context.Context, path string) func(string, string, syscall.RawConn) error {
	return func(_, _ string, raw syscall.RawConn) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if path == "" {
			if runtime.GOOS == "android" {
				return protectionDenied
			}
			return nil
		}
		var result error
		e := raw.Control(func(fd uintptr) {
			dial := net.Dialer{Timeout: 3 * time.Second}
			c, err := dial.DialContext(ctx, "unix", path)
			if err != nil {
				result = protectionDenied
				return
			}
			defer c.Close()
			_ = c.SetDeadline(time.Now().Add(3 * time.Second))
			u, ok := c.(*net.UnixConn)
			if !ok {
				result = protectionDenied
				return
			}
			n, _, err := u.WriteMsgUnix([]byte{1}, unix.UnixRights(int(fd)), nil)
			if n != 1 || err != nil {
				result = protectionDenied
				return
			}
			var ack [1]byte
			_, err = io.ReadFull(u, ack[:])
			if err != nil || ack[0] != 1 {
				result = protectionDenied
			}
		})
		if e != nil {
			return e
		}
		return result
	}
}

type exactDoH struct {
	base *http.Transport
	spec string
	ctx  context.Context
}

func (r exactDoH) RoundTrip(req *http.Request) (*http.Response, error) {
	// The upstream HTTP client follows redirects; reject changed URLs here.
	if req.Method != "POST" || req.URL.String() != r.spec {
		return nil, errors.New("DoH endpoint changed")
	}
	if r.ctx.Err() != nil {
		return nil, r.ctx.Err()
	}
	ctx, cancel := context.WithCancel(req.Context())
	stop := context.AfterFunc(r.ctx, cancel)
	resp, err := r.base.RoundTrip(req.WithContext(ctx))
	if err != nil {
		stop()
		cancel()
		return nil, err
	}
	resp.Body = &boundedBody{ReadCloser: resp.Body, done: func() { stop(); cancel() }}
	return resp, nil
}

type boundedBody struct {
	io.ReadCloser
	done func()
}

func (b *boundedBody) Close() error { e := b.ReadCloser.Close(); b.done(); return e }
func openResolver(ctx context.Context, r resolver, path string) (net.PacketConn, net.Addr, *client.ForgedStats, func(), error) {
	control := protectedControl(ctx, path)
	noop := func() {}
	switch r.kind {
	case "udp":
		addr, e := net.ResolveUDPAddr("udp", r.addr)
		if e != nil {
			return nil, nil, nil, noop, invalid
		}
		// Numeric literal only; every per-query UDP socket invokes protectedControl.
		conn, stats, e := client.NewUDPPacketConn(addr, control, 8, 2*time.Second, true, turbotunnel.QueueSize, turbotunnel.DefaultQueueOverflowMode)
		return conn, addr, stats, noop, e
	case "doh":
		transport := &http.Transport{Proxy: nil, ForceAttemptHTTP2: true, DisableCompression: true, TLSClientConfig: &tls.Config{ServerName: r.serverName, MinVersion: tls.VersionTLS12, RootCAs: r.rootCAs}, TLSHandshakeTimeout: 10 * time.Second, ResponseHeaderTimeout: 10 * time.Second, IdleConnTimeout: 15 * time.Second}
		transport.DialContext = func(requestCtx context.Context, network, addr string) (net.Conn, error) {
			if addr != r.authority || network != "tcp" || ctx.Err() != nil {
				return nil, protectionDenied
			}
			d := net.Dialer{Timeout: 10 * time.Second, Control: control}
			return d.DialContext(requestCtx, "tcp", r.addr)
		}
		conn, e := client.NewHTTPPacketConn(exactDoH{transport, r.url.String(), ctx}, r.url.String(), 8, turbotunnel.QueueSize, turbotunnel.DefaultQueueOverflowMode)
		return conn, turbotunnel.DummyAddr{}, nil, transport.CloseIdleConnections, e
	case "dot":
		dial := func(requestCtx context.Context, network, addr string) (net.Conn, error) {
			if network != "tcp" || addr != r.authority || ctx.Err() != nil {
				return nil, protectionDenied
			}
			d := tls.Dialer{NetDialer: &net.Dialer{Timeout: 10 * time.Second, Control: control}, Config: &tls.Config{ServerName: r.serverName, MinVersion: tls.VersionTLS12, RootCAs: r.rootCAs}}
			dialCtx, cancel := context.WithCancel(requestCtx)
			stop := context.AfterFunc(ctx, cancel)
			defer stop()
			defer cancel()
			return d.DialContext(dialCtx, "tcp", r.addr)
		}
		conn, e := client.NewTLSPacketConn(r.authority, dial, turbotunnel.QueueSize, turbotunnel.DefaultQueueOverflowMode)
		return conn, turbotunnel.DummyAddr{}, nil, noop, e
	}
	return nil, nil, nil, noop, invalid
}
