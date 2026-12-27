package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
	oc "github.com/sagernet/sing-openconnect"
	M "github.com/sagernet/sing/common/metadata"
)

// Request and cap the inner OpenConnect MTU; respect any lower CSTP value.
const maxOpenConnectMTU = 1380

type config struct {
	Server   string
	Username string
	Password string
	RootCA   string
	Listen   int
	MTU      int
}

type strictDialer struct {
	host string
	port uint16
	dial net.Dialer
	mu   sync.Mutex
	peer netip.Addr
}

func (d *strictDialer) DialContext(ctx context.Context, network string, to M.Socksaddr) (net.Conn, error) {
	if network != "tcp" && network != "tcp4" && network != "tcp6" {
		return nil, errors.New("protocol not allowed")
	}
	host, port, e := net.SplitHostPort(to.String())
	if e != nil || port != strconv.Itoa(int(d.port)) {
		return nil, errors.New("cross-origin connection refused")
	}
	configuredOrigin := strings.EqualFold(host, d.host)
	if !configuredOrigin {
		// After HTTPS authentication, the upstream CSTP engine reconnects to
		// the peer address it just used. Only that observed peer on the
		// original port is permitted; TLS still verifies the configured name.
		requested, err := netip.ParseAddr(host)
		d.mu.Lock()
		peer := d.peer
		d.mu.Unlock()
		if err != nil || !peer.IsValid() || requested.Unmap() != peer {
			return nil, errors.New("cross-origin connection refused")
		}
	}
	conn, err := d.dial.DialContext(ctx, network, net.JoinHostPort(host, port))
	if err != nil {
		return nil, err
	}
	if configuredOrigin {
		if remote, ok := conn.RemoteAddr().(*net.TCPAddr); ok {
			d.mu.Lock()
			d.peer = remote.AddrPort().Addr().Unmap()
			d.mu.Unlock()
		}
	}
	return conn, nil
}
func (*strictDialer) ListenPacket(context.Context, M.Socksaddr) (net.PacketConn, error) {
	return nil, errors.New("UDP transport is not enabled")
}

type routePolicy struct{ routes, excluded []oc.TunnelRoute }

func (p routePolicy) permits(addr netip.Addr) bool {
	if !addr.IsValid() || addr.IsLoopback() || addr.IsUnspecified() || addr.IsMulticast() || addr.IsLinkLocalUnicast() {
		return false
	}
	for _, v := range p.excluded {
		if v.Prefix.Contains(addr) {
			return false
		}
	}
	for _, v := range p.routes {
		if v.Prefix.Contains(addr) {
			return true
		}
	}
	return false
}

func validateConfiguration(c oc.TunnelConfiguration) ([]netip.Addr, routePolicy, error) {
	p := routePolicy{routes: c.Routes, excluded: c.ExcludedRoutes}
	if c.MTU < 576 || c.MTU > 9000 || len(c.Addresses) == 0 || len(c.Addresses) > 4 || len(c.DNS) > 8 ||
		len(c.Routes) == 0 || len(c.Routes) > 512 || len(c.ExcludedRoutes) > 512 ||
		len(c.SplitDNSRules) > 0 || len(c.SplitDNS) > 0 || c.ProxyAutoConfigURL != "" {
		return nil, p, errors.New("unsupported tunnel configuration")
	}
	ips := make([]netip.Addr, 0, len(c.Addresses))
	for _, v := range c.Addresses {
		a := v.Addr()
		if !v.IsValid() || a.Zone() != "" || a.IsLoopback() || a.IsUnspecified() || a.IsMulticast() {
			return nil, p, errors.New("invalid tunnel address")
		}
		ips = append(ips, a)
	}
	for _, a := range c.DNS {
		if a.Zone() != "" || !p.permits(a) {
			return nil, p, errors.New("DNS address outside tunnel policy")
		}
	}
	return ips, p, nil
}

func validCredential(s string) bool {
	return len(s) > 0 && len(s) <= 512 && !strings.ContainsAny(s, "\x00\r\n")
}

