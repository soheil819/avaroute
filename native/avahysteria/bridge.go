// SPDX-License-Identifier: MIT
package avahysteria

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"strconv"
	"sync"
	"syscall"
	"time"

	"avaroute/avahysteria/socks5"
	"github.com/apernet/hysteria/core/v2/client"
	"github.com/apernet/hysteria/extras/v2/obfs"
	"golang.org/x/sys/unix"
)

type Profile struct {
	Address string `json:"server"`
	Port    int    `json:"port"`
	Auth    string `json:"auth"`
	SNI     string `json:"sni"`
	Pin     string `json:"pin"`
	PinOnly bool   `json:"pinOnly"`
	Obfs    string `json:"obfs"`
}

type factory struct{ path, obfs string }

func (f factory) New(addr net.Addr) (net.PacketConn, error) {
	network := "udp4"
	listen := "0.0.0.0:0"
	if udp, ok := addr.(*net.UDPAddr); ok && udp.IP.To4() == nil {
		network = "udp6"
		listen = "[::]:0"
	}
	lc := net.ListenConfig{}
	if f.path != "" {
		lc.Control = func(_, _ string, conn syscall.RawConn) error {
			var fail error
			if err := conn.Control(func(fd uintptr) { fail = protect(f.path, int(fd)) }); err != nil {
				return err
			}
			return fail
		}
	}
	conn, err := lc.ListenPacket(context.Background(), network, listen)
	if err != nil {
		return nil, err
	}
	if f.obfs != "" {
		wrapped, err := obfs.WrapPacketConnSalamander(conn, []byte(f.obfs))
		if err != nil {
			conn.Close()
			return nil, err
		}
		return wrapped, nil
	}
	return conn, nil
}

// The existing AvaRoute VPN worker accepts exactly one FD and acknowledges only
// after Android VpnService.protect succeeds. A missing/negative ack fails closed.
func protect(path string, fd int) error {
	sock, err := unix.Socket(unix.AF_UNIX, unix.SOCK_STREAM, 0)
	if err != nil {
		return err
	}
	defer unix.Close(sock)
	unix.CloseOnExec(sock)
	timeout := unix.NsecToTimeval(3 * time.Second.Nanoseconds())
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
		return errors.New("socket protection denied")
	}
	return nil
}

func Config(profile Profile, path string) (*client.Config, error) {
	ip := net.ParseIP(profile.Address)
	if ip == nil || ip.IsUnspecified() || profile.Port < 1 || profile.Port > 65535 || profile.SNI == "" || len(profile.SNI) > 253 || len(profile.Auth) > 2048 {
		return nil, errors.New("invalid profile")
	}
	if profile.Obfs != "" && (len(profile.Obfs) < 4 || len(profile.Obfs) > 2048) {
		return nil, errors.New("invalid obfuscation")
	}
	var verify func([][]byte, [][]*x509.Certificate) error
	if profile.Pin != "" {
		digest, err := hex.DecodeString(profile.Pin)
		if err != nil || len(digest) != 32 {
			return nil, errors.New("invalid pin")
		}
		verify = func(certs [][]byte, _ [][]*x509.Certificate) error {
			if len(certs) == 0 {
				return errors.New("missing peer certificate")
			}
			hash := sha256.Sum256(certs[0])
			if subtle.ConstantTimeCompare(hash[:], digest) != 1 {
				return errors.New("peer certificate pin mismatch")
			}
			return nil
		}
	}
	if profile.PinOnly && verify == nil {
		return nil, errors.New("insecure without pin")
	}
	return &client.Config{ServerAddr: &net.UDPAddr{IP: ip, Port: profile.Port},
		ConnFactory: factory{path: path, obfs: profile.Obfs}, Auth: profile.Auth,
		TLSConfig:  client.TLSConfig{ServerName: profile.SNI, InsecureSkipVerify: profile.PinOnly, VerifyPeerCertificate: verify},
		QUICConfig: client.QUICConfig{MaxIdleTimeout: 12 * time.Second, KeepAlivePeriod: 5 * time.Second}}, nil
}

type trackedListener struct {
	net.Listener
	mu          sync.Mutex
	connections map[net.Conn]struct{}
	closed      bool
}
type trackedConn struct {
	net.Conn
	owner *trackedListener
}

func (c *trackedConn) Close() error {
	c.owner.mu.Lock()
	delete(c.owner.connections, c)
	c.owner.mu.Unlock()
	return c.Conn.Close()
}
func (l *trackedListener) Accept() (net.Conn, error) {
	for {
		c, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		l.mu.Lock()
		if l.closed || len(l.connections) >= 128 {
			closed := l.closed
			l.mu.Unlock()
			c.Close()
			if closed {
				return nil, net.ErrClosed
			}
			continue
		}
		t := &trackedConn{Conn: c, owner: l}
		l.connections[t] = struct{}{}
		l.mu.Unlock()
		return t, nil
	}
}
func (l *trackedListener) Close() error {
	l.mu.Lock()
	l.closed = true
	cs := make([]net.Conn, 0, len(l.connections))
	for c := range l.connections {
		cs = append(cs, c)
	}
	l.mu.Unlock()
	err := l.Listener.Close()
	for _, c := range cs {
		c.Close()
	}
	return err
}

type Session struct {
	listener *trackedListener
	client   client.Client
	once     sync.Once
}

func Start(raw, path string, port int, username, password string) (*Session, error) {
	if len(raw) > 32768 || port < 1024 || port > 65535 || len(username) < 16 || len(password) < 24 {
		return nil, errors.New("invalid bridge parameters")
	}
	var p Profile
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		return nil, errors.New("invalid profile JSON")
	}
	cfg, err := Config(p, path)
	if err != nil {
		return nil, err
	}
	c, info, err := client.NewClient(cfg)
	if err != nil {
		return nil, err
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(port))
	if err != nil {
		c.Close()
		return nil, err
	}
	l := &trackedListener{Listener: listener, connections: make(map[net.Conn]struct{})}
	s := &Session{listener: l, client: c}
	proxy := &socks5.Server{HyClient: c, DisableUDP: !info.UDPEnabled,
		AuthFunc: func(u, v string) bool {
			return subtle.ConstantTimeCompare([]byte(u), []byte(username)) == 1 && subtle.ConstantTimeCompare([]byte(v), []byte(password)) == 1
		}}
	go func() { _ = proxy.Serve(l) }()
	return s, nil
}
func (s *Session) Close() { s.once.Do(func() { s.listener.Close(); s.client.Close() }) }
