package main

import (
	"bytes"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
	"github.com/amnezia-vpn/amneziawg-go/v3/device"
	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
	"golang.org/x/net/dns/dnsmessage"
)

// The synthetic peer deliberately listens only on 127.0.0.1, with throwaway keys.
type testBind struct{ u *net.UDPConn }

func (b *testBind) Open(port uint16) ([]conn.ReceiveFunc, uint16, error) {
	u, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: int(port)})
	if err != nil {
		return nil, 0, err
	}
	b.u = u
	recv := func(p [][]byte, s []int, e []conn.Endpoint) (int, error) {
		n, src, err := u.ReadFromUDPAddrPort(p[0])
		if err != nil {
			return 0, err
		}
		s[0] = n
		e[0] = &conn.StdNetEndpoint{AddrPort: src}
		return 1, nil
	}
	return []conn.ReceiveFunc{recv}, uint16(u.LocalAddr().(*net.UDPAddr).Port), nil
}
func (b *testBind) Close() error {
	if b.u != nil {
		return b.u.Close()
	}
	return nil
}
func (b *testBind) SetMark(uint32) error { return nil }
func (b *testBind) BatchSize() int       { return 1 }
func (b *testBind) ParseEndpoint(s string) (conn.Endpoint, error) {
	return conn.NewStdNetBind().ParseEndpoint(s)
}
func (b *testBind) Send(buffs [][]byte, e conn.Endpoint) error {
	ep := e.(*conn.StdNetEndpoint)
	if !ep.DstIP().IsLoopback() {
		return fmt.Errorf("fixture is loopback-only")
	}
	for _, p := range buffs {
		if _, err := b.u.WriteToUDPAddrPort(p, ep.AddrPort); err != nil {
			return err
		}
	}
	return nil
}

func freeTCP(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}
func waitTCP(t *testing.T, p int) {
	t.Helper()
	for i := 0; i < 60; i++ {
		c, err := net.DialTimeout("tcp4", "127.0.0.1:"+strconv.Itoa(p), 100*time.Millisecond)
		if err == nil {
			c.Close()
			return
		}
		time.Sleep(40 * time.Millisecond)
	}
	t.Fatal("localhost listener did not become ready")
}

