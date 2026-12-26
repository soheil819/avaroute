// Mac supervisor for the Android-derived MMD SSH transport.
package main

import (
	"avaroute/mmdssh"
	"bufio"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
	"unicode"
)

type request struct {
	Mode        string `json:"mode"`
	Host        string `json:"host"`
	Port        int    `json:"port"`
	Username    string `json:"username,omitempty"`
	Password    string `json:"password,omitempty"`
	Fingerprint string `json:"fingerprint,omitempty"`
	LocalToken  string `json:"localToken,omitempty"`
	ListenPort  int    `json:"listenPort,omitempty"`
}

func fail(code string) error { return errors.New(code) }

func validHost(host string) bool {
	if len(host) == 0 || len(host) > 253 {
		return false
	}
	if net.ParseIP(host) != nil {
		return true
	}
	for _, label := range strings.Split(host, ".") {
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

func parse(r *bufio.Reader) (request, error) {
	var q request
	b, e := r.ReadSlice('\n')
	if e != nil || len(b) > 4096 {
		return q, fail("E_MMD_SSH_PROFILE")
	}
	defer clear(b)
	d := json.NewDecoder(strings.NewReader(string(b)))
	d.DisallowUnknownFields()
	if d.Decode(&q) != nil || d.Decode(new(any)) != io.EOF || !validHost(q.Host) || q.Port < 1 || q.Port > 65535 {
		return q, fail("E_MMD_SSH_PROFILE")
	}
	if q.Mode == "discover" {
		if q.Username != "" || q.Password != "" || q.Fingerprint != "" || q.LocalToken != "" || q.ListenPort != 0 {
			return q, fail("E_MMD_SSH_PROFILE")
		}
		return q, nil
	}
	if q.Mode != "connect" || len(q.Username) == 0 || len(q.Username) > 255 || strings.IndexFunc(q.Username, unicode.IsControl) >= 0 ||
		len(q.Password) == 0 || len(q.Password) > 512 || strings.ContainsRune(q.Password, 0) || q.ListenPort < 1024 || q.ListenPort > 65535 {
		return q, fail("E_MMD_SSH_PROFILE")
	}
	// Require exact canonical SHA256 host fingerprint and random per-session token.
	pin := strings.TrimPrefix(q.Fingerprint, "SHA256:")
	bytes, e := base64.RawStdEncoding.DecodeString(pin)
	token, e2 := base64.RawURLEncoding.DecodeString(q.LocalToken)
	if e != nil || len(bytes) != 32 || q.Fingerprint != "SHA256:"+base64.RawStdEncoding.EncodeToString(bytes) ||
		e2 != nil || len(token) != 32 || q.LocalToken != base64.RawURLEncoding.EncodeToString(token) {
		return q, fail("E_MMD_SSH_PROFILE")
	}
	return q, nil
}

func run(input io.Reader, output io.Writer) error {
	reader := bufio.NewReaderSize(input, 4096)
	q, e := parse(reader)
	if e != nil {
		return e
	}
	address := net.JoinHostPort(q.Host, fmt.Sprint(q.Port))
	c, e := net.DialTimeout("tcp", address, 8*time.Second)
	if e != nil {
		return fail("E_MMD_SSH_NETWORK")
	}
	defer c.Close()
	tcp, ok := c.(*net.TCPConn)
	if !ok {
		return fail("E_MMD_SSH_NETWORK")
	}
	f, e := tcp.File()
	if e != nil {
		return fail("E_MMD_SSH_NETWORK")
	}
	defer f.Close()
	if q.Mode == "discover" {
		pin, e := mmdssh.Discover(int(f.Fd()), address)
		if e != nil {
			return e
		}
		_, e = fmt.Fprintln(output, pin)
		if e != nil {
			return fail("E_MMD_SSH_RUNTIME")
		}
		return nil
	}
	s, e := mmdssh.OpenPort(int(f.Fd()), address, q.Username, q.Password, q.Fingerprint, q.LocalToken, q.ListenPort)
	q.Password = ""
	if e != nil {
		return e
	}
	defer s.Close()
	// The TCP socket and duplicated file can be closed without closing the
	// separately duplicated descriptor owned by mmdssh.
	f.Close()
	c.Close()
	// App exit/stop closes its pipe. Keep the helper tied to that lifecycle.
	eof := make(chan struct{})
	go func() { _, _ = io.Copy(io.Discard, reader); close(eof) }()
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(sig)
	select {
	case <-sig:
		return nil
	case <-eof:
		return nil
	case <-s.Done():
		return fail("E_MMD_SSH_RUNTIME")
	}
}

func main() {
	if len(os.Args) != 1 {
		fmt.Fprintln(os.Stderr, "E_MMD_SSH_PROFILE")
		os.Exit(1)
	}
	if e := run(os.Stdin, os.Stdout); e != nil {
		// All errors from this path are fixed codes. Never echo requests or secrets.
		switch e.Error() {
		case "E_MMD_SSH_PROFILE", "E_MMD_SSH_NETWORK", "E_MMD_SSH_HOST_KEY", "E_MMD_SSH_AUTH", "E_MMD_SSH_HANDSHAKE", "E_MMD_SSH_RUNTIME":
			fmt.Fprintln(os.Stderr, e.Error())
		default:
			fmt.Fprintln(os.Stderr, "E_MMD_SSH_RUNTIME")
		}
		os.Exit(1)
	}
}
