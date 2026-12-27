package main

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
)

// The upstream UAPI accepts a numeric IP:port. Resolve only the configured
// outer endpoint through the host before use, not destinations inside the tunnel.
type hostnameBind struct {
	conn.Bind
	lookup func(context.Context, string, string) ([]netip.Addr, error)
}

func (b hostnameBind) ParseEndpoint(endpoint string) (conn.Endpoint, error) {
	if _, err := netip.ParseAddrPort(endpoint); err == nil {
		return b.Bind.ParseEndpoint(endpoint)
	}
	host, portText, err := net.SplitHostPort(endpoint)
	port, portErr := strconv.ParseUint(portText, 10, 16)
	if err != nil || portErr != nil || port == 0 || !validEndpointHost(host) {
		return nil, errors.New("invalid endpoint")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	addresses, err := b.lookup(ctx, "ip", host)
	if err != nil {
		return nil, errors.New("endpoint name resolution failed")
	}
	// Prefer a usable IPv4 result, while still allowing IPv6-only hostnames.
	// An explicit numeric IPv6 endpoint above is never rewritten.
	for _, ipv4 := range []bool{true, false} {
		for _, address := range addresses {
			address = address.Unmap()
			if !address.IsValid() || address.IsUnspecified() || address.IsMulticast() ||
				address.Is4() != ipv4 || address.Zone() != "" {
				continue
			}
			return b.Bind.ParseEndpoint(netip.AddrPortFrom(address, uint16(port)).String())
		}
	}
	return nil, errors.New("endpoint name has no usable address")
}

func validEndpointHost(host string) bool {
	if host == "" || len(host) > 253 {
		return false
	}
	for _, label := range strings.Split(strings.TrimSuffix(host, "."), ".") {
		if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for _, c := range label {
			if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-') {
				return false
			}
		}
	}
	return true
}
