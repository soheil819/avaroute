package main

import (
	"context"
	"errors"
	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"
)

func bridge(stack *netstack.Net, policy routePolicy, l net.Listener, done <-chan struct{}) error {
	lim := make(chan struct{}, 256)
	server := &http.Server{
		ReadHeaderTimeout: 4 * time.Second, MaxHeaderBytes: 8192,
		ErrorLog: log.New(io.Discard, "", 0),
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != "CONNECT" || r.URL.Host == "" || r.URL.User != nil {
				http.Error(w, "CONNECT only", http.StatusMethodNotAllowed)
				return
			}
			host, p, err := net.SplitHostPort(r.URL.Host)
			port, perr := strconv.Atoi(p)
			if err != nil || perr != nil || host == "" || len(host) > 253 || port < 1 || port > 65535 || strings.ContainsAny(host, "%/ \\@") {
				http.Error(w, "Invalid address", http.StatusBadRequest)
				return
			}
			select {
			case lim <- struct{}{}:
				defer func() { <-lim }()
			default:
				http.Error(w, "Too many connections", http.StatusServiceUnavailable)
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 13*time.Second)
			defer cancel()
			targets, err := stack.LookupContextHost(ctx, host)
			var remote net.Conn
			if err == nil {
				err = errors.New("destination outside tunnel policy")
				for _, target := range targets {
					addr, parseErr := netip.ParseAddr(target)
					if parseErr != nil || !policy.permits(addr) {
						continue
					}
					remote, err = stack.DialContextTCPAddrPort(ctx, netip.AddrPortFrom(addr, uint16(port)))
					if err == nil {
						break
					}
				}
			}
			if err != nil {
				http.Error(w, "Peer unreachable", http.StatusBadGateway)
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
			local.SetDeadline(time.Time{})
			finished := make(chan struct{}, 2)
			halfClose := func(c net.Conn) {
				if half, ok := c.(interface{ CloseWrite() error }); ok {
					half.CloseWrite()
				} else {
					c.Close()
				}
			}
			go func() { io.Copy(remote, buf); halfClose(remote); finished <- struct{}{} }()
			go func() { io.Copy(local, remote); halfClose(local); finished <- struct{}{} }()
			select {
			case <-finished:
			case <-done:
				return
			}
			select {
			case <-finished:
			case <-done:
			}
		}),
	}
	go func() { <-done; server.Close() }()
	return server.Serve(l)
}
