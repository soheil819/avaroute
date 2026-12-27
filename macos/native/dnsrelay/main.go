// AvaRoute's loopback-only DNS relay. No query logging, no system mutations.
// The supervisor owns the macOS resolver lease and starts the relay only after
// the local proxy is listening. Native DNS is used solely for explicit gateway
// bootstrap names from the active profile; every other ordinary query is DoH
// through the local HTTP CONNECT proxy or fails closed.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/net/dns/dnsmessage"
)

const maxDNS = 65535
const dohURL = "https://1.1.1.1/dns-query"
const requestTimeout = 5 * time.Second

type configuration struct {
	ProxyPort   int      `json:"proxyPort"`
	ProxyToken  string   `json:"proxyToken,omitempty"`
	Bootstrap   []string `json:"bootstrap"`
	ResolverIPs []string `json:"resolverIPs"`
}
type relay struct {
	bootstrap   map[string]bool
	resolverIPs []string
	client      *http.Client
	endpoint    string
	semaphore   chan struct{}
}

func hostname(v string) string {
	return strings.TrimSuffix(strings.ToLower(v), ".")
}
func validHost(s string) bool {
	if len(s) == 0 || len(s) > 253 || net.ParseIP(s) != nil {
		return false
	}
	for _, p := range strings.Split(s, ".") {
		if len(p) == 0 || len(p) > 63 || p[0] == '-' || p[len(p)-1] == '-' {
			return false
		}
		for _, c := range p {
			if !((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-') {
				return false
			}
		}
	}
	return true
}
func newRelay(c configuration) (*relay, error) {
	if c.ProxyPort < 1024 || c.ProxyPort > 65535 || len(c.Bootstrap) > 12 || len(c.ResolverIPs) > 6 {
		return nil, errors.New("invalid resolver configuration")
	}
	r := &relay{bootstrap: map[string]bool{}, endpoint: dohURL, semaphore: make(chan struct{}, 32)}
	for _, v := range c.Bootstrap {
		s := hostname(v)
		if net.ParseIP(s) != nil {
			continue
		}
		if !validHost(s) {
			return nil, errors.New("invalid gateway")
		}
		r.bootstrap[s] = true
	}
	for _, v := range c.ResolverIPs {
		ip := net.ParseIP(v)
		if ip == nil || ip.IsLoopback() || ip.IsUnspecified() || ip.IsMulticast() || ip.IsLinkLocalUnicast() {
			return nil, errors.New("invalid bootstrap resolver")
		}
		r.resolverIPs = append(r.resolverIPs, v)
	}
	if len(r.bootstrap) > 0 && len(r.resolverIPs) == 0 {
		return nil, errors.New("missing gateway bootstrap resolver")
	}
	proxy, _ := url.Parse("http://127.0.0.1:" + strconv.Itoa(c.ProxyPort))
	if c.ProxyToken != "" {
		if len(c.ProxyToken) != 43 {
			return nil, errors.New("invalid proxy token")
		}
		for _, ch := range c.ProxyToken {
			if !((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_') {
				return nil, errors.New("invalid proxy token")
			}
		}
		proxy.User = url.UserPassword("ava-dns", c.ProxyToken)
	}

	t := &http.Transport{
		Proxy:               http.ProxyURL(proxy),
		DialContext:         (&net.Dialer{Timeout: 3 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		TLSClientConfig:     &tls.Config{MinVersion: tls.VersionTLS12},
		TLSHandshakeTimeout: 4 * time.Second, ResponseHeaderTimeout: 4 * time.Second,
		IdleConnTimeout: 30 * time.Second, MaxIdleConns: 8, MaxIdleConnsPerHost: 8, MaxConnsPerHost: 16,
		ForceAttemptHTTP2: true, DisableCompression: true,
	}
	r.client = &http.Client{Transport: t, Timeout: requestTimeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return r, nil
}
func question(msg []byte) (dnsmessage.Message, error) {
	var q dnsmessage.Message
	if len(msg) < 12 || len(msg) > maxDNS {
		return q, errors.New("query size")
	}
	if err := q.Unpack(msg); err != nil {
		return q, errors.New("query format")
	}
	if q.Response || q.OpCode != 0 || len(q.Questions) != 1 || q.Questions[0].Class != dnsmessage.ClassINET || len(q.Answers) > 0 || len(q.Authorities) > 0 {
		return q, errors.New("query unsupported")
	}
	// No TSIG or arbitrary additional data; keep EDNS, minus client subnet,
	// cookies and padding (the latter are unnecessary on the DoH transport).
	if len(q.Additionals) > 1 {
		return q, errors.New("query additional")
	}
	if len(q.Additionals) == 1 {
		opt, ok := q.Additionals[0].Body.(*dnsmessage.OPTResource)
		if !ok {
			return q, errors.New("query additional")
		}
		filtered := opt.Options[:0]
		for _, o := range opt.Options {
			if o.Code != 8 && o.Code != 10 && o.Code != 12 {
				filtered = append(filtered, o)
			}
		}
		opt.Options = filtered
	}
	return q, nil
}
func responseOK(msg []byte, q dnsmessage.Message, id uint16) bool {
	if len(msg) < 12 || len(msg) > maxDNS {
		return false
	}
	var a dnsmessage.Message
	if a.Unpack(msg) != nil || !a.Response || a.OpCode != q.OpCode || a.ID != id || len(a.Questions) != 1 {
		return false
	}
	x, y := q.Questions[0], a.Questions[0]
	return strings.EqualFold(x.Name.String(), y.Name.String()) && x.Type == y.Type && x.Class == y.Class
}
func errorReply(q dnsmessage.Message, rcode dnsmessage.RCode, tc bool) []byte {
	m := dnsmessage.Message{Header: dnsmessage.Header{ID: q.ID, Response: true, OpCode: q.OpCode, RecursionDesired: q.RecursionDesired, RecursionAvailable: true, RCode: rcode, Truncated: tc}, Questions: q.Questions}
	b, _ := m.Pack()
	return b
}
func (r *relay) doh(ctx context.Context, q dnsmessage.Message) ([]byte, error) {
	q.ID = 0
	payload, err := q.Pack()
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.endpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/dns-message")
	req.Header.Set("Content-Type", "application/dns-message")
	resp, err := r.client.Do(req)
	if err != nil {
		return nil, errors.New("DoH connection failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.EqualFold(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]), "application/dns-message") {
		return nil, errors.New("DoH response")
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxDNS+1))
	if err != nil || !responseOK(body, q, 0) {
		return nil, errors.New("DoH invalid response")
	}
	return body, nil
}
func writeAll(w io.Writer, d []byte) error {
	for len(d) > 0 {
		n, e := w.Write(d)
		if e != nil {
			return e
		}
		if n == 0 {
			return io.ErrShortWrite
		}
		d = d[n:]
	}
	return nil
}
func directDNS(ctx context.Context, ip string, q dnsmessage.Message, tcp bool) ([]byte, error) {
	var random [2]byte
	if _, e := rand.Read(random[:]); e != nil {
		return nil, e
	}
	q.ID = binary.BigEndian.Uint16(random[:])
	payload, e := q.Pack()
	if e != nil {
		return nil, e
	}
	network := "udp"
	if tcp {
		network = "tcp"
	}
	c, e := (&net.Dialer{}).DialContext(ctx, network, net.JoinHostPort(ip, "53"))
	if e != nil {
		return nil, e
	}
	defer c.Close()
	deadline, ok := ctx.Deadline()
	if ok {
		c.SetDeadline(deadline)
	}
	if tcp {
		var prefix [2]byte
		binary.BigEndian.PutUint16(prefix[:], uint16(len(payload)))
		if e = writeAll(c, append(prefix[:], payload...)); e != nil {
			return nil, e
		}
		if _, e = io.ReadFull(c, prefix[:]); e != nil {
			return nil, e
		}
		size := int(binary.BigEndian.Uint16(prefix[:]))
		if size < 12 {
			return nil, errors.New("DNS length")
		}
		b := make([]byte, size)
		if _, e = io.ReadFull(c, b); e != nil {
			return nil, e
		}
		if !responseOK(b, q, q.ID) {
			return nil, errors.New("DNS mismatch")
		}
		return b, nil
	}
	if e = writeAll(c, payload); e != nil {
		return nil, e
	}
	b := make([]byte, maxDNS)
	n, e := c.Read(b)
	if e != nil {
		return nil, e
	}
	b = b[:n]
	if !responseOK(b, q, q.ID) {
		return nil, errors.New("DNS mismatch")
	}
	if b[2]&0x02 != 0 {
		return directDNS(ctx, ip, q, true)
	}
	return b, nil
}
func (r *relay) resolve(raw []byte, udp bool) []byte {
	q, e := question(raw)
	if e != nil {
		return nil
	}
	name := hostname(q.Questions[0].Name.String())
	originalID := q.ID
	select {
	case r.semaphore <- struct{}{}:
		defer func() { <-r.semaphore }()
	default:
		return errorReply(q, dnsmessage.RCodeServerFailure, false)
	}
	ctx, cancel := context.WithTimeout(context.Background(), requestTimeout)
	defer cancel()
	var b []byte
	if r.bootstrap[name] {
		// Resolve only the declared proxy gateway names via the pre-connection
		// resolvers. Never use these for other domains, even if DoH fails.
		e = errors.New("bootstrap unavailable")
		for _, ip := range r.resolverIPs {
			child, stop := context.WithTimeout(ctx, 1500*time.Millisecond)
			b, e = directDNS(child, ip, q, false)
			stop()
			if e == nil {
				break
			}
		}
	} else {
		// Avoid disclosing search-suffix / local names to a public resolver.
		if !strings.Contains(name, ".") || strings.HasSuffix(name, ".local") || strings.HasSuffix(name, ".lan") || strings.HasSuffix(name, ".home.arpa") || strings.HasSuffix(name, ".internal") || strings.HasSuffix(name, ".localhost") {
			return errorReply(q, dnsmessage.RCodeNameError, false)
		}
		b, e = r.doh(ctx, q)
	}
	if e != nil || len(b) < 12 {
		return errorReply(q, dnsmessage.RCodeServerFailure, false)
	}
	binary.BigEndian.PutUint16(b[:2], originalID)
	// Limit UDP answers to 1232 (or to 512 for legacy requests). Return
	// truncated question-only response so the client can retry via DNS over TCP.
	if udp {
		limit := 512
		if len(q.Additionals) == 1 {
			advertised := int(q.Additionals[0].Header.Class)
			if advertised > limit {
				limit = advertised
				if limit > 1232 {
					limit = 1232
				}
			}
		}
		if len(b) > limit {
			return errorReply(q, dnsmessage.RCodeSuccess, true)
		}
	}
	return b
}
func (r *relay) probe() error {
	n, _ := dnsmessage.NewName("example.com.")
	q := dnsmessage.Message{Header: dnsmessage.Header{RecursionDesired: true}, Questions: []dnsmessage.Question{{Name: n, Type: dnsmessage.TypeA, Class: dnsmessage.ClassINET}}}
	ctx, cancel := context.WithTimeout(context.Background(), requestTimeout)
	defer cancel()
	ans, err := r.doh(ctx, q)
	if err != nil {
		return err
	}
	var parsed dnsmessage.Message
	if parsed.Unpack(ans) != nil || parsed.RCode != dnsmessage.RCodeSuccess || len(parsed.Answers) == 0 {
		return errors.New("DNS preflight failed")
	}
	return nil
}
func (r *relay) handleTCP(c net.Conn) {
	defer c.Close()
	for i := 0; i < 32; i++ {
		c.SetDeadline(time.Now().Add(7 * time.Second))
		var size [2]byte
		if _, e := io.ReadFull(c, size[:]); e != nil {
			return
		}
		n := int(binary.BigEndian.Uint16(size[:]))
		if n < 12 {
			return
		}
		b := make([]byte, n)
		if _, e := io.ReadFull(c, b); e != nil {
			return
		}
		out := r.resolve(b, false)
		if len(out) < 12 || len(out) > maxDNS {
			return
		}
		binary.BigEndian.PutUint16(size[:], uint16(len(out)))
		c.SetWriteDeadline(time.Now().Add(time.Second))
		if writeAll(c, append(size[:], out...)) != nil {
			return
		}
	}
}
func bind() (net.Listener, *net.UDPConn, int, error) {
	for i := 0; i < 8; i++ {
		t, e := net.Listen("tcp4", "127.0.0.1:0")
		if e != nil {
			return nil, nil, 0, e
		}
		port := t.Addr().(*net.TCPAddr).Port
		u, e := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: port})
		if e == nil {
			return t, u, port, nil
		}
		t.Close()
	}
	return nil, nil, 0, errors.New("loopback bind failed")
}
func main() {
	// Only newline-delimited configuration over inherited private stdin. No
	// credentials or queries are written to stdout/stderr. EOF stops the child.
	in := bufio.NewReaderSize(os.Stdin, 8192)
	line, e := in.ReadSlice('\n')
	if e != nil || len(line) > 8192 {
		os.Exit(1)
	}
	var c configuration
	dec := json.NewDecoder(bytes.NewReader(line))
	dec.DisallowUnknownFields()
	if dec.Decode(&c) != nil {
		os.Exit(1)
	}
	r, e := newRelay(c)
	if e != nil {
		os.Exit(1)
	}
	defer r.client.CloseIdleConnections()
	t, u, port, e := bind()
	if e != nil {
		os.Exit(1)
	}
	defer t.Close()
	defer u.Close()
	if r.probe() != nil {
		fmt.Fprintln(os.Stderr, "DNS readiness failed")
		os.Exit(1)
	}
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGTERM, syscall.SIGINT)
	done := make(chan struct{})
	go func() { _, _ = io.Copy(io.Discard, in); close(done) }()
	tcpLimit := make(chan struct{}, 32)
	udpLimit := make(chan struct{}, 32)
	go func() {
		for {
			c, e := t.Accept()
			if e != nil {
				return
			}
			select {
			case tcpLimit <- struct{}{}:
				go func() { defer func() { <-tcpLimit }(); r.handleTCP(c) }()
			default:
				c.Close()
			}
		}
	}()
	go func() {
		b := make([]byte, maxDNS)
		for {
			n, a, e := u.ReadFromUDP(b)
			if e != nil {
				return
			}
			q := append([]byte(nil), b[:n]...)
			select {
			case udpLimit <- struct{}{}:
				go func() {
					defer func() { <-udpLimit }()
					out := r.resolve(q, true)
					if len(out) > 0 {
						_, _ = u.WriteToUDP(out, a)
					}
				}()
			default:
			}
		}
	}()
	fmt.Printf("READY %d\n", port)
	select {
	case <-stop:
	case <-done:
	}
}