func run() error {
	r := bufio.NewReaderSize(os.Stdin, 65536)
	line, e := r.ReadSlice('\n')
	if e != nil {
		return errors.New("configuration read")
	}
	var cfg config
	if e = json.Unmarshal(line, &cfg); e != nil || cfg.Listen < 1024 || cfg.Listen > 65535 || (cfg.MTU != 0 && (cfg.MTU < 1280 || cfg.MTU > maxOpenConnectMTU)) ||
		!validCredential(cfg.Username) || !validCredential(cfg.Password) || len(cfg.RootCA) > 32768 {
		return errors.New("invalid configuration")
	}
	u, e := url.Parse(cfg.Server)
	if e != nil || u.Scheme != "https" || u.User != nil || u.Hostname() == "" || u.RawQuery != "" || u.Fragment != "" {
		return errors.New("invalid HTTPS endpoint")
	}
	port := 443
	if u.Port() != "" {
		port, e = strconv.Atoi(u.Port())
		if e != nil || port < 1 || port > 65535 {
			return errors.New("invalid HTTPS port")
		}
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	go func() { r.ReadByte(); cancel() }()
	var mu sync.Mutex
	var initial *oc.TunnelConfiguration
	same := func(a, b oc.TunnelConfiguration) bool {
		return a.MTU == b.MTU && reflect.DeepEqual(a.Addresses, b.Addresses) &&
			reflect.DeepEqual(a.DNS, b.DNS) && reflect.DeepEqual(a.Routes, b.Routes) &&
			reflect.DeepEqual(a.ExcludedRoutes, b.ExcludedRoutes) &&
			reflect.DeepEqual(a.SplitDNS, b.SplitDNS) && reflect.DeepEqual(a.SplitDNSRules, b.SplitDNSRules) &&
			a.ProxyAutoConfigURL == b.ProxyAutoConfigURL
	}
	mtu := cfg.MTU
	if mtu == 0 {
		mtu = maxOpenConnectMTU
	}
	vpn, e := oc.NewClient(oc.ClientOptions{
		Server: cfg.Server, Flavor: "anyconnect", Context: ctx, Username: cfg.Username, Password: cfg.Password,
		NoUDP: true, ExternalAuthDisabled: true, CompressionDisabled: true, MTU: uint32(mtu),
		Dialer: &strictDialer{host: u.Hostname(), port: uint16(port), dial: net.Dialer{Timeout: 12 * time.Second}},
		TLSConfig: oc.ClientTLSOptions{
			Config:               &tls.Config{MinVersion: tls.VersionTLS12},
			CertificateAuthority: oc.Material{Content: []byte(cfg.RootCA)}, SystemTrustDisabled: cfg.RootCA != "",
		},
		ReconnectTimeout: 12 * time.Second,
		OnTunnelConfiguration: func(event oc.TunnelConfigurationEvent) error {
			mu.Lock()
			defer mu.Unlock()
			if initial != nil && !same(*initial, event.Configuration) {
				cancel()
				return errors.New("negotiated network changed")
			}
			return nil
		},
	})
	if e != nil {
		return errors.New("client setup refused")
	}
	defer vpn.Close()
	if e = vpn.Start(); e != nil {
		return errors.New("client startup failed")
	}
	ready, stopWait := context.WithTimeout(ctx, 22*time.Second)
	e = vpn.WaitReady(ready)
	stopWait()
	if e != nil {
		return errors.New("TLS login or tunnel failed")
	}
	c := vpn.TunnelConfiguration()
	mu.Lock()
	initial = &c
	mu.Unlock()
	addresses, policy, e := validateConfiguration(c)
	if e != nil {
		return e
	}
	tun, stack, e := netstack.CreateNetTUN(addresses, c.DNS, min(int(c.MTU), mtu))
	if e != nil {
		return errors.New("userspace network failed")
	}
	defer tun.Close()
	listener, e := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(cfg.Listen))
	if e != nil {
		return errors.New("local bind failed")
	}
	defer listener.Close()
	go func() {
		defer cancel()
		for {
			p, err := vpn.ReadDataPacket(ctx)
			if err != nil || len(p) == 0 {
				return
			}
			if v := p[0] >> 4; v != 4 && v != 6 {
				continue
			}
			if _, err = tun.Write([][]byte{p}, 0); err != nil {
				return
			}
		}
	}()
	go func() {
		defer cancel()
		p := make([]byte, 65536)
		n := []int{0}
		for {
			count, err := tun.Read([][]byte{p}, n, 0)
			if err != nil {
				return
			}
			if count != 0 && n[0] != 0 {
				// Enforce the negotiated route policy also for DNS packets from the resolver.
				var dest netip.Addr
				if p[0]>>4 == 4 && n[0] >= 20 {
					dest, _ = netip.AddrFromSlice(p[16:20])
				}
				if p[0]>>4 == 6 && n[0] >= 40 {
					dest, _ = netip.AddrFromSlice(p[24:40])
				}
				if !policy.permits(dest) {
					continue
				}
				if err = vpn.WriteDataPacket(p[:n[0]]); err != nil {
					return
				}
			}
		}
	}()
	if e = bridge(stack, policy, listener, ctx.Done()); e != nil && ctx.Err() == nil {
		return errors.New("proxy bridge exited")
	}
	return nil
}

func main() {
	if e := run(); e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}
