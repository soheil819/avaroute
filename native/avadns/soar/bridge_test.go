// SPDX-License-Identifier: GPL-3.0-or-later
package soar

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	upstream "github.com/getlantern/soar"
	"golang.org/x/sys/unix"
)

const testUser = "synthetic-user-012345"
const testPass = "synthetic-pass-0123456789012345"
const originName = "origin.fixture.invalid:8080"

// Local protection broker checks actual ancillary SCM_RIGHTS socket FDs.
// On macOS this validates the protection handshake; VpnService's actual
// Android routing mark is covered by the app's separate on-device test.
func testBroker(t *testing.T, ack byte) (string, *atomic.Int32, *atomic.Int32) {
	t.Helper()
	d, err := os.MkdirTemp("/tmp", "avs-")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(d, "protect.sock")
	l, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		os.RemoveAll(d)
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close(); os.RemoveAll(d) })
	udp, tcp := &atomic.Int32{}, &atomic.Int32{}
	go func() {
		for {
			c, err := l.AcceptUnix()
			if err != nil {
				return
			}
			func() {
				defer c.Close()
				_ = c.SetDeadline(time.Now().Add(2 * time.Second))
				msg := make([]byte, 1)
				oob := make([]byte, unix.CmsgSpace(4))
				n, m, _, _, e := c.ReadMsgUnix(msg, oob)
				if e != nil || n != 1 || msg[0] != 1 {
					return
				}
				controls, e := unix.ParseSocketControlMessage(oob[:m])
				if e != nil {
					return
				}
				var fds []int
				for _, ctl := range controls {
					rights, e := unix.ParseUnixRights(&ctl)
					if e == nil {
						fds = append(fds, rights...)
					}
				}
				defer func() {
					for _, fd := range fds {
						_ = unix.Close(fd)
					}
				}()
				if len(fds) != 1 {
					return
				}
				typ, e := unix.GetsockoptInt(fds[0], unix.SOL_SOCKET, unix.SO_TYPE)
				if e != nil {
					return
				}
				switch typ {
				case unix.SOCK_DGRAM:
					udp.Add(1)
				case unix.SOCK_STREAM:
					tcp.Add(1)
				default:
					return
				}
				_, _ = c.Write([]byte{ack})
			}()
		}
	}()
	return path, udp, tcp
}
func freePort(t *testing.T) int {
	t.Helper()
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	p := l.Addr().(*net.TCPAddr).Port
	l.Close()
	return p
}
func testConfig(t *testing.T, key ed25519.PublicKey, resolver, transport string, timeout int) []byte {
	t.Helper()
	b, e := json.Marshal(map[string]any{"type": "soar", "domain": "t.example.com", "pubkey": base64.StdEncoding.EncodeToString(key), "resolvers": []string{resolver}, "soar": map[string]any{
		"transport": transport, "discovery": true, "discoveryWant": 2, "discoveryConcurrency": 2, "discoveryPaceMs": 1000,
		"safeQName": 101, "maxQName": 253, "maxAnswer": 1232, "holdMs": 500, "maxInflight": 128, "maxPathWindow": 32,
		"maxStreams": 128, "streamWindowKiB": 256, "sendBufferKiB": 64, "sessionIdleSeconds": 90, "dialTimeoutSeconds": timeout, "country": "IR",
	}})
	if e != nil {
		t.Fatal(e)
	}
	return b
}

// DNS/TCP RFC 7766 local forwarding fixture. The official Soar server is
// deliberately unchanged and answers actual DNS datagrams, not mock frames.
func tcpResolver(t *testing.T, server string) string {
	t.Helper()
	// DNS UDP and TCP can share the same numeric port. Keep the fixture
	// addresses exactly the same to exercise the advertised mux contract.
	l, e := net.Listen("tcp4", server)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { l.Close() })
	a, e := net.ResolveUDPAddr("udp4", server)
	if e != nil {
		t.Fatal(e)
	}
	go func() {
		for {
			c, e := l.Accept()
			if e != nil {
				return
			}
			go func() {
				defer c.Close()
				var mu sync.Mutex
				for {
					var h [2]byte
					if _, e := io.ReadFull(c, h[:]); e != nil {
						return
					}
					m := make([]byte, binary.BigEndian.Uint16(h[:]))
					if _, e := io.ReadFull(c, m); e != nil {
						return
					}
					go func(query []byte) {
						u, e := net.DialUDP("udp4", nil, a)
						if e != nil {
							return
						}
						defer u.Close()
						_ = u.SetDeadline(time.Now().Add(4 * time.Second))
						if _, e = u.Write(query); e != nil {
							return
						}
						r := make([]byte, 4096)
						n, e := u.Read(r)
						if e != nil {
							return
						}
						frame := binary.BigEndian.AppendUint16(nil, uint16(n))
						mu.Lock()
						_, _ = c.Write(append(frame, r[:n]...))
						mu.Unlock()
					}(m)
				}
			}()
		}
	}()
	return l.Addr().String()
}

