// SPDX-License-Identifier: GPL-3.0-or-later
package cottendns

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"cottendns-go/internal/cottenmax"
	"golang.org/x/net/proxy"
)

func maxFixtureProfile(t *testing.T, resolver, transport, key string) []byte {
	t.Helper()
	// No legacy encryption field, matching actual rb-panel Max URI.
	raw, e := json.Marshal(map[string]any{"type": "cottendns", "domain": "t.example.test", "mkey": key, "resolvers": []string{resolver}, "options": map[string]any{"TUNNEL_MODE": "cottenmax", "RESOLVER_TRANSPORT": transport}})
	if e != nil {
		t.Fatal(e)
	}
	return raw
}

func TestCottenMaxProfilePolicy(t *testing.T) {
	raw := maxFixtureProfile(t, "127.0.0.1:12345", "udp", "0123456789abcdef")
	cfg, e := configFromJSON(raw, 10800, fixtureUser, fixturePass)
	if e != nil {
		t.Fatal(e)
	}
	if cfg.TunnelMode != "cottenmax" || cfg.EncryptionKey != "0123456789abcdef" || cfg.ResolverDiscoveryEnabled {
		t.Fatal("CottenMax mode/key not preserved")
	}
	// WhiteDNS carries the server's legacy AES method even where the
	// user explicitly selects Max; that method does not alter Max AEAD.
	withCipher := bytes.Replace(raw, []byte(`"mkey":`), []byte(`"encryption":3,"mkey":`), 1)
	cfg, e = configFromJSON(withCipher, 10800, fixtureUser, fixturePass)
	if e != nil || cfg.DataEncryptionMethod != 3 || cfg.TunnelMode != "cottenmax" {
		t.Fatal("explicit WhiteDNS cipher with Max not preserved", e)
	}
	for _, bad := range []string{
		`{"domain":"x.test","mkey":"test","resolvers":["1.1.1.1"]}`,
		`{"domain":"x.test","mkey":"","resolvers":["1.1.1.1"],"options":{"TUNNEL_MODE":"cottenmax"}}`,
		`{"domain":"x.test","mkey":"test","encryption":0,"resolvers":["1.1.1.1"],"options":{"TUNNEL_MODE":"cottenmax"}}`,
		`{"domain":"x.test","mkey":"test","resolvers":["1.1.1.1"],"options":{"TUNNEL_MODE":"cottenmax","RESOLVER_TRANSPORT":"doh"}}`,
		`{"domain":"x.test","mkey":"test","resolvers":["1.1.1.1"],"options":{"TUNNEL_MODE":"cottenmax","RESOLVER_DISCOVERY_ENABLED":true}}`,
		`{"domain":"x.test","mkey":"test","resolvers":["1.1.1.1"],"options":{"TUNNEL_MODE":"cottenmax","COTTENMAX_SERVER_PUBLIC_KEY":"invalid"}}`,
	} {
		if _, e := configFromJSON([]byte(bad), 10800, fixtureUser, fixturePass); e == nil {
			t.Fatal("unsafe CottenMax profile accepted")
		}
	}
}

