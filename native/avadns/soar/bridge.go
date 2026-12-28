// SPDX-License-Identifier: GPL-3.0-or-later
// The standalone, authenticated AvaRoute SOCKS5-to-Soar TCP stream bridge.
// The RawlineMobile carrier is credited in README.md; no subprocess required.
package soar

import (
	"context"
	"crypto/subtle"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"strconv"
	"sync"
	"time"

	upstream "github.com/getlantern/soar"
)

type session struct {
	ctx                context.Context
	cancel             context.CancelFunc
	listener           net.Listener
	client             *upstream.Client
	done               chan struct{}
	once               sync.Once
	username, password string
	dialTimeout        time.Duration
}

// Start initializes the pinned Soar client and authenticated IPv4 loopback
// SOCKS5 listener. The client handshakes lazily on the first CONNECT. No UDP
// forwarding is provided; UDP/ASSOCIATE is explicitly rejected.
func Start(ctx context.Context, configJSON []byte, protectPath string, port int, username, password string) (io.Closer, error) {
	if ctx == nil || ctx.Err() != nil || port < 1024 || port > 65535 || len(username) < 16 || len(username) > 255 || len(password) < 24 || len(password) > 255 {
		return nil, errors.New("invalid Soar bridge parameters")
	}
	if err := validateProtectPath(protectPath); err != nil {
		return nil, err
	}
	cfg, allow, dialTimeout, err := parseConfig(configJSON)
	if err != nil {
		return nil, err
	}
	sessionCtx, cancel := context.WithCancel(ctx)
	cfg.ListenPacket, cfg.DialTCP = resolverHooks(sessionCtx, protectPath, allow)
	// The only unprotected socket is this authenticated loopback listener.
	listener, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		cancel()
		return nil, err
	}
	client, err := upstream.NewClient(cfg)
	if err != nil {
		cancel()
		listener.Close()
		return nil, err
	}
	s := &session{ctx: sessionCtx, cancel: cancel, listener: listener, client: client, done: make(chan struct{}), username: username, password: password, dialTimeout: dialTimeout}
	go s.serve()
	context.AfterFunc(sessionCtx, func() { _ = s.Close() })
	return s, nil
}
func (s *session) Close() error {
	s.once.Do(func() { s.cancel(); _ = s.listener.Close(); _ = s.client.Close(); <-s.done })
	return nil
}

func (s *session) serve() {
	defer close(s.done)
	var wg sync.WaitGroup
	defer wg.Wait()
	// Limit unauthenticated/idle loopback clients as well as native streams.
	slots := make(chan struct{}, 128)
	for {
		conn, err := s.listener.Accept()
		if err != nil {
			s.cancel()
			return
		}
		select {
		case slots <- struct{}{}:
		default:
			conn.Close()
			continue
		}
		wg.Add(1)
		go func() { defer wg.Done(); defer func() { <-slots }(); s.handle(conn) }()
	}
}
func (s *session) handle(conn net.Conn) {
	defer conn.Close()
	stop := context.AfterFunc(s.ctx, func() { _ = conn.Close() })
	defer stop()
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
	if !authenticate(conn, s.username, s.password) {
		return
	}
	var request [4]byte
	if _, err := io.ReadFull(conn, request[:]); err != nil || request[0] != 5 || request[2] != 0 {
		return
	}
	if request[1] != 1 {
		reply(conn, 7)
		return
	}
	target, err := readDestination(conn, request[3])
	if err != nil {
		reply(conn, 8)
		return
	}
	dialCtx, cancel := context.WithTimeout(s.ctx, s.dialTimeout)
	// No direct socket ever opens to the requested destination. Soar sends the
	// CONNECT target to its authenticated remote server as stream data.
	remote, err := s.client.DialContext(dialCtx, "tcp", target)
	cancel()
	if err != nil {
		reply(conn, 5)
		return
	}
	defer remote.Close()
	stopRemote := context.AfterFunc(s.ctx, func() { _ = remote.Close() })
	defer stopRemote()
	_ = conn.SetDeadline(time.Time{})
	if !reply(conn, 0) {
		return
	}
	relay(conn, remote)
}

func authenticate(conn net.Conn, user, pass string) bool {
	var header [2]byte
	if _, err := io.ReadFull(conn, header[:]); err != nil || header[0] != 5 || header[1] == 0 {
		return false
	}
	methods := make([]byte, header[1])
	if _, err := io.ReadFull(conn, methods); err != nil {
		return false
	}
	offered := false
	for _, m := range methods {
		if m == 2 {
			offered = true
		}
	}
	if !offered {
		_, _ = conn.Write([]byte{5, 255})
		return false
	}
	if _, err := conn.Write([]byte{5, 2}); err != nil {
		return false
	}
	if _, err := io.ReadFull(conn, header[:]); err != nil || header[0] != 1 || header[1] == 0 {
		return false
	}
	u := make([]byte, header[1])
	defer clear(u)
	if _, err := io.ReadFull(conn, u); err != nil {
		return false
	}
	var plen [1]byte
	if _, err := io.ReadFull(conn, plen[:]); err != nil || plen[0] == 0 {
		return false
	}
	p := make([]byte, plen[0])
	defer clear(p)
	if _, err := io.ReadFull(conn, p); err != nil {
		return false
	}
	ok := subtle.ConstantTimeCompare(u, []byte(user))&subtle.ConstantTimeCompare(p, []byte(pass)) == 1
	status := byte(1)
	if ok {
		status = 0
	}
	_, err := conn.Write([]byte{1, status})
	return ok && err == nil
}
func readDestination(r io.Reader, atype byte) (string, error) {
	var host string
	switch atype {
	case 1, 4:
		size := 4
		if atype == 4 {
			size = 16
		}
		ip := make([]byte, size)
		if _, e := io.ReadFull(r, ip); e != nil {
			return "", e
		}
		host = net.IP(ip).String()
	case 3:
		var n [1]byte
		if _, e := io.ReadFull(r, n[:]); e != nil || n[0] == 0 {
			return "", errors.New("invalid destination")
		}
		name := make([]byte, n[0])
		if _, e := io.ReadFull(r, name); e != nil {
			return "", e
		}
		for _, c := range name {
			if c <= 0x20 || c >= 0x7f || c == '/' || c == '\\' {
				return "", errors.New("invalid destination")
			}
		}
		host = string(name)
	default:
		return "", errors.New("unsupported destination type")
	}
	var raw [2]byte
	if _, e := io.ReadFull(r, raw[:]); e != nil {
		return "", e
	}
	port := binary.BigEndian.Uint16(raw[:])
	if port == 0 {
		return "", errors.New("invalid destination port")
	}
	target := net.JoinHostPort(host, strconv.Itoa(int(port)))
	if len(target) > 255 {
		return "", errors.New("destination too long")
	}
	return target, nil
}
func reply(c net.Conn, code byte) bool {
	_, err := c.Write([]byte{5, code, 0, 1, 0, 0, 0, 0, 0, 0})
	return err == nil
}
func relay(a, b net.Conn) {
	done := make(chan struct{}, 2)
	copyHalf := func(dst, src net.Conn) {
		_, err := io.Copy(dst, src)
		if err != nil {
			_ = a.Close()
			_ = b.Close()
		} else if c, ok := dst.(interface{ CloseWrite() error }); ok {
			_ = c.CloseWrite()
		} else {
			_ = dst.Close()
		}
		done <- struct{}{}
	}
	go copyHalf(a, b)
	go copyHalf(b, a)
	<-done
	<-done
}
