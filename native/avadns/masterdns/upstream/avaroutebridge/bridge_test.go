package avaroutebridge

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"strconv"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"masterdnsvpn-go/internal/config"
	"masterdnsvpn-go/internal/logger"
	"masterdnsvpn-go/internal/security"
	"masterdnsvpn-go/internal/udpserver"
)

const fixtureDomain = "vpn.test"
const fixtureKey = "synthetic-AvaRoute-test-key"
const fixtureUser = "ava-test"
const fixturePass = "fixture-auth-token"

func reserveTCP(t *testing.T) int {
	t.Helper()
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	p := l.Addr().(*net.TCPAddr).Port
	_ = l.Close()
	return p
}
func reserveUDP(t *testing.T) int {
	t.Helper()
	l, e := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if e != nil {
		t.Fatal(e)
	}
	p := l.LocalAddr().(*net.UDPAddr).Port
	_ = l.Close()
	return p
}
func protector(t *testing.T, status byte) (string, *atomic.Int64) {
	t.Helper()
	path := fmt.Sprintf("/tmp/ava-mdns-%d-%d.sock", os.Getpid(), time.Now().UnixNano())
	l, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close(); _ = os.Remove(path) })
	count := new(atomic.Int64)
	go func() {
		for {
			c, e := l.AcceptUnix()
			if e != nil {
				return
			}
			go func() {
				defer c.Close()
				_ = c.SetDeadline(time.Now().Add(time.Second))
				p := make([]byte, 1)
				oob := make([]byte, syscall.CmsgSpace(4))
				n, m, _, _, e := c.ReadMsgUnix(p, oob)
				if e != nil || n != 1 {
					return
				}
				msgs, e := syscall.ParseSocketControlMessage(oob[:m])
				if e != nil {
					return
				}
				actual := 0
				for _, msg := range msgs {
					fds, e := syscall.ParseUnixRights(&msg)
					if e != nil {
						return
					}
					for _, fd := range fds {
						_ = syscall.Close(fd)
						actual++
					}
				}
				if actual == 1 {
					count.Add(1)
					_, _ = c.Write([]byte{status})
				}
			}()
		}
	}()
	return path, count
}
func serverFixture(t *testing.T, ctx context.Context, encryption int) (int, net.Listener, *atomic.Int64) {
	t.Helper()
	// All application-side destinations and server-side DNS use loopback fixtures.
	echo, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = echo.Close() })
	go func() {
		for {
			c, e := echo.Accept()
			if e != nil {
				return
			}
			go func() {
				defer c.Close()
				// Official server is configured to forward via this authorized
				// SOCKS fixture. It deliberately refuses private targets, so
				// the test uses TEST-NET-3 and never contacts it directly.
				b := make([]byte, 2)
				if _, e := io.ReadFull(c, b); e != nil || b[0] != 5 {
					return
				}
				methods := make([]byte, int(b[1]))
				if _, e := io.ReadFull(c, methods); e != nil {
					return
				}
				if _, e := c.Write([]byte{5, 0}); e != nil {
					return
				}
				req := make([]byte, 10)
				if _, e := io.ReadFull(c, req); e != nil || req[0] != 5 || req[1] != 1 || req[3] != 1 ||
					!net.IP(req[4:8]).Equal(net.IPv4(203, 0, 113, 1)) ||
					binary.BigEndian.Uint16(req[8:]) != 18080 {
					return
				}
				if _, e := c.Write([]byte{5, 0, 0, 1, 127, 0, 0, 1, 0, 0}); e != nil {
					return
				}
				_, _ = io.Copy(c, c)
			}()
		}
	}()
	dns, e := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = dns.Close() })
	dnsQueries := new(atomic.Int64)
	go func() {
		buf := make([]byte, 4096)
		for {
			n, a, e := dns.ReadFromUDP(buf)
			if e != nil {
				return
			}
			if n < 12 {
				continue
			}
			dnsQueries.Add(1)
			// Return NXDOMAIN for a syntactically valid synthetic query. Full transaction
			// ID/question preserved; never query a network resolver.
			resp := append([]byte(nil), buf[:n]...)
			resp[2] = 0x81
			resp[3] = 0x83
			resp[6], resp[7], resp[8], resp[9], resp[10], resp[11] = 0, 0, 0, 0, 0, 0
			_, _ = dns.WriteToUDP(resp, a)
		}
	}()
	cfg := config.DefaultServerConfig()
	cfg.UDPHost = "127.0.0.1"
	cfg.UDPPort = reserveUDP(t)
	cfg.UDPReaders = 1
	cfg.Domain = []string{fixtureDomain}
	cfg.DataEncryptionMethod = encryption
	cfg.ProtocolType = "SOCKS5"
	cfg.UseExternalSOCKS5 = true
	cfg.ForwardIP = "127.0.0.1"
	cfg.ForwardPort = echo.Addr().(*net.TCPAddr).Port
	cfg.DNSUpstreamServers = []string{dns.LocalAddr().String()}
	cfg.DNSRequestWorkers = 2
	cfg.DeferredSessionWorkers = 2
	code, e := security.NewCodec(encryption, fixtureKey)
	if e != nil {
		t.Fatal(e)
	}
	s := udpserver.New(cfg, &logger.Logger{}, code)
	done := make(chan error, 1)
	go func() { done <- s.Run(ctx) }()
	// Wait until server runner has opened the port. No actual data until client.
	time.Sleep(250 * time.Millisecond)
	select {
	case err := <-done:
		t.Fatalf("server exited: %v", err)
	default:
	}
	return cfg.UDPPort, echo, dnsQueries
}