func startTestServer(t *testing.T, payload []byte) (string, ed25519.PublicKey, *atomic.Int32) {
	t.Helper()
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write(payload) }))
	t.Cleanup(origin.Close)
	pub, priv, e := ed25519.GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	pc, e := net.ListenPacket("udp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	called := &atomic.Int32{}
	originAddr := origin.Listener.Addr().String()
	go func() {
		_ = upstream.Serve(ctx, pc, upstream.ServerConfig{Zone: "t.example.com", PrivateKey: priv, Dial: func(ctx context.Context, n, address string) (net.Conn, error) {
			if n != "tcp" || address != originName {
				return nil, fmt.Errorf("unexpected fixture target")
			}
			called.Add(1)
			return (&net.Dialer{}).DialContext(ctx, "tcp", originAddr)
		}})
	}()
	return pc.LocalAddr().String(), pub, called
}

func TestSoarProtectedUDPAndTCP(t *testing.T) {
	payload := bytes.Repeat([]byte("soar-encrypted-tunnel-fixture\n"), 512)
	for _, mode := range []string{"off", "only", "auto"} {
		t.Run(mode, func(t *testing.T) {
			resolver, pub, called := startTestServer(t, payload)
			if mode != "off" {
				resolver = tcpResolver(t, resolver)
			}
			protector, udp, tcp := testBroker(t, 1)
			port := freePort(t)
			s, e := Start(t.Context(), testConfig(t, pub, resolver, mode, 12), protector, port, testUser, testPass)
			if e != nil {
				t.Fatal(e)
			}
			defer s.Close()
			proxy := &url.URL{Scheme: "socks5", Host: "127.0.0.1:" + strconv.Itoa(port), User: url.UserPassword(testUser, testPass)}
			tr := &http.Transport{Proxy: http.ProxyURL(proxy), DisableKeepAlives: true}
			defer tr.CloseIdleConnections()
			client := &http.Client{Transport: tr, Timeout: 15 * time.Second}
			result, e := client.Get("http://" + originName + "/")
			if e != nil {
				t.Fatal(e)
			}
			got, e := io.ReadAll(result.Body)
			result.Body.Close()
			if e != nil || result.StatusCode != 200 || !bytes.Equal(got, payload) {
				t.Fatalf("payload mismatch: bytes=%d error=%v", len(got), e)
			}
			if called.Load() == 0 || udp.Load() == 0 || mode == "only" && tcp.Load() == 0 || mode == "off" && tcp.Load() != 0 {
				t.Fatalf("protection unused: UDP=%d TCP=%d origin=%d", udp.Load(), tcp.Load(), called.Load())
			}
			t.Logf("actual Soar DNS/%s TCP payload %d bytes; protected UDP sockets=%d TCP sockets=%d", map[bool]string{true: "TCP", false: "UDP"}[mode == "only"], len(got), udp.Load(), tcp.Load())
			// No unauthenticated SOCKS connection and no UDP forwarding can succeed.
			conn, e := net.Dial("tcp4", proxy.Host)
			if e != nil {
				t.Fatal(e)
			}
			defer conn.Close()
			_ = conn.SetDeadline(time.Now().Add(2 * time.Second))
			if _, e = conn.Write([]byte{5, 1, 0}); e != nil {
				t.Fatal(e)
			}
			response := make([]byte, 2)
			if _, e = io.ReadFull(conn, response); e != nil || !bytes.Equal(response, []byte{5, 255}) {
				t.Fatal("unauthenticated SOCKS accepted")
			}
			conn, e = net.Dial("tcp4", proxy.Host)
			if e != nil {
				t.Fatal(e)
			}
			defer conn.Close()
			_ = conn.SetDeadline(time.Now().Add(2 * time.Second))
			authSocks(t, conn)
			_, _ = conn.Write([]byte{5, 3, 0, 1, 0, 0, 0, 0, 0, 0})
			code := make([]byte, 10)
			if _, e = io.ReadFull(conn, code); e != nil || code[1] != 7 {
				t.Fatal("UDP associate not rejected")
			}
		})
	}
}
func authSocks(t *testing.T, c net.Conn) {
	t.Helper()
	_, _ = c.Write([]byte{5, 1, 2})
	b := make([]byte, 2)
	if _, e := io.ReadFull(c, b); e != nil || !bytes.Equal(b, []byte{5, 2}) {
		t.Fatal("auth method rejected")
	}
	auth := append([]byte{1, byte(len(testUser))}, []byte(testUser)...)
	auth = append(auth, byte(len(testPass)))
	auth = append(auth, []byte(testPass)...)
	_, _ = c.Write(auth)
	if _, e := io.ReadFull(c, b); e != nil || !bytes.Equal(b, []byte{1, 0}) {
		t.Fatal("valid auth rejected")
	}
}

