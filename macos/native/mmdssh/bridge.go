// Package mmdssh implements the MMD SSH VPN transport for the local TUN core.
package mmdssh

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"os"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/sys/unix"
)

const idle = 50 * time.Second
const udpGwPort = "7300"

var errWire = errors.New("E_MMD_SSH_PAYLOAD")

func socket(fd int) (net.Conn, error) {
	// Dup so Android retains ownership of its ParcelFileDescriptor.
	clone, err := unix.FcntlInt(uintptr(fd), unix.F_DUPFD_CLOEXEC, 0)
	if err != nil {
		return nil, err
	}
	f := os.NewFile(uintptr(clone), "ssh-transport")
	defer f.Close()
	return net.FileConn(f)
}
func clientConfig(user string, auth []ssh.AuthMethod, cb ssh.HostKeyCallback) *ssh.ClientConfig {
	c := ssh.Config{}
	algo := ssh.SupportedAlgorithms()
	c.KeyExchanges = algo.KeyExchanges
	c.Ciphers = algo.Ciphers
	c.MACs = algo.MACs
	return &ssh.ClientConfig{Config: c, User: user, Auth: auth, HostKeyAlgorithms: algo.HostKeys, HostKeyCallback: cb}
}

func Discover(fd int, host string) (string, error) {
	c, err := socket(fd)
	if err != nil {
		return "", errors.New("E_MMD_SSH_NETWORK")
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(8 * time.Second))
	var result string
	_, _, _, _ = ssh.NewClientConn(c, host, clientConfig("ava-probe", nil, func(_ string, _ net.Addr, key ssh.PublicKey) error {
		result = ssh.FingerprintSHA256(key)
		// Stop before any SSH USERAUTH request; this key is not trusted.
		return errors.New("E_MMD_SSH_DISCOVERY")
	}))
	if result == "" {
		return "", errors.New("E_MMD_SSH_HANDSHAKE")
	}
	return result, nil
}

type Session struct {
	client   *ssh.Client
	listener *net.TCPListener
	closing  sync.Once
	dead     atomic.Bool
	active   sync.Map
	done     chan struct{}
}

func Open(fd int, host, user, password, fingerprint, localToken string) (*Session, error) {
	return OpenPort(fd, host, user, password, fingerprint, localToken, 0)
}

