package main

import (
	"context"
	"errors"
	"net/netip"
	"testing"

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
)

func TestHostnameBind(t *testing.T) {
	calls := 0
	b := hostnameBind{Bind: conn.NewStdNetBind(), lookup: func(ctx context.Context, network, host string) ([]netip.Addr, error) {
		calls++
		if _, ok := ctx.Deadline(); !ok || network != "ip" {
			t.Fatal("lookup must have a deadline and use IP")
		}
		switch host {
		case "dual.invalid":
			return []netip.Addr{netip.MustParseAddr("2001:db8::1"), netip.MustParseAddr("192.0.2.1")}, nil
		case "ipv6.invalid":
			return []netip.Addr{netip.MustParseAddr("::"), netip.MustParseAddr("2001:db8::1")}, nil
		default:
			return nil, errors.New("synthetic DNS failure")
		}
	}}
	for _, test := range []struct{ endpoint, answer string }{
		{"192.0.2.5:2083", "192.0.2.5:2083"},
		{"[2001:db8::2]:2083", "[2001:db8::2]:2083"},
		{"dual.invalid:51820", "192.0.2.1:51820"},
		{"ipv6.invalid:51820", "[2001:db8::1]:51820"},
	} {
		got, err := b.ParseEndpoint(test.endpoint)
		if err != nil || got.DstToString() != test.answer {
			t.Fatalf("endpoint %s: got %v, %v", test.endpoint, got, err)
		}
	}
	if calls != 2 {
		t.Fatalf("numeric endpoints must not use DNS; got %d calls", calls)
	}
	for _, endpoint := range []string{"missing.invalid:51820", "dual.invalid:0", "dual.invalid:65536", "bad/name:51820", "dual.invalid\n:51820"} {
		if got, err := b.ParseEndpoint(endpoint); err == nil || got != nil {
			t.Fatal("invalid endpoint accepted")
		}
	}
	if calls != 3 {
		t.Fatal("invalid input reached resolver")
	}
}