func TestRejectProtectionAndInvalidConfig(t *testing.T) {
	key, _, _ := ed25519.GenerateKey(rand.Reader)
	config := testConfig(t, key, "127.0.0.1:53", "off", 3)
	path, udp, _ := testBroker(t, 0)
	p := freePort(t)
	if s, e := Start(t.Context(), config, path, p, testUser, testPass); e == nil {
		s.Close()
		t.Fatal("denied protection accepted")
	}
	if udp.Load() != 1 {
		t.Fatal("missing protection request")
	}
	if c, e := net.DialTimeout("tcp4", fmt.Sprintf("127.0.0.1:%d", p), time.Second); e == nil {
		c.Close()
		t.Fatal("failed startup left SOCKS listener open")
	}
	if s, e := Start(t.Context(), config, "", p, testUser, testPass); e == nil {
		s.Close()
		t.Fatal("unprotected startup accepted")
	}
	for _, bad := range []string{
		`{"domain":"t.example.com","pubkey":"bad","resolvers":["1.1.1.1"]}`,
		fmt.Sprintf(`{"domain":"t.example.com","pubkey":%q,"resolvers":["resolver.example.com:53"]}`, base64.StdEncoding.EncodeToString(key)),
		fmt.Sprintf(`{"domain":"t.example.com","pubkey":%q,"resolvers":["1.1.1.1"],"soar":{"discovery":true,"discoveryWant":17}}`, base64.StdEncoding.EncodeToString(key)),
		fmt.Sprintf(`{"domain":"t.example.com","pubkey":%q,"resolvers":[]}`, base64.StdEncoding.EncodeToString(key)),
	} {
		if _, _, _, e := parseConfig([]byte(bad)); e == nil {
			t.Fatal("unsafe config accepted")
		}
	}
}

func TestWrongKeyAndCancellation(t *testing.T) {
	resolver, _, called := startTestServer(t, []byte("not reachable with wrong key"))
	wrong, _, _ := ed25519.GenerateKey(rand.Reader)
	path, _, _ := testBroker(t, 1)
	p := freePort(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	s, e := Start(ctx, testConfig(t, wrong, resolver, "off", 1), path, p, testUser, testPass)
	if e != nil {
		t.Fatal(e)
	}
	defer s.Close()
	proxy := &url.URL{Scheme: "socks5", Host: fmt.Sprintf("127.0.0.1:%d", p), User: url.UserPassword(testUser, testPass)}
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxy)}, Timeout: 4 * time.Second}
	if r, e := client.Get("http://" + originName); e == nil {
		r.Body.Close()
		t.Fatal("wrong server key accepted")
	}
	if called.Load() != 0 {
		t.Fatal("wrong key reached origin")
	}
	// Closing a session with an idle unauthenticated socket must not leave the
	// listener or a resource waiting on the handshake deadline.
	idle, e := net.Dial("tcp4", proxy.Host)
	if e != nil {
		t.Fatal(e)
	}
	defer idle.Close()
	cancel()
	done := make(chan struct{})
	go func() { s.Close(); close(done) }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("Soar cancellation did not release SOCKS sessions")
	}
	if c, e := net.DialTimeout("tcp4", proxy.Host, time.Second); e == nil {
		c.Close()
		t.Fatal("canceled session retained listener")
	}
}