// A TCP/UDP front door on one port, as with CottenRouter. TCP queries are
// RFC1035 framed and forwarded to the real upstream UDP server in the fixture.
func tcpRouterFixture(t *testing.T, port int) *atomic.Int64 {
	t.Helper()
	addr := "127.0.0.1:" + strconv.Itoa(port)
	listener, err := net.Listen("tcp4", addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	count := new(atomic.Int64)
	go func() {
		for {
			c, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer c.Close()
				_ = c.SetDeadline(time.Now().Add(5 * time.Second))
				var header [2]byte
				if _, err := io.ReadFull(c, header[:]); err != nil {
					return
				}
				n := int(binary.BigEndian.Uint16(header[:]))
				if n < 12 {
					return
				}
				packet := make([]byte, n)
				if _, err := io.ReadFull(c, packet); err != nil {
					return
				}
				count.Add(1)
				up, err := net.Dial("udp4", addr)
				if err != nil {
					return
				}
				defer up.Close()
				_ = up.SetDeadline(time.Now().Add(4 * time.Second))
				if _, err := up.Write(packet); err != nil {
					return
				}
				buf := make([]byte, 65537)
				n, err = up.Read(buf[2:])
				if err != nil || n < 12 {
					return
				}
				binary.BigEndian.PutUint16(buf, uint16(n))
				_, _ = c.Write(buf[:n+2])
			}()
		}
	}()
	return count
}
func profileJSONTransport(port int, typ string, mode int, transport string) []byte {
	p := profile{Type: typ, Domain: fixtureDomain, Key: fixtureKey, Encryption: &mode, Resolvers: []string{"127.0.0.1:" + strconv.Itoa(port)}}
	p.Options = map[string]json.RawMessage{"RESOLVER_TRANSPORT": json.RawMessage(strconv.Quote(transport))}
	b, _ := json.Marshal(p)
	return b
}
func profileJSON(port int, typ string, mode int) []byte {
	b, _ := json.Marshal(profile{Type: typ, Domain: fixtureDomain, Key: fixtureKey, Encryption: &mode, Resolvers: []string{"127.0.0.1:" + strconv.Itoa(port)}})
	return b
}
func read(t *testing.T, c net.Conn, n int) []byte {
	t.Helper()
	b := make([]byte, n)
	if _, e := io.ReadFull(c, b); e != nil {
		t.Fatal(e)
	}
	return b
}
func write(t *testing.T, c net.Conn, b []byte) {
	t.Helper()
	if _, e := c.Write(b); e != nil {
		t.Fatal(e)
	}
}
func authenticate(t *testing.T, p int, pass string) net.Conn {
	t.Helper()
	c, e := net.DialTimeout("tcp4", "127.0.0.1:"+strconv.Itoa(p), 2*time.Second)
	if e != nil {
		t.Fatal(e)
	}
	_ = c.SetDeadline(time.Now().Add(25 * time.Second))
	write(t, c, []byte{5, 1, 2})
	if b := read(t, c, 2); b[0] != 5 || b[1] != 2 {
		c.Close()
		t.Fatal("SOCKS authentication not selected")
	}
	b := append([]byte{1, byte(len(fixtureUser))}, []byte(fixtureUser)...)
	b = append(b, byte(len(pass)))
	b = append(b, []byte(pass)...)
	write(t, c, b)
	if b := read(t, c, 2); b[0] != 1 || b[1] != 0 {
		c.Close()
		return nil
	}
	return c
}
func connectRequest(t *testing.T, c net.Conn, cmd byte, port int) []byte {
	t.Helper()
	req := []byte{5, cmd, 0, 1, 203, 0, 113, 1, byte(port >> 8), byte(port)}
	if cmd == 3 {
		req = []byte{5, cmd, 0, 1, 0, 0, 0, 0, 0, 0}
	}
	write(t, c, req)
	b := read(t, c, 4)
	if b[0] != 5 || b[1] != 0 || b[2] != 0 {
		t.Fatal("SOCKS request failed")
	}
	var addr []byte
	switch b[3] {
	case 1:
		addr = read(t, c, 4)
	case 4:
		addr = read(t, c, 16)
	case 3:
		n := read(t, c, 1)
		addr = read(t, c, int(n[0]))
	default:
		t.Fatal("unknown reply address")
	}
	return append(addr, read(t, c, 2)...)
}
func TestRealMasterDNSAndStormDNS(t *testing.T) {
	for _, fixture := range []struct {
		typ       string
		mode      int
		transport string
	}{{"masterdns", 1, "udp"}, {"masterdns", 5, "udp"}, {"stormdns", 5, "udp"}, {"masterdns", 1, "tcp"}} {
		t.Run(fmt.Sprintf("%s-method-%d-%s", fixture.typ, fixture.mode, fixture.transport), func(t *testing.T) {
			typ, mode := fixture.typ, fixture.mode
			ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
			defer cancel()
			port, _, dnsCount := serverFixture(t, ctx, mode)
			var tcpCount *atomic.Int64
			if fixture.transport == "tcp" {
				tcpCount = tcpRouterFixture(t, port)
			}
			protect, count := protector(t, 1)
			proxy := reserveTCP(t)
			s, e := Start(ctx, profileJSONTransport(port, typ, mode, fixture.transport), protect, proxy, fixtureUser, fixturePass)
			if e != nil {
				t.Fatal(e)
			}
			defer s.Close()
			// Unauthenticated methods and incorrect passwords cannot reach tunnel.
			bad, e := net.DialTimeout("tcp4", "127.0.0.1:"+strconv.Itoa(proxy), time.Second)
			if e != nil {
				t.Fatal(e)
			}
			_ = bad.SetDeadline(time.Now().Add(2 * time.Second))
			write(t, bad, []byte{5, 1, 0})
			if b := read(t, bad, 2); b[1] != 255 {
				t.Fatal("unauthenticated SOCKS accepted")
			}
			bad.Close()
			if bad := authenticate(t, proxy, "wrong-pass"); bad != nil {
				bad.Close()
				t.Fatal("bad SOCKS password accepted")
			}
			c := authenticate(t, proxy, fixturePass)
			if c == nil {
				t.Fatal("SOCKS auth failed")
			}
			defer c.Close()
			connectRequest(t, c, 1, 18080)
			// Bidirectional multi-fragment data through real encrypted DNS upstream.
			data := make([]byte, 32768)
			for i := range data {
				data[i] = byte(i % 251)
			}
			write(t, c, data)
			got := read(t, c, len(data))
			for i := range got {
				if got[i] != data[i] {
					t.Fatal("TCP payload changed")
				}
			}
			_ = c.Close()
			if count.Load() < 3 {
				t.Fatalf("expected protected discovery and runtime sockets, got %d", count.Load())
			}
			t.Logf("Real %s explicit method %d TCP payload %d bytes each way; protected FD transfers %d", typ, mode, len(data), count.Load())
			// UDP DNS on the officially supported port only; no direct DNS fallback.
			uc := authenticate(t, proxy, fixturePass)
			if uc == nil {
				t.Fatal("SOCKS auth failed")
			}
			defer uc.Close()
			addr := connectRequest(t, uc, 3, 0)
			if len(addr) != 6 || !net.IP(addr[:4]).IsLoopback() {
				t.Fatal("UDP relay not loopback")
			}
			relay := &net.UDPAddr{IP: net.IP(addr[:4]), Port: int(binary.BigEndian.Uint16(addr[4:]))}
			datagram, e := net.DialUDP("udp4", nil, relay)
			if e != nil {
				t.Fatal(e)
			}
			defer datagram.Close()
			_ = datagram.SetDeadline(time.Now().Add(15 * time.Second))
			dns := []byte{0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 7, 'e', 'x', 'a', 'm', 'p', 'l', 'e', 4, 't', 'e', 's', 't', 0, 0, 1, 0, 1}
			hdr := []byte{0, 0, 0, 1, 1, 1, 1, 1, 0, 53}
			if _, e = datagram.Write(append(hdr, dns...)); e != nil {
				t.Fatal(e)
			}
			b := make([]byte, 2048)
			n, e := datagram.Read(b)
			if e != nil {
				t.Fatal(e)
			}
			if n < len(hdr)+12 || b[10] != 0x12 || b[11] != 0x34 || b[12]&0x80 == 0 || b[13]&15 != 3 || dnsCount.Load() == 0 {
				t.Fatal("DNS did not cross real upstream")
			}
			t.Log("Verified tunneled UDP DNS matching transaction and loopback server query")
			if tcpCount != nil {
				if tcpCount.Load() == 0 {
					t.Fatal("no TCP DNS frames reached the front door")
				}
				t.Logf("Actual TCP DNS frames: %d", tcpCount.Load())
			}
			uc.Close()
			datagram.Close()
			if e := s.Close(); e != nil {
				t.Fatal(e)
			}
			if c, e := net.DialTimeout("tcp4", "127.0.0.1:"+strconv.Itoa(proxy), 200*time.Millisecond); e == nil {
				c.Close()
				t.Fatal("listener remained after stop")
			}
		})
	}
}

