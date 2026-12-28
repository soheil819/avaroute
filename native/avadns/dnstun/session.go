// SPDX-License-Identifier: GPL-3.0-or-later
package dnstun

import (
	"context"
	"errors"
	"github.com/net2share/vaydns/client"
	"github.com/net2share/vaydns/noise"
	"github.com/net2share/vaydns/turbotunnel"
	"github.com/xtaci/kcp-go/v5"
	"github.com/xtaci/smux"
	"io"
	"net"
	"sync"
	"time"
)

var tunnelFailed = errors.New("DNS tunnel session unavailable")

// Pinned upstream primitives, same wire, KCP parameters, Noise handshake and
// smux v2 as VayDNS's Tunnel. Separate resolver construction is needed so all
// UDP/DoH/DoT socket creation is bound to the selected Android network.
type session struct {
	sess      *smux.Session
	kcp       *kcp.UDPSession
	dns       *client.DNSPacketConn
	resolver  net.PacketConn
	closeHTTP func()
	cancel    context.CancelFunc
	once      sync.Once
}

func (s *session) Close() error {
	s.once.Do(func() {
		s.cancel()
		if s.sess != nil {
			_ = s.sess.Close()
		}
		if s.kcp != nil {
			_ = s.kcp.Close()
		}
		if s.dns != nil {
			_ = s.dns.Close()
		}
		if s.resolver != nil {
			_ = s.resolver.Close()
		}
		if s.closeHTTP != nil {
			s.closeHTTP()
		}
	})
	return nil
}
func connect(ctx context.Context, p profile, r resolver, path string) (*session, error) {
	sessCtx, cancel := context.WithCancel(ctx)
	s := &session{cancel: cancel}
	ok := false
	defer func() {
		if !ok {
			_ = s.Close()
		}
	}()
	mtu := client.DNSNameCapacity(p.domain, p.maxQnameLen, 0) - p.wire.DataOverhead()
	if mtu < 25 {
		return nil, invalid
	}
	conn, addr, stats, closeHTTP, e := openResolver(sessCtx, r, path)
	if e != nil {
		return nil, tunnelFailed
	}
	s.resolver = conn
	s.closeHTTP = closeHTTP
	s.dns = client.NewDNSPacketConn(conn, addr, p.domain, nil, p.maxQnameLen, 0, p.wire, stats, p.rrType, turbotunnel.QueueSize, turbotunnel.DefaultQueueOverflowMode)
	s.kcp, e = kcp.NewConn2(addr, nil, 0, 0, s.dns)
	if e != nil {
		return nil, tunnelFailed
	}
	s.kcp.SetStreamMode(true)
	s.kcp.SetNoDelay(0, 0, 0, 1)
	s.kcp.SetWindowSize(turbotunnel.QueueSize/2, turbotunnel.QueueSize/2)
	if !s.kcp.SetMtu(mtu) {
		return nil, invalid
	}
	// Cancel the handshake immediately when the bridge stops, otherwise bounded.
	stop := context.AfterFunc(sessCtx, func() { _ = s.kcp.Close() })
	defer stop()
	_ = s.kcp.SetDeadline(time.Now().Add(15 * time.Second))
	channel, e := noise.NewClient(s.kcp, p.key)
	_ = s.kcp.SetDeadline(time.Time{})
	if e != nil || sessCtx.Err() != nil {
		return nil, tunnelFailed
	}
	cfg := smux.DefaultConfig()
	cfg.Version = 2
	cfg.KeepAliveInterval = p.keepalive
	cfg.KeepAliveTimeout = p.idle
	cfg.MaxStreamBuffer = 1024 * 1024
	s.sess, e = smux.Client(channel, cfg)
	if e != nil {
		return nil, tunnelFailed
	}
	ok = true
	return s, nil
}
func (s *session) open(ctx context.Context) (net.Conn, error) {
	type result struct {
		c *smux.Stream
		e error
	}
	ch := make(chan result)
	go func() {
		c, e := s.sess.OpenStream()
		select {
		case ch <- result{c, e}:
		case <-ctx.Done():
			if c != nil {
				_ = c.Close()
			}
		}
	}()
	select {
	case x := <-ch:
		if x.e != nil || x.c == nil {
			return nil, tunnelFailed
		}
		return x.c, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
func relay(ctx context.Context, a, b net.Conn) {
	defer a.Close()
	defer b.Close()
	stop := context.AfterFunc(ctx, func() { _ = a.Close(); _ = b.Close() })
	defer stop()
	done := make(chan struct{}, 2)
	for _, pair := range [][2]net.Conn{{a, b}, {b, a}} {
		go func(dst, src net.Conn) {
			_, _ = io.Copy(dst, src)
			if c, ok := dst.(interface{ CloseWrite() error }); ok {
				_ = c.CloseWrite()
			} else {
				_ = dst.Close()
			}
			done <- struct{}{}
		}(pair[0], pair[1])
	}
	<-done
	<-done
}
