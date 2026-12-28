// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"bytes"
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
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestWstunnelRouteDescriptor(t *testing.T) {
	token, err := wstunnelRouteToken(48468)
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatal("bad token shape")
	}
	data, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	var claims map[string]any
	if err = json.Unmarshal(data, &claims); err != nil {
		t.Fatal(err)
	}
	if claims["r"] != "127.0.0.1" || claims["rp"] != float64(48468) || claims["p"].(map[string]any)["Tcp"].(map[string]any)["proxy_protocol"] != false {
		t.Fatal("wrong fixed bridge contract")
	}
}

// Supplied binary is the checksum-verified official erebe/wstunnel v11.1.0
// release. The fixture uses the same restricted prefix and destination as RB.
func TestWstunnelOfficial(t *testing.T) {
	binaryPath := os.Getenv("AVA_WSTUNNEL_SERVER")
	if binaryPath == "" {
		t.Skip("set AVA_WSTUNNEL_SERVER to official v11.1.0 executable")
	}
	version, err := exec.Command(binaryPath, "--version").Output()
	if err != nil || !strings.Contains(string(version), "11.1.0") {
		t.Fatal("wrong official server version")
	}
	remoteBridgePort := freePort(t, "tcp")
	startSynthetic(t, []any{map[string]any{"type": "socks", "tag": "fixture-bridge", "listen": "127.0.0.1", "listen_port": remoteBridgePort}})
	certPEM, keyPEM, _ := cert(t)
	folder := t.TempDir()
	certFile, keyFile := filepath.Join(folder, "tls.crt"), filepath.Join(folder, "tls.key")
	if err = os.WriteFile(certFile, []byte(certPEM), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(keyFile, []byte(keyPEM), 0600); err != nil {
		t.Fatal(err)
	}
	carrierPort := freePort(t, "tcp")
	server := exec.Command(binaryPath, "server", fmt.Sprintf("wss://127.0.0.1:%d", carrierPort), "--restrict-http-upgrade-path-prefix", "fixture-prefix", "--restrict-to", fmt.Sprintf("127.0.0.1:%d", remoteBridgePort), "--tls-certificate", certFile, "--tls-private-key", keyFile)
	server.Env = append(os.Environ(), "NO_COLOR=false", "TOKIO_WORKER_THREADS=2")
	server.Stdout = io.Discard
	server.Stderr = io.Discard
	if err = server.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = server.Process.Kill(); _ = server.Wait() })
	for i := 0; i < 80; i++ {
		c, e := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", carrierPort), 100*time.Millisecond)
		if e == nil {
			c.Close()
			break
		}
		if i == 79 {
			t.Fatal("official server unavailable")
		}
		time.Sleep(50 * time.Millisecond)
	}
	// Large, nontrivial payload exercises masked client frames, fragmented
	// reads and multiple 128 KiB writes through the actual official server.
	data := bytes.Repeat([]byte("ava-wstunnel-fixture-0123456789"), 32768)
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		payload, e := io.ReadAll(io.LimitReader(r.Body, int64(len(data)+1)))
		if e != nil || !bytes.Equal(payload, data) {
			w.WriteHeader(400)
			return
		}
		_, _ = w.Write(data)
	}))
	defer target.Close()
	entry := map[string]any{"type": "wstunnel", "tag": "proxy", "server": "127.0.0.1", "server_port": carrierPort, "authority": "localhost", "prefix": "fixture-prefix", "bridge_port": remoteBridgePort, "tls": map[string]any{"enabled": true, "server_name": "localhost", "insecure": false, "certificate": certPEM}}
	run := func(entry map[string]any, shouldWork bool) {
		t.Helper()
		raw, _ := json.Marshal([]any{entry})
		port := freePort(t, "tcp")
		user, pass := "synthetic-user-1234", "synthetic-password-very-long"
		session, e := Start(string(raw), "", port, user, pass)
		if e != nil {
			t.Fatal(e)
		}
		defer session.Close()
		proxy := &url.URL{Scheme: "socks5", Host: net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), User: url.UserPassword(user, pass)}
		c := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxy)}, Timeout: 12 * time.Second}
		response, e := c.Post(target.URL, "application/octet-stream", bytes.NewReader(data))
		if !shouldWork {
			if e == nil {
				response.Body.Close()
				t.Fatal("unsafe direct fallback or bypass succeeded")
			}
			return
		}
		if e != nil {
			t.Fatal(e)
		}
		defer response.Body.Close()
		b, e := io.ReadAll(response.Body)
		if e != nil || response.StatusCode != 200 || !bytes.Equal(data, b) {
			t.Fatal("official WSTunnel payload mismatch")
		}
		checkWstunnelUDPBlocked(t, port, user, pass)
	}
	run(entry, true)
	entry["prefix"] = "wrong-prefix"
	run(entry, false)
	entry["prefix"] = "fixture-prefix"
	entry["bridge_port"] = freePort(t, "tcp")
	run(entry, false)
	entry["bridge_port"] = remoteBridgePort
	entry["tls"] = map[string]any{"enabled": true, "server_name": "wrong.example.test", "insecure": false, "certificate": certPEM}
	run(entry, false)
	entry["tls"] = map[string]any{"enabled": true, "server_name": "localhost", "insecure": true, "certificate": certPEM}
	raw, _ := json.Marshal([]any{entry})
	if sess, e := Start(string(raw), "", freePort(t, "tcp"), "synthetic-user-1234", "synthetic-password-very-long"); e == nil {
		sess.Close()
		t.Fatal("insecure TLS profile accepted")
	}
}