func TestRejectInvalidAndUnprotected(t *testing.T) {
	protect, count := protector(t, 0)
	for _, mode := range []int{0, 2, 6} {
		if _, e := parse(profileJSON(53, "masterdns", mode), protect, 12345, fixtureUser, fixturePass); e == nil {
			t.Fatal("unsafe or unsupported crypto accepted")
		}
	}
	data := profileJSON(53, "masterdns", 5)
	if _, e := parse(data, "", 12345, fixtureUser, fixturePass); e == nil {
		t.Fatal("unprotected accepted")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if s, e := Start(ctx, data, protect, reserveTCP(t), fixtureUser, fixturePass); e == nil {
		s.Close()
		t.Fatal("protect negative verdict accepted")
	}
	if count.Load() == 0 {
		t.Fatal("protect hook not invoked")
	}
}

func TestExactEncryptionAndMultiplexMicroBurst(t *testing.T) {
	protect, _ := protector(t, 1)
	for _, mode := range []int{1, 3, 4, 5} {
		cfg, err := parse(profileJSON(53, "masterdns", mode), protect, 12345, fixtureUser, fixturePass)
		if err != nil || cfg.DataEncryptionMethod != mode || cfg.MicroBurstTestEnabled {
			t.Fatalf("explicit mode %d or disabled burst default not preserved", mode)
		}
	}
	for _, value := range []string{"true", "false", "null", "1", `"true"`} {
		p := profile{Type: "masterdns", Domain: fixtureDomain, Key: fixtureKey, Resolvers: []string{"127.0.0.1:53"}, Options: map[string]json.RawMessage{"MICRO_BURST_TEST_ENABLED": json.RawMessage(value)}}
		mode := 1
		p.Encryption = &mode
		data, _ := json.Marshal(p)
		cfg, err := parse(data, protect, 12345, fixtureUser, fixturePass)
		if value == "true" || value == "false" {
			if err != nil || cfg.MicroBurstTestEnabled != (value == "true") {
				t.Fatalf("boolean %s not honored", value)
			}
		} else if err == nil {
			t.Fatalf("invalid micro-burst option accepted: %s", value)
		}
	}
	p := profile{Type: "masterdns", Domain: fixtureDomain, Key: fixtureKey, Resolvers: []string{"127.0.0.1:53"}}
	data, _ := json.Marshal(p)
	if _, err := parse(data, protect, 12345, fixtureUser, fixturePass); err == nil {
		t.Fatal("missing explicit mode accepted")
	}
}

func TestTCPDNSOptionsAndDeniedProtection(t *testing.T) {
	protect, calls := protector(t, 0)
	cfg, err := parse(profileJSONTransport(53, "masterdns", 1, "tcp"), protect, 12345, fixtureUser, fixturePass)
	if err != nil || cfg.EmbeddedResolverTransport != "tcp" || cfg.MicroBurstTestEnabled || cfg.RecheckBurstTestEnabled {
		t.Fatal("TCP resolver must disable burst qualification")
	}
	for _, transport := range []string{"auto", "TCP", ""} {
		if _, err := parse(profileJSONTransport(53, "masterdns", 1, transport), protect, 12345, fixtureUser, fixturePass); err == nil {
			t.Fatal("invalid transport accepted")
		}
	}
	data := profileJSONTransport(53, "masterdns", 1, "tcp")
	var p profile
	if err := json.Unmarshal(data, &p); err != nil {
		t.Fatal(err)
	}
	p.Options["MICRO_BURST_TEST_ENABLED"] = json.RawMessage("true")
	data, _ = json.Marshal(p)
	if _, err := parse(data, protect, 12345, fixtureUser, fixturePass); err == nil {
		t.Fatal("UDP-only burst allowed for TCP")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	port, _, _ := serverFixture(t, ctx, 1)
	count := tcpRouterFixture(t, port)
	if s, err := Start(ctx, profileJSONTransport(port, "masterdns", 1, "tcp"), protect, reserveTCP(t), fixtureUser, fixturePass); err == nil {
		s.Close()
		t.Fatal("unprotected TCP accepted")
	}
	if calls.Load() == 0 || count.Load() != 0 {
		t.Fatal("TCP did not fail before network exchange")
	}
}
