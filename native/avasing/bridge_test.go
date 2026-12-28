// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/binary"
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

	"github.com/miekg/dns"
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
				client["heartbeat"] = "10s"
				client["zero_rtt_handshake"] = false
				server["heartbeat"] = "10s"
				server["zero_rtt_handshake"] = false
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
			if kind == "anytls" || kind == "tuic" {
				checkBridgeUDPQuery(t, bridgePort, u, pw)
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

// Query a synthetic DNS server through the bridge's authenticated SOCKS UDP
// association. AnyTLS must convert the datagram to UoT and back without using
// a direct fallback; TUIC must carry it using the configured native relay.
func checkBridgeUDPQuery(t *testing.T, port int, username, password string) {
	t.Helper()
	listener, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	dnsPort := uint16(listener.LocalAddr().(*net.UDPAddr).Port)
	queried := make(chan struct{}, 1)
	server := &dns.Server{PacketConn: listener, Handler: dns.HandlerFunc(func(w dns.ResponseWriter, m *dns.Msg) {
		response := new(dns.Msg)
		response.SetReply(m)
		response.Answer = []dns.RR{&dns.A{Hdr: dns.RR_Header{Name: "test.example.", Rrtype: dns.TypeA, Class: dns.ClassINET, Ttl: 60}, A: net.IPv4(192, 0, 2, 42)}}
		if w.WriteMsg(response) == nil {
			select {
			case queried <- struct{}{}:
			default:
			}
		}
	})}
	go func() { _ = server.ActivateAndServe() }()
	defer server.Shutdown()
	control, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), 3*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer control.Close()
	control.SetDeadline(time.Now().Add(6 * time.Second))
	exchange := func(send []byte, expected []byte) {
		t.Helper()
		if _, err := control.Write(send); err != nil {
			t.Fatal(err)
		}
		reply := make([]byte, len(expected))
		if _, err := io.ReadFull(control, reply); err != nil || !bytes.Equal(reply, expected) {
			t.Fatalf("SOCKS negotiation failed: %v", err)
		}
	}
	exchange([]byte{5, 1, 2}, []byte{5, 2})
	auth := append([]byte{1, byte(len(username))}, []byte(username)...)
	auth = append(auth, byte(len(password)))
	auth = append(auth, []byte(password)...)
	exchange(auth, []byte{1, 0})
	if _, err = control.Write([]byte{5, 3, 0, 1, 0, 0, 0, 0, 0, 0}); err != nil {
		t.Fatal(err)
	}
	relay := make([]byte, 10)
	if _, err = io.ReadFull(control, relay); err != nil || relay[1] != 0 || relay[3] != 1 {
		t.Fatalf("UDP associate failed: %v", err)
	}
	udp, err := net.DialUDP("udp4", nil, &net.UDPAddr{IP: net.IP(relay[4:8]), Port: int(binary.BigEndian.Uint16(relay[8:10]))})
	if err != nil {
		t.Fatal(err)
	}
	defer udp.Close()
	udp.SetDeadline(time.Now().Add(6 * time.Second))
	q := new(dns.Msg)
	q.SetQuestion("test.example.", dns.TypeA)
	payload, err := q.Pack()
	if err != nil {
		t.Fatal(err)
	}
	header := binary.BigEndian.AppendUint16([]byte{0, 0, 0, 1, 127, 0, 0, 1}, dnsPort)
	if _, err = udp.Write(append(header, payload...)); err != nil {
		t.Fatal(err)
	}
	answer := make([]byte, 1024)
	n, err := udp.Read(answer)
	if err != nil || n < 10 {
		t.Fatalf("UDP DNS response missing: %v", err)
	}
	if !bytes.Equal(answer[:10], header) {
		t.Fatal("wrong SOCKS UDP response endpoint")
	}
	result := new(dns.Msg)
	if err = result.Unpack(answer[10:n]); err != nil || !result.Response || result.Id != q.Id || result.Rcode != dns.RcodeSuccess || len(result.Answer) != 1 {
		t.Fatalf("invalid DNS answer: %v", err)
	}
	record, ok := result.Answer[0].(*dns.A)
	if !ok || !record.A.Equal(net.IPv4(192, 0, 2, 42)) {
		t.Fatal("wrong DNS payload")
	}
	select {
	case <-queried:
	case <-time.After(time.Second):
		t.Fatal("DNS fixture did not receive query")
	}
}
