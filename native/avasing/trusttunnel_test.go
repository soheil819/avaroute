// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/url"
	"strconv"
	"testing"
	"time"

	"github.com/sagernet/sing-box/common/tls"
	"github.com/sagernet/sing-box/option"
	"github.com/sagernet/sing/common/auth"
	"github.com/sagernet/sing/common/buf"
	"github.com/sagernet/sing/common/logger"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
	tt "github.com/xchacha20-poly1305/sing-trusttunnel"
	"golang.org/x/net/proxy"
)

type ttEcho struct{}

func (*ttEcho) NewConnectionEx(_ context.Context, c net.Conn, _, _ M.Socksaddr, onClose N.CloseHandlerFunc) {
	go func() { defer onClose(nil); defer c.Close(); _, _ = io.Copy(c, c) }()
}
func (*ttEcho) NewPacketConnectionEx(_ context.Context, c N.PacketConn, _, _ M.Socksaddr, onClose N.CloseHandlerFunc) {
	go func() {
		defer onClose(nil)
		defer c.Close()
		for {
			b := buf.NewPacket()
			dest, e := c.ReadPacket(b)
			if e != nil {
				b.Release()
				return
			}
			if c.WritePacket(b, dest) != nil {
				return
			}
		}
	}()
}
func TestTrustTunnelRoundTrip(t *testing.T) {
	for _, quic := range []bool{false, true} {
		name := "h2"
		network := "tcp"
		if quic {
			name = "h3"
			network = "udp"
		}
		t.Run(name, func(t *testing.T) {
			cp, kp, _ := cert(t)
			ctx := t.Context()
			port := freePort(t, network)
			addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
			var l net.Listener
			var p net.PacketConn
			var err error
			if quic {
				p, err = net.ListenPacket("udp4", addr)
			} else {
				l, err = net.Listen("tcp4", addr)
			}
			if err != nil {
				t.Fatal(err)
			}
			tlsCfg, err := tls.NewServer(ctx, logger.NOP(), option.InboundTLSOptions{Enabled: true, Certificate: []string{cp}, Key: []string{kp}, ALPN: []string{name}})
			if err != nil {
				t.Fatal(err)
			}
			if err = tlsCfg.Start(); err != nil {
				t.Fatal(err)
			}
			defer tlsCfg.Close()
			s := tt.NewService(tt.ServiceOptions{Ctx: ctx, Logger: logger.NOP(), Handler: &ttEcho{}})
			s.UpdateUsers([]auth.User{{Username: "fixture", Password: "synthetic-pass"}})
			if err = s.Start(l, p, tlsCfg); err != nil {
				t.Fatal(err)
			}
			defer s.Close()
			raw, _ := json.Marshal([]any{map[string]any{"type": "trusttunnel", "tag": "proxy", "server": "127.0.0.1", "server_port": port, "username": "fixture", "password": "synthetic-pass", "quic": quic, "tls": map[string]any{"enabled": true, "server_name": "localhost", "certificate": cp, "insecure": false}}})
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
			if _, err = c.Write([]byte("trusttunnel-ok")); err != nil {
				t.Fatal(err)
			}
			data := make([]byte, len("trusttunnel-ok"))
			if _, err = io.ReadFull(c, data); err != nil || string(data) != "trusttunnel-ok" {
				t.Fatalf("TCP round trip: %v", err)
			}
			testMieruUdp(t, bp, user, password)
		})
	}
}
