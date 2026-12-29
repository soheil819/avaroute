// SPDX-License-Identifier: GPL-3.0-or-later
package cottendns

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"cottendns-go/internal/udpserver"
	"golang.org/x/net/proxy"
	"golang.org/x/sys/unix"
)

const fixtureKey = "synthetic-cottendns-aes-256-key-only"
const fixtureUser = "local-fixture-username"
const fixturePass = "local-fixture-password-very-long"

func freePort(t *testing.T, netw string) int {
	t.Helper()
	if netw == "udp" {
		p, e := net.ListenPacket("udp4", "127.0.0.1:0")
		if e != nil {
			t.Fatal(e)
		}
		defer p.Close()
		return p.LocalAddr().(*net.UDPAddr).Port
	}
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}
func fixtureProfile(t *testing.T, resolver string, transport string) []byte {
	t.Helper()
	return fixtureProfileWithMethod(t, resolver, transport, 5)
}

func fixtureProfileWithMethod(t *testing.T, resolver string, transport string, method int) []byte {
	t.Helper()
	raw, e := json.Marshal(map[string]any{"type": "cottendns", "domain": "t.example.test", "mkey": fixtureKey, "encryption": method, "resolvers": []string{resolver}, "options": map[string]any{"RESOLVER_TRANSPORT": transport, "FAST_CONNECT": true, "MIN_UPLOAD_MTU": 40, "MIN_DOWNLOAD_MTU": 300, "MAX_UPLOAD_MTU": 140, "MAX_DOWNLOAD_MTU": 1200}})
	if e != nil {
		t.Fatal(e)
	}
	return raw
}
func mockProtect(t *testing.T, allow bool) (string, *atomic.Int32) {
	t.Helper()
	// Unix sockaddr has small path limit on macOS, use a short private dir.
	dir, e := os.MkdirTemp("", "ava-protect-")
	if e != nil {
		t.Fatal(e)
	}
	path := filepath.Join(dir, "p")
	// On macOS TMPDIR is long enough that short file might nevertheless exceed
	// sockaddr max; /tmp + its own random 0700 folder avoids that.
	if len(path) > 100 {
		os.RemoveAll(dir)
		dir, e = os.MkdirTemp("/tmp", "ava-protect-")
		if e != nil {
			t.Fatal(e)
		}
		path = filepath.Join(dir, "p")
	}
	l, e := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if e != nil {
		os.RemoveAll(dir)
		t.Fatal(e)
	}
	var count atomic.Int32
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			c, e := l.AcceptUnix()
			if e != nil {
				return
			}
			c.SetDeadline(time.Now().Add(2 * time.Second))
			buf, oob := make([]byte, 1), make([]byte, unix.CmsgSpace(4))
			n, oobn, _, _, e := c.ReadMsgUnix(buf, oob)
			ack := byte(0)
			if e == nil && n == 1 && buf[0] == 1 {
				records, e := unix.ParseSocketControlMessage(oob[:oobn])
				if e == nil && len(records) == 1 {
					fds, e := unix.ParseUnixRights(&records[0])
					if e == nil && len(fds) == 1 {
						count.Add(1)
						if allow {
							ack = 1
						}
					}
					for _, fd := range fds {
						_ = unix.Close(fd)
					}
				}
			}
			_, _ = c.Write([]byte{ack})
			_ = c.Close()
		}
	}()
	t.Cleanup(func() { _ = l.Close(); wg.Wait(); _ = os.RemoveAll(dir) })
	return path, &count
}

