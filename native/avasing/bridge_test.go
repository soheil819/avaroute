// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
	"time"

	box "github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/option"
)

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
func cert(t *testing.T) (string, string, tls.Certificate) {
	t.Helper()
	k, e := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "localhost"}, DNSNames: []string{"localhost"}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour), KeyUsage: x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}, IsCA: true, BasicConstraintsValid: true}
	der, e := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &k.PublicKey, k)
	if e != nil {
		t.Fatal(e)
	}
	key, e := x509.MarshalPKCS8PrivateKey(k)
	if e != nil {
		t.Fatal(e)
	}
	cp := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	kp := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: key})
	pair, e := tls.X509KeyPair(cp, kp)
	if e != nil {
		t.Fatal(e)
	}
	return string(cp), string(kp), pair
}
func startSynthetic(t *testing.T, inbounds []any) {
	t.Helper()
	ctx := RegistryContext(context.Background())
	raw, e := json.Marshal(map[string]any{"log": map[string]any{"disabled": true}, "inbounds": inbounds, "outbounds": []any{map[string]any{"type": "direct", "tag": "direct"}}, "route": map[string]any{"final": "direct"}})
	if e != nil {
		t.Fatal(e)
	}
	var opts option.Options
	if e = opts.UnmarshalJSONContext(ctx, raw); e != nil {
		t.Fatal(e)
	}
	b, e := box.New(box.Options{Options: opts, Context: ctx})
	if e != nil {
		t.Fatal(e)
	}
	if e = b.Start(); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { b.Close() })
}
func TestProtocolRoundTrips(t *testing.T) {
	for _, kind := range []string{"anytls", "tuic", "shadowtls"} {
		t.Run(kind, func(t *testing.T) {
			cp, kp, pair := cert(t)
			origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "avasing-ok") }))
			defer origin.Close()
			p := freePort(t, map[bool]string{true: "udp", false: "tcp"}[kind == "tuic"])
			tlsServer := map[string]any{"enabled": true, "certificate": cp, "key": kp}
			tlsClient := map[string]any{"enabled": true, "server_name": "localhost", "insecure": false, "certificate": cp}
			server := map[string]any{"type": kind, "tag": "server", "listen": "127.0.0.1", "listen_port": p, "tls": tlsServer}
			client := map[string]any{"type": kind, "tag": "proxy", "server": "127.0.0.1", "server_port": p, "tls": tlsClient, "password": "synthetic-secret"}
			inbounds := []any{server}
			outbounds := []any{client}
			switch kind {
			case "anytls":
				server["users"] = []any{map[string]any{"password": "synthetic-secret"}}
			case "tuic":
				uid := "12345678-1234-4234-8234-123456789abc"
				server["users"] = []any{map[string]any{"uuid": uid, "password": "synthetic-secret"}}
				client["uuid"] = uid
				client["congestion_control"] = "bbr"
				client["udp_relay_mode"] = "native"
				tlsServer["alpn"] = []string{"h3"}
				tlsClient["alpn"] = []string{"h3"}
			case "shadowtls":
				tlsListener, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{pair}, MinVersion: tls.VersionTLS13})
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { tlsListener.Close() })
				go func() {
					for {
						c, e := tlsListener.Accept()
						if e != nil {
							return
						}
						go func() { defer c.Close(); _ = c.(*tls.Conn).Handshake(); _, _ = io.Copy(io.Discard, c) }()
					}
				}()
				delete(server, "tls")
				server["version"] = 3
				server["users"] = []any{map[string]any{"password": "synthetic-secret"}}
				server["detour"] = "ss-in"
				server["handshake"] = map[string]any{"server": "127.0.0.1", "server_port": tlsListener.Addr().(*net.TCPAddr).Port}
				server["strict_mode"] = true
				inbounds = append(inbounds, map[string]any{"type": "shadowsocks", "tag": "ss-in", "method": "2022-blake3-aes-128-gcm", "password": "AQEBAQEBAQEBAQEBAQEBAQ=="})
				client["tag"] = "carrier"
				client["version"] = 3
				outbounds = []any{map[string]any{"type": "shadowsocks", "tag": "proxy", "detour": "carrier", "server": "127.0.0.1", "server_port": p, "method": "2022-blake3-aes-128-gcm", "password": "AQEBAQEBAQEBAQEBAQEBAQ==", "network": "tcp"}, client}
			}
			startSynthetic(t, inbounds)
			data, _ := json.Marshal(outbounds)
			bridgePort := freePort(t, "tcp")
			u := "synthetic-user-1234"
			pw := "synthetic-password-very-long"
			bridge, e := Start(string(data), "", bridgePort, u, pw)
			if e != nil {
				t.Fatal(e)
			}
			defer bridge.Close()
			proxy := &url.URL{Scheme: "socks5", Host: "127.0.0.1:" + strconv.Itoa(bridgePort), User: url.UserPassword(u, pw)}
			httpClient := http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxy)}, Timeout: 6 * time.Second}
			res, e := httpClient.Get(origin.URL)
			if e != nil {
				t.Fatal(e)
			}
			defer res.Body.Close()
			b, e := io.ReadAll(res.Body)
			if e != nil || string(b) != "avasing-ok" {
				t.Fatalf("unexpected response %q %v", b, e)
			}
		})
	}
}
func TestFailClosed(t *testing.T) {
	for _, value := range []string{`[{"type":"direct","tag":"proxy","server":"127.0.0.1"}]`, `[{"type":"anytls","tag":"proxy","server":"localhost","tls":{"enabled":true}}]`, `[{"type":"tuic","tag":"proxy","server":"127.0.0.1","tls":{"enabled":true,"insecure":true}}]`} {
		if s, e := Start(value, "", 12345, "0123456789012345", "012345678901234567890123"); e == nil {
			s.Close()
			t.Fatal("accepted unsafe config")
		}
	}
}