func checkWstunnelUDPBlocked(t *testing.T, port int, username, password string) {
	t.Helper()
	listener, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	control, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer control.Close()
	_ = control.SetDeadline(time.Now().Add(3 * time.Second))
	exchange := func(send, expected []byte) {
		t.Helper()
		if _, e := control.Write(send); e != nil {
			t.Fatal(e)
		}
		resp := make([]byte, len(expected))
		if _, e := io.ReadFull(control, resp); e != nil || !bytes.Equal(resp, expected) {
			t.Fatal("SOCKS auth failed")
		}
	}
	exchange([]byte{5, 1, 2}, []byte{5, 2})
	auth := append([]byte{1, byte(len(username))}, []byte(username)...)
	auth = append(auth, byte(len(password)))
	auth = append(auth, []byte(password)...)
	exchange(auth, []byte{1, 0})
	if _, err = control.Write([]byte{5, 3, 0, 1, 0, 0, 0, 0, 0, 0}); err == nil {
		relay := make([]byte, 10)
		if _, err = io.ReadFull(control, relay); err == nil && relay[1] == 0 && relay[3] == 1 {
			udp, e := net.DialUDP("udp4", nil, &net.UDPAddr{IP: net.IP(relay[4:8]), Port: int(binary.BigEndian.Uint16(relay[8:10]))})
			if e == nil {
				defer udp.Close()
				p := listener.LocalAddr().(*net.UDPAddr).Port
				request := []byte{0, 0, 0, 1, 127, 0, 0, 1, byte(p >> 8), byte(p)}
				_, _ = udp.Write(append(request, []byte("must-not-leak")...))
			}
		}
	}
	_ = listener.SetReadDeadline(time.Now().Add(time.Second))
	buf := make([]byte, 100)
	if _, _, err = listener.ReadFrom(buf); err == nil {
		t.Fatal("non-DNS UDP escaped via direct fallback")
	}
}

// The authorized Rebecca profile can be supplied only through a private local
// test file. No endpoints, prefix or credentials are printed by this test.
func TestWstunnelLiveRebecca(t *testing.T) {
	fixture := os.Getenv("AVA_WSTUNNEL_LIVE_PROFILE")
	if fixture == "" {
		t.Skip("no authorized live test profile")
	}
	raw, err := os.ReadFile(fixture)
	if err != nil {
		t.Fatal("cannot read private fixture")
	}
	port := freePort(t, "tcp")
	u, p := "synthetic-user-1234", "synthetic-password-very-long"
	session, err := Start(string(raw), "", port, u, p)
	if err != nil {
		t.Fatal("native WSTunnel bridge refused live profile")
	}
	defer session.Close()
	proxy := &url.URL{Scheme: "socks5", Host: net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), User: url.UserPassword(u, p)}
	c := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxy)}, Timeout: 20 * time.Second}
	for _, destination := range []string{"https://www.gstatic.com/generate_204", "https://cp.cloudflare.com/generate_204"} {
		res, e := c.Get(destination)
		if e != nil {
			t.Fatal("verified WSTunnel/SOCKS5 live path failed")
		}
		res.Body.Close()
		if res.StatusCode != 204 {
			t.Fatalf("unexpected HTTP status %d", res.StatusCode)
		}
	}
}
