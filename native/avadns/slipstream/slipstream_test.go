// SPDX-License-Identifier: GPL-3.0-or-later
package slipstream

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"syscall"
	"testing"
	"time"
)

func certFiles(t *testing.T, dir string) (string, string, string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "fixture"}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	keyDER, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	certPath, keyPath := filepath.Join(dir, "cert.pem"), filepath.Join(dir, "key.pem")
	if err = os.WriteFile(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER}), 0600); err != nil {
		t.Fatal(err)
	}
	return certPath, keyPath, base64.RawURLEncoding.EncodeToString(der)
}
func validFixture(cert, resolver string) map[string]any {
	return map[string]any{"type": "slipstream", "domain": "fixture.example", "cert": cert, "resolvers": []string{resolver}, "congestion_control": "bbr", "keep_alive_interval": 1000, "authoritative": true, "backend": map[string]any{"type": "socks", "user": "fixture-backend", "password": "fixture-password"}}
}
func encoded(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
func TestProfileGuards(t *testing.T) {
	_, _, cert := certFiles(t, t.TempDir())
	fixture := validFixture(cert, "192.0.2.1:53")
	_, pemBytes, resolvers, err := parseProfile(encoded(t, fixture))
	if err != nil || len(pemBytes) == 0 || len(resolvers) != 1 {
		t.Fatal("valid profile rejected")
	}
	for key, value := range map[string]any{"cert": "", "domain": "bad/host", "resolvers": []string{"example.test:53"}, "system_resolvers": []string{"https://dns.example.test"}, "congestion_control": "unknown", "keep_alive_interval": -1, "backend": map[string]any{"type": "custom"}, "executable": "/bin/sh", "privateDir": "/tmp"} {
		bad := validFixture(cert, "192.0.2.1:53")
		bad[key] = value
		if _, _, _, err = parseProfile(encoded(t, bad)); err == nil {
			t.Fatalf("unsafe field accepted: %s", key)
		}
	}
	noResolver := validFixture(cert, "192.0.2.1:53")
	delete(noResolver, "resolvers")
	if _, _, _, err = parseProfile(encoded(t, noResolver)); err == nil {
		t.Fatal("implicit resolver fallback")
	}
	if _, err = Start(context.Background(), encoded(t, fixture), "", 10000, "0123456789012345", "012345678901234567890123"); err == nil {
		t.Fatal("implicit executable selected")
	}
}

func tempSessionDir(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("", "ava-ss-test-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	return dir
}
func freePort(t *testing.T, network string) int {
	t.Helper()
	if network == "udp" {
		l, e := net.ListenPacket("udp4", "127.0.0.1:0")
		if e != nil {
			t.Fatal(e)
		}
		defer l.Close()
		return l.LocalAddr().(*net.UDPAddr).Port
	}
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}
func protectFixture(t *testing.T, dir string, approve bool) (string, chan bool) {
	t.Helper()
	path := filepath.Join(dir, "p.sock")
	l, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	seen := make(chan bool, 8)
	go func() {
		for {
			c, e := l.AcceptUnix()
			if e != nil {
				return
			}
			func() {
				defer c.Close()
				_ = c.SetDeadline(time.Now().Add(4 * time.Second))
				var marker [1]byte
				control := make([]byte, 128)
				n, oob, _, _, e := c.ReadMsgUnix(marker[:], control)
				good := e == nil && n == 1 && marker[0] == 1
				messages, e := syscall.ParseSocketControlMessage(control[:oob])
				if e != nil || len(messages) != 1 {
					good = false
				}
				for _, m := range messages {
					fds, e := syscall.ParseUnixRights(&m)
					if e != nil || len(fds) != 1 {
						good = false
					}
					for _, fd := range fds {
						kind, e := syscall.GetsockoptInt(fd, syscall.SOL_SOCKET, syscall.SO_TYPE)
						if e != nil || kind != syscall.SOCK_DGRAM {
							good = false
						}
						_ = syscall.Close(fd)
					}
				}
				select {
				case seen <- good:
				default:
				}
				ack := byte(0)
				if approve && good {
					ack = 1
				}
				_, _ = c.Write([]byte{ack})
			}()
		}
	}()
	return path, seen
}

func fixtureBackend(t *testing.T, origin string) (string, chan struct{}) {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	hits := make(chan struct{}, 8)
	go func() {
		for {
			conn, e := listener.Accept()
			if e != nil {
				return
			}
			go func() {
				defer conn.Close()
				_ = conn.SetDeadline(time.Now().Add(30 * time.Second))
				if serverAuth(conn, "fixture-backend", "fixture-password") != nil {
					return
				}
				req, e := readSocksMessage(conn, 1)
				if e != nil {
					return
				}
				if req[3] != 1 || len(req) != 10 {
					return
				}
				target := fmt.Sprintf("%s:%d", net.IP(req[4:8]), int(req[8])<<8|int(req[9]))
				if target != origin {
					_, _ = conn.Write([]byte{5, 2, 0, 1, 0, 0, 0, 0, 0, 0})
					return
				}
				up, e := net.DialTimeout("tcp", origin, 2*time.Second)
				if e != nil {
					return
				}
				defer up.Close()
				select {
				case hits <- struct{}{}:
				default:
				}
				_, _ = conn.Write([]byte{5, 0, 0, 1, 0, 0, 0, 0, 0, 0})
				_ = conn.SetDeadline(time.Time{})
				var wg sync.WaitGroup
				wg.Add(2)
				go func() {
					defer wg.Done()
					_, _ = io.Copy(up, conn)
					if c, ok := up.(*net.TCPConn); ok {
						c.CloseWrite()
					}
				}()
				go func() {
					defer wg.Done()
					_, _ = io.Copy(conn, up)
					if c, ok := conn.(*net.TCPConn); ok {
						c.CloseWrite()
					}
				}()
				wg.Wait()
			}()
		}
	}()
	return listener.Addr().String(), hits
}

// Both executables are built from the pinned official checkout with the
// private Unix listener+protection patch. No external server is required.
func TestOfficialSlipstream(t *testing.T) {
	client, server := os.Getenv("AVA_SLIPSTREAM_CLIENT"), os.Getenv("AVA_SLIPSTREAM_SERVER")
	if client == "" || server == "" {
		t.Skip("provide pinned official SlipStream client/server binaries")
	}
	dir := tempSessionDir(t)
	certPath, keyPath, certificate := certFiles(t, dir)
	payload := bytes.Repeat([]byte("slipstream-local-data-0123456789"), 1024)
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, err := io.ReadAll(io.LimitReader(r.Body, int64(len(payload)+1)))
		if err != nil || !bytes.Equal(data, payload) {
			w.WriteHeader(400)
			return
		}
		_, _ = w.Write(payload)
	}))
	defer origin.Close()
	parsed, _ := url.Parse(origin.URL)
	backend, hits := fixtureBackend(t, parsed.Host)
	dnsPort := freePort(t, "udp")
	resolver := fmt.Sprintf("127.0.0.1:%d", dnsPort)
	command := exec.Command(server, "--dns-listen-host", "127.0.0.1", "--dns-listen-port", strconv.Itoa(dnsPort), "--target-address", backend, "--domain", "fixture.example", "--cert", certPath, "--key", keyPath, "--reset-seed", filepath.Join(dir, "reset-seed"))
	command.Dir = dir
	command.Env = []string{"RUST_LOG=off"}
	command.Stdout = io.Discard
	command.Stderr = io.Discard
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = command.Process.Kill(); _ = command.Wait() })
	time.Sleep(350 * time.Millisecond)
	protector, seen := protectFixture(t, dir, true)
	// A different valid certificate may not replace the authorized leaf pin.
	_, _, wrongCert := certFiles(t, t.TempDir())
	wrongProfile := encoded(t, validFixture(wrongCert, resolver))
	wrongCtx, wrongCancel := context.WithTimeout(context.Background(), 4*time.Second)
	if bad, e := StartWithRuntime(wrongCtx, wrongProfile, protector, freePort(t, "tcp"), "synthetic-user-1234", "synthetic-password-very-long", client, dir); e == nil {
		bad.Close()
		wrongCancel()
		t.Fatal("wrong leaf certificate accepted")
	}
	wrongCancel()
	select {
	case good := <-seen:
		if !good {
			t.Fatal("non-UDP descriptor protected")
		}
	case <-time.After(time.Second):
		t.Fatal("wrong-pin attempt was not protected")
	}
	profile := encoded(t, validFixture(certificate, resolver))
	port := freePort(t, "tcp")
	user, pass := "synthetic-user-1234", "synthetic-password-very-long"
	ctx, cancel := context.WithTimeout(context.Background(), 55*time.Second)
	defer cancel()
	session, err := StartWithRuntime(ctx, profile, protector, port, user, pass, client, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	select {
	case good := <-seen:
		if !good {
			t.Fatal("non-UDP descriptor protected")
		}
	case <-time.After(time.Second):
		t.Fatal("resolver was not protected")
	}
	proxy := url.URL{Scheme: "socks5", Host: fmt.Sprintf("127.0.0.1:%d", port), User: url.UserPassword(user, pass)}
	httpClient := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(&proxy)}, Timeout: 35 * time.Second}
	response, err := httpClient.Post(origin.URL, "application/octet-stream", bytes.NewReader(payload))
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	actual, err := io.ReadAll(response.Body)
	if err != nil || response.StatusCode != 200 || !bytes.Equal(actual, payload) {
		t.Fatal("official SlipStream TCP payload mismatch")
	}
	select {
	case <-hits:
	default:
		t.Fatal("data did not reach remote SOCKS fixture")
	}
	// Wrong local credentials cannot use the tunnel.
	proxy.User = url.UserPassword("wrong-user", "wrong-password")
	badClient := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(&proxy)}, Timeout: 5 * time.Second}
	if bad, e := badClient.Get(origin.URL); e == nil {
		bad.Body.Close()
		t.Fatal("unauthenticated local proxy succeeded")
	}
	l, e := net.DialTimeout("tcp", proxy.Host, 2*time.Second)
	if e != nil {
		t.Fatal(e)
	}
	_ = l.SetDeadline(time.Now().Add(2 * time.Second))
	if e = clientAuth(l, backendConfig{User: user, Password: pass}); e != nil {
		t.Fatal(e)
	}
	_, _ = l.Write([]byte{5, 3, 0, 1, 0, 0, 0, 0, 0, 0})
	var reply [2]byte
	if _, e = io.ReadFull(l, reply[:]); e != nil || reply[1] == 0 {
		t.Fatal("UDP association not rejected")
	}
	l.Close()
	session.Close()
	if c, e := net.DialTimeout("tcp", proxy.Host, 200*time.Millisecond); e == nil {
		c.Close()
		t.Fatal("local listener survived close")
	}
}

func TestProtectionDeniedNoPackets(t *testing.T) {
	client := os.Getenv("AVA_SLIPSTREAM_CLIENT")
	if client == "" {
		t.Skip("provide pinned official SlipStream client")
	}
	dir := tempSessionDir(t)
	_, _, certificate := certFiles(t, dir)
	sink, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer sink.Close()
	protector, seen := protectFixture(t, dir, false)
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	raw := encoded(t, validFixture(certificate, sink.LocalAddr().String()))
	if s, e := StartWithRuntime(ctx, raw, protector, freePort(t, "tcp"), "synthetic-user-1234", "synthetic-password-very-long", client, dir); e == nil {
		s.Close()
		t.Fatal("protection denial accepted")
	}
	select {
	case good := <-seen:
		if !good {
			t.Fatal("expected actual UDP FD")
		}
	case <-time.After(time.Second):
		t.Fatal("protection request not observed")
	}
	_ = sink.SetReadDeadline(time.Now().Add(250 * time.Millisecond))
	if _, _, e := sink.ReadFrom(make([]byte, 2048)); e == nil {
		t.Fatal("DNS packet leaked despite protection denial")
	}
}
