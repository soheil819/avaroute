package mmdssh

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

const fixtureToken = "synthetic-loopback-test-token-only"

func synthetic(t *testing.T) (string, string, *atomic.Int32) {
	t.Helper()
	_, k, e := ed25519.GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	signer, e := ssh.NewSignerFromKey(k)
	if e != nil {
		t.Fatal(e)
	}
	auth := &atomic.Int32{}
	cfg := &ssh.ServerConfig{PasswordCallback: func(m ssh.ConnMetadata, p []byte) (*ssh.Permissions, error) {
		auth.Add(1)
		if m.User() != "synthetic" || string(p) != "fixture" {
			return nil, fmt.Errorf("unauthorized")
		}
		return nil, nil
	}}
	cfg.AddHostKey(signer)
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			raw, e := l.Accept()
			if e != nil {
				return
			}
			go func() {
				defer raw.Close()
				_, chs, req, e := ssh.NewServerConn(raw, cfg)
				if e != nil {
					return
				}
				go ssh.DiscardRequests(req)
				for ch := range chs {
					if ch.ChannelType() != "direct-tcpip" {
						ch.Reject(ssh.Prohibited, "unsupported")
						continue
					}
					var dest struct {
						Host    string
						Port    uint32
						Src     string
						SrcPort uint32
					}
					if ssh.Unmarshal(ch.ExtraData(), &dest) != nil {
						ch.Reject(ssh.ConnectionFailed, "bad")
						continue
					}
					switched := dest.Port == 7300
					c, r, e2 := ch.Accept()
					if e2 != nil {
						continue
					}
					go ssh.DiscardRequests(r)
					go func() {
						defer c.Close()
						if !switched {
							_, _ = io.Copy(c, c)
							return
						}
						for {
							h, e := read(c, 2)
							if e != nil {
								return
							}
							n := int(binary.LittleEndian.Uint16(h))
							p, e := read(c, n)
							if e != nil {
								return
							}
							// Accept only documented UDPGW address flag, conid and destination framing.
							if n < 9 || p[0] != 0 || p[1] == 0 || !bytes.Equal(p[3:9], []byte{127, 0, 0, 1, 0x82, 0x35}) {
								return
							}
							if write(c, append(h, p...)) != nil {
								return
							}
						}
					}()
				}
			}()
		}
	}()
	return l.Addr().String(), ssh.FingerprintSHA256(signer.PublicKey()), auth
}
func fd(t *testing.T, addr string) *os.File {
	t.Helper()
	c, e := net.Dial("tcp", addr)
	if e != nil {
		t.Fatal(e)
	}
	defer c.Close()
	f, e := c.(*net.TCPConn).File()
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { f.Close() })
	return f
}
func socks(t *testing.T, s *Session, cmd byte) (net.Conn, *net.UDPAddr) {
	t.Helper()
	c, e := net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", s.Port()))
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { c.Close() })
	c.SetDeadline(time.Now().Add(4 * time.Second))
	if e := write(c, []byte{5, 1, 2}); e != nil {
		t.Fatal(e)
	}
	data, e := read(c, 2)
	if e != nil || !bytes.Equal(data, []byte{5, 2}) {
		t.Fatalf("greet %v %v", data, e)
	}
	h := append([]byte{1, 3, 'a', 'v', 'a', byte(len(fixtureToken))}, []byte(fixtureToken)...)
	if e = write(c, h); e != nil {
		t.Fatal(e)
	}
	data, e = read(c, 2)
	if e != nil || !bytes.Equal(data, []byte{1, 0}) {
		t.Fatalf("auth %v %v", data, e)
	}
	if e = write(c, []byte{5, cmd, 0, 1, 127, 0, 0, 1, 0x82, 0x35}); e != nil {
		t.Fatal(e)
	}
	data, e = read(c, 10)
	if e != nil || data[1] != 0 {
		t.Fatalf("reply %v %v", data, e)
	}
	return c, &net.UDPAddr{IP: net.IP(data[4:8]), Port: int(binary.BigEndian.Uint16(data[8:10]))}
}
func TestRoundtrip(t *testing.T) {
	previous := loopbackSalt
	loopbackSalt = func() ([3]byte, error) { return [3]byte{0, 0, 1}, nil }
	defer func() { loopbackSalt = previous }()
	addr, pin, calls := synthetic(t)
	got, e := Discover(int(fd(t, addr).Fd()), "fixture")
	if e != nil || got != pin || calls.Load() != 0 {
		t.Fatalf("discovery %v calls %d", e, calls.Load())
	}
	incorrect := "SHA256:" + strings.Repeat("A", 43)
	_, e = Open(int(fd(t, addr).Fd()), "fixture", "synthetic", "fixture", incorrect, fixtureToken)
	if e == nil || e.Error() != "E_MMD_SSH_HOST_KEY" || calls.Load() != 0 {
		t.Fatalf("wrong pin %v calls %d", e, calls.Load())
	}
	s, e := Open(int(fd(t, addr).Fd()), "fixture", "synthetic", "fixture", pin, fixtureToken)
	if e != nil {
		t.Fatal(e)
	}
	defer s.Close()
	if calls.Load() != 1 || !s.Running() {
		t.Fatal("SSH not connected")
	}
	c, _ := socks(t, s, 1)
	if e = write(c, []byte("tcp fixture")); e != nil {
		t.Fatal(e)
	}
	data, e := read(c, 11)
	if e != nil || string(data) != "tcp fixture" {
		t.Fatalf("TCP %q %v", data, e)
	}
	_, relay := socks(t, s, 3)
	u, e := net.DialUDP("udp4", nil, relay)
	if e != nil {
		t.Fatal(e)
	}
	defer u.Close()
	u.SetDeadline(time.Now().Add(3 * time.Second))
	sent := append([]byte{0, 0, 0, 1, 127, 0, 0, 1, 0x82, 0x35}, []byte("udp fixture")...)
	if _, e = u.Write(sent); e != nil {
		t.Fatal(e)
	}
	buf := make([]byte, 128)
	n, e := u.Read(buf)
	if e != nil || !bytes.Equal(buf[:n], sent) {
		t.Fatalf("UDP %v %v", buf[:n], e)
	}
	s.Close()
	if s.Running() {
		t.Fatal("close")
	}
}

