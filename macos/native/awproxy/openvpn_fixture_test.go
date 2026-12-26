package main

import (
	"context"
	"golang.org/x/net/dns/dnsmessage"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"syscall"
	"testing"
)

// Only the test binary exposes this fixture branch. It never binds host TCP or UDP sockets.
func TestMain(m *testing.M) {
	if os.Getenv("AVA_OVPN_TEST_PEER") != "1" {
		os.Exit(m.Run())
	}
	os.Exit(openvpnSyntheticPeer())
}

func openvpnSyntheticPeer() int {
	addr, _, mtu, fd, _, err := packetConfig(os.Getenv)
	if err != nil {
		return 49
	}
	ctx, close := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer close()
	stack, cleanup, err := packetStack(fd, mtu, addr, nil, close)
	if err != nil {
		return 50
	}
	defer cleanup()
	httpAddr := netip.MustParseAddrPort("10.77.0.1:8081")
	tcp, err := stack.ListenTCPAddrPort(httpAddr)
	if err != nil {
		return 51
	}
	defer tcp.Close()
	dns, err := stack.ListenUDPAddrPort(netip.MustParseAddrPort("10.77.0.1:53"))
	if err != nil {
		return 52
	}
	defer dns.Close()
	go func() {
		buf := make([]byte, 1024)
		for {
			n, from, err := dns.ReadFrom(buf)
			if err != nil {
				return
			}
			var m dnsmessage.Message
			if m.Unpack(buf[:n]) != nil || len(m.Questions) != 1 {
				continue
			}
			q := m.Questions[0]
			m.Response = true
			m.Authoritative = true
			if q.Type == dnsmessage.TypeA && q.Name.String() == "ovpn-fixture.invalid." {
				m.Answers = []dnsmessage.Resource{{
					Header: dnsmessage.ResourceHeader{Name: q.Name, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET, TTL: 10},
					Body:   &dnsmessage.AResource{A: [4]byte{10, 77, 0, 1}},
				}}
			}
			if packet, err := m.Pack(); err == nil {
				dns.WriteTo(packet, from)
			}
		}
	}()
	serve := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "openvpn-userspace-loopback") })}
	go func() { <-ctx.Done(); serve.Close() }()
	if err = serve.Serve(tcp); err != nil && err != http.ErrServerClosed && err != net.ErrClosed {
		return 53
	}
	return 0
}
