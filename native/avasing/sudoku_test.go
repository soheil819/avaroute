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

	sd "github.com/metacubex/mihomo/transport/sudoku"
	"golang.org/x/net/proxy"
)

func TestSudokuRoundTrip(t *testing.T) {
	for _, mode := range []string{"off", "legacy"} {
		t.Run(mode, func(t *testing.T) {
			l, e := net.Listen("tcp4", "127.0.0.1:0")
			if e != nil {
				t.Fatal(e)
			}
			defer l.Close()
			port := l.Addr().(*net.TCPAddr).Port
			key := "synthetic-key-for-sudoku"
			table := "prefer_entropy"
			cfg := sd.DefaultConfig()
			cfg.Key = key
			cfg.ServerAddress = l.Addr().String()
			cfg.DisableHTTPMask = mode == "off"
			cfg.Tables, e = sd.NewServerTablesWithCustomPatterns(sd.ServerAEADSeed(key), table, "", nil)
			if e != nil {
				t.Fatal(e)
			}
			go func() {
				for {
					raw, e := l.Accept()
					if e != nil {
						return
					}
					go func() {
						defer raw.Close()
						c, m, e := sd.ServerHandshake(raw, cfg)
						if e != nil {
							return
						}
						defer c.Close()
						sess, e := sd.ReadServerSession(c, m)
						if e != nil {
							return
						}
						switch sess.Type {
						case sd.SessionTypeTCP:
							io.Copy(sess.Conn, sess.Conn)
						case sd.SessionTypeUoT:
							p := sd.NewUoTPacketConn(sess.Conn)
							defer p.Close()
							buf := make([]byte, 1500)
							n, a, e := p.ReadFrom(buf)
							if e == nil {
								p.WriteTo(buf[:n], a)
							}
						}
					}()
				}
			}()
			raw, _ := json.Marshal([]any{map[string]any{"type": "sudoku", "tag": "proxy", "server": "127.0.0.1", "server_port": port, "key": key, "aead": "chacha20-poly1305", "ascii": table, "httpmask": mode}})
			bp := freePort(t, "tcp")
			user := "synthetic-user-1234"
			password := "synthetic-password-very-long"
			b, e := Start(string(raw), "", bp, user, password)
			if e != nil {
				t.Fatal(e)
			}
			defer b.Close()
			u := &url.URL{Scheme: "socks5", Host: net.JoinHostPort("127.0.0.1", strconv.Itoa(bp)), User: url.UserPassword(user, password)}
			d, e := proxy.FromURL(u, &net.Dialer{Timeout: 5 * time.Second})
			if e != nil {
				t.Fatal(e)
			}
			c, e := d.Dial("tcp", "192.0.2.1:80")
			if e != nil {
				t.Fatal(e)
			}
			defer c.Close()
			c.SetDeadline(time.Now().Add(5 * time.Second))
			if _, e = c.Write([]byte("sudoku-ok")); e != nil {
				t.Fatal(e)
			}
			data := make([]byte, len("sudoku-ok"))
			if _, e = io.ReadFull(c, data); e != nil || string(data) != "sudoku-ok" {
				t.Fatalf("TCP round trip: %v", e)
			}
			testMieruUdp(t, bp, user, password)
		})
	}
}
