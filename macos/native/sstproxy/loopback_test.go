package main

import (
	"bytes"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"os/exec"
	"strconv"
	"testing"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
	"github.com/xen0bit/veepin/sstp"
	"golang.org/x/net/dns/dnsmessage"
)

func spare(t *testing.T) int {
	t.Helper()
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}
func loop(port int) string { return net.JoinHostPort("127.0.0.1", strconv.Itoa(port)) }
func ready(addr string) bool {
	c, e := net.DialTimeout("tcp4", addr, 100*time.Millisecond)
	if e != nil {
		return false
	}
	c.Close()
	return true
}
func waitReady(t *testing.T, addr string, ended <-chan error) {
	t.Helper()
	until := time.Now().Add(8 * time.Second)
	for time.Now().Before(until) {
		select {
		case e := <-ended:
			t.Fatalf("process ended: %v", e)
		default:
		}
		if ready(addr) {
			return
		}
		time.Sleep(30 * time.Millisecond)
	}
	t.Fatalf("socket not ready: %s", addr)
}
func startPeer(t *testing.T, dns bool) (int, string) {
	t.Helper()
	fixture := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	cert := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: fixture.Certificate().Raw})
	key, e := x509.MarshalPKCS8PrivateKey(fixture.TLS.Certificates[0].PrivateKey)
	fixture.Close()
	if e != nil {
		t.Fatal(e)
	}
	keypem := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: key})
	host := netip.MustParseAddr("10.91.82.1")
	tun, stack, e := netstack.CreateNetTUN([]netip.Addr{host}, nil, 1400)
	if e != nil {
		t.Fatal(e)
	}
	dev := &packetDevice{tun: tun}
	t.Cleanup(func() { dev.Close() })
	target, e := stack.ListenTCPAddrPort(netip.AddrPortFrom(host, 8081))
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { target.Close() })
	web := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "sstp-loopback-ok") })}
	t.Cleanup(func() { web.Close() })
	go web.Serve(target)
	var resolvers []net.IP
	if dns {
		udp, e := stack.ListenUDPAddrPort(netip.AddrPortFrom(host, 53))
		if e != nil {
			t.Fatal(e)
		}
		t.Cleanup(func() { udp.Close() })
		go func() {
			p := make([]byte, 1500)
			for {
				n, peer, e := udp.ReadFrom(p)
				if e != nil {
					return
				}
				var q dnsmessage.Message
				if q.Unpack(p[:n]) != nil || len(q.Questions) != 1 {
					continue
				}
				response := dnsmessage.Message{Header: dnsmessage.Header{ID: q.ID, Response: true, RecursionAvailable: true}, Questions: q.Questions}
				question := q.Questions[0]
				if question.Type == dnsmessage.TypeA && question.Name.String() == "sstp-fixture.invalid." {
					response.Answers = []dnsmessage.Resource{{Header: dnsmessage.ResourceHeader{Name: question.Name, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET, TTL: 10}, Body: &dnsmessage.AResource{A: host.As4()}}}
				}
				out, e := response.Pack()
				if e == nil {
					_, _ = udp.WriteTo(out, peer)
				}
			}
		}()
		resolvers = []net.IP{net.IP(host.AsSlice())}
	}
	port := spare(t)
	peer, e := sstp.NewServer(sstp.ServerConfig{Cert: cert, Key: keypem, ListenIP: "127.0.0.1", ListenPort: port, Pool: "10.91.82.0/24", DNS: resolvers, Users: map[string]string{"fixture": "fixture-only"}, Device: dev})
	if e != nil {
		t.Fatal(e)
	}
	ended := make(chan error, 1)
	go func() { ended <- peer.ListenAndServe() }()
	waitReady(t, loop(port), ended)
	t.Cleanup(func() { peer.Close() })
	return port, string(cert)
}

func TestProxy(t *testing.T) {
	helper := os.Getenv("AVA_SSTP_HELPER")
	if helper == "" {
		t.Skip("requires built helper")
	}
	for _, mode := range []string{"pass", "bad-password", "bad-ca", "bad-san", "missing-dns"} {
		t.Run(mode, func(t *testing.T) {
			target, ca := startPeer(t, mode != "missing-dns")
			port := spare(t)
			c := config{Server: "127.0.0.1", Port: target, Listen: port, RootCA: ca, Username: "fixture", Password: "fixture-only"}
			switch mode {
			case "bad-password":
				c.Password = "denied"
			case "bad-ca":
				c.RootCA = ""
			case "bad-san":
				c.Server = "localhost"
			}
			cmd := exec.Command(helper)
			var diagnostics bytes.Buffer
			cmd.Stderr = &diagnostics
			stdin, e := cmd.StdinPipe()
			if e != nil {
				t.Fatal(e)
			}
			if e = cmd.Start(); e != nil {
				t.Fatal(e)
			}
			defer cmd.Process.Kill()
			if e = json.NewEncoder(stdin).Encode(c); e != nil {
				t.Fatal(e)
			}
			ended := make(chan error, 1)
			go func() { ended <- cmd.Wait() }()
			if mode != "pass" {
				select {
				case e := <-ended:
					if e == nil {
						t.Fatal("invalid tunnel accepted")
					}
				case <-time.After(24 * time.Second):
					t.Fatal("rejection timed out")
				}
				if ready(loop(port)) {
					t.Fatal("invalid tunnel exposed a proxy")
				}
				return
			}
			waitReady(t, loop(port), ended)
			engine, renderer := os.Getenv("AVA_SSTP_XRAY"), os.Getenv("AVA_SSTP_RENDER")
			if engine == "" || renderer == "" {
				t.Fatal("Xray and Swift renderer required")
			}
			socks, web := spare(t), spare(t)
			rendered, e := exec.Command(renderer, fmt.Sprintf("https://127.0.0.1:%d", target), strconv.Itoa(socks), strconv.Itoa(web), strconv.Itoa(port)).Output()
			if e != nil {
				t.Fatal(e)
			}
			chain := exec.Command(engine, "run", "-config", "stdin:")
			chain.Stdin = bytes.NewReader(rendered)
			if e = chain.Start(); e != nil {
				t.Fatal(e)
			}
			defer func() { chain.Process.Kill(); chain.Wait() }()
			waitReady(t, loop(web), nil)
			for _, proxy := range []string{"socks5h://" + loop(socks), "http://" + loop(web)} {
				for _, dest := range []string{"sstp-fixture.invalid", "10.91.82.1"} {
					body, e := exec.Command("/usr/bin/curl", "-fsS", "--max-time", "8", "--noproxy", "", "--proxy", proxy, "http://"+dest+":8081/").CombinedOutput()
					if e != nil || string(body) != "sstp-loopback-ok" {
						t.Fatalf("tunnel transfer: %v %q", e, body)
					}
				}
			}
			stdin.Close()
			select {
			case e := <-ended:
				if e != nil {
					t.Fatalf("shutdown: %v %s", e, diagnostics.String())
				}
			case <-time.After(4 * time.Second):
				t.Fatal("helper stayed open after parent pipe closed")
			}
			if ready(loop(port)) {
				t.Fatal("leaf proxy stayed open")
			}
		})
	}
}
