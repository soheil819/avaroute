package main

import (
	"bufio"
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/binary"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
	"golang.org/x/net/dns/dnsmessage"
)

func syntheticPeer(t *testing.T, w http.ResponseWriter, r *http.Request) {
	t.Helper()
	if r.Method != "CONNECT" {
		raw, _ := io.ReadAll(io.LimitReader(r.Body, 32768))
		w.Header().Set("Content-Type", "text/xml")
		if strings.Contains(string(raw), "local-fixture") {
			if !strings.Contains(string(raw), "local-fixture-pass") {
				http.Error(w, "invalid login", http.StatusUnauthorized)
				return
			}
			w.Header().Set("Set-Cookie", "webvpn=fixture-session; Secure; Path=/")
			io.WriteString(w, `<config-auth type="complete"><session-token>fixture-session</session-token><auth id="success"><authentication-complete/></auth></config-auth>`)
		} else {
			io.WriteString(w, `<config-auth type="auth-request"><auth id="main"><form method="post" action="/"><input type="text" name="username"/><input type="password" name="password"/></form></auth></config-auth>`)
		}
		return
	}
	if r.URL.RequestURI() != "/CSCOSSLC/tunnel" || !strings.Contains(r.Header.Get("Cookie"), "webvpn=fixture-session") {
		http.Error(w, "not authenticated", http.StatusUnauthorized)
		return
	}
	client, buf, e := http.NewResponseController(w).Hijack()
	if e != nil {
		return
	}
	defer client.Close()
	_, e = io.WriteString(buf, "HTTP/1.1 200 CONNECTED\r\nX-CSTP-Version: 1\r\nX-CSTP-Address: 10.77.66.2\r\nX-CSTP-Netmask: 255.255.255.0\r\nX-CSTP-MTU: 1280\r\nX-CSTP-DNS: 10.77.66.1\r\nX-CSTP-Split-Include: 10.77.66.0/255.255.255.0\r\n\r\n")
	if e != nil || buf.Flush() != nil {
		return
	}
	tun, stack, e := netstack.CreateNetTUN([]netip.Addr{netip.MustParseAddr("10.77.66.1")}, nil, 1280)
	if e != nil {
		return
	}
	defer tun.Close()
	l, e := stack.ListenTCPAddrPort(netip.MustParseAddrPort("10.77.66.1:8081"))
	if e != nil {
		return
	}
	defer l.Close()
	httpSrv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "cstp-loopback-ok") }), ErrorLog: log.New(io.Discard, "", 0)}
	defer httpSrv.Close()
	go httpSrv.Serve(l)
	dns, e := stack.ListenUDPAddrPort(netip.MustParseAddrPort("10.77.66.1:53"))
	if e != nil {
		return
	}
	defer dns.Close()
	go func() {
		b := make([]byte, 1500)
		for {
			n, peer, err := dns.ReadFrom(b)
			if err != nil {
				return
			}
			var message dnsmessage.Message
			if message.Unpack(b[:n]) != nil || len(message.Questions) != 1 {
				continue
			}
			q := message.Questions[0]
			message.Response = true
			message.Authoritative = true
			if q.Name.String() == "cstp-fixture.invalid." && q.Type == dnsmessage.TypeA {
				message.Answers = []dnsmessage.Resource{{
					Header: dnsmessage.ResourceHeader{Name: q.Name, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET, TTL: 10},
					Body:   &dnsmessage.AResource{A: [4]byte{10, 77, 66, 1}},
				}}
			}
			if out, e := message.Pack(); e == nil {
				dns.WriteTo(out, peer)
			}
		}
	}()
	go func() {
		p := make([]byte, 65536)
		sizes := []int{0}
		hdr := []byte{'S', 'T', 'F', 1, 0, 0, 0, 0}
		for {
			n, e := tun.Read([][]byte{p}, sizes, 0)
			if e != nil {
				return
			}
			if n == 0 {
				continue
			}
			binary.BigEndian.PutUint16(hdr[4:6], uint16(sizes[0]))
			if _, e = client.Write(append(hdr[:8:8], p[:sizes[0]]...)); e != nil {
				return
			}
		}
	}()
	header := make([]byte, 8)
	for {
		if _, e = io.ReadFull(buf, header); e != nil {
			return
		}
		if !bytes.Equal(header[:4], []byte{'S', 'T', 'F', 1}) {
			return
		}
		payload := make([]byte, binary.BigEndian.Uint16(header[4:6]))
		if _, e = io.ReadFull(buf, payload); e != nil {
			return
		}
		if header[6] == 0 {
			if _, e = tun.Write([][]byte{payload}, 0); e != nil {
				return
			}
		}
	}
}

