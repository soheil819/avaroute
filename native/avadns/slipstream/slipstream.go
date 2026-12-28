// SPDX-License-Identifier: GPL-3.0-or-later
// Package slipstream supervises a pinned, protected SlipStream Rust client.
// This Go bridge owns only local authenticated TCP connections. Each outgoing
// stream is carried over the private Unix socket to the independent Rust
// engine, which owns exactly one VpnService-protected UDP resolver socket.
package slipstream

import (
	"bytes"
	"context"
	"crypto/subtle"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
)

var domainLabel = regexp.MustCompile(`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$`)

type backendConfig struct {
	Type     string `json:"type"`
	User     string `json:"user"`
	Password string `json:"password"`
}
type profile struct {
	Type            string        `json:"type"`
	Domain          string        `json:"domain"`
	Cert            string        `json:"cert"`
	Resolvers       []string      `json:"resolvers"`
	SystemResolvers []string      `json:"system_resolvers"`
	Congestion      string        `json:"congestion_control"`
	KeepAlive       int           `json:"keep_alive_interval"`
	Authoritative   bool          `json:"authoritative"`
	Backend         backendConfig `json:"backend"`
}

func parseProfile(raw []byte) (profile, []byte, []string, error) {
	var p profile
	if len(raw) == 0 || len(raw) > 65536 {
		return p, nil, nil, errors.New("invalid SlipStream profile")
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&p); err != nil {
		return p, nil, nil, errors.New("invalid SlipStream fields")
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return p, nil, nil, errors.New("unexpected SlipStream data")
	}
	p.Domain = strings.TrimSuffix(p.Domain, ".")
	if p.Type != "slipstream" || len(p.Domain) < 3 || len(p.Domain) > 200 || !strings.Contains(p.Domain, ".") {
		return p, nil, nil, errors.New("invalid SlipStream domain")
	}
	for _, label := range strings.Split(p.Domain, ".") {
		if !domainLabel.MatchString(label) {
			return p, nil, nil, errors.New("invalid SlipStream domain")
		}
	}
	if p.Congestion != "" && p.Congestion != "bbr" && p.Congestion != "dcubic" || p.KeepAlive < 0 || p.KeepAlive > 65535 {
		return p, nil, nil, errors.New("invalid SlipStream transport settings")
	}
	if p.Backend.Type != "socks" || ((p.Backend.User == "") != (p.Backend.Password == "")) || len(p.Backend.User) > 255 || len(p.Backend.Password) > 255 || strings.ContainsFunc(p.Backend.User, unicode.IsControl) || strings.ContainsFunc(p.Backend.Password, unicode.IsControl) {
		return p, nil, nil, errors.New("unsupported SlipStream SOCKS backend")
	}
	cert, err := certificate(p.Cert)
	if err != nil {
		return p, nil, nil, err
	}
	list := p.Resolvers
	if len(list) == 0 {
		list = p.SystemResolvers
	}
	if len(list) == 0 || len(list) > 8 {
		return p, nil, nil, errors.New("explicit numeric UDP resolver required")
	}
	// Validate unused resolver fields too: no profile may introduce a hidden
	// resolver or instruct the Rust process to use OS/default DNS.
	validate := func(in []string) ([]string, error) {
		if len(in) > 8 {
			return nil, errors.New("too many SlipStream resolvers")
		}
		var out []string
		for _, raw := range in {
			endpoint, err := netip.ParseAddrPort(raw)
			if err != nil || endpoint.Port() == 0 {
				return nil, errors.New("resolver must be numeric IP:port")
			}
			addr := endpoint.Addr().Unmap()
			if !addr.IsValid() || addr.IsUnspecified() || addr.IsMulticast() || addr.IsLinkLocalUnicast() || addr.Zone() != "" || (runtime.GOOS == "android" && addr.IsLoopback()) {
				return nil, errors.New("invalid resolver address")
			}
			endpoint = netip.AddrPortFrom(addr, endpoint.Port())
			canonical := endpoint.String()
			exists := false
			for _, prior := range out {
				if prior == canonical {
					exists = true
					break
				}
			}
			if !exists {
				out = append(out, canonical)
			}
		}
		return out, nil
	}
	if _, err = validate(p.Resolvers); err != nil {
		return p, nil, nil, err
	}
	if _, err = validate(p.SystemResolvers); err != nil {
		return p, nil, nil, err
	}
	resolvers, err := validate(list)
	if err != nil {
		return p, nil, nil, err
	}
	return p, cert, resolvers, nil
}