func TestProfilePolicy(t *testing.T) {
	raw := fixtureProfile(t, "127.0.0.1:12345", "udp")
	cfg, e := configFromJSON(raw, 10800, fixtureUser, fixturePass)
	if e != nil {
		t.Fatal(e)
	}
	if cfg.ListenIP != "127.0.0.1" || !cfg.SOCKS5Auth || cfg.LocalDNSEnabled || cfg.LogToFile || len(cfg.Resolvers) != 1 || cfg.Resolvers[0].Port != 12345 {
		t.Fatal("not fail closed")
	}
	for _, bad := range []string{
		`{"domain":"x.test","mkey":"test","encryption":0,"resolvers":["1.1.1.1"]}`,
		`{"domain":"x.test","mkey":"test","encryption":2,"resolvers":["1.1.1.1"]}`,
		`{"domain":"x.test","mkey":"test","encryption":5}`,
		`{"domain":"x.test","mkey":"test","encryption":5,"resolvers":["resolver.test"]}`,
		`{"domain":"x.test","mkey":"test","encryption":5,"resolvers":["192.0.2.0/24"]}`,
		`{"domain":"x.test","mkey":"test","encryption":5,"resolvers":["1.1.1.1"],"options":{"RESOLVER_TRANSPORT":"doh"}}`,
		`{"domain":"x.test","mkey":"test","encryption":5,"resolvers":["1.1.1.1"],"options":{"TUNNEL_MODE":"unknown"}}`,
		`{"domain":"x.test","mkey":"test","encryption":5,"resolvers":["1.1.1.1"],"options":{"LISTEN_IP":"0.0.0.0"}}`,
		`{"domain":"x.test","mkey":"test","encryption":5,"resolvers":["1.1.1.1"],"options":{"LOG_TO_FILE":true}}`,
		`{"domain":"x.test","mkey":"test","encryption":5,"resolvers":["1.1.1.1"],"options":{"RESOLVER_TLS_INSECURE_SKIP_VERIFY":true}}`,
		`{"domain":"x.test","mkey":"test","encryption":5,"resolvers":["1.1.1.1"],"options":{"MIN_UPLOAD_MTU":99999}}`,
		`{"domain":"x.test","mkey":"test","encryption":5,"resolvers":["1.1.1.1"],"options":{"RESOLVER_TRANSPORT":"udp","resolver_transport":"tcp"}}`,
		`{"domain":"x.test","mkey":"test","resolvers":["1.1.1.1"]}`,
	} {
		if _, e := configFromJSON([]byte(bad), 10800, fixtureUser, fixturePass); e == nil {
			t.Fatal("unsafe profile accepted")
		}
	}
}

// The WhiteDNS envelope supplies the cipher field without a client-mode
// discriminator. Its normalized contract must use exact method IDs and the
// upstream deterministic legacy default, not infer Max from a display label.
func TestWhiteDNSExplicitEncryptionMethod(t *testing.T) {
	for _, method := range []int{1, 3, 4, 5} {
		cfg, err := configFromJSON(fixtureProfileWithMethod(t, "192.0.2.1:53", "tcp", method), 10800, fixtureUser, fixturePass)
		if err != nil {
			t.Fatalf("method %d: %v", method, err)
		}
		if cfg.DataEncryptionMethod != method || cfg.TunnelMode != "legacy" {
			t.Fatalf("method %d or mode changed: got %d/%s", method, cfg.DataEncryptionMethod, cfg.TunnelMode)
		}
	}
}

