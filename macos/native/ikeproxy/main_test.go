package main

import (
	"bufio"
	"context"
	"io"
	"net"
	"strings"
	"testing"
	"time"
)

type fakeTunnel struct {
	dial func(context.Context, string, string) (net.Conn, error)
}

func (f fakeTunnel) DialContext(c context.Context, n, a string) (net.Conn, error) {
	return f.dial(c, n, a)
}

func TestBridgeUsesTunnel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	dial := func(_ context.Context, network, addr string) (net.Conn, error) {
		if network != "tcp" || addr != "192.0.2.31:443" {
			t.Errorf("unexpected dial: %s %s", network, addr)
		}
		a, b := net.Pipe()
		go func() {
			defer b.Close()
			data := make([]byte, 4)
			if _, err := io.ReadFull(b, data); err == nil {
				_, _ = b.Write(data)
			}
		}()
		return a, nil
	}
	go proxy(ctx, l, fakeTunnel{dial}, func(_ context.Context, s string) ([]string, error) {
		if s != "fallback.invalid." {
			t.Errorf("unexpected internal DNS name: %q", s)
		}
		return []string{"192.0.2.31"}, nil
	})
	c, err := net.Dial("tcp", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(4 * time.Second))
	_, _ = io.WriteString(c, "CONNECT fallback.invalid:443 HTTP/1.1\r\nHost: fallback.invalid:443\r\n\r\nping")
	r := bufio.NewReader(c)
	first, err := r.ReadString('\n')
	if err != nil || !strings.HasPrefix(first, "HTTP/1.1 200") {
		t.Fatalf("%q %v", first, err)
	}
	if _, err = r.ReadString('\n'); err != nil {
		t.Fatal(err)
	}
	echo := make([]byte, 4)
	_, err = io.ReadFull(r, echo)
	if err != nil || string(echo) != "ping" {
		t.Fatalf("%q %v", echo, err)
	}
	cancel()
	if _, err = r.ReadByte(); err != io.EOF {
		t.Fatalf("expected shutdown after parent cancellation, got %v", err)
	}
}

func TestIdentitiesRejectEmptyAndWildcards(t *testing.T) {
	for _, s := range []string{"", "*.example.org", "0.0.0.0", "::", "2001:db8::1%lo0", "not a DNS name", "user@name"} {
		if _, err := identity(s); err == nil {
			t.Errorf("accepted %q", s)
		}
	}
	for _, s := range []string{"vpn.example.org", "203.0.113.1", "2001:db8::2"} {
		if _, err := identity(s); err != nil {
			t.Errorf("rejected %q: %v", s, err)
		}
	}
}
