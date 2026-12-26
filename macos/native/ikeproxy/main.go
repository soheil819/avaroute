package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	ipsec "github.com/n0madic/go-ipsec"
)

type config struct {
	Server, Identity, Username, Password string
	Listen, MTU                          int
}

func credential(s string) bool {
	if len(s) == 0 || len(s) > 255 {
		return false
	}
	for _, r := range s {
		if r < 32 || r == 127 {
			return false
		}
	}
	return true
}

func identity(s string) (ipsec.Identity, error) {
	if a, err := netip.ParseAddr(s); err == nil {
		if a.Zone() != "" || a.IsUnspecified() {
			return ipsec.Identity{}, errors.New("bad identity")
		}
		if a.Is4() {
			return ipsec.IPv4(a), nil
		}
		return ipsec.IPv6(a), nil
	}
	if len(s) == 0 || len(s) > 253 {
		return ipsec.Identity{}, errors.New("bad identity")
	}
	for _, l := range strings.Split(s, ".") {
		if len(l) == 0 || len(l) > 63 || l[0] == '-' || l[len(l)-1] == '-' {
			return ipsec.Identity{}, errors.New("bad identity")
		}
		for _, c := range l {
			if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-') {
				return ipsec.Identity{}, errors.New("bad identity")
			}
		}
	}
	return ipsec.FQDN(strings.ToLower(s)), nil
}

type tunnel interface {
	DialContext(context.Context, string, string) (net.Conn, error)
}

func proxy(ctx context.Context, l net.Listener, t tunnel, lookup func(context.Context, string) ([]string, error)) error {
	lim := make(chan struct{}, 64)
	server := &http.Server{ReadHeaderTimeout: 4 * time.Second, MaxHeaderBytes: 8192, ErrorLog: log.New(io.Discard, "", 0)}
	server.BaseContext = func(net.Listener) context.Context { return ctx }
	server.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, p, err := net.SplitHostPort(r.URL.Host)
		port, numErr := strconv.Atoi(p)
		if r.Method != "CONNECT" || r.URL.User != nil || r.URL.Path != "" || r.URL.RawQuery != "" || err != nil || numErr != nil || port < 1 || port > 65535 {
			http.Error(w, "CONNECT only", 400)
			return
		}
		if _, err := identity(host); err != nil {
			http.Error(w, "Invalid host", 400)
			return
		}
		select {
		case lim <- struct{}{}:
			defer func() { <-lim }()
		default:
			http.Error(w, "Busy", 503)
			return
		}
		dctx, cancel := context.WithTimeout(r.Context(), 13*time.Second)
		defer cancel()
		var ips []string
		if ip, err := netip.ParseAddr(host); err == nil {
			ips = []string{ip.String()}
		} else {
			ips, err = lookup(dctx, host+".")
			if err != nil {
				http.Error(w, "Peer unreachable", 502)
				return
			}
		}
		var remote net.Conn
		for _, item := range ips {
			ip, err := netip.ParseAddr(item)
			if err != nil || ip.Zone() != "" || ip.IsUnspecified() {
				continue
			}
			candidate, err := t.DialContext(dctx, "tcp", netip.AddrPortFrom(ip, uint16(port)).String())
			if err == nil {
				remote = candidate
				break
			}
		}
		if remote == nil {
			http.Error(w, "Peer unreachable", 502)
			return
		}
		defer remote.Close()
		local, buf, err := http.NewResponseController(w).Hijack()
		if err != nil {
			return
		}
		defer local.Close()
		if _, err = buf.WriteString("HTTP/1.1 200 Connection Established\r\n\r\n"); err != nil {
			return
		}
		if err = buf.Flush(); err != nil {
			return
		}
		_ = local.SetDeadline(time.Time{})
		finished := make(chan struct{}, 2)
		copyTo := func(dst net.Conn, src io.Reader) {
			_, _ = io.Copy(dst, src)
			if hc, ok := dst.(interface{ CloseWrite() error }); ok {
				_ = hc.CloseWrite()
			} else {
				_ = dst.Close()
			}
			finished <- struct{}{}
		}
		go copyTo(remote, buf)
		go copyTo(local, remote)
		for i := 0; i < 2; i++ {
			select {
			case <-finished:
			case <-ctx.Done():
				return
			}
		}
	})
	go func() { <-ctx.Done(); _ = server.Close() }()
	return server.Serve(l)
}

func run() error {
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer cancel()
	in := bufio.NewReaderSize(os.Stdin, 8192)
	row, err := in.ReadSlice('\n')
	if err != nil {
		return errors.New("invalid config")
	}
	var cfg config
	dec := json.NewDecoder(bytes.NewReader(row))
	dec.DisallowUnknownFields()
	if dec.Decode(&cfg) != nil || dec.Decode(new(any)) != io.EOF || cfg.Listen < 1024 || cfg.Listen > 65535 || (cfg.MTU != 0 && (cfg.MTU < 1280 || cfg.MTU > 1380)) ||
		!credential(cfg.Username) || !credential(cfg.Password) {
		return errors.New("invalid config")
	}
	for i := range row {
		row[i] = 0
	}
	host, p, err := net.SplitHostPort(cfg.Server)
	port, err2 := strconv.Atoi(p)
	if err != nil || err2 != nil || port < 1 || port > 65535 {
		return errors.New("invalid endpoint")
	}
	if _, err := identity(host); err != nil {
		return err
	}
	id, err := identity(cfg.Identity)
	if err != nil {
		return err
	}
	go func() { _, _ = io.Copy(io.Discard, in); cancel() }()
	dctx, stopDial := context.WithTimeout(ctx, 44*time.Second)
	defer stopDial()
	mtu := cfg.MTU
	if mtu == 0 {
		mtu = 1380
	}
	client, err := ipsec.Dial(dctx, ipsec.Config{
		Server: cfg.Server, RemoteID: id, EAP: ipsec.EAPMSCHAPv2{Username: cfg.Username, Password: cfg.Password},
		MTU: uint32(mtu),
	})
	cfg.Password = ""
	if err != nil {
		return errors.New("IKE authentication failed")
	}
	defer client.Close()
	listener, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(cfg.Listen)))
	if err != nil {
		return err
	}
	defer listener.Close()
	resolver := client.Resolver("")
	return proxy(ctx, listener, client, resolver.LookupHost)
}
func main() {
	if run() != nil {
		os.Exit(1)
	}
}