func TestProtectedCottenDNSRoundTrip(t *testing.T) {
	for _, method := range []int{1, 3, 5} {
		for _, transport := range []string{"udp", "tcp"} {
			t.Run(fmt.Sprintf("method-%d-%s", method, transport), func(t *testing.T) {
				ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
				defer cancel()
				origin, e := net.Listen("tcp4", "127.0.0.1:0")
				if e != nil {
					t.Fatal(e)
				}
				defer origin.Close()
				originPayload := []byte("cottendns-encrypted-round-trip")
				go func() {
					c, e := origin.Accept()
					if e != nil {
						return
					}
					defer c.Close()
					c.SetDeadline(time.Now().Add(12 * time.Second))
					b := make([]byte, len(originPayload))
					if _, e = io.ReadFull(c, b); e != nil {
						return
					}
					_, _ = c.Write(append([]byte("echo:"), b...))
				}()
				udpOrigin, e := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
				if e != nil {
					t.Fatal(e)
				}
				defer udpOrigin.Close()
				go func() {
					b := make([]byte, 1500)
					n, from, e := udpOrigin.ReadFromUDP(b)
					if e == nil {
						_, _ = udpOrigin.WriteToUDP(b[:n], from)
					}
				}()
				const target = "192.0.2.1:443"
				// Upstream's server rejects private/loopback targets. Use its own
				// embedded server API and an explicit fixture-only egress mapper.
				// No production server guard is bypassed or changed.
				server, e := udpserver.NewEmbedded(ctx, udpserver.EmbeddedConfig{
					Domain: "t.example.test", Key: fixtureKey, DataEncryptionMethod: method, Allowed: func() bool { return true },
					DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
						if network == "udp4" && address == "192.0.2.1:443" {
							return (&net.Dialer{}).DialContext(ctx, "udp4", udpOrigin.LocalAddr().String())
						}
						if network != "tcp" || address != target {
							return nil, errors.New("fixture refuses external egress")
						}
						return (&net.Dialer{}).DialContext(ctx, "tcp", origin.Addr().String())
					},
					ExchangeDNS: func(context.Context, []byte) ([]byte, error) { return nil, errors.New("fixture refuses external DNS") },
				})
				if e != nil {
					t.Fatal(e)
				}
				defer server.Close()
				resolver := serveFixtureDNS(t, transport, server)
				protectPath, count := mockProtect(t, true)
				bridgePort := freePort(t, "tcp")
				bridge, e := Start(ctx, fixtureProfileWithMethod(t, resolver, transport, method), protectPath, bridgePort, fixtureUser, fixturePass)
				if e != nil {
					t.Fatal(e)
				}
				defer bridge.Close()
				addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(bridgePort))
				bad, e := net.DialTimeout("tcp", addr, 2*time.Second)
				if e != nil {
					t.Fatal(e)
				}
				bad.SetDeadline(time.Now().Add(2 * time.Second))
				_, _ = bad.Write([]byte{5, 1, 0})
				reply := make([]byte, 2)
				if _, e = io.ReadFull(bad, reply); e != nil || !bytes.Equal(reply, []byte{5, 255}) {
					bad.Close()
					t.Fatal("unauthenticated SOCKS accepted")
				}
				bad.Close()
				d, e := proxy.SOCKS5("tcp", addr, &proxy.Auth{User: fixtureUser, Password: fixturePass}, &net.Dialer{Timeout: 12 * time.Second})
				if e != nil {
					t.Fatal(e)
				}
				c, e := d.(proxy.ContextDialer).DialContext(ctx, "tcp", target)
				if e != nil {
					t.Fatal(e)
				}
				c.SetDeadline(time.Now().Add(12 * time.Second))
				if _, e = c.Write(originPayload); e != nil {
					c.Close()
					t.Fatal(e)
				}
				want := append([]byte("echo:"), originPayload...)
				got := make([]byte, len(want))
				if _, e = io.ReadFull(c, got); e != nil || !bytes.Equal(got, want) {
					c.Close()
					t.Fatalf("payload round trip failed: %v", e)
				}
				c.Close()
				testUDPPayload(t, addr)
				if count.Load() < 1 {
					t.Fatal("no resolver FD was protected")
				}
				t.Logf("real upstream TCP and UDP payload passed with explicit method %d via %s resolver; protected FD acknowledgments=%d", method, transport, count.Load())
				if e = bridge.Close(); e != nil {
					t.Fatal(e)
				}
				if c, e = net.DialTimeout("tcp", addr, 200*time.Millisecond); e == nil {
					c.Close()
					t.Fatal("SOCKS listener survived Close")
				}
			})
		}
	}
}