func TestWhiteDNSResolverScopeAndTuning(t *testing.T) {
	key, _, _ := ed25519.GenerateKey(rand.Reader)
	profile := map[string]any{
		"type": "soar", "domain": "account.s.example.test", "pubkey": base64.StdEncoding.EncodeToString(key),
		"resolvers":        []string{"192.0.2.9:53", "2001:db8::1", "192.0.2.9"},
		"system_resolvers": []string{"198.51.100.45"},
		"soar": map[string]any{
			"transport": "auto", "discovery": true, "discoveryWant": 2, "discoveryConcurrency": 2, "discoveryPaceMs": 1000,
			"safeQName": 101, "maxQName": 253, "maxAnswer": 1232, "holdMs": 500, "maxInflight": 128, "maxPathWindow": 32,
			"maxStreams": 128, "streamWindowKiB": 256, "sendBufferKiB": 64, "sessionIdleSeconds": 90, "dialTimeoutSeconds": 90, "country": "IR",
		},
	}
	data, _ := json.Marshal(profile)
	cfg, allow, timeout, err := parseConfig(data)
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.Discovery.Enabled || !cfg.Discovery.ExplicitCandidatesOnly || cfg.Discovery.Country != "IR" ||
		cfg.Discovery.Want != 2 || cfg.Discovery.Concurrency != 2 || cfg.Discovery.Pace != time.Second ||
		cfg.TCP != "auto" || cfg.SafeQName != 101 || cfg.MaxQName != 253 || cfg.MaxAnswer != 1232 ||
		cfg.Hold != 500*time.Millisecond || cfg.MaxInflight != 128 || cfg.MaxPathWindow != 32 || cfg.MaxStreams != 128 ||
		cfg.StreamWindow != 256*1024 || cfg.SendBuffer != 64*1024 || cfg.SessionIdle != 90*time.Second || timeout != 90*time.Second {
		t.Fatal("WhiteDNS Soar tuning not retained")
	}
	if len(cfg.Resolvers) != 1 || cfg.Resolvers[0] != "192.0.2.9:53" ||
		len(cfg.Discovery.Candidates) != 1 || cfg.Discovery.Candidates[0] != "[2001:db8::1]:53" ||
		len(allow) != 2 {
		t.Fatal("explicit resolvers did not completely override system list")
	}
	delete(profile, "resolvers")
	delete(profile, "system_resolvers")
	data, _ = json.Marshal(profile)
	if _, _, _, err = parseConfig(data); err == nil {
		t.Fatal("discovery without approved resolvers accepted")
	}
}

func TestWhiteDNSBoundedDiscoveryFindsApprovedResolver(t *testing.T) {
	payload := bytes.Repeat([]byte("discovery-fixture"), 256)
	resolver, pub, called := startTestServer(t, payload)
	tcpResolver(t, resolver)
	// First approved seed is silent. The second explicitly approved endpoint
	// must be found using the actual upstream's authenticated discovery scheduler.
	silent, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer silent.Close()
	base := map[string]any{
		"type": "soar", "domain": "t.example.com", "pubkey": base64.StdEncoding.EncodeToString(pub),
		"resolvers": []string{silent.LocalAddr().String(), resolver},
		"soar": map[string]any{
			"transport": "auto", "discovery": true, "discoveryWant": 2, "discoveryConcurrency": 2, "discoveryPaceMs": 1000,
			"country": "IR", "dialTimeoutSeconds": 15,
		},
	}
	raw, _ := json.Marshal(base)
	protector, _, _ := testBroker(t, 1)
	port := freePort(t)
	s, e := Start(t.Context(), raw, protector, port, testUser, testPass)
	if e != nil {
		t.Fatal(e)
	}
	defer s.Close()
	proxy := &url.URL{Scheme: "socks5", Host: fmt.Sprintf("127.0.0.1:%d", port), User: url.UserPassword(testUser, testPass)}
	tr := &http.Transport{Proxy: http.ProxyURL(proxy), DisableKeepAlives: true}
	defer tr.CloseIdleConnections()
	client := &http.Client{Transport: tr, Timeout: 18 * time.Second}
	result, e := client.Get("http://" + originName)
	if e != nil {
		t.Fatal(e)
	}
	got, e := io.ReadAll(result.Body)
	result.Body.Close()
	if e != nil || result.StatusCode != 200 || !bytes.Equal(got, payload) || called.Load() == 0 {
		t.Fatalf("approved discovery payload mismatch (%d bytes)", len(got))
	}
	t.Logf("bounded discovery found explicitly configured resolver through shared DNS port, %d bytes", len(got))
}
