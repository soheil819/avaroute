// SPDX-License-Identifier: GPL-3.0-or-later
package dnstun

import (
	"context"
	"crypto/subtle"
	"errors"
	log "github.com/sirupsen/logrus"
	"io"
	"net"
	"strconv"
	"sync"
	"time"
)

var authFailed = errors.New("SOCKS authentication failed")
var badRequest = errors.New("invalid SOCKS request")
var quiet sync.Once

type bridge struct {
	ctx        context.Context
	cancel     context.CancelFunc
	profile    profile
	protect    string
	listener   net.Listener
	user, pass string
	mu         sync.Mutex
	current    *session
	next       int
	once       sync.Once
	done       chan struct{}
}

// Start opens only an authenticated local SOCKS5 TCP listener. The remote
// tunnel is established on first CONNECT, authenticated by the pinned Noise
// public key. No credentials are persisted or logged. DNS must be carried
// through this TCP proxy by the caller; SOCKS UDP ASSOCIATE is rejected.
func Start(ctx context.Context, configJSON []byte, protectPath string, port int, username, password string) (io.Closer, error) {
	if ctx == nil || ctx.Err() != nil || port < 1024 || port > 65535 || len(username) < 16 || len(password) < 24 || !credential(username) || !credential(password) {
		return nil, invalid
	}
	if e := verifyProtectPath(protectPath); e != nil {
		return nil, e
	}
	p, e := parseProfile(configJSON)
	if e != nil {
		return nil, e
	}
	// Upstream diagnostic logs can contain resolver addresses; this engine runs
	// in its own worker, so silence them rather than risking credential leakage.
	quiet.Do(func() { log.SetOutput(io.Discard) })
	local, e := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if e != nil {
		return nil, errors.New("local DNS bridge unavailable")
	}
	ctx, cancel := context.WithCancel(ctx)
	b := &bridge{ctx: ctx, cancel: cancel, profile: p, protect: protectPath, listener: local, user: username, pass: password, done: make(chan struct{})}
	go b.serve()
	go func() { <-ctx.Done(); _ = local.Close() }()
	return b, nil
}
func (b *bridge) getSession() (*session, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.ctx.Err() != nil {
		return nil, b.ctx.Err()
	}
	if b.current != nil && !b.current.sess.IsClosed() {
		return b.current, nil
	}
	if b.current != nil {
		_ = b.current.Close()
		b.current = nil
	}
	r := b.profile.resolvers[b.next%len(b.profile.resolvers)]
	b.next++
	s, e := connect(b.ctx, b.profile, r, b.protect)
	if e != nil {
		return nil, e
	}
	b.current = s
	return s, nil
}
func (b *bridge) open(ctx context.Context) (net.Conn, error) {
	for i := 0; i < 2; i++ {
		s, e := b.getSession()
		if e != nil {
			return nil, e
		}
		c, e := s.open(ctx)
		if e == nil {
			return c, nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		b.mu.Lock()
		if b.current == s {
			_ = s.Close()
			b.current = nil
		}
		b.mu.Unlock()
	}
	return nil, tunnelFailed
}
func (b *bridge) Close() error {
	b.once.Do(func() {
		b.cancel()
		_ = b.listener.Close()
		b.mu.Lock()
		if b.current != nil {
			_ = b.current.Close()
			b.current = nil
		}
		b.mu.Unlock()
		<-b.done
	})
	return nil
}
func (b *bridge) serve() {
	var wg sync.WaitGroup
	defer func() { wg.Wait(); close(b.done) }()
	limit := make(chan struct{}, 64)
	for {
		c, e := b.listener.Accept()
		if e != nil {
			return
		}
		select {
		case limit <- struct{}{}:
		case <-b.ctx.Done():
			_ = c.Close()
			return
		default:
			_ = c.Close()
			continue
		}
		wg.Add(1)
		go func() { defer wg.Done(); defer func() { <-limit }(); b.handle(c) }()
	}
}
func (b *bridge) handle(c net.Conn) {
	defer c.Close()
	stop := context.AfterFunc(b.ctx, func() { _ = c.Close() })
	defer stop()
	_ = c.SetDeadline(time.Now().Add(20 * time.Second))
	if inboundAuth(c, b.user, b.pass) != nil {
		return
	}
	target, e := readConnect(c)
	if e != nil {
		return
	}
	ctx, cancel := context.WithTimeout(b.ctx, 30*time.Second)
	defer cancel()
	stream, e := b.open(ctx)
	if e != nil {
		reply(c, 5)
		return
	}
	defer stream.Close()
	_ = stream.SetDeadline(time.Now().Add(15 * time.Second))
	if remoteConnect(stream, b.profile.backend, target) != nil {
		reply(c, 5)
		return
	}
	_ = c.SetDeadline(time.Time{})
	_ = stream.SetDeadline(time.Time{})
	reply(c, 0)
	relay(b.ctx, c, stream)
}
func readN(r io.Reader, n int) ([]byte, error) {
	p := make([]byte, n)
	_, e := io.ReadFull(r, p)
	return p, e
}
func writeAll(w io.Writer, p []byte) error {
	for len(p) > 0 {
		n, e := w.Write(p)
		if e != nil {
			return e
		}
		if n <= 0 {
			return io.ErrShortWrite
		}
		p = p[n:]
	}
	return nil
}
func inboundAuth(c net.Conn, user, pass string) error {
	h, e := readN(c, 2)
	if e != nil || h[0] != 5 || h[1] == 0 {
		return authFailed
	}
	methods, e := readN(c, int(h[1]))
	if e != nil {
		return authFailed
	}
	ok := false
	for _, m := range methods {
		ok = ok || m == 2
	}
	if !ok {
		_ = writeAll(c, []byte{5, 255})
		return authFailed
	}
	if writeAll(c, []byte{5, 2}) != nil {
		return authFailed
	}
	h, e = readN(c, 2)
	if e != nil || h[0] != 1 || h[1] == 0 {
		return authFailed
	}
	u, e := readN(c, int(h[1]))
	if e != nil {
		return authFailed
	}
	n, e := readN(c, 1)
	if e != nil || n[0] == 0 {
		return authFailed
	}
	p, e := readN(c, int(n[0]))
	if e != nil {
		return authFailed
	}
	ok = subtle.ConstantTimeCompare(u, []byte(user))&subtle.ConstantTimeCompare(p, []byte(pass)) == 1
	clear(u)
	clear(p)
	code := byte(1)
	if ok {
		code = 0
	}
	if writeAll(c, []byte{1, code}) != nil || !ok {
		return authFailed
	}
	return nil
}
func reply(c net.Conn, code byte) { _ = writeAll(c, []byte{5, code, 0, 1, 0, 0, 0, 0, 0, 0}) }
func readAddress(r io.Reader) ([]byte, error) {
	typ, e := readN(r, 1)
	if e != nil {
		return nil, e
	}
	p := append([]byte{}, typ...)
	var n int
	switch typ[0] {
	case 1:
		n = 4
	case 4:
		n = 16
	case 3:
		l, e := readN(r, 1)
		if e != nil || l[0] == 0 {
			return nil, badRequest
		}
		p = append(p, l...)
		n = int(l[0])
	default:
		return nil, badRequest
	}
	host, e := readN(r, n)
	if e != nil {
		return nil, e
	}
	if typ[0] == 3 && !validName(string(host)) {
		return nil, badRequest
	}
	p = append(p, host...)
	port, e := readN(r, 2)
	if e != nil {
		return nil, e
	}
	return append(p, port...), nil
}
func readConnect(c net.Conn) ([]byte, error) {
	h, e := readN(c, 3)
	if e != nil || h[0] != 5 || h[2] != 0 {
		return nil, badRequest
	}
	if h[1] != 1 {
		reply(c, 7)
		return nil, badRequest
	}
	target, e := readAddress(c)
	if e != nil || target[len(target)-1] == 0 && target[len(target)-2] == 0 {
		reply(c, 8)
		return nil, badRequest
	}
	return target, nil
}
func remoteConnect(c net.Conn, b backendConfig, target []byte) error {
	mode := byte(0)
	if b.User != "" {
		mode = 2
	}
	if writeAll(c, []byte{5, 1, mode}) != nil {
		return authFailed
	}
	h, e := readN(c, 2)
	if e != nil || h[0] != 5 || h[1] != mode {
		return authFailed
	}
	if mode == 2 {
		auth := append([]byte{1, byte(len(b.User))}, []byte(b.User)...)
		auth = append(auth, byte(len(b.Password)))
		auth = append(auth, []byte(b.Password)...)
		e = writeAll(c, auth)
		clear(auth)
		if e != nil {
			return authFailed
		}
		h, e = readN(c, 2)
		if e != nil || h[0] != 1 || h[1] != 0 {
			return authFailed
		}
	}
	if writeAll(c, append([]byte{5, 1, 0}, target...)) != nil {
		return badRequest
	}
	h, e = readN(c, 3)
	if e != nil || h[0] != 5 || h[1] != 0 || h[2] != 0 {
		return badRequest
	}
	_, e = readAddress(c)
	return e
}
