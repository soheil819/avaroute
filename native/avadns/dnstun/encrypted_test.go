// SPDX-License-Identifier: GPL-3.0-or-later
package dnstun

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"github.com/net2share/vaydns/noise"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strconv"
	"sync"
	"testing"
	"time"
)

// Fixture: an actual TLS-protected DNS relay, forwarding wire DNS packets to
// the pinned UDP server. Trust is injected through a private test-only field;
// production JSON cannot set a CA, skip TLS verification, or dial a hostname.
func TestEncryptedResolverModes(t *testing.T) {
	for _, wire := range []string{"dnstt", "vaydns"} {
		t.Run(wire, func(t *testing.T) { testEncryptedModes(t, wire) })
	}
}
func testEncryptedModes(t *testing.T, wire string) {
	bin := os.Getenv("AVA_VAYDNS_SERVER")
	if bin == "" {
		t.Skip("set AVA_VAYDNS_SERVER to pinned upstream binary")
	}
	origin := tcp(t)
	go func() {
		for {
			c, e := origin.Accept()
			if e != nil {
				return
			}
			go func() { defer c.Close(); _, _ = io.Copy(c, c) }()
		}
	}()
	backend := fixtureBackend(t, origin.Addr().String())
	udp := packetPort(t)
	key, e := noise.GeneratePrivkey()
	if e != nil {
		t.Fatal(e)
	}
	pub := noise.PubkeyFromPrivkey(key)
	args := []string{"-udp", udp, "-privkey", hex.EncodeToString(key), "-domain", "t.example.test", "-upstream", backend.Addr().String()}
	if wire == "dnstt" {
		args = append(args, "-dnstt-compat")
	}
	cmd := exec.Command(bin, args...)
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	if e = cmd.Start(); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
	time.Sleep(150 * time.Millisecond)
	forward := func(p []byte) ([]byte, error) {
		c, e := net.DialTimeout("udp", udp, time.Second)
		if e != nil {
			return nil, e
		}
		defer c.Close()
		_ = c.SetDeadline(time.Now().Add(2 * time.Second))
		if _, e = c.Write(p); e != nil {
			return nil, e
		}
		buf := make([]byte, 4096)
		n, e := c.Read(buf)
		return buf[:n], e
	}
	httpServer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/dns-query" {
			w.WriteHeader(400)
			return
		}
		p, e := io.ReadAll(io.LimitReader(r.Body, 4096))
		if e != nil {
			w.WriteHeader(400)
			return
		}
		q, e := forward(p)
		if e != nil {
			w.WriteHeader(502)
			return
		}
		w.Header().Set("Content-Type", "application/dns-message")
		_, _ = w.Write(q)
	}))
	defer httpServer.Close()
	pool := x509.NewCertPool()
	pool.AddCert(httpServer.Certificate())
	host := httpServer.Certificate().DNSNames[0]
	dotListener := tls.NewListener(tcp(t), &tls.Config{Certificates: httpServer.TLS.Certificates, MinVersion: tls.VersionTLS12})
	defer dotListener.Close()
	go func() {
		for {
			c, e := dotListener.Accept()
			if e != nil {
				return
			}
			go func() {
				defer c.Close()
				var writeMu sync.Mutex
				for {
					_ = c.SetDeadline(time.Now().Add(10 * time.Second))
					h, e := readN(c, 2)
					if e != nil {
						return
					}
					p, e := readN(c, int(binary.BigEndian.Uint16(h)))
					if e != nil {
						return
					}
					go func() {
						q, e := forward(p)
						if e != nil {
							return
						}
						writeMu.Lock()
						defer writeMu.Unlock()
						_ = writeAll(c, append([]byte{byte(len(q) >> 8), byte(len(q))}, q...))
					}()
				}
			}()
		}
	}()
	for _, kind := range []string{"doh", "dot"} {
		t.Run(kind, func(t *testing.T) {
			rawAddr := httpServer.Listener.Addr().String()
			scheme := "https"
			suffix := "/dns-query"
			if kind == "dot" {
				rawAddr = dotListener.Addr().String()
				scheme = "tls"
				suffix = ""
			}
			_, port, _ := net.SplitHostPort(rawAddr)
			spec := scheme + "://" + net.JoinHostPort(host, port) + suffix
			cfg, _ := json.Marshal(config{Type: wire, Domain: "t.example.test", Pubkey: hex.EncodeToString(pub), Resolvers: []string{spec}, ResolverIPs: map[string]string{spec: "127.0.0.1"}, Backend: backendConfig{Type: "socks", User: "backend-user", Password: "backend-password"}})
			p, e := parseProfile(cfg)
			if e != nil {
				t.Fatal(e)
			}
			r := p.resolvers[0]
			r.rootCAs = pool
			path := "/tmp/ava-encrypted-" + strconv.Itoa(localPort(t)) + ".sock"
			acks := protector(t, path, true)
			ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
			defer cancel()
			s, e := connect(ctx, p, r, path)
			if e != nil {
				t.Fatalf("encrypted %s tunnel failed: %v", kind, e)
			}
			defer s.Close()
			c, e := s.open(ctx)
			if e != nil {
				t.Fatal(e)
			}
			defer c.Close()
			_ = c.SetDeadline(time.Now().Add(15 * time.Second))
			h, n, _ := net.SplitHostPort(origin.Addr().String())
			pn, _ := strconv.Atoi(n)
			target := append([]byte{1}, net.ParseIP(h).To4()...)
			target = append(target, byte(pn>>8), byte(pn))
			if e = remoteConnect(c, p.backend, target); e != nil {
				t.Fatal(e)
			}
			payload := []byte("verified TLS DNS relay payload")
			if e = writeAll(c, payload); e != nil {
				t.Fatal(e)
			}
			got, e := readN(c, len(payload))
			if e != nil || string(got) != string(payload) || acks.Load() == 0 {
				t.Fatal("encrypted tunnel payload or protection missing")
			}
			t.Logf("%s/%s verified TLS, protected FDs=%d, actual TCP payload through relay", wire, kind, acks.Load())
			// Correct IP and trusted certificate still cannot bypass hostname verification.
			wrong := r
			wrong.serverName = "wrong.example.test"
			badCtx, badCancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer badCancel()
			bad, err := connect(badCtx, p, wrong, path)
			if bad != nil {
				_ = bad.Close()
			}
			if err == nil {
				t.Fatal("wrong TLS hostname accepted")
			}
		})
	}
}