func TestProxy(t *testing.T) {
	helper := os.Getenv("AVA_OC_HELPER")
	if helper == "" {
		t.Skip("requires built OpenConnect helper")
	}
	target := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { syntheticPeer(t, w, r) }))
	target.Config.ErrorLog = log.New(io.Discard, "", 0)
	pub, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	certTemplate := &x509.Certificate{
		SerialNumber: big.NewInt(17),
		NotBefore:    time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		DNSNames:              []string{"localhost"},
		BasicConstraintsValid: true, IsCA: true,
		KeyUsage: x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign,
	}
	der, err := x509.CreateCertificate(rand.Reader, certTemplate, certTemplate, pub, key)
	if err != nil {
		t.Fatal(err)
	}
	target.TLS = &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}}
	target.StartTLS()
	defer target.Close()
	endpointURL := strings.Replace(target.URL, "127.0.0.1", "localhost", 1)
	ca := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: target.Certificate().Raw})
	for _, mode := range []string{"pass", "badpassword", "badca"} {
		l, e := net.Listen("tcp4", "127.0.0.1:0")
		if e != nil {
			t.Fatal(e)
		}
		port := l.Addr().(*net.TCPAddr).Port
		l.Close()
		proxyAddr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
		c := config{Server: endpointURL, RootCA: string(ca), Username: "local-fixture", Password: "local-fixture-pass", Listen: port}
		if mode == "badpassword" {
			c.Password = "local-fixture-denied"
		}
		if mode == "badca" {
			c.RootCA = ""
		}
		cmd := exec.Command(helper)
		var errors bytes.Buffer
		cmd.Stderr = &errors
		stdin, e := cmd.StdinPipe()
		if e != nil {
			t.Fatal(e)
		}
		if e = cmd.Start(); e != nil {
			t.Fatal(e)
		}
		if e = json.NewEncoder(stdin).Encode(c); e != nil {
			t.Fatal(e)
		}
		finished := make(chan error, 1)
		go func() { finished <- cmd.Wait() }()
		if mode == "pass" {
			waitUntil := time.Now().Add(10 * time.Second)
			for {
				select {
				case e = <-finished:
					t.Fatalf("helper exited: %v %s", e, errors.String())
				default:
				}
				connection, e := net.DialTimeout("tcp4", proxyAddr, 100*time.Millisecond)
				if e == nil {
					connection.Close()
					break
				}
				if time.Now().After(waitUntil) {
					t.Fatal("did not open proxy")
				}
				time.Sleep(40 * time.Millisecond)
			}
			for _, endpoint := range []string{"10.77.66.1", "cstp-fixture.invalid"} {
				p, e := url.Parse("http://" + proxyAddr)
				if e != nil {
					t.Fatal(e)
				}
				direct := &http.Transport{Proxy: http.ProxyURL(p)}
				cl := &http.Client{Transport: direct, Timeout: 7 * time.Second}
				// HTTP CONNECT in order to exercise the exact Xray upstream contract.
				c, e := net.Dial("tcp", proxyAddr)
				if e != nil {
					t.Fatal(e)
				}
				c.SetDeadline(time.Now().Add(7 * time.Second))
				req, _ := http.NewRequest("CONNECT", "http://"+endpoint+":8081", nil)
				req.URL.Scheme = ""
				req.URL.Host = endpoint + ":8081"
				req.Host = req.URL.Host
				if e = req.Write(c); e != nil {
					t.Fatal(e)
				}
				br := bufio.NewReader(c)
				response, e := http.ReadResponse(br, req)
				if e != nil || response.StatusCode != 200 {
					t.Fatalf("CONNECT: %v %v", response, e)
				}
				fmt.Fprintf(c, "GET / HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n\r\n", endpoint)
				got, e := http.ReadResponse(br, nil)
				if e != nil {
					t.Fatal(e)
				}
				out, _ := io.ReadAll(got.Body)
				got.Body.Close()
				c.Close()
				if string(out) != "cstp-loopback-ok" {
					t.Fatalf("bad tunnel payload %q", out)
				}
				cl.CloseIdleConnections()
			}
			if engine, renderer := os.Getenv("AVA_OC_XRAY"), os.Getenv("AVA_OC_RENDER"); engine != "" && renderer != "" {
				socksL, e := net.Listen("tcp4", "127.0.0.1:0")
				if e != nil {
					t.Fatal(e)
				}
				webL, e := net.Listen("tcp4", "127.0.0.1:0")
				if e != nil {
					socksL.Close()
					t.Fatal(e)
				}
				socksPort, webPort := socksL.Addr().(*net.TCPAddr).Port, webL.Addr().(*net.TCPAddr).Port
				socksL.Close()
				webL.Close()
				rendered, e := exec.Command(renderer, endpointURL, strconv.Itoa(socksPort), strconv.Itoa(webPort), strconv.Itoa(port)).Output()
				if e != nil {
					t.Fatal(e)
				}
				chain := exec.Command(engine, "run", "-config", "stdin:")
				chain.Stdin = bytes.NewReader(rendered)
				if e = chain.Start(); e != nil {
					t.Fatal(e)
				}
				defer func() { chain.Process.Kill(); chain.Wait() }()
				for tries := 0; tries < 70; tries++ {
					p, e := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(webPort), 100*time.Millisecond)
					if e == nil {
						p.Close()
						break
					}
					time.Sleep(40 * time.Millisecond)
				}
				for _, p := range []string{"socks5h://127.0.0.1:" + strconv.Itoa(socksPort), "http://127.0.0.1:" + strconv.Itoa(webPort)} {
					out, e := exec.Command("/usr/bin/curl", "-fsS", "--max-time", "8", "--noproxy", "", "--proxy", p, "http://cstp-fixture.invalid:8081/").CombinedOutput()
					if e != nil || string(out) != "cstp-loopback-ok" {
						t.Fatalf("Xray bridge failed: %v %q", e, out)
					}
				}
			}
			stdin.Close()
			select {
			case e = <-finished:
				if e != nil {
					t.Fatalf("helper exit: %v %s", e, errors.String())
				}
			case <-time.After(4 * time.Second):
				cmd.Process.Kill()
				t.Fatal("helper did not stop on pipe close")
			}
		} else {
			select {
			case e = <-finished:
				if e == nil {
					t.Fatalf("%s wrongly succeeded", mode)
				}
			case <-time.After(26 * time.Second):
				cmd.Process.Kill()
				t.Fatal("rejection took too long")
			}
			stdin.Close()
			if c, e := net.DialTimeout("tcp", proxyAddr, 300*time.Millisecond); e == nil {
				c.Close()
				t.Fatalf("%s exposed proxy", mode)
			}
		}
	}
}
