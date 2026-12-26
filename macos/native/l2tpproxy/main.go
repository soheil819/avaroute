// Experimental Mac L2TP/IPsec loopback proxy. It uses only an app-owned userspace
// TCP/IP stack and the vendored IKEv1/ESP/L2TP/PPP Kotlin core. No privileged
// interface, system route, TLS or host security change, or direct fallback.
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
)

const maxFrame = 4096
const maxMTU = 1380
const (
	frameReady  = 1
	framePacket = 2
	frameFail   = 3
	frameStop   = 4
)

type config struct {
	Server   string `json:"server"`
	Username string `json:"username"`
	Password string `json:"password"`
	PSK      string `json:"psk"`
	Listen   int    `json:"listen"`
}

func safeHost(s string) bool {
	if len(s) < 1 || len(s) > 253 {
		return false
	}
	parts := strings.Split(s, ".")
	for _, p := range parts {
		if len(p) < 1 || len(p) > 63 || p[0] == '-' || p[len(p)-1] == '-' {
			return false
		}
		for _, c := range p {
			if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-') {
				return false
			}
		}
	}
	// Reject ambiguous IPv4-like host tokens rather than DNS-searching them.
	if len(parts) == 4 {
		numeric := true
		for _, p := range parts {
			for _, c := range p {
				if c < '0' || c > '9' {
					numeric = false
				}
			}
		}
		if numeric {
			ip, e := netip.ParseAddr(s)
			return e == nil && ip.Is4()
		}
	}
	return true
}

func parseConfig(in *bufio.Reader) (config, error) {
	var c config
	line, err := in.ReadSlice('\n')
	if err != nil || len(line) > 32768 {
		return c, errors.New("invalid input")
	}
	defer clear(line)
	dec := json.NewDecoder(bytes.NewReader(line))
	dec.DisallowUnknownFields()
	if dec.Decode(&c) != nil || dec.Decode(new(any)) != io.EOF || !safeHost(c.Server) || c.Listen < 1024 || c.Listen > 65535 ||
		len(c.Username) == 0 || len(c.Username) > 1024 || len(c.Password) == 0 || len(c.Password) > 4096 || len(c.PSK) == 0 || len(c.PSK) > 4096 {
		return config{}, errors.New("invalid input")
	}
	return c, nil
}
func writeField(w io.Writer, s string) error {
	var size [4]byte
	binary.BigEndian.PutUint32(size[:], uint32(len(s)))
	if _, e := w.Write(size[:]); e != nil {
		return e
	}
	_, e := io.WriteString(w, s)
	return e
}
func writeFrame(w io.Writer, t byte, p []byte) error {
	if len(p) >= maxFrame {
		return errors.New("frame size")
	}
	var h [5]byte
	binary.BigEndian.PutUint32(h[:4], uint32(len(p)+1))
	h[4] = t
	if _, e := w.Write(h[:]); e != nil {
		return e
	}
	_, e := w.Write(p)
	return e
}
func readFrame(r io.Reader) (byte, []byte, error) {
	var h [5]byte
	if _, e := io.ReadFull(r, h[:]); e != nil {
		return 0, nil, e
	}
	n := binary.BigEndian.Uint32(h[:4])
	if n < 1 || n > maxFrame {
		return 0, nil, errors.New("frame size")
	}
	p := make([]byte, n-1)
	_, e := io.ReadFull(r, p)
	return h[4], p, e
}
func ipv4Packet(p []byte, mtu int) bool {
	if len(p) < 20 || len(p) > mtu || p[0]>>4 != 4 {
		return false
	}
	h := int(p[0]&15) * 4
	return h >= 20 && h <= len(p) && int(binary.BigEndian.Uint16(p[2:4])) == len(p)
}
func tunnelIP(s string) (netip.Addr, error) {
	a, e := netip.ParseAddr(s)
	if e != nil || !a.Is4() || a.IsUnspecified() || a.IsLoopback() || a.IsMulticast() || a == netip.MustParseAddr("255.255.255.255") {
		return netip.Addr{}, errors.New("invalid tunnel address")
	}
	return a, nil
}
func readyParams(p []byte) (netip.Addr, []netip.Addr, int, error) {
	parts := strings.Split(string(p), "\n")
	if len(parts) < 3 || len(parts) > 10 {
		return netip.Addr{}, nil, 0, errors.New("invalid ready settings")
	}
	addr, e := tunnelIP(parts[0])
	mtu, m := strconv.Atoi(parts[1])
	if e != nil || m != nil || mtu < 576 || mtu > maxMTU {
		return netip.Addr{}, nil, 0, errors.New("invalid ready settings")
	}
	var dns []netip.Addr
	for _, s := range parts[2:] {
		a, e := tunnelIP(s)
		if e != nil {
			return netip.Addr{}, nil, 0, e
		}
		dns = append(dns, a)
	}
	return addr, dns, mtu, nil
}