func TestProxy(t *testing.T) {
	helper, xray, render := os.Getenv("AVA_AWG_BIN"), os.Getenv("AVA_XRAY_BIN"), os.Getenv("AVA_RENDER_BIN")
	if helper == "" || xray == "" || render == "" {
		t.Skip("requires built proxy, Xray and Swift renderer")
	}
	serverKey, e := ecdh.X25519().GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	clientKey, e := ecdh.X25519().GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	bind := &testBind{}
	devTun, stack, e := netstack.CreateNetTUN([]netip.Addr{netip.MustParseAddr("10.55.44.1")}, nil, 1280)
	if e != nil {
		t.Fatal(e)
	}
	wg := device.NewDevice(devTun, bind, device.NewLogger(device.LogLevelSilent, ""))
	defer wg.Close()
	standard := os.Getenv("AVA_STD_WG") == "1"
	header := "jc=3\njmin=24\njmax=40\ns1=36\ns2=52\ns3=16\ns4=24\nh1=101020-101026\nh2=202020-202026\nh3=303020-303026\nh4=404020-404026\n"
	if standard {
		header = ""
	}
	if err := wg.IpcSet("private_key=" + hex.EncodeToString(serverKey.Bytes()) + "\n" + header +
		"public_key=" + hex.EncodeToString(clientKey.PublicKey().Bytes()) + "\nallowed_ip=10.55.44.2/32\n"); err != nil {
		t.Fatal(err)
	}
	if err := wg.Up(); err != nil {
		t.Fatal(err)
	}
	listener, e := stack.ListenTCPAddrPort(netip.MustParseAddrPort("10.55.44.1:8765"))
	if e != nil {
		t.Fatal(e)
	}
	defer listener.Close()
	go http.Serve(listener, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "amnezia-loopback-ok") }))
	dnsListener, err := stack.ListenUDPAddrPort(netip.MustParseAddrPort("10.55.44.1:53"))
	if err != nil {
		t.Fatal(err)
	}
	defer dnsListener.Close()
	dnsSeen := make(chan bool, 8)
	go func() {
		buf := make([]byte, 1500)
		for {
			n, from, err := dnsListener.ReadFrom(buf)
			if err != nil {
				return
			}
			var message dnsmessage.Message
			if message.Unpack(buf[:n]) != nil || len(message.Questions) != 1 {
				continue
			}
			message.Response = true
			message.Authoritative = true
			question := message.Questions[0]
			t.Logf("fixture DNS %s: %v", question.Name, question.Type)
			if question.Type == dnsmessage.TypeA && question.Name.String() == "awg-fixture.invalid." {
				message.Answers = []dnsmessage.Resource{{
					Header: dnsmessage.ResourceHeader{Name: question.Name, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET, TTL: 10},
					Body:   &dnsmessage.AResource{A: [4]byte{10, 55, 44, 1}},
				}}
				select {
				case dnsSeen <- true:
				default:
				}
			}
			packet, err := message.Pack()
			if err == nil {
				dnsListener.WriteTo(packet, from)
			}
		}
	}()
	udpPort := bind.u.LocalAddr().(*net.UDPAddr).Port
	directory := t.TempDir()
	for _, good := range []bool{true, false} {
		ports := []int{freeTCP(t), freeTCP(t), freeTCP(t)}
		clientHeader := "Jc = 3\nJmin = 24\nJmax = 40\nS1 = 36\nS2 = 52\nS3 = 16\nS4 = 24\nH1 = 101020-101026\nH2 = 202020-202026\nH3 = 303020-303026\nH4 = 404020-404026\n"
		if !good {
			clientHeader = "Jc = 3\nJmin = 24\nJmax = 40\nS1 = 36\nS2 = 52\nS3 = 16\nS4 = 24\nH1 = 501020-501026\nH2 = 502020-502026\nH3 = 503020-503026\nH4 = 504020-504026\n"
		}
		identity := clientKey
		if standard {
			clientHeader = ""
			if !good {
				identity, e = ecdh.X25519().GenerateKey(rand.Reader)
				if e != nil {
					t.Fatal(e)
				}
			}
		}
		cf, aw, xr := filepath.Join(directory, "fixture.conf"), filepath.Join(directory, "helper.json"), filepath.Join(directory, "xray.json")
		raw := fmt.Sprintf("[Interface]\nPrivateKey = %s\nAddress = 10.55.44.2/32\nDNS = 10.55.44.1\nMTU = 1280\n%s\n[Peer]\nPublicKey = %s\nEndpoint = localhost:%d\nAllowedIPs = 0.0.0.0/0\n",
			base64.StdEncoding.EncodeToString(identity.Bytes()), clientHeader, base64.StdEncoding.EncodeToString(serverKey.PublicKey().Bytes()), udpPort)
		if err := os.WriteFile(cf, []byte(raw), 0600); err != nil {
			t.Fatal(err)
		}
		if out, err := exec.Command(render, cf, strconv.Itoa(ports[0]), aw, strconv.Itoa(ports[1]), strconv.Itoa(ports[2]), xr).CombinedOutput(); err != nil {
			t.Fatalf("Swift renderer: %v %s", err, out)
		}
		hdoc, err := os.ReadFile(aw)
		if err != nil {
			t.Fatal(err)
		}
		xdoc, err := os.ReadFile(xr)
		if err != nil {
			t.Fatal(err)
		}
		h := exec.Command(helper)
		hIn, err := h.StdinPipe()
		if err != nil {
			t.Fatal(err)
		}
		var hErr bytes.Buffer
		h.Stderr = &hErr
		if err = h.Start(); err != nil {
			t.Fatal(err)
		}
		defer func() { hIn.Close(); h.Process.Kill(); h.Wait() }()
		if _, err = hIn.Write(hdoc); err != nil {
			t.Fatal(err)
		}
		waitTCP(t, ports[0])
		x := exec.Command(xray, "run", "-config", "stdin:")
		x.Stdin = bytes.NewReader(xdoc)
		if err = x.Start(); err != nil {
			t.Fatal(err)
		}
		defer func() { x.Process.Kill(); x.Wait() }()
		waitTCP(t, ports[2])
		for idx, endpoint := range []string{"http://127.0.0.1:" + strconv.Itoa(ports[2]), "socks5://127.0.0.1:" + strconv.Itoa(ports[1])} {
			proxyURL, _ := url.Parse(endpoint)
			client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}, Timeout: 12 * time.Second}
			target := "http://10.55.44.1:8765/"
			if good && idx == 0 {
				target = "http://awg-fixture.invalid:8765/"
			}
			response, err := client.Get(target)
			var result []byte
			if err == nil {
				result, _ = io.ReadAll(response.Body)
				response.Body.Close()
			}
			if good && (err != nil || string(result) != "amnezia-loopback-ok") {
				t.Fatalf("valid Amnezia peer did not forward: %s %v", result, err)
			}
			if !good && string(result) == "amnezia-loopback-ok" {
				t.Fatal("mismatched Amnezia options forwarded")
			}
			client.CloseIdleConnections()
			if !good {
				break
			}
		}
		if good {
			select {
			case <-dnsSeen:
			default:
				t.Fatal("no DNS was sent through AmneziaWG")
			}
		}
		closed := make(chan error, 1)
		hIn.Close()
		go func() { closed <- h.Wait() }()
		select {
		case err := <-closed:
			if err != nil {
				t.Fatalf("helper exit: %v %s", err, hErr.String())
			}
		case <-time.After(4 * time.Second):
			t.Fatal("helper did not exit after parent pipe closed")
		}
		x.Process.Kill()
		x.Wait()
	}
}