func certificate(s string) ([]byte, error) {
	s = strings.TrimSpace(s)
	if len(s) < 32 || len(s) > 24576 {
		return nil, errors.New("SlipStream pinned certificate required")
	}
	var der []byte
	if strings.HasPrefix(s, "-----BEGIN CERTIFICATE-----") {
		block, rest := pem.Decode([]byte(s))
		if block == nil || block.Type != "CERTIFICATE" || len(block.Headers) != 0 || len(bytes.TrimSpace(rest)) != 0 {
			return nil, errors.New("invalid SlipStream certificate")
		}
		der = block.Bytes
	} else {
		var err error
		for _, encoding := range []*base64.Encoding{base64.RawURLEncoding, base64.URLEncoding, base64.RawStdEncoding, base64.StdEncoding} {
			der, err = encoding.DecodeString(s)
			if err == nil {
				break
			}
		}
		if err != nil {
			return nil, errors.New("invalid SlipStream certificate encoding")
		}
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil || time.Now().Before(cert.NotBefore) || time.Now().After(cert.NotAfter) {
		return nil, errors.New("invalid or expired SlipStream certificate")
	}
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: cert.Raw}), nil
}

// Start refuses implicit executable selection. The Android worker must supply
// its trusted nativeLibraryDir executable and private directory separately.
func Start(context.Context, []byte, string, int, string, string) (io.Closer, error) {
	return nil, errors.New("SlipStream runtime must be supplied by the owning service")
}

func StartWithRuntime(ctx context.Context, configJSON []byte, protectPath string, port int, username, password, executable, privateDir string) (io.Closer, error) {
	if ctx == nil || port < 1024 || port > 65535 || len(username) < 16 || len(username) > 255 || len(password) < 24 || len(password) > 255 {
		return nil, errors.New("authenticated SlipStream listener required")
	}
	if !filepath.IsAbs(executable) || !filepath.IsAbs(privateDir) {
		return nil, errors.New("trusted SlipStream runtime paths required")
	}
	if runtime.GOOS == "android" {
		if filepath.Base(executable) != "libslipstream_client.so" || !strings.HasPrefix(protectPath, "@ava-") || len(protectPath) > 107 || strings.ContainsRune(protectPath, 0) {
			return nil, errors.New("Android SlipStream protection required")
		}
	}
	stat, err := os.Stat(executable)
	if err != nil || !stat.Mode().IsRegular() || stat.Mode()&0111 == 0 {
		return nil, errors.New("SlipStream executable unavailable")
	}
	p, cert, resolvers, err := parseProfile(configJSON)
	if err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp(privateDir, "ava-ss-")
	if err != nil {
		return nil, errors.New("cannot create SlipStream private session")
	}
	if err = os.Chmod(dir, 0700); err != nil {
		_ = os.RemoveAll(dir)
		return nil, errors.New("cannot secure SlipStream private session")
	}
	path := filepath.Join(dir, "t.sock")
	if len(path) > 100 {
		_ = os.RemoveAll(dir)
		return nil, errors.New("SlipStream private Unix path too long")
	}
	certPath := filepath.Join(dir, "cert.pem")
	if err = os.WriteFile(certPath, cert, 0600); err != nil {
		_ = os.RemoveAll(dir)
		return nil, errors.New("cannot load SlipStream pinned certificate")
	}
	runCtx, cancel := context.WithCancel(ctx)
	s := &session{ctx: runCtx, cancel: cancel, dir: dir, path: path, done: make(chan struct{}), active: map[net.Conn]struct{}{}, slots: make(chan struct{}, 64), backend: p.Backend}
	args := []string{"--tcp-listen-host", "t.sock", "--tcp-listen-port", "1", "--domain", p.Domain, "--cert", "cert.pem"}
	flag := "--resolver"
	if p.Authoritative {
		flag = "--authoritative"
	}
	for _, r := range resolvers {
		args = append(args, flag, r)
	}
	if p.Congestion != "" {
		args = append(args, "--congestion-control", p.Congestion)
	}
	if p.KeepAlive > 0 {
		args = append(args, "--keep-alive-interval", strconv.Itoa(p.KeepAlive))
	}
	s.cmd = exec.CommandContext(runCtx, executable, args...)
	s.cmd.Dir = dir
	// The Rust child must use our configured protector and pinned transport.
	// Explicit, minimal environment; no user-controlled flags or shell.
	s.cmd.Env = []string{"AVA_SLIPSTREAM_PROTECT_PATH=" + protectPath, "RUST_LOG=off"}
	s.cmd.Stdout = io.Discard
	s.cmd.Stderr = io.Discard
	if err = s.cmd.Start(); err != nil {
		cancel()
		_ = os.RemoveAll(dir)
		return nil, errors.New("cannot start SlipStream engine")
	}
	go func() { _ = s.cmd.Wait(); close(s.done) }()
	readyCtx, readyCancel := context.WithTimeout(runCtx, 20*time.Second)
	defer readyCancel()
	if err = s.ready(readyCtx); err != nil {
		s.Close()
		return nil, errors.New("SlipStream protected tunnel or SOCKS backend unavailable")
	}
	listener, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		s.Close()
		return nil, errors.New("cannot bind authenticated SlipStream listener")
	}
	s.listener = listener
	go s.serve(username, password)
	go func() {
		select {
		case <-runCtx.Done():
		case <-s.done:
		}
		s.Close()
	}()
	return s, nil
}

