package main

import (
	"context"
	"net"
	"testing"
	"time"

	M "github.com/sagernet/sing/common/metadata"
)

func TestStrictDialerObservesOnlyOriginPeer(t *testing.T) {
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go func() {
		for {
			c, e := l.Accept()
			if e != nil {
				return
			}
			c.Close()
		}
	}()
	p := uint16(l.Addr().(*net.TCPAddr).Port)
	d := &strictDialer{host: "localhost", port: p, dial: net.Dialer{Timeout: time.Second}}
	ctx := context.Background()
	makeAddr := func(host string, port uint16) M.Socksaddr { return M.ParseSocksaddrHostPort(host, port) }
	if _, e := d.DialContext(ctx, "tcp4", makeAddr("127.0.0.1", p)); e == nil {
		t.Fatal("unobserved IP allowed")
	}
	conn, e := d.DialContext(ctx, "tcp4", makeAddr("localhost", p))
	if e != nil {
		t.Fatal(e)
	}
	conn.Close()
	conn, e = d.DialContext(ctx, "tcp4", makeAddr("127.0.0.1", p))
	if e != nil {
		t.Fatal(e)
	}
	conn.Close()
	for _, addr := range []M.Socksaddr{makeAddr("127.0.0.2", p), makeAddr("127.0.0.1", p-1), makeAddr("example.invalid", p)} {
		if _, e = d.DialContext(ctx, "tcp4", addr); e == nil || e.Error() != "cross-origin connection refused" {
			t.Fatalf("unexpected result for %v: %v", addr, e)
		}
	}
}
