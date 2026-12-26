package main

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
	"golang.org/x/net/dns/dnsmessage"
)

func TestStrictConfigAndFrames(t *testing.T) {
	for _, h := range []string{"", "http://host.invalid", "a..invalid", "bad_host", "001.1.1.1", "1.2.3.256", "host.invalid:1", "::1"} {
		if safeHost(h) {
			t.Fatal("unsafe host")
		}
	}
	good := `{"server":"gateway.invalid","username":"fixture","password":"pass fixture","psk":"fixture","listen":10810}` + "\n"
	c, e := parseConfig(bufio.NewReaderSize(strings.NewReader(good), 32768))
	if e != nil || c.Password != "pass fixture" {
		t.Fatal("configuration rejected")
	}
	for _, bad := range []string{strings.Replace(good, "\"listen\":10810", "\"listen\":9", 1), strings.Replace(good, "\"listen\":10810", "\"listen\":10810,\"unexpected\":true", 1), strings.TrimSuffix(good, "\n"), strings.Replace(good, "\"psk\":\"fixture\"", "\"psk\":\"\"", 1)} {
		if _, e = parseConfig(bufio.NewReaderSize(strings.NewReader(bad), 32768)); e == nil {
			t.Fatal("invalid configuration accepted")
		}
	}
	var b bytes.Buffer
	if e = writeFrame(&b, framePacket, []byte{1, 2, 3}); e != nil {
		t.Fatal(e)
	}
	typ, p, e := readFrame(&b)
	if e != nil || typ != framePacket || !bytes.Equal(p, []byte{1, 2, 3}) {
		t.Fatal("wrong frame")
	}
	if _, _, e = readFrame(bytes.NewReader([]byte{0, 0, 0, 0, 2})); e == nil {
		t.Fatal("accepted zero length")
	}
	if _, _, e = readFrame(bytes.NewReader([]byte{0, 0, 16, 1, 2})); e == nil {
		t.Fatal("accepted oversize")
	}
	for _, bad := range []string{"10.77.0.1\n1380", "10.77.0.1\n1501\n10.77.0.2", "::1\n1380\n10.77.0.2", "10.77.0.1\n1380\n::1", "10.77.0.1\n1380\n127.0.0.1"} {
		if _, _, _, e := readyParams([]byte(bad)); e == nil {
			t.Fatal("accepted invalid readiness")
		}
	}
}

func TestRawPacketBridgeConnectAndDNS(t *testing.T) {
	// This fixture never contacts a remote address or creates a system TUN:
	// both IP addresses only exist in independent in-process userspace stacks.
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	fromPeer, toBridge := io.Pipe()
	fromBridge, toPeer := io.Pipe()
	defer fromPeer.Close()
	defer toBridge.Close()
	defer fromBridge.Close()
	defer toPeer.Close()
	stack, cleanup, e := packetBridge(ctx, stop, fromPeer, toPeer, []byte("10.77.0.1\n1380\n10.77.0.2"))
	if e != nil {
		t.Fatal(e)
	}
	defer cleanup()
	peerTun, peer, e := netstack.CreateNetTUN([]netip.Addr{netip.MustParseAddr("10.77.0.2")}, nil, 1380)
	if e != nil {
		t.Fatal(e)
	}
	defer peerTun.Close()
	go func() {
		for {
			typ, p, e := readFrame(fromBridge)
			if e != nil || typ != framePacket {
				return
			}
			if !ipv4Packet(p, 1380) {
				return
			}
			if _, e = peerTun.Write([][]byte{p}, 0); e != nil {
				return
			}
		}
	}()
	go func() {
		b := make([]byte, 1380)
		sizes := []int{0}
		for {
			n, e := peerTun.Read([][]byte{b}, sizes, 0)
			if n != 1 || e != nil {
				return
			}
			if e = writeFrame(toBridge, framePacket, b[:sizes[0]]); e != nil {
				return
			}
		}
	}()
	service, e := peer.ListenTCPAddrPort(netip.MustParseAddrPort("10.77.0.2:8765"))
	if e != nil {
		t.Fatal(e)
	}
	defer service.Close()
	go http.Serve(service, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "l2tp-fixture-data") }))
	dns, e := peer.ListenUDPAddrPort(netip.MustParseAddrPort("10.77.0.2:53"))
	if e != nil {
		t.Fatal(e)
	}
	defer dns.Close()
	seen := make(chan bool, 1)
	go func() {
		b := make([]byte, 1500)
		for {
			n, src, e := dns.ReadFrom(b)
			if e != nil {
				return
			}
			var req dnsmessage.Message
			if req.Unpack(b[:n]) != nil || len(req.Questions) != 1 {
				continue
			}
			req.Response = true
			q := req.Questions[0]
			if q.Type == dnsmessage.TypeA && q.Name.String() == "l2tp-fixture.invalid." {
				req.Answers = []dnsmessage.Resource{{Header: dnsmessage.ResourceHeader{Name: q.Name, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET, TTL: 10}, Body: &dnsmessage.AResource{A: [4]byte{10, 77, 0, 2}}}}
				select {
				case seen <- true:
				default:
				}
			}
			if data, e := req.Pack(); e == nil {
				dns.WriteTo(data, src)
			}
		}
	}()
	listener, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer listener.Close()
	go bridge(stack, listener, ctx)
	c, e := net.DialTimeout("tcp4", listener.Addr().String(), time.Second)
	if e != nil {
		t.Fatal(e)
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(20 * time.Second))
	if _, e = io.WriteString(c, "CONNECT l2tp-fixture.invalid:8765 HTTP/1.1\r\nHost: l2tp-fixture.invalid:8765\r\n\r\n"); e != nil {
		t.Fatal(e)
	}
	read := bufio.NewReader(c)
	line, e := read.ReadString('\n')
	if e != nil || !strings.Contains(line, "200") {
		t.Fatalf("CONNECT not ready: %s %v", line, e)
	}
	for {
		line, e = read.ReadString('\n')
		if e != nil {
			t.Fatal(e)
		}
		if line == "\r\n" {
			break
		}
	}
	if _, e = io.WriteString(c, "GET / HTTP/1.1\r\nHost: l2tp-fixture.invalid\r\nConnection: close\r\n\r\n"); e != nil {
		t.Fatal(e)
	}
	response, e := http.ReadResponse(read, &http.Request{Method: "GET"})
	if e != nil {
		t.Fatal(e)
	}
	data, e := io.ReadAll(response.Body)
	response.Body.Close()
	if e != nil || string(data) != "l2tp-fixture-data" {
		t.Fatal("fixture tunneled response missing")
	}
	select {
	case <-seen:
	default:
		t.Fatal("negotiated DNS not used")
	}
}