// The worker speaks private length-framed raw-IP over anonymous pipes. A listener
// becomes available only after the Kotlin worker emitted authenticated PPP info.
func packetBridge(ctx context.Context, stop func(), r io.Reader, w io.Writer, p []byte) (*netstack.Net, func(), error) {
	addr, dns, mtu, e := readyParams(p)
	if e != nil {
		return nil, nil, e
	}
	tun, stack, e := netstack.CreateNetTUN([]netip.Addr{addr}, dns, mtu)
	if e != nil {
		return nil, nil, errors.New("netstack setup")
	}
	go func() {
		defer stop()
		for ctx.Err() == nil {
			t, data, e := readFrame(r)
			if e != nil || t != framePacket {
				return
			}
			if !ipv4Packet(data, mtu) {
				continue
			}
			if _, e = tun.Write([][]byte{data}, 0); e != nil {
				return
			}
		}
	}()
	go func() {
		defer stop()
		buf := make([]byte, mtu)
		sizes := []int{0}
		for ctx.Err() == nil {
			n, e := tun.Read([][]byte{buf}, sizes, 0)
			if e != nil {
				return
			}
			if n != 1 || sizes[0] < 0 || sizes[0] > len(buf) {
				continue
			}
			p := buf[:sizes[0]]
			if !ipv4Packet(p, mtu) {
				continue
			}
			if e = writeFrame(w, framePacket, p); e != nil {
				return
			}
		}
	}()
	return stack, func() { tun.Close() }, nil
}

// Local traffic uses negotiated DNS through the IPv4 netstack. Never call OS
// Dial on a user's target or resolve it via the host DNS as a fallback.
func bridge(stack *netstack.Net, l net.Listener, ctx context.Context) error {
	limit := make(chan struct{}, 128)
	server := &http.Server{ReadHeaderTimeout: 4 * time.Second, MaxHeaderBytes: 8192, ErrorLog: log.New(io.Discard, "", 0),
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != "CONNECT" || r.URL.User != nil || r.URL.Host == "" {
				http.Error(w, "CONNECT only", http.StatusMethodNotAllowed)
				return
			}
			host, p, e := net.SplitHostPort(r.URL.Host)
			port, pe := strconv.Atoi(p)
			if e != nil || pe != nil || port < 1 || port > 65535 || !safeHost(host) {
				http.Error(w, "Invalid destination", http.StatusBadRequest)
				return
			}
			select {
			case limit <- struct{}{}:
				defer func() { <-limit }()
			default:
				http.Error(w, "Busy", 503)
				return
			}
			dial, cancel := context.WithTimeout(r.Context(), 13*time.Second)
			defer cancel()
			remote, e := stack.DialContext(dial, "tcp4", net.JoinHostPort(host, p))
			if e != nil {
				http.Error(w, "Peer unreachable", 502)
				return
			}
			defer remote.Close()
			local, b, e := http.NewResponseController(w).Hijack()
			if e != nil {
				return
			}
			defer local.Close()
			if _, e = b.WriteString("HTTP/1.1 200 Connection Established\r\n\r\n"); e != nil {
				return
			}
			if e = b.Flush(); e != nil {
				return
			}
			local.SetDeadline(time.Time{})
			finished := make(chan struct{}, 2)
			copyHalf := func(dst net.Conn, src io.Reader) {
				io.Copy(dst, src)
				if c, ok := dst.(interface{ CloseWrite() error }); ok {
					c.CloseWrite()
				} else {
					dst.Close()
				}
				finished <- struct{}{}
			}
			go copyHalf(remote, b)
			go copyHalf(local, remote)
			for i := 0; i < 2; i++ {
				select {
				case <-finished:
				case <-ctx.Done():
					return
				}
			}
		})}
	go func() { <-ctx.Done(); server.Close() }()
	return server.Serve(l)
}