// OpenPort preserves the reference transport while allowing the Mac supervisor
// to designate the local listener port. Only loopback is bound, after SSH auth.
func OpenPort(fd int, host, user, password, fingerprint, localToken string, port int) (*Session, error) {
	if port < 0 || port > 65535 {
		return nil, errors.New("E_MMD_SSH_PROFILE")
	}
	digest, err := base64.RawStdEncoding.DecodeString(trimPrefix(fingerprint, "SHA256:"))
	if len(digest) != 32 || err != nil || fingerprint != "SHA256:"+base64.RawStdEncoding.EncodeToString(digest) ||
		len(user) == 0 || len(user) > 255 || len(password) == 0 || len(password) > 512 || len(localToken) < 32 || len(localToken) > 128 {
		return nil, errors.New("E_MMD_SSH_PROFILE")
	}
	c, err := socket(fd)
	if err != nil {
		return nil, errors.New("E_MMD_SSH_NETWORK")
	}
	c.SetDeadline(time.Now().Add(10 * time.Second))
	verified, checked := false, false
	cfg := clientConfig(user, []ssh.AuthMethod{ssh.Password(password)}, func(_ string, _ net.Addr, k ssh.PublicKey) error {
		checked = true
		verified = subtle.ConstantTimeCompare([]byte(ssh.FingerprintSHA256(k)), []byte(fingerprint)) == 1
		if !verified {
			return errors.New("E_MMD_SSH_HOST_KEY")
		}
		return nil
	})
	conn, chans, reqs, err := ssh.NewClientConn(c, host, cfg)
	if err != nil {
		c.Close()
		if !checked {
			return nil, errors.New("E_MMD_SSH_HANDSHAKE")
		}
		if !verified {
			return nil, errors.New("E_MMD_SSH_HOST_KEY")
		}
		return nil, errors.New("E_MMD_SSH_AUTH")
	}
	c.SetDeadline(time.Time{})
	client := ssh.NewClient(conn, chans, reqs)
	l, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port})
	if err != nil {
		client.Close()
		return nil, errors.New("E_MMD_SSH_RUNTIME")
	}
	s := &Session{client: client, listener: l, done: make(chan struct{})}
	go func() { _ = client.Wait(); s.Close() }()
	go s.serve(localToken)
	go s.keepalive()
	return s, nil
}
func trimPrefix(s, p string) string {
	if len(s) < len(p) || s[:len(p)] != p {
		return ""
	}
	return s[len(p):]
}
func (s *Session) Done() <-chan struct{} { return s.done }
func (s *Session) Port() int             { return s.listener.Addr().(*net.TCPAddr).Port }
func (s *Session) Running() bool         { return !s.dead.Load() }
func (s *Session) Close() {
	s.closing.Do(func() {
		s.dead.Store(true)
		close(s.done)
		s.listener.Close()
		s.client.Close()
		s.active.Range(func(k, v any) bool { k.(net.Conn).Close(); return true })
	})
}
func (s *Session) keepalive() {
	tick := time.NewTicker(20 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-s.done:
			return
		case <-tick.C:
		}
		finished := make(chan error, 1)
		go func() { _, _, e := s.client.SendRequest("keepalive@openssh.com", true, nil); finished <- e }()
		timer := time.NewTimer(10 * time.Second)
		select {
		case <-s.done:
			timer.Stop()
			return
		case <-timer.C:
			s.Close()
			return
		case e := <-finished:
			timer.Stop()
			if e != nil {
				s.Close()
				return
			}
		}
	}
}
func (s *Session) serve(token string) {
	slots := make(chan struct{}, 64)
	for {
		c, err := s.listener.AcceptTCP()
		if err != nil {
			return
		}
		select {
		case slots <- struct{}{}:
		default:
			c.Close()
			continue
		}
		s.active.Store(c, true)
		go func() {
			defer func() { s.active.Delete(c); c.Close(); <-slots }()
			if s.Running() {
				s.handle(c, token)
			}
		}()
	}
}
func read(r io.Reader, n int) ([]byte, error) {
	p := make([]byte, n)
	_, err := io.ReadFull(r, p)
	return p, err
}
func write(w io.Writer, b []byte) error {
	for len(b) > 0 {
		n, e := w.Write(b)
		if e != nil {
			return e
		}
		if n <= 0 {
			return io.ErrShortWrite
		}
		b = b[n:]
	}
	return nil
}
func auth(c net.Conn, token string) error {
	h, e := read(c, 2)
	if e != nil || h[0] != 5 || h[1] == 0 {
		return errWire
	}
	m, e := read(c, int(h[1]))
	if e != nil || !bytes.Contains(m, []byte{2}) {
		write(c, []byte{5, 255})
		return errWire
	}
	if e = write(c, []byte{5, 2}); e != nil {
		return e
	}
	h, e = read(c, 2)
	if e != nil || h[0] != 1 {
		return errWire
	}
	u, e := read(c, int(h[1]))
	if e != nil {
		return e
	}
	p, e := read(c, 1)
	if e != nil {
		return e
	}
	p, e = read(c, int(p[0]))
	if e != nil {
		return e
	}
	if !bytes.Equal(u, []byte("ava")) || subtle.ConstantTimeCompare(p, []byte(token)) != 1 {
		write(c, []byte{1, 1})
		return errWire
	}
	return write(c, []byte{1, 0})
}
func address(r io.Reader, at byte) (string, uint16, error) {
	var host string
	switch at {
	case 1, 4:
		n := 4
		if at == 4 {
			n = 16
		}
		b, e := read(r, n)
		if e != nil {
			return "", 0, e
		}
		host = net.IP(b).String()
	case 3:
		b, e := read(r, 1)
		if e != nil || b[0] == 0 {
			return "", 0, errWire
		}
		b, e = read(r, int(b[0]))
		if e != nil || bytes.IndexByte(b, 0) >= 0 {
			return "", 0, errWire
		}
		host = string(b)
	default:
		return "", 0, errWire
	}
	b, e := read(r, 2)
	if e != nil {
		return "", 0, e
	}
	return host, binary.BigEndian.Uint16(b), nil
}
func reply(c net.Conn, code byte, port int) error {
	return write(c, []byte{5, code, 0, 1, 127, 0, 0, 1, byte(port >> 8), byte(port)})
}
func (s *Session) handle(c *net.TCPConn, token string) {
	c.SetDeadline(time.Now().Add(8 * time.Second))
	if auth(c, token) != nil {
		return
	}
	h, e := read(c, 4)
	if e != nil || h[0] != 5 || h[2] != 0 {
		return
	}
	host, port, e := address(c, h[3])
	if e != nil {
		return
	}
	c.SetDeadline(time.Time{})
	switch h[1] {
	case 1:
		// Do not accidentally speak the UDPGW protocol from an ordinary app TCP flow.
		if port == 7300 || port == 0 {
			reply(c, 2, 0)
			return
		}
		channel, e := s.client.Dial("tcp", net.JoinHostPort(host, strconv.Itoa(int(port))))
		if e != nil {
			reply(c, 5, 0)
			return
		}
		defer channel.Close()
		if reply(c, 0, 0) != nil {
			return
		}
		done := make(chan struct{})
		go func() {
			defer close(done)
			_, _ = io.Copy(channel, c)
			if w, ok := channel.(interface{ CloseWrite() error }); ok {
				w.CloseWrite()
			}
		}()
		_, _ = io.Copy(c, channel)
		c.CloseWrite()
		_ = channel.Close()
		c.Close()
		<-done
	case 3:
		s.udp(c)
	default:
		reply(c, 7, 0)
	}
}