type session struct {
	ctx       context.Context
	cancel    context.CancelFunc
	dir, path string
	backend   backendConfig
	cmd       *exec.Cmd
	done      chan struct{}
	listener  net.Listener
	mu        sync.Mutex
	active    map[net.Conn]struct{}
	closed    bool
	slots     chan struct{}
	once      sync.Once
}

func (s *session) add(c net.Conn) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		c.Close()
		return false
	}
	s.active[c] = struct{}{}
	return true
}
func (s *session) remove(c net.Conn) { s.mu.Lock(); delete(s.active, c); s.mu.Unlock(); _ = c.Close() }
func (s *session) Close() error {
	s.once.Do(func() {
		s.cancel()
		s.mu.Lock()
		s.closed = true
		if s.listener != nil {
			_ = s.listener.Close()
		}
		for c := range s.active {
			_ = c.Close()
		}
		s.mu.Unlock()
		if s.cmd != nil && s.cmd.Process != nil {
			_ = s.cmd.Process.Kill()
			<-s.done
		}
		_ = os.RemoveAll(s.dir)
	})
	return nil
}
func (s *session) open(ctx context.Context) (net.Conn, error) {
	select {
	case <-s.done:
		return nil, errors.New("SlipStream stopped")
	case <-ctx.Done():
		return nil, ctx.Err()
	default:
	}
	conn, err := (&net.Dialer{}).DialContext(ctx, "unix", s.path)
	if err != nil {
		return nil, err
	}
	if !s.add(conn) {
		return nil, errors.New("SlipStream stopped")
	}
	return conn, nil
}
func (s *session) ready(ctx context.Context) error {
	// Readiness includes a real tunnel stream and backend authentication,
	// not simply the local Unix socket becoming visible.
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-s.done:
			return errors.New("SlipStream stopped")
		default:
		}
		conn, err := s.open(ctx)
		if err == nil {
			deadline, _ := ctx.Deadline()
			_ = conn.SetDeadline(deadline)
			err = clientAuth(conn, s.backend)
			s.remove(conn)
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-s.done:
			return errors.New("SlipStream stopped")
		case <-time.After(60 * time.Millisecond):
		}
	}
}
func (s *session) serve(user, pass string) {
	for {
		conn, err := s.listener.Accept()
		if err != nil {
			return
		}
		select {
		case s.slots <- struct{}{}:
			if !s.add(conn) {
				<-s.slots
				return
			}
			go func() { defer func() { <-s.slots; s.remove(conn) }(); s.handle(conn, user, pass) }()
		default:
			conn.Close()
		}
	}
}
func (s *session) handle(conn net.Conn, user, pass string) {
	_ = conn.SetDeadline(time.Now().Add(20 * time.Second))
	if err := serverAuth(conn, user, pass); err != nil {
		return
	}
	req, err := readSocksMessage(conn, 1)
	if err != nil {
		_, _ = conn.Write([]byte{5, 7, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	ctx, cancel := context.WithTimeout(s.ctx, 15*time.Second)
	defer cancel()
	upstream, err := s.open(ctx)
	if err != nil {
		_, _ = conn.Write([]byte{5, 1, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	defer s.remove(upstream)
	_ = upstream.SetDeadline(time.Now().Add(15 * time.Second))
	if err = clientAuth(upstream, s.backend); err != nil {
		_, _ = conn.Write([]byte{5, 1, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	if _, err = upstream.Write(req); err != nil {
		return
	}
	reply, err := readSocksMessage(upstream, 0)
	if err != nil {
		return
	}
	if _, err = conn.Write(reply); err != nil || reply[1] != 0 {
		return
	}
	_ = conn.SetDeadline(time.Time{})
	_ = upstream.SetDeadline(time.Time{})
	finished := make(chan struct{}, 2)
	copyHalf := func(dst, src net.Conn) {
		_, _ = io.Copy(dst, src)
		if c, ok := dst.(interface{ CloseWrite() error }); ok {
			_ = c.CloseWrite()
		} else {
			_ = dst.Close()
		}
		finished <- struct{}{}
	}
	go copyHalf(conn, upstream)
	go copyHalf(upstream, conn)
	for i := 0; i < 2; i++ {
		select {
		case <-finished:
		case <-s.ctx.Done():
			_ = conn.Close()
			_ = upstream.Close()
			return
		}
	}
}

func clientAuth(conn net.Conn, b backendConfig) error {
	method := byte(0)
	if b.User != "" {
		method = 2
	}
	if _, err := conn.Write([]byte{5, 1, method}); err != nil {
		return err
	}
	var response [2]byte
	if _, err := io.ReadFull(conn, response[:]); err != nil {
		return err
	}
	if response != [2]byte{5, method} {
		return errors.New("remote SOCKS authentication rejected")
	}
	if method == 2 {
		auth := append([]byte{1, byte(len(b.User))}, []byte(b.User)...)
		auth = append(auth, byte(len(b.Password)))
		auth = append(auth, []byte(b.Password)...)
		if _, err := conn.Write(auth); err != nil {
			return err
		}
		if _, err := io.ReadFull(conn, response[:]); err != nil {
			return err
		}
		if response != [2]byte{1, 0} {
			return errors.New("remote SOCKS login rejected")
		}
	}
	return nil
}
func serverAuth(conn net.Conn, user, pass string) error {
	var head [2]byte
	if _, err := io.ReadFull(conn, head[:]); err != nil {
		return err
	}
	if head[0] != 5 || head[1] == 0 {
		return errors.New("invalid SOCKS greeting")
	}
	methods := make([]byte, int(head[1]))
	if _, err := io.ReadFull(conn, methods); err != nil {
		return err
	}
	if !bytes.Contains(methods, []byte{2}) {
		_, _ = conn.Write([]byte{5, 255})
		return errors.New("SOCKS authentication required")
	}
	if _, err := conn.Write([]byte{5, 2}); err != nil {
		return err
	}
	if _, err := io.ReadFull(conn, head[:]); err != nil {
		return err
	}
	if head[0] != 1 || head[1] == 0 {
		return errors.New("invalid SOCKS login")
	}
	u := make([]byte, int(head[1]))
	if _, err := io.ReadFull(conn, u); err != nil {
		return err
	}
	var n [1]byte
	if _, err := io.ReadFull(conn, n[:]); err != nil {
		return err
	}
	p := make([]byte, int(n[0]))
	if _, err := io.ReadFull(conn, p); err != nil {
		return err
	}
	if subtle.ConstantTimeCompare(u, []byte(user)) != 1 || subtle.ConstantTimeCompare(p, []byte(pass)) != 1 {
		_, _ = conn.Write([]byte{1, 1})
		return errors.New("SOCKS credentials rejected")
	}
	_, err := conn.Write([]byte{1, 0})
	return err
}

// mode=1 parses CONNECT requests only; mode=0 parses SOCKS responses. No UDP
// association, bind, direct destination or DNS resolution can occur here.
func readSocksMessage(r io.Reader, mode int) ([]byte, error) {
	head := make([]byte, 4)
	if _, err := io.ReadFull(r, head); err != nil {
		return nil, err
	}
	if head[0] != 5 || head[2] != 0 || (mode == 1 && head[1] != 1) {
		return nil, errors.New("only SOCKS5 CONNECT supported")
	}
	n := 0
	switch head[3] {
	case 1:
		n = 4
	case 4:
		n = 16
	case 3:
		var one [1]byte
		if _, err := io.ReadFull(r, one[:]); err != nil {
			return nil, err
		}
		if one[0] == 0 {
			return nil, errors.New("invalid SOCKS destination")
		}
		head = append(head, one[0])
		n = int(one[0])
	default:
		return nil, errors.New("invalid SOCKS destination type")
	}
	tail := make([]byte, n+2)
	if _, err := io.ReadFull(r, tail); err != nil {
		return nil, err
	}
	if mode == 1 && tail[n] == 0 && tail[n+1] == 0 {
		return nil, errors.New("invalid SOCKS destination port")
	}
	return append(head, tail...), nil
}