func workerCommand() (*exec.Cmd, error) {
	exe, e := os.Executable()
	if e != nil {
		return nil, errors.New("helper path")
	}
	here := filepath.Dir(exe)
	// Same relative layout for stage and app bundling. Both architectures required
	// before release; never use arbitrary java commands or PATH supplied by config.
	base := filepath.Join(here, "l2tp-runtime")
	if filepath.Base(here) == "MacOS" && filepath.Base(filepath.Dir(here)) == "Contents" {
		base = filepath.Join(filepath.Dir(here), "Resources", "l2tp-runtime")
	}
	java := filepath.Join(base, runtime.GOARCH, "bin", "java")
	jar := filepath.Join(base, "l2tp-worker.jar")
	for _, p := range []string{java, jar} {
		if f, e := os.Stat(p); e != nil || !f.Mode().IsRegular() {
			return nil, errors.New("L2TP runtime unavailable")
		}
	}
	cmd := exec.Command(java, "-Djava.net.preferIPv4Stack=true", "-Xmx96m", "-jar", jar)
	// Ignore JAVA_TOOL_OPTIONS and global injection variables. Only worker pipes
	// carry credentials; no command arguments or environment contains them.
	cmd.Env = []string{"PATH=/usr/bin:/bin", "LANG=C"}
	cmd.Stderr = io.Discard
	return cmd, nil
}

func run() error {
	in := bufio.NewReaderSize(os.Stdin, 32768)
	c, e := parseConfig(in)
	if e != nil {
		return e
	}
	cmd, e := workerCommand()
	if e != nil {
		return e
	}
	cin, e := cmd.StdinPipe()
	if e != nil {
		return errors.New("worker input")
	}
	cout, e := cmd.StdoutPipe()
	if e != nil {
		cin.Close()
		return errors.New("worker output")
	}
	if e = cmd.Start(); e != nil {
		cin.Close()
		cout.Close()
		return errors.New("worker launch")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	defer func() {
		cin.Close()
		cout.Close()
		done := make(chan struct{})
		go func() { cmd.Wait(); close(done) }()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			cmd.Process.Kill()
			<-done
		}
	}()
	for _, v := range []string{c.Server, c.Username, c.Password, c.PSK} {
		if e = writeField(cin, v); e != nil {
			return errors.New("worker setup")
		}
	}
	listen := c.Listen
	c = config{}
	go func() { in.ReadByte(); stop() }()
	type answer struct {
		t byte
		p []byte
		e error
	}
	result := make(chan answer, 1)
	go func() { t, p, e := readFrame(cout); result <- answer{t, p, e} }()
	var response answer
	select {
	case response = <-result:
	case <-ctx.Done():
		return errors.New("cancelled")
	case <-time.After(55 * time.Second):
		return errors.New("L2TP handshake timeout")
	}
	if response.e != nil || response.t != frameReady {
		return errors.New("authenticated L2TP unavailable")
	}
	stack, cleanup, e := packetBridge(ctx, stop, cout, cin, response.p)
	if e != nil {
		return e
	}
	defer cleanup()
	if ctx.Err() != nil {
		return errors.New("cancelled")
	}
	l, e := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(listen))
	if e != nil {
		return errors.New("local bind")
	}
	defer l.Close()
	// Private parent stdout proves this child completed the authenticated worker
	// handshake and successfully bound its own listener. Do not equate an
	// arbitrary open localhost port with a ready VPN session.
	if _, e = io.WriteString(os.Stdout, "READY\n"); e != nil {
		return errors.New("parent readiness pipe")
	}
	e = bridge(stack, l, ctx)
	if ctx.Err() != nil {
		return nil
	}
	if e != nil && !errors.Is(e, http.ErrServerClosed) {
		return errors.New("proxy bridge exited")
	}
	return nil
}
func main() {
	if e := run(); e != nil {
		fmt.Fprintln(os.Stderr, e.Error())
		os.Exit(1)
	}
}
