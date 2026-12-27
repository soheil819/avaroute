// AvaClient's internal localhost CONNECT bridge. Packet routing stays in AmneziaWG netstack.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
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

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
	"github.com/amnezia-vpn/amneziawg-go/v3/device"
	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
)

const maxTunnelMTU = 1380

type config struct {
	Addresses []string
	DNS       []string
	MTU       int
	Listen    int
	IPC       string
}

func parseIPs(values []string, allowEmpty bool) ([]netip.Addr, error) {
	if len(values) > 32 || (!allowEmpty && len(values) == 0) {
		return nil, errors.New("ip count")
	}
	ips := make([]netip.Addr, 0, len(values))
	for _, v := range values {
		addr, err := netip.ParseAddr(v)
		if err != nil || addr.Zone() != "" {
			return nil, errors.New("address")
		}
		ips = append(ips, addr)
	}
	return ips, nil
}

func setup(c config) (*device.Device, *netstack.Net, error) {
	ip, err := parseIPs(c.Addresses, false)
	if err != nil {
		return nil, nil, err
	}
	dns, err := parseIPs(c.DNS, true)
	if err != nil {
		return nil, nil, err
	}
	if c.MTU < 576 || c.MTU > 9000 || len(c.IPC) > 32768 {
		return nil, nil, errors.New("configuration bounds")
	}
	tun, stack, err := netstack.CreateNetTUN(ip, dns, min(c.MTU, maxTunnelMTU))
	if err != nil {
		return nil, nil, err
	}
	bind := hostnameBind{Bind: conn.NewDefaultBind(), lookup: net.DefaultResolver.LookupNetIP}
	wg := device.NewDevice(tun, bind, device.NewLogger(device.LogLevelSilent, ""))
	if err = wg.IpcSet(c.IPC); err == nil {
		err = wg.Up()
	}
	if err != nil {
		wg.Close()
		return nil, nil, err
	}
	return wg, stack, nil
}

func bridge(stack *netstack.Net, l net.Listener, done <-chan struct{}) error {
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
			remote, err := stack.DialContext(ctx, "tcp", net.JoinHostPort(host, strconv.Itoa(port)))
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

func run() error {
	in := bufio.NewReaderSize(os.Stdin, 65536)
	line, err := in.ReadSlice('\n')
	if err != nil {
		return errors.New("configuration read")
	}
	var c config
	if err = json.Unmarshal(line, &c); err != nil || c.Listen < 1024 || c.Listen > 65535 {
		return errors.New("configuration decode")
	}
	wg, stack, err := setup(c)
	if err != nil {
		return errors.New("tunnel setup")
	}
	defer wg.Close()
	l, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(c.Listen))
	if err != nil {
		return errors.New("local bind")
	}
	defer l.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// The parent retains its write end while active. Unexpected exit closes the helper too.
	go func() { in.ReadByte(); stop() }()
	if err = bridge(stack, l, ctx.Done()); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return errors.New("local server")
	}
	return nil
}

func main() {
	var err error
	if os.Getenv("TUNTAP_SOCKET_FD") != "" {
		err = runPacketBridge()
	} else {
		err = run()
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