func TestWrongPasswordAndLocalAuth(t *testing.T) {
	addr, pin, calls := synthetic(t)
	_, e := Open(int(fd(t, addr).Fd()), "fixture", "synthetic", "not-fixture", pin, fixtureToken)
	if e == nil || e.Error() != "E_MMD_SSH_AUTH" || calls.Load() == 0 {
		t.Fatal("wrong password accepted")
	}
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	s, e := OpenPort(int(fd(t, addr).Fd()), "fixture", "synthetic", "fixture", pin, fixtureToken, port)
	if e != nil {
		t.Fatal(e)
	}
	defer s.Close()
	if s.Port() != port || !s.listener.Addr().(*net.TCPAddr).IP.IsLoopback() {
		t.Fatal("not designated loopback")
	}
	c, e := net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if e != nil {
		t.Fatal(e)
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(2 * time.Second))
	if e = write(c, []byte{5, 1, 0}); e != nil {
		t.Fatal(e)
	}
	b, e := read(c, 2)
	if e != nil || !bytes.Equal(b, []byte{5, 255}) {
		t.Fatal("unauth allowed")
	}
	c.Close()
	c, e = net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if e != nil {
		t.Fatal(e)
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(2 * time.Second))
	if e = write(c, []byte{5, 1, 2}); e != nil {
		t.Fatal(e)
	}
	b, e = read(c, 2)
	if e != nil || !bytes.Equal(b, []byte{5, 2}) {
		t.Fatal("auth method")
	}
	if e = write(c, []byte{1, 3, 'a', 'v', 'a', 5, 'w', 'r', 'o', 'n', 'g'}); e != nil {
		t.Fatal(e)
	}
	b, e = read(c, 2)
	if e != nil || !bytes.Equal(b, []byte{1, 1}) {
		t.Fatal("bad token accepted")
	}
}