var loopbackSalt = func() (salt [3]byte, err error) { _, err = rand.Read(salt[:]); return }

func (s *Session) udp(ctrl *net.TCPConn) {
	conn, e := s.client.Dial("tcp", net.JoinHostPort("127.0.0.1", udpGwPort))
	if e != nil {
		reply(ctrl, 5, 0)
		return
	}
	defer conn.Close()
	// The authenticated SOCKS TCP control stream alone learns the random
	// relay address and port; don't expose the relay on a predictable localhost endpoint.
	salt, e := loopbackSalt()
	if e != nil {
		reply(ctrl, 1, 0)
		return
	}
	localIP := net.IPv4(127, salt[0], salt[1], salt[2])
	u, e := net.ListenUDP("udp4", &net.UDPAddr{IP: localIP})
	if e != nil {
		reply(ctrl, 1, 0)
		return
	}
	defer u.Close()
	port := u.LocalAddr().(*net.UDPAddr).Port
	if write(ctrl, []byte{5, 0, 0, 1, 127, salt[0], salt[1], salt[2], byte(port >> 8), byte(port)}) != nil {
		return
	}
	go func() { var b [1]byte; ctrl.Read(b[:]); u.Close(); conn.Close() }()
	var peer atomic.Pointer[net.UDPAddr]
	type flow struct {
		target net.UDPAddr
	}
	var flows sync.Map
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer u.Close()
		for {
			h, e := read(conn, 2)
			if e != nil {
				return
			}
			n := int(binary.LittleEndian.Uint16(h))
			if n < 3 || n > 65500 {
				return
			}
			p, e := read(conn, n)
			if e != nil {
				return
			}
			if p[0]&1 != 0 {
				continue
			}
			at := byte(1)
			al := 6
			if p[0]&8 != 0 {
				at = 4
				al = 18
			}
			if len(p) < 3+al {
				return
			}
			id := binary.LittleEndian.Uint16(p[1:3])
			f, ok := flows.Load(id)
			if !ok {
				continue
			}
			v := f.(flow)
			host, port, e := address(bytes.NewReader(p[3:3+al]), at)
			if e != nil || !v.target.IP.Equal(net.ParseIP(host)) || v.target.Port != int(port) {
				continue
			}
			dest := peer.Load()
			if dest == nil {
				continue
			}
			msg := append([]byte{0, 0, 0, at}, p[3:]...)
			_, _ = u.WriteToUDP(msg, dest)
		}
	}()
	defer func() { conn.Close(); <-done }()
	ids := map[string]uint16{}
	scratch := make([]byte, 65535)
	for {
		u.SetReadDeadline(time.Now().Add(idle))
		n, src, e := u.ReadFromUDP(scratch)
		if e != nil {
			return
		}
		b := scratch[:n]
		if len(b) < 10 || b[0] != 0 || b[1] != 0 || b[2] != 0 || !src.IP.IsLoopback() {
			continue
		}
		a := b[3]
		al := 6
		flag := byte(0)
		switch a {
		case 1:
		case 4:
			al = 18
			flag = 8
		default:
			continue
		}
		if len(b) < 4+al || n > 65500 {
			continue
		}
		host, port, e := address(bytes.NewReader(b[4:4+al]), a)
		if e != nil || port == 0 {
			continue
		}
		if first := peer.Load(); first == nil {
			peer.Store(src)
		} else if first.Port != src.Port || !first.IP.Equal(src.IP) {
			continue
		}
		key := string(b[3 : 4+al])
		id, ok := ids[key]
		if !ok {
			if len(ids) >= 256 {
				continue
			}
			id = uint16(len(ids) + 1)
			ids[key] = id
			flows.Store(id, flow{target: net.UDPAddr{IP: net.ParseIP(host), Port: int(port)}})
		}
		payload := make([]byte, 5+len(b[4:]))
		binary.LittleEndian.PutUint16(payload, uint16(len(payload)-2))
		payload[2] = flag
		binary.LittleEndian.PutUint16(payload[3:], id)
		copy(payload[5:], b[4:])
		if write(conn, payload) != nil {
			return
		}
	}
}

func Version() string { return "mmd-ssh/1" }