func TestProtectedCottenMaxRoundTrip(t *testing.T) {
	for _, transport := range []string{"udp", "tcp"} {
		t.Run(transport, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
			defer cancel()
			const target = "192.0.2.1:443"
			key := "0123456789abcdef" // synthetic structurally matches current rb export
			identity, e := cottenmax.SharedIdentity(key)
			if e != nil {
				t.Fatal(e)
			}
			origin, e := net.Listen("tcp4", "127.0.0.1:0")
			if e != nil {
				t.Fatal(e)
			}
			defer origin.Close()
			payload := []byte("actual-cottenmax-ephemeral-encrypted-payload")
			go func() {
				c, e := origin.Accept()
				if e != nil {
					return
				}
				defer c.Close()
				c.SetDeadline(time.Now().Add(12 * time.Second))
				b := make([]byte, len(payload))
				if _, e = io.ReadFull(c, b); e != nil {
					return
				}
				_, _ = c.Write(append([]byte("echo:"), b...))
			}()
			var forwarded atomic.Int32
			server, e := cottenmax.NewServer(ctx, cottenmax.ServerConfig{
				Domains: []string{"t.example.test"}, Key: identity, Secret: key, MaxSessions: 4, MaxStreams: 8,
				Dial: func(ctx context.Context, dst string) (net.Conn, error) {
					if dst != target {
						return nil, errors.New("fixture refuses external egress")
					}
					forwarded.Add(1)
					return (&net.Dialer{}).DialContext(ctx, "tcp", origin.Addr().String())
				},
			})
			if e != nil {
				t.Fatal(e)
			}
			defer server.Close()
			resolver, packets := serveMaxDNS(t, transport, server)
			protectPath, count := mockProtect(t, true)
			port := freePort(t, "tcp")
			bridge, e := Start(ctx, maxFixtureProfile(t, resolver, transport, key), protectPath, port, fixtureUser, fixturePass)
			if e != nil {
				t.Fatal(e)
			}
			defer bridge.Close()
			addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
			d, e := proxy.SOCKS5("tcp", addr, &proxy.Auth{User: fixtureUser, Password: fixturePass}, &net.Dialer{Timeout: 12 * time.Second})
			if e != nil {
				t.Fatal(e)
			}
			c, e := d.(proxy.ContextDialer).DialContext(ctx, "tcp", target)
			if e != nil {
				t.Fatal(e)
			}
			c.SetDeadline(time.Now().Add(12 * time.Second))
			if _, e = c.Write(payload); e != nil {
				c.Close()
				t.Fatal(e)
			}
			want := append([]byte("echo:"), payload...)
			got := make([]byte, len(want))
			if _, e = io.ReadFull(c, got); e != nil || !bytes.Equal(got, want) {
				c.Close()
				t.Fatalf("Max payload failed: %v", e)
			}
			c.Close()
			if count.Load() < 1 || packets.Load() < 1 || forwarded.Load() != 1 {
				t.Fatal("Max resolver protection/egress not exercised")
			}
			t.Logf("official CottenMax TCP payload via %s resolver: protected FDs=%d, Max DNS packets=%d", transport, count.Load(), packets.Load())
			// Generic tunneled UDP is not implemented by official Max. Fail closed,
			// not an apparent working SOCKS UDP association.
			verifyMaxUDPRejected(t, addr)
			if e = bridge.Close(); e != nil {
				t.Fatal(e)
			}
			if c, e = net.DialTimeout("tcp", addr, 200*time.Millisecond); e == nil {
				c.Close()
				t.Fatal("Max listener survived Close")
			}
		})
	}
}

func verifyMaxUDPRejected(t *testing.T, addr string) {
	t.Helper()
	c, e := net.DialTimeout("tcp", addr, 2*time.Second)
	if e != nil {
		t.Fatal(e)
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(5 * time.Second))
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
		t.Fatal("Max auth method")
	}
	auth := append([]byte{1, byte(len(fixtureUser))}, []byte(fixtureUser)...)
	auth = append(auth, byte(len(fixturePass)))
	auth = append(auth, []byte(fixturePass)...)
	send(auth)
	if !bytes.Equal(read(2), []byte{1, 0}) {
		t.Fatal("Max auth")
	}
	send([]byte{5, 3, 0, 1, 0, 0, 0, 0, 0, 0})
	resp := read(10)
	if resp[1] != 7 {
		t.Fatal("Max UDP did not fail as command unsupported")
	}
}

func serveMaxDNS(t *testing.T, transport string, server *cottenmax.Server) (string, *atomic.Int32) {
	t.Helper()
	var packets atomic.Int32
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
				if server.DispatchUDP(buf[:n], conn, addr) {
					packets.Add(1)
				}
			}
		}()
		t.Cleanup(func() { conn.Close(); <-done })
		return conn.LocalAddr().String(), &packets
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
					res, ok := server.Exchange(p)
					if !ok {
						continue
					}
					packets.Add(1)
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
	return l.Addr().String(), &packets
}

func TestCottenMaxProtectDeniedNoResolverPacket(t *testing.T) {
	resolver, e := net.ListenPacket("udp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer resolver.Close()
	protectPath, count := mockProtect(t, false)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	bridge, e := Start(ctx, maxFixtureProfile(t, resolver.LocalAddr().String(), "udp", "0123456789abcdef"), protectPath, freePort(t, "tcp"), fixtureUser, fixturePass)
	if e == nil {
		bridge.Close()
		t.Fatal("unprotected CottenMax bridge started")
	}
	if count.Load() == 0 {
		t.Fatal("did not exercise protect rejection")
	}
	resolver.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
	b := make([]byte, 512)
	if n, _, e := resolver.ReadFrom(b); e == nil || n != 0 {
		t.Fatal("unprotected CottenMax resolver packet escaped")
	}
}
