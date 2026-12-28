// SPDX-License-Identifier: GPL-3.0-or-later
package dnstun

import (
	"context"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"github.com/net2share/vaydns/noise"
	"golang.org/x/net/proxy"
	"golang.org/x/sys/unix"
	"io"
	"net"
	"os"
	"os/exec"
	"strconv"
	"sync/atomic"
	"testing"
	"time"
)

const user = "synthetic-local-user"
const pass = "synthetic-long-local-password"

func tcp(t *testing.T) net.Listener {
	t.Helper()
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { l.Close() })
	return l
}
func packetPort(t *testing.T) string {
	t.Helper()
	c, e := net.ListenPacket("udp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer c.Close()
	return c.LocalAddr().String()
}
func localPort(t *testing.T) int {
	l := tcp(t)
	p := l.Addr().(*net.TCPAddr).Port
	_ = l.Close()
	return p
}
func protector(t *testing.T, path string, allow bool) *atomic.Int64 {
	t.Helper()
	l, e := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { l.Close(); os.Remove(path) })
	n := new(atomic.Int64)
	go func() {
		for {
			c, e := l.AcceptUnix()
			if e != nil {
				return
			}
			func() {
				defer c.Close()
				_ = c.SetDeadline(time.Now().Add(time.Second))
				raw := make([]byte, 1)
				ob := make([]byte, unix.CmsgSpace(4))
				_, on, _, _, e := c.ReadMsgUnix(raw, ob)
				if e != nil {
					return
				}
				msgs, e := unix.ParseSocketControlMessage(ob[:on])
				if e != nil {
					return
				}
				for _, m := range msgs {
					fds, e := unix.ParseUnixRights(&m)
					if e == nil {
						for _, fd := range fds {
							_ = unix.Close(fd)
							n.Add(1)
						}
					}
				}
				if allow {
					_, _ = c.Write([]byte{1})
				}
			}()
		}
	}()
	return n
}
func fixtureBackend(t *testing.T, origins ...string) net.Listener {
	l := tcp(t)
	go func() {
		for {
			c, e := l.Accept()
			if e != nil {
				return
			}
			go func() {
				defer c.Close()
				_ = c.SetDeadline(time.Now().Add(20 * time.Second))
				if inboundAuth(c, "backend-user", "backend-password") != nil {
					return
				}
				target, e := readConnect(c)
				if e != nil {
					return
				}
				origin := ""
				for _, candidate := range origins {
					host, port, _ := net.SplitHostPort(candidate)
					p, _ := strconv.Atoi(port)
					ip := net.ParseIP(host).To4()
					expected := append([]byte{1}, ip...)
					expected = append(expected, byte(p>>8), byte(p))
					if string(target) == string(expected) {
						origin = candidate
						break
					}
				}
				if origin == "" {
					reply(c, 5)
					return
				}
				up, e := net.DialTimeout("tcp", origin, time.Second)
				if e != nil {
					reply(c, 5)
					return
				}
				defer up.Close()
				reply(c, 0)
				relay(context.Background(), c, up)
			}()
		}
	}()
	return l
}
func TestUpstreamModes(t *testing.T) {
	bin := os.Getenv("AVA_VAYDNS_SERVER")
	if bin == "" {
		t.Skip("set AVA_VAYDNS_SERVER to pinned upstream binary")
	}
	for _, kind := range []string{"dnstt", "vaydns"} {
		t.Run(kind, func(t *testing.T) {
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
			// Real DNS-over-TCP frame fixture: return an A record in response
			// to a wire-format DNS query rather than reflecting arbitrary data.
			dnsOrigin := tcp(t)
			query := []byte{0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 7, 'e', 'x', 'a', 'm', 'p', 'l', 'e', 3, 'c', 'o', 'm', 0, 0, 1, 0, 1}
			go func() {
				for {
					conn, e := dnsOrigin.Accept()
					if e != nil {
						return
					}
					go func() {
						defer conn.Close()
						_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
						h, e := readN(conn, 2)
						if e != nil {
							return
						}
						q, e := readN(conn, int(binary.BigEndian.Uint16(h)))
						if e != nil || string(q) != string(query) {
							return
						}
						q[2], q[3], q[7] = 0x81, 0x80, 1
						q = append(q, 0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 192, 0, 2, 42)
						size := []byte{byte(len(q) >> 8), byte(len(q))}
						_ = writeAll(conn, append(size, q...))
					}()
				}
			}()
			backend := fixtureBackend(t, origin.Addr().String(), dnsOrigin.Addr().String())
			resolver := packetPort(t)
			key, e := noise.GeneratePrivkey()
			if e != nil {
				t.Fatal(e)
			}
			pub := noise.PubkeyFromPrivkey(key)
			args := []string{"-udp", resolver, "-privkey", hex.EncodeToString(key), "-domain", "t.example.test", "-upstream", backend.Addr().String()}
			if kind == "dnstt" {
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
			path := "/tmp/ava-dnstun-" + strconv.Itoa(localPort(t)) + ".sock"
			acks := protector(t, path, true)
			cfg, _ := json.Marshal(config{Type: kind, Domain: "t.example.test", Pubkey: hex.EncodeToString(pub), Resolvers: []string{resolver}, Backend: backendConfig{Type: "socks", User: "backend-user", Password: "backend-password"}})
			port := localPort(t)
			b, e := Start(context.Background(), cfg, path, port, user, pass)
			if e != nil {
				t.Fatal(e)
			}
			defer b.Close()
			dialer, e := proxy.SOCKS5("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), &proxy.Auth{User: user, Password: pass}, &net.Dialer{Timeout: 20 * time.Second})
			if e != nil {
				t.Fatal(e)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
			defer cancel()
			c, e := dialer.(proxy.ContextDialer).DialContext(ctx, "tcp", origin.Addr().String())
			if e != nil {
				t.Fatalf("actual %s SOCKS through upstream: %v", kind, e)
			}
			defer c.Close()
			_ = c.SetDeadline(time.Now().Add(15 * time.Second))
			payload := []byte("verified-dns-tunnel-TCP-payload")
			if e = writeAll(c, payload); e != nil {
				t.Fatal(e)
			}
			got, e := readN(c, len(payload))
			if e != nil || string(got) != string(payload) {
				t.Fatalf("no valid roundtrip: %v", e)
			}
			dnsConn, e := dialer.(proxy.ContextDialer).DialContext(ctx, "tcp", dnsOrigin.Addr().String())
			if e != nil {
				t.Fatalf("DNS TCP CONNECT: %v", e)
			}
			defer dnsConn.Close()
			_ = dnsConn.SetDeadline(time.Now().Add(10 * time.Second))
			if e = writeAll(dnsConn, append([]byte{byte(len(query) >> 8), byte(len(query))}, query...)); e != nil {
				t.Fatal(e)
			}
			dh, e := readN(dnsConn, 2)
			if e != nil {
				t.Fatal(e)
			}
			answer, e := readN(dnsConn, int(binary.BigEndian.Uint16(dh)))
			if e != nil || len(answer) < 16 || answer[0] != query[0] || answer[1] != query[1] || answer[2]&0x80 == 0 || answer[7] != 1 || string(answer[len(answer)-4:]) != string([]byte{192, 0, 2, 42}) {
				t.Fatal("invalid tunneled DNS response")
			}
			if acks.Load() < 1 {
				t.Fatal("no protected resolver FD")
			}
			t.Logf("actual pinned upstream %s DNS/KCP/Noise/smux/SOCKS TCP roundtrip and DNS-over-TCP A response; protect acknowledgements %d", kind, acks.Load())
			// An unrelated app without the one-time launch credentials cannot send.
			raw, e := net.Dial("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
			if e != nil {
				t.Fatal(e)
			}
			defer raw.Close()
			_ = raw.SetDeadline(time.Now().Add(2 * time.Second))
			_ = writeAll(raw, []byte{5, 1, 0})
			x, e := readN(raw, 2)
			if e != nil || x[1] != 255 {
				t.Fatal("unauthenticated SOCKS accepted")
			}
		})
	}
}
func TestProtectDenied(t *testing.T) {
	path := "/tmp/ava-deny-" + strconv.Itoa(localPort(t)) + ".sock"
	acks := protector(t, path, false)
	d := net.Dialer{Control: protectedControl(context.Background(), path)}
	c, e := d.Dial("udp", "127.0.0.1:53")
	if c != nil {
		c.Close()
	}
	if e == nil || acks.Load() != 1 {
		t.Fatal("denied FD did not fail closed")
	}
}
func TestValidation(t *testing.T) {
	key, _ := noise.GeneratePrivkey()
	pub := hex.EncodeToString(noise.PubkeyFromPrivkey(key))
	base := config{Type: "vaydns", Domain: "t.example.test", Pubkey: pub, Resolvers: []string{"1.1.1.1:53"}, Backend: backendConfig{Type: "socks"}}
	encode := func(c config) []byte { v, _ := json.Marshal(c); return v }
	if _, e := parseProfile(encode(base)); e != nil {
		t.Fatal(e)
	}
	for _, mod := range []func(*config){func(c *config) { c.Resolvers = nil }, func(c *config) { c.Resolvers = []string{"resolver.example.test:53"} }, func(c *config) { c.Type = "dnstt"; c.RecordType = "a" }, func(c *config) { c.Backend.Type = "ssh" }, func(c *config) { c.Backend.User = "unpaired" }, func(c *config) { c.Pubkey = "" }, func(c *config) { c.Resolvers = []string{"https://resolver.example.test/dns-query"} }, func(c *config) { c.Resolvers = []string{"https://1.1.1.1/other"} }, func(c *config) { c.Resolvers = []string{"https://1.1.1.1/%64ns-query"} }, func(c *config) { c.Resolvers = []string{"tls://1.1.1.1/"} }} {
		c := base
		mod(&c)
		if _, e := parseProfile(encode(c)); e == nil {
			t.Fatal("invalid config accepted")
		}
	}
}