func TestChainedHelper(t *testing.T) {
	stage, jar := os.Getenv("AVA_L2TP_STAGE"), os.Getenv("AVA_L2TP_FIXTURE")
	if stage == "" || jar == "" {
		t.Skip("requires staged helper and fixture-only jar")
	}
	home := t.TempDir()
	runtime := filepath.Join(home, "l2tp-runtime")
	if e := os.Mkdir(runtime, 0700); e != nil {
		t.Fatal(e)
	}
	for _, arch := range []string{"arm64", "amd64"} {
		if e := os.Symlink(filepath.Join(stage, "l2tp-runtime", arch), filepath.Join(runtime, arch)); e != nil {
			t.Fatal(e)
		}
	}
	if e := os.Symlink(jar, filepath.Join(runtime, "l2tp-worker.jar")); e != nil {
		t.Fatal(e)
	}
	// Resolve fixture jar location for sidecar file, because Java follows symlinks.
	helper := filepath.Join(home, "ava-l2tpproxy")
	if data, e := os.ReadFile(filepath.Join(stage, "ava-l2tpproxy")); e != nil {
		t.Fatal(e)
	} else if e = os.WriteFile(helper, data, 0700); e != nil {
		t.Fatal(e)
	}
	udp, e := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if e != nil {
		t.Fatal(e)
	}
	defer udp.Close()
	port := udp.LocalAddr().(*net.UDPAddr).Port
	for _, dir := range []string{runtime, filepath.Dir(jar)} {
		if e = os.WriteFile(filepath.Join(dir, "fixture-port.txt"), []byte(strconv.Itoa(port)), 0600); e != nil {
			t.Fatal(e)
		}
	}
	peerTun, peer, e := netstack.CreateNetTUN([]netip.Addr{netip.MustParseAddr("10.10.10.1")}, nil, 1350)
	if e != nil {
		t.Fatal(e)
	}
	defer peerTun.Close()
	var remote netip.AddrPort
	var m sync.Mutex
	go func() {
		b := make([]byte, 1500)
		for {
			n, src, e := udp.ReadFromUDPAddrPort(b)
			if e != nil {
				return
			}
			if !src.Addr().IsLoopback() || !ipv4Packet(b[:n], 1350) {
				continue
			}
			m.Lock()
			if !remote.IsValid() {
				remote = src
			}
			allowed := remote == src
			m.Unlock()
			if allowed {
				if _, e = peerTun.Write([][]byte{b[:n]}, 0); e != nil {
					return
				}
			}
		}
	}()
	go func() {
		b := make([]byte, 1350)
		sizes := []int{0}
		for {
			n, e := peerTun.Read([][]byte{b}, sizes, 0)
			if n != 1 || e != nil {
				return
			}
			m.Lock()
			to := remote
			m.Unlock()
			if to.IsValid() {
				if _, e = udp.WriteToUDPAddrPort(b[:sizes[0]], to); e != nil {
					return
				}
			}
		}
	}()
	svc, e := peer.ListenTCPAddrPort(netip.MustParseAddrPort("10.10.10.1:8765"))
	if e != nil {
		t.Fatal(e)
	}
	defer svc.Close()
	go http.Serve(svc, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "full-l2tp-esp-fixture-ok") }))
	dns, e := peer.ListenUDPAddrPort(netip.MustParseAddrPort("10.10.10.1:53"))
	if e != nil {
		t.Fatal(e)
	}
	defer dns.Close()
	seen := make(chan bool, 1)
	go func() {
		b := make([]byte, 1500)
		for {
			n, src, e := dns.ReadFrom(b)
			if e != nil {
				return
			}
			var req dnsmessage.Message
			if req.Unpack(b[:n]) != nil || len(req.Questions) != 1 {
				continue
			}
			req.Response = true
			q := req.Questions[0]
			if q.Type == dnsmessage.TypeA && q.Name.String() == "full-l2tp.invalid." {
				req.Answers = []dnsmessage.Resource{{Header: dnsmessage.ResourceHeader{Name: q.Name, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET, TTL: 10}, Body: &dnsmessage.AResource{A: [4]byte{10, 10, 10, 1}}}}
				select {
				case seen <- true:
				default:
				}
			}
			if data, e := req.Pack(); e == nil {
				dns.WriteTo(data, src)
			}
		}
	}()
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	proxyPort := l.Addr().(*net.TCPAddr).Port
	l.Close()
	cmd := exec.Command(helper)
	var errors bytes.Buffer
	cmd.Stderr = &errors
	stdout, e := cmd.StdoutPipe()
	if e != nil {
		t.Fatal(e)
	}
	stdin, e := cmd.StdinPipe()
	if e != nil {
		t.Fatal(e)
	}
	if e = cmd.Start(); e != nil {
		t.Fatal(e)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	defer func() {
		stdin.Close()
		select {
		case <-done:
		case <-time.After(7 * time.Second):
			cmd.Process.Kill()
			<-done
		}
	}()
	fmt.Fprintf(stdin, `{"server":"gateway.invalid","username":"u","password":"p","psk":"fixture-psk","listen":%d}`+"\n", proxyPort)
	ready := make(chan string, 1)
	go func() { line, _ := bufio.NewReader(stdout).ReadString('\n'); ready <- line }()
	select {
	case marker := <-ready:
		if marker != "READY\n" {
			t.Fatal("missing private readiness marker")
		}
	case <-time.After(35 * time.Second):
		t.Fatal("readiness marker timed out")
	}
	var c net.Conn
	for deadline := time.Now().Add(35 * time.Second); time.Now().Before(deadline); {
		c, e = net.DialTimeout("tcp4", "127.0.0.1:"+strconv.Itoa(proxyPort), time.Second)
		if e == nil {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if c == nil || e != nil {
		t.Fatal("no helper readiness")
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(20 * time.Second))
	if _, e = io.WriteString(c, "CONNECT full-l2tp.invalid:8765 HTTP/1.1\r\nHost: full-l2tp.invalid:8765\r\n\r\n"); e != nil {
		t.Fatal(e)
	}
	r := bufio.NewReader(c)
	line, e := r.ReadString('\n')
	if e != nil || !strings.Contains(line, "200") {
		t.Fatalf("fixture CONNECT: %s %v", line, e)
	}
	for {
		line, e = r.ReadString('\n')
		if e != nil {
			t.Fatal(e)
		}
		if line == "\r\n" {
			break
		}
	}
	if _, e = io.WriteString(c, "GET / HTTP/1.1\r\nHost: full-l2tp.invalid\r\nConnection: close\r\n\r\n"); e != nil {
		t.Fatal(e)
	}
	response, e := http.ReadResponse(r, &http.Request{Method: "GET"})
	if e != nil {
		t.Fatal(e)
	}
	data, e := io.ReadAll(response.Body)
	response.Body.Close()
	if e != nil || string(data) != "full-l2tp-esp-fixture-ok" {
		t.Fatal("full gateway response missing")
	}
	select {
	case <-seen:
	default:
		t.Fatal("no tunnel DNS")
	}
	// A competing listener cannot cause false readiness. The second fixture
	// completes its authenticated worker but cannot bind the same port.
	occupied := exec.Command(helper)
	occupiedIn, e := occupied.StdinPipe()
	if e != nil {
		t.Fatal(e)
	}
	occupiedOut, e := occupied.StdoutPipe()
	if e != nil {
		t.Fatal(e)
	}
	if e = occupied.Start(); e != nil {
		t.Fatal(e)
	}
	fmt.Fprintf(occupiedIn, `{"server":"gateway.invalid","username":"u","password":"p","psk":"fixture-psk","listen":%d}`+"\n", proxyPort)
	occupiedResult := make(chan []byte, 1)
	go func() { out, _ := io.ReadAll(occupiedOut); occupiedResult <- out }()
	select {
	case out := <-occupiedResult:
		if len(out) != 0 {
			t.Fatal("false readiness on occupied listener")
		}
	case <-time.After(30 * time.Second):
		occupied.Process.Kill()
		t.Fatal("occupied port test timeout")
	}
	occupiedIn.Close()
	if err := occupied.Wait(); err == nil {
		t.Fatal("occupied port unexpectedly succeeded")
	}
	// Stop parent by closing its private control pipe. Verify no leftover helper.
	c.Close()
	stdin.Close()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("helper exit: %v", err)
		}
		done <- nil
	case <-time.After(7 * time.Second):
		t.Fatal("helper shutdown timed out")
	}
}
