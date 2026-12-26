package main

import (
	"context"
	"encoding/binary"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"golang.org/x/net/dns/dnsmessage"
)

func query(t *testing.T, name string, id uint16) []byte {
	t.Helper()
	n, e := dnsmessage.NewName(name)
	if e != nil {
		t.Fatal(e)
	}
	m := dnsmessage.Message{Header: dnsmessage.Header{ID: id, RecursionDesired: true}, Questions: []dnsmessage.Question{{Name: n, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET}}}
	b, e := m.Pack()
	if e != nil {
		t.Fatal(e)
	}
	return b
}
func fixture(t *testing.T, fail bool) (*relay, *atomic.Int32) {
	t.Helper()
	var n atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		n.Add(1)
		if fail {
			w.WriteHeader(503)
			return
		}
		b, _ := io.ReadAll(req.Body)
		q, e := question(b)
		if e != nil || q.ID != 0 || req.Method != "POST" {
			w.WriteHeader(400)
			return
		}
		q.Response = true
		q.RecursionAvailable = true
		q.Answers = []dnsmessage.Resource{{Header: dnsmessage.ResourceHeader{Name: q.Questions[0].Name, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET, TTL: 10}, Body: &dnsmessage.AResource{A: [4]byte{192, 0, 2, 9}}}}
		out, _ := q.Pack()
		w.Header().Set("Content-Type", "application/dns-message")
		w.Write(out)
	}))
	t.Cleanup(server.Close)
	return &relay{bootstrap: map[string]bool{}, client: server.Client(), endpoint: server.URL, semaphore: make(chan struct{}, 4)}, &n
}
func TestDoHAndFailClosed(t *testing.T) {
	r, n := fixture(t, false)
	q := query(t, "example.com.", 12345)
	b := r.resolve(q, true)
	var out dnsmessage.Message
	if out.Unpack(b) != nil || out.ID != 12345 || out.RCode != dnsmessage.RCodeSuccess || len(out.Answers) != 1 || n.Load() != 1 {
		t.Fatal("relay failed")
	}
	if x := r.resolve(query(t, "private.lan.", 9), true); out.Unpack(x) != nil || out.RCode != dnsmessage.RCodeNameError || n.Load() != 1 {
		t.Fatal("local search leak")
	}
	r2, n2 := fixture(t, true)
	x := r2.resolve(q, false)
	if out.Unpack(x) != nil || out.RCode != dnsmessage.RCodeServerFailure || n2.Load() != 1 {
		t.Fatal("failure must not fall through")
	}
	if x := r.resolve([]byte{0, 1}, true); x != nil {
		t.Fatal("malformed query accepted")
	}
}
func TestResponseIdentity(t *testing.T) {
	r, _ := fixture(t, false)
	q, _ := question(query(t, "example.com.", 42))
	a, e := r.doh(context.Background(), q)
	if e != nil || binary.BigEndian.Uint16(a) != 0 {
		t.Fatal("bad ID")
	}
	if responseOK(a, q, 42) {
		t.Fatal("incorrect response ID accepted")
	}
	other, _ := question(query(t, "other.example.", 0))
	if responseOK(a, other, 0) {
		t.Fatal("incorrect question accepted")
	}
}
func TestLoopbackConfiguration(t *testing.T) {
	for _, c := range []configuration{{ProxyPort: 53}, {ProxyPort: 10809, Bootstrap: []string{"gateway.example"}}, {ProxyPort: 10809, Bootstrap: []string{"gateway.example"}, ResolverIPs: []string{"127.0.0.1"}}, {ProxyPort: 10809, Bootstrap: []string{"bad/host"}, ResolverIPs: []string{"192.0.2.1"}}} {
		if _, e := newRelay(c); e == nil {
			t.Fatal("bad configuration accepted")
		}
	}
	l, u, p, e := bind()
	if e != nil || p < 1024 {
		t.Fatal("loopback bind failed")
	}
	defer l.Close()
	defer u.Close()
	if l.Addr().String() != u.LocalAddr().String() {
		t.Fatal("UDP/TCP mismatch")
	}
}
