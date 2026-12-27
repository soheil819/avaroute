package main

import (
	"bufio"
	"context"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/netip"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
	"github.com/xen0bit/veepin/client"
	"github.com/xen0bit/veepin/sstp"
)

const maxTunnelMTU = 1380

type config struct {
	Server   string
	Port     int
	Listen   int
	MTU      int
	Username string
	Password string
	RootCA   string
}

type routePolicy struct{}

func (routePolicy) permits(addr netip.Addr) bool {
	return addr.Is4() && addr.IsGlobalUnicast() && !addr.IsLoopback() && !addr.IsLinkLocalUnicast()
}

type packetDevice struct {
	tun interface {
		Read([][]byte, []int, int) (int, error)
		Write([][]byte, int) (int, error)
		Close() error
	}
	once sync.Once
}

func (d *packetDevice) Name() string { return "Ava userspace IPv4" }
func (d *packetDevice) Close() error { d.once.Do(func() { _ = d.tun.Close() }); return nil }
func (d *packetDevice) Read(p []byte) (int, error) {
	for {
		var sizes [1]int
		count, e := d.tun.Read([][]byte{p}, sizes[:], 0)
		if e != nil {
			return 0, e
		}
		if count == 0 || sizes[0] < 20 || sizes[0] > len(p) || p[0]>>4 != 4 {
			continue
		}
		dest, _ := netip.AddrFromSlice(p[16:20])
		if (routePolicy{}).permits(dest) {
			return sizes[0], nil
		}
	}
}
func (d *packetDevice) Write(p []byte) (int, error) {
	if len(p) < 20 || p[0]>>4 != 4 {
		return len(p), nil
	}
	if _, err := d.tun.Write([][]byte{p}, 0); err != nil {
		return 0, err
	}
	return len(p), nil
}

func validCredential(s string) bool {
	return len(s) > 0 && len(s) <= 255 && !strings.ContainsAny(s, "\x00\r\n")
}

func run() error {
	r := bufio.NewReaderSize(os.Stdin, 65536)
	line, err := r.ReadSlice('\n')
	var c config
	if err != nil || json.Unmarshal(line, &c) != nil || c.Listen < 1024 || c.Listen > 65535 || (c.MTU != 0 && (c.MTU < 1280 || c.MTU > maxTunnelMTU)) ||
		c.Port < 1 || c.Port > 65535 || !validCredential(c.Username) || !validCredential(c.Password) ||
		len(c.RootCA) > 32768 || len(c.Server) == 0 || len(c.Server) > 253 || strings.ContainsAny(c.Server, "\x00\r\n\t /?#@[]%\\") {
		return errors.New("invalid helper configuration")
	}
	var roots *x509.CertPool
	if c.RootCA != "" {
		roots = x509.NewCertPool()
		if !roots.AppendCertsFromPEM([]byte(c.RootCA)) {
			return errors.New("invalid CA")
		}
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() { _, _ = r.ReadByte(); stop() }()
	dial, done := context.WithTimeout(ctx, 22*time.Second)
	defer done()
	var stack *netstack.Net
	var dev *packetDevice
	defer func() {
		if dev != nil {
			_ = dev.Close()
		}
	}()
	mtu := c.MTU
	if mtu == 0 {
		mtu = maxTunnelMTU
	}
	sess, _, err := sstp.Dial(dial, sstp.Config{
		Server: c.Server, Port: c.Port, Username: c.Username, Password: c.Password, RootCAs: roots,
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		OpenDevice: func(result client.Result) (sstp.PacketDevice, error) {
			a, ok := netip.AddrFromSlice(result.AssignedIP)
			if !ok || !(routePolicy{}).permits(a.Unmap()) || result.MTU < 576 || result.MTU > 1500 {
				return nil, errors.New("invalid IPv4 tunnel")
			}
			dns := make([]netip.Addr, 0, 2)
			for _, d := range result.DNS {
				ip, ok := netip.AddrFromSlice(d)
				if ok && (routePolicy{}).permits(ip.Unmap()) {
					dns = append(dns, ip.Unmap())
				}
			}
			if len(dns) == 0 || len(dns) > 2 {
				return nil, errors.New("server IPv4 DNS required")
			}
			t, n, e := netstack.CreateNetTUN([]netip.Addr{a.Unmap()}, dns, min(result.MTU, mtu))
			if e != nil {
				return nil, e
			}
			stack = n
			dev = &packetDevice{tun: t}
			return dev, nil
		},
	})
	if err != nil {
		return errors.New("SSTP TLS, login or IPv4 configuration failed")
	}
	done()
	defer sess.Close()
	go func() { _ = sess.Wait(ctx); stop() }()
	l, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(c.Listen))
	if err != nil {
		return errors.New("local proxy port unavailable")
	}
	defer l.Close()
	if e := bridge(stack, routePolicy{}, l, ctx.Done()); e != nil && ctx.Err() == nil {
		return errors.New("proxy bridge exited")
	}
	return nil
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
