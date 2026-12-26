package main

import (
	"bufio"
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

func TestParse(t *testing.T) {
	pin := "SHA256:" + strings.Repeat("A", 43)
	token := base64.RawURLEncoding.EncodeToString(make([]byte, 32))
	valid := request{Mode: "connect", Host: "localhost", Port: 22, Username: "fixture", Password: "fixture", Fingerprint: pin, LocalToken: token, ListenPort: 19300}
	b, _ := json.Marshal(valid)
	if _, e := parse(bufio.NewReader(bytes.NewReader(append(b, '\n')))); e != nil {
		t.Fatal(e)
	}
	invalid := []string{
		`{"mode":"discover","host":"localhost","port":22,"password":"fixture"}`,
		`{"mode":"discover","host":"-evil","port":22}`,
		`{"mode":"discover","host":"localhost","port":22,"extra":true}`,
		`{"mode":"discover","host":"localhost","port":22} {}`,
		strings.ReplaceAll(string(b), pin, "SHA256:"+strings.Repeat("B", 43)),
		strings.ReplaceAll(string(b), token, "no-token"),
	}
	for i, s := range invalid {
		if _, e := parse(bufio.NewReader(strings.NewReader(s + "\n"))); e == nil {
			t.Fatalf("invalid input %d", i)
		}
	}
}
func TestSupervisorFixture(t *testing.T) {
	_, key, e := ed25519.GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	signing, e := ssh.NewSignerFromKey(key)
	if e != nil {
		t.Fatal(e)
	}
	var calls atomic.Int32
	cfg := &ssh.ServerConfig{PasswordCallback: func(m ssh.ConnMetadata, p []byte) (*ssh.Permissions, error) {
		calls.Add(1)
		if m.User() != "fixture" || string(p) != "fixture" {
			return nil, fmt.Errorf("unauthorized")
		}
		return nil, nil
	}}
	cfg.AddHostKey(signing)
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer l.Close()
	go func() {
		for {
			c, e := l.Accept()
			if e != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				_, chs, req, e := ssh.NewServerConn(c, cfg)
				if e != nil {
					return
				}
				go ssh.DiscardRequests(req)
				for ch := range chs {
					if ch.ChannelType() != "direct-tcpip" {
						ch.Reject(ssh.Prohibited, "unsupported")
						continue
					}
					conn, req, e := ch.Accept()
					if e != nil {
						continue
					}
					go ssh.DiscardRequests(req)
					go func() { defer conn.Close(); _, _ = io.Copy(conn, conn) }()
				}
			}(c)
		}
	}()
	q := request{Mode: "discover", Host: "127.0.0.1", Port: l.Addr().(*net.TCPAddr).Port}
	var output bytes.Buffer
	b, _ := json.Marshal(q)
	if e = run(bytes.NewReader(append(b, '\n')), &output); e != nil || strings.TrimSpace(output.String()) != ssh.FingerprintSHA256(signing.PublicKey()) || calls.Load() != 0 {
		t.Fatal("discovery transmitted credentials")
	}
	listen, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	port := listen.Addr().(*net.TCPAddr).Port
	listen.Close()
	q.Mode = "connect"
	q.Username = "fixture"
	q.Password = "fixture"
	q.Fingerprint = ssh.FingerprintSHA256(signing.PublicKey())
	q.LocalToken = base64.RawURLEncoding.EncodeToString(make([]byte, 32))
	q.ListenPort = port
	r, w := io.Pipe()
	defer r.Close()
	defer w.Close()
	done := make(chan error, 1)
	go func() { done <- run(r, io.Discard) }()
	b, _ = json.Marshal(q)
	if _, e = w.Write(append(b, '\n')); e != nil {
		t.Fatal(e)
	}
	var peer net.Conn
	for i := 0; i < 100; i++ {
		peer, e = net.Dial("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
		if e == nil {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if peer == nil {
		t.Fatal("helper failed to open loopback")
	}
	defer peer.Close()
	if calls.Load() != 1 {
		t.Fatal("authentication count")
	}
	// Standard SOCKS5 authentication is mandatory.
	peer.SetDeadline(time.Now().Add(2 * time.Second))
	if _, e = peer.Write([]byte{5, 1, 0}); e != nil {
		t.Fatal(e)
	}
	got := make([]byte, 2)
	if _, e = io.ReadFull(peer, got); e != nil || !bytes.Equal(got, []byte{5, 255}) {
		t.Fatal("unauthenticated proxy")
	}
	peer.Close()
	forwarded, e := net.Dial("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
	if e != nil {
		t.Fatal(e)
	}
	defer forwarded.Close()
	forwarded.SetDeadline(time.Now().Add(2 * time.Second))
	_, e = forwarded.Write([]byte{5, 1, 2})
	if e != nil {
		t.Fatal(e)
	}
	if _, e = io.ReadFull(forwarded, got); e != nil || !bytes.Equal(got, []byte{5, 2}) {
		t.Fatal("auth method")
	}
	_, e = forwarded.Write(append([]byte{1, 3, 'a', 'v', 'a', byte(len(q.LocalToken))}, []byte(q.LocalToken)...))
	if e != nil {
		t.Fatal(e)
	}
	if _, e = io.ReadFull(forwarded, got); e != nil || !bytes.Equal(got, []byte{1, 0}) {
		t.Fatal("token auth")
	}
	_, e = forwarded.Write([]byte{5, 1, 0, 1, 127, 0, 0, 1, 0x82, 0x35})
	if e != nil {
		t.Fatal(e)
	}
	reply := make([]byte, 10)
	if _, e = io.ReadFull(forwarded, reply); e != nil || reply[1] != 0 {
		t.Fatal("direct SSH channel")
	}
	_, e = forwarded.Write([]byte("fixture"))
	if e != nil {
		t.Fatal(e)
	}
	echo := make([]byte, 7)
	if _, e = io.ReadFull(forwarded, echo); e != nil || string(echo) != "fixture" {
		t.Fatal("TCP forwarding failed")
	}
	if binary := os.Getenv("AVA_MMD_TEST_XRAY"); binary != "" {
		xrayForwardFixture(t, binary, port, q.LocalToken)
	}
	// Parent closes pipe, helper must stop.
	w.Close()
	select {
	case e := <-done:
		if e != nil {
			t.Fatal(e)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("helper orphaned")
	}
}

// Optional specific build verification with the bundle's real Xray executable.
// Both the "remote" SSH gateway and destinations are loopback fixtures.
func xrayForwardFixture(t *testing.T, binary string, helperPort int, token string) {
	t.Helper()
	reserved, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	port := reserved.Addr().(*net.TCPAddr).Port
	reserved.Close()
	config := fmt.Sprintf(`{"log":{"loglevel":"none"},"inbounds":[{"tag":"local","listen":"127.0.0.1","port":%d,"protocol":"socks","settings":{"auth":"noauth","udp":false}}],"outbounds":[{"tag":"proxy","protocol":"socks","settings":{"servers":[{"address":"127.0.0.1","port":%d,"users":[{"user":"ava","pass":"%s"}]}]}}]}`, port, helperPort, token)
	xray := exec.Command(binary, "run", "-config", "stdin:")
	xray.Stdin = strings.NewReader(config)
	xray.Stdout = io.Discard
	xray.Stderr = io.Discard
	if e = xray.Start(); e != nil {
		t.Fatal("bundled Xray could not start")
	}
	defer func() { xray.Process.Kill(); xray.Wait() }()
	var c net.Conn
	for i := 0; i < 100; i++ {
		c, e = net.Dial("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
		if e == nil {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if c == nil {
		t.Fatal("Xray did not listen")
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(4 * time.Second))
	_, e = c.Write([]byte{5, 1, 0})
	if e != nil {
		t.Fatal(e)
	}
	response := make([]byte, 2)
	if _, e = io.ReadFull(c, response); e != nil || !bytes.Equal(response, []byte{5, 0}) {
		t.Fatal("outer SOCKS greet")
	}
	_, e = c.Write([]byte{5, 1, 0, 1, 127, 0, 0, 1, 0x82, 0x35})
	if e != nil {
		t.Fatal(e)
	}
	reply := make([]byte, 10)
	if _, e = io.ReadFull(c, reply); e != nil || reply[1] != 0 {
		t.Fatal("outer SOCKS request")
	}
	_, e = c.Write([]byte("fixture"))
	if e != nil {
		t.Fatal(e)
	}
	echoed := make([]byte, 7)
	if _, e = io.ReadFull(c, echoed); e != nil || string(echoed) != "fixture" {
		t.Fatal("Xray > MMD SSH > synthetic echo failed")
	}
}
