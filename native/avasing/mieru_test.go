// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
	"time"

	mc "github.com/enfein/mieru/v3/apis/common"
	"github.com/enfein/mieru/v3/apis/constant"
	"github.com/enfein/mieru/v3/apis/model"
	"github.com/enfein/mieru/v3/apis/server"
	pb "github.com/enfein/mieru/v3/pkg/appctl/appctlpb"
	"google.golang.org/protobuf/proto"
)

type localMieruListener struct{}

func (localMieruListener) Listen(ctx context.Context, network, address string) (net.Listener, error) {
	_, port, e := net.SplitHostPort(address)
	if e != nil {
		return nil, e
	}
	return (&net.ListenConfig{}).Listen(ctx, network, net.JoinHostPort("127.0.0.1", port))
}
func (localMieruListener) ListenPacket(ctx context.Context, network, address string) (net.PacketConn, error) {
	_, port, e := net.SplitHostPort(address)
	if e != nil {
		return nil, e
	}
	return (&net.ListenConfig{}).ListenPacket(ctx, network, net.JoinHostPort("127.0.0.1", port))
}

func testMieruUdp(t *testing.T, port int, user, password string) {
	t.Helper()
	c, e := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), 3*time.Second)
	if e != nil {
		t.Fatal(e)
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(5 * time.Second))
	send := func(b []byte) {
		t.Helper()
		if _, e := c.Write(b); e != nil {
			t.Fatal(e)
		}
	}
	read := func(n int) []byte {
		t.Helper()
		b := make([]byte, n)
		if _, e := io.ReadFull(c, b); e != nil {
			t.Fatal(e)
		}
		return b
	}
	send([]byte{5, 1, 2})
	if !bytes.Equal(read(2), []byte{5, 2}) {
		t.Fatal("SOCKS auth negotiation")
	}
	auth := append([]byte{1, byte(len(user))}, []byte(user)...)
	auth = append(auth, byte(len(password)))
	auth = append(auth, []byte(password)...)
	send(auth)
	if !bytes.Equal(read(2), []byte{1, 0}) {
		t.Fatal("SOCKS auth")
	}
	send([]byte{5, 3, 0, 1, 0, 0, 0, 0, 0, 0})
	response := read(10)
	if response[1] != 0 || response[3] != 1 {
		t.Fatal("SOCKS UDP associate failed")
	}
	addr := &net.UDPAddr{IP: net.IP(response[4:8]), Port: int(binary.BigEndian.Uint16(response[8:10]))}
	u, e := net.DialUDP("udp4", nil, addr)
	if e != nil {
		t.Fatal(e)
	}
	defer u.Close()
	u.SetDeadline(time.Now().Add(5 * time.Second))
	packet := append([]byte{0, 0, 0, 1, 192, 0, 2, 1, 0, 53}, []byte("mieru-udp-ok")...)
	if _, e := u.Write(packet); e != nil {
		t.Fatal(e)
	}
	buf := make([]byte, 128)
	n, e := u.Read(buf)
	if e != nil || !bytes.Equal(buf[:n], packet) {
		t.Fatalf("UDP round trip failed: %v", e)
	}
}

func TestMieruRoundTrip(t *testing.T) {
	for _, tr := range []string{"TCP", "UDP"} {
		t.Run(tr, func(t *testing.T) {
			network := "tcp"
			transport := pb.TransportProtocol_TCP
			if tr == "UDP" {
				network = "udp"
				transport = pb.TransportProtocol_UDP
			}
			port := freePort(t, network)
			origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "mieru-ok") }))
			defer origin.Close()
			s := server.NewServer()
			if err := s.Store(&server.ServerConfig{StreamListenerFactory: localMieruListener{}, PacketListenerFactory: localMieruListener{}, Config: &pb.ServerConfig{PortBindings: []*pb.PortBinding{{Port: proto.Int32(int32(port)), Protocol: transport.Enum()}}, Users: []*pb.User{{Name: proto.String("fixture"), Password: proto.String("synthetic-secret")}}}}); err != nil {
				t.Fatal(err)
			}
			if err := s.Start(); err != nil {
				t.Fatal(err)
			}
			defer s.Stop()
			originURL, _ := url.Parse(origin.URL)
			go func() {
				for {
					c, r, e := s.Accept()
					if e != nil {
						return
					}
					go func() {
						defer c.Close()
						if r.Command == constant.Socks5UDPAssociateCmd {
							resp := model.Response{Reply: constant.Socks5ReplySuccess, BindAddr: model.AddrSpec{IP: net.IPv4(127, 0, 0, 1), Port: port}}
							if resp.WriteToSocks5(c) != nil {
								return
							}
							p := mc.NewUDPAssociateWrapper(mc.NewPacketOverStreamTunnel(c))
							defer p.Close()
							data := make([]byte, 1500)
							n, addr, e := p.ReadFrom(data)
							if e == nil {
								_, _ = p.WriteTo(data[:n], addr)
							}
							return
						}
						if r.Command != constant.Socks5ConnectCmd || r.DstAddr.String() != originURL.Host {
							return
						}
						target, e := net.DialTimeout("tcp", originURL.Host, 3*time.Second)
						if e != nil {
							return
						}
						defer target.Close()
						resp := model.Response{Reply: constant.Socks5ReplySuccess, BindAddr: model.AddrSpec{IP: net.IPv4(127, 0, 0, 1), Port: port}}
						if resp.WriteToSocks5(c) != nil {
							return
						}
						go func() { io.Copy(target, c); target.Close() }()
						io.Copy(c, target)
					}()
				}
			}()
			cfg, _ := json.Marshal([]any{map[string]any{"type": "mieru", "tag": "proxy", "server": "127.0.0.1", "server_port": port, "username": "fixture", "password": "synthetic-secret", "transport": tr, "mtu": 1280}})
			bridgePort := freePort(t, "tcp")
			user := "synthetic-user-1234"
			password := "synthetic-password-very-long"
			b, err := Start(string(cfg), "", bridgePort, user, password)
			if err != nil {
				t.Fatal(err)
			}
			defer b.Close()
			proxy := &url.URL{Scheme: "socks5", Host: "127.0.0.1:" + strconv.Itoa(bridgePort), User: url.UserPassword(user, password)}
			httpClient := http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxy)}, Timeout: 10 * time.Second}
			res, err := httpClient.Get(origin.URL)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			body, err := io.ReadAll(res.Body)
			if err != nil || string(body) != "mieru-ok" {
				t.Fatalf("unexpected payload: %v", err)
			}
			testMieruUdp(t, bridgePort, user, password)
		})
	}
}
