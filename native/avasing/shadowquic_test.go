// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"encoding/json"
	"io"
	"net"
	"net/url"
	"strconv"
	"testing"
	"time"

	q "github.com/metacubex/jls-quic-go"
	jt "github.com/metacubex/jls-tls"
	"github.com/metacubex/mihomo/adapter/inbound"
	C "github.com/metacubex/mihomo/constant"
	sq "github.com/metacubex/mihomo/transport/shadowquic"
	"github.com/metacubex/mihomo/transport/socks5"
	"golang.org/x/net/proxy"
)

func TestShadowQuicRoundTrip(t *testing.T) {
	cp, kp, _ := cert(t)
	pair, err := jt.X509KeyPair([]byte(cp), []byte(kp))
	if err != nil {
		t.Fatal(err)
	}
	listener, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	serverUser := jt.JLSUser{Username: "fixture", Password: "synthetic-pass"}
	srv, err := sq.NewServer(&sq.ServerOption{
		TLSConfig:  &jt.Config{Certificates: []jt.Certificate{pair}, MinVersion: jt.VersionTLS13, NextProtos: []string{"h3"}, JLSConfig: &jt.JLSConfig{Enable: true, Users: []jt.JLSUser{serverUser}, ServerName: "localhost"}},
		QUICConfig: &q.Config{Versions: sq.DefaultQUICVersions(), EnableDatagrams: true, MaxDatagramFrameSize: 1400},
		HandleTcpFn: func(c net.Conn, _ socks5.Addr, _ ...inbound.Addition) error {
			go func() { defer c.Close(); _, _ = io.Copy(c, c) }()
			return nil
		},
		HandleUdpFn: func(addr socks5.Addr, p C.UDPPacket, _ ...inbound.Addition) error {
			defer p.Drop()
			_, e := p.WriteBack(p.Data(), addr.UDPAddr())
			return e
		},
	}, listener)
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	go srv.Serve()
	raw, _ := json.Marshal([]any{map[string]any{"type": "shadowquic", "tag": "proxy", "server": "127.0.0.1", "server_port": listener.LocalAddr().(*net.UDPAddr).Port, "username": "fixture", "password": "synthetic-pass", "tls": map[string]any{"enabled": true, "server_name": "localhost", "certificate": cp, "insecure": false, "alpn": []string{"h3"}}}})
	bp := freePort(t, "tcp")
	user := "synthetic-user-1234"
	password := "synthetic-password-very-long"
	b, err := Start(string(raw), "", bp, user, password)
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	u := &url.URL{Scheme: "socks5", Host: net.JoinHostPort("127.0.0.1", strconv.Itoa(bp)), User: url.UserPassword(user, password)}
	d, err := proxy.FromURL(u, &net.Dialer{Timeout: 5 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	c, err := d.Dial("tcp", "192.0.2.1:80")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err = c.Write([]byte("shadowquic-ok")); err != nil {
		t.Fatal(err)
	}
	data := make([]byte, len("shadowquic-ok"))
	if _, err = io.ReadFull(c, data); err != nil || string(data) != "shadowquic-ok" {
		t.Fatalf("TCP round trip: %v", err)
	}
	testMieruUdp(t, bp, user, password)
}