func TestProtectionDeniedNoResolverPacket(t *testing.T) {
	resolver, e := net.ListenPacket("udp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer resolver.Close()
	protectPath, count := mockProtect(t, false)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	bridge, e := Start(ctx, fixtureProfile(t, resolver.LocalAddr().String(), "udp"), protectPath, freePort(t, "tcp"), fixtureUser, fixturePass)
	if e == nil {
		bridge.Close()
		t.Fatal("unprotected bridge started")
	}
	if count.Load() == 0 {
		t.Fatal("did not exercise protect rejection")
	}
	_ = resolver.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	b := make([]byte, 512)
	if n, _, e := resolver.ReadFrom(b); e == nil || n != 0 {
		t.Fatal(fmt.Sprintf("unprotected resolver packet escaped: %d", n))
	}
}

func serveFixtureDNS(t *testing.T, transport string, server *udpserver.Embedded) string {
	t.Helper()
	if transport == "udp" {
		conn, e := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
		if e != nil {
			t.Fatal(e)
		}
		done := make(chan struct{})
		go func() {
			defer close(done)
			buf := make([]byte, 65535)
			for {
				n, addr, e := conn.ReadFromUDP(buf)
				if e != nil {
					return
				}
				p := server.HandleDNS(buf[:n])
				if len(p) > 0 {
					_, _ = conn.WriteToUDP(p, addr)
				}
			}
		}()
		t.Cleanup(func() { conn.Close(); <-done })
		return conn.LocalAddr().String()
	}
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			c, e := l.Accept()
			if e != nil {
				return
			}
			wg.Add(1)
			go func() {
				defer wg.Done()
				defer c.Close()
				for {
					c.SetDeadline(time.Now().Add(15 * time.Second))
					h := make([]byte, 2)
					if _, e = io.ReadFull(c, h); e != nil {
						return
					}
					p := make([]byte, int(binary.BigEndian.Uint16(h)))
					if _, e = io.ReadFull(c, p); e != nil {
						return
					}
					res := server.HandleDNSTCP(p)
					if len(res) == 0 {
						continue
					}
					binary.BigEndian.PutUint16(h, uint16(len(res)))
					if _, e = c.Write(append(h, res...)); e != nil {
						return
					}
				}
			}()
		}
	}()
	t.Cleanup(func() { l.Close(); wg.Wait() })
	return l.Addr().String()
}

func testUDPPayload(t *testing.T, addr string) {
	t.Helper()
	c, e := net.DialTimeout("tcp", addr, 2*time.Second)
	if e != nil {
		t.Fatal(e)
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(10 * time.Second))
	send := func(b []byte) {
		if _, e := c.Write(b); e != nil {
			t.Fatal(e)
		}
	}
	read := func(n int) []byte {
		b := make([]byte, n)
		if _, e := io.ReadFull(c, b); e != nil {
			t.Fatal(e)
		}
		return b
	}
	send([]byte{5, 1, 2})
	if !bytes.Equal(read(2), []byte{5, 2}) {
		t.Fatal("UDP auth method")
	}
	auth := append([]byte{1, byte(len(fixtureUser))}, []byte(fixtureUser)...)
	auth = append(auth, byte(len(fixturePass)))
	auth = append(auth, []byte(fixturePass)...)
	send(auth)
	if !bytes.Equal(read(2), []byte{1, 0}) {
		t.Fatal("UDP auth")
	}
	send([]byte{5, 3, 0, 1, 0, 0, 0, 0, 0, 0})
	resp := read(10)
	if resp[1] != 0 || resp[3] != 1 || !net.IP(resp[4:8]).IsLoopback() {
		t.Fatal("UDP association not loopback-only")
	}
	a := &net.UDPAddr{IP: net.IP(resp[4:8]), Port: int(binary.BigEndian.Uint16(resp[8:10]))}
	u, e := net.DialUDP("udp4", nil, a)
	if e != nil {
		t.Fatal(e)
	}
	defer u.Close()
	u.SetDeadline(time.Now().Add(8 * time.Second))
	packet := append([]byte{0, 0, 0, 1, 192, 0, 2, 1, 1, 187}, []byte("cottendns-udp-payload")...)
	if _, e = u.Write(packet); e != nil {
		t.Fatal(e)
	}
	b := make([]byte, 1500)
	n, e := u.Read(b)
	// The upstream embedded server reports the source of the mapped local
	// echo socket, not the public-looking fixture destination.
	if e != nil || n < 10 || !bytes.Equal(b[:4], []byte{0, 0, 0, 1}) || !net.IP(b[4:8]).IsLoopback() || !bytes.Equal(b[10:n], packet[10:]) {
		t.Fatalf("UDP payload round trip failed: %v", e)
	}
}
