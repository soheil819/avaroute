// SPDX-License-Identifier: MIT
package avahysteria

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"golang.org/x/sys/unix"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/apernet/hysteria/core/v2/server"
	"github.com/apernet/hysteria/extras/v2/auth"
	"github.com/apernet/hysteria/extras/v2/obfs"
)

func testCert(t *testing.T) (tls.Certificate, string) {
	t.Helper()
	k, e := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "localhost"}, DNSNames: []string{"localhost"}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, e := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &k.PublicKey, k)
	if e != nil {
		t.Fatal(e)
	}
	hash := sha256.Sum256(der)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: k}, hex.EncodeToString(hash[:])
}
func port(t *testing.T) int {
	t.Helper()
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}
func TestOfficialHysteriaRoundtrip(t *testing.T) {
	for _, o := range []string{"", "synthetic-salamander"} {
		t.Run(fmt.Sprintf("obfs-%t", o != ""), func(t *testing.T) {
			pair, pin := testCert(t)
			udp, e := net.ListenUDP("udp4", &net.UDPAddr{IP: net.ParseIP("127.0.0.1")})
			if e != nil {
				t.Fatal(e)
			}
			p := udp.LocalAddr().(*net.UDPAddr).Port
			var pc net.PacketConn = udp
			if o != "" {
				pc, e = obfs.WrapPacketConnSalamander(pc, []byte(o))
				if e != nil {
					t.Fatal(e)
				}
			}
			srv, e := server.NewServer(&server.Config{Conn: pc, TLSConfig: server.TLSConfig{Certificates: []tls.Certificate{pair}}, Authenticator: &auth.PasswordAuthenticator{Password: "test-auth"}})
			if e != nil {
				t.Fatal(e)
			}
			defer srv.Close()
			go srv.Serve()
			profile := Profile{Address: "127.0.0.1", Port: p, Auth: "test-auth", SNI: "localhost", Pin: pin, PinOnly: true, Obfs: o}
			data, _ := json.Marshal(profile)
			lp := port(t)
			username, password := "test-user-123456789", "test-password-123456789012345"
			session, e := Start(string(data), "", lp, username, password)
			if e != nil {
				t.Fatal(e)
			}
			defer session.Close()
			origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "hysteria-ok") }))
			defer origin.Close()
			proxy := &url.URL{Scheme: "socks5", Host: "127.0.0.1:" + strconv.Itoa(lp), User: url.UserPassword(username, password)}
			hc := http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxy)}, Timeout: 5 * time.Second}
			res, e := hc.Get(origin.URL)
			if e != nil {
				t.Fatal(e)
			}
			defer res.Body.Close()
			b, e := io.ReadAll(res.Body)
			if e != nil || string(b) != "hysteria-ok" {
				t.Fatalf("TCP result %q %v", b, e)
			}
			// Authenticated SOCKS UDP ASSOCIATE followed by a datagram echo.
			echo, e := net.ListenUDP("udp4", &net.UDPAddr{IP: net.ParseIP("127.0.0.1")})
			if e != nil {
				t.Fatal(e)
			}
			defer echo.Close()
			go func() {
				buf := make([]byte, 128)
				n, a, e := echo.ReadFromUDP(buf)
				if e == nil {
					echo.WriteToUDP(buf[:n], a)
				}
			}()
			ctl, e := net.DialTimeout("tcp4", proxy.Host, 2*time.Second)
			if e != nil {
				t.Fatal(e)
			}
			defer ctl.Close()
			ctl.SetDeadline(time.Now().Add(5 * time.Second))
			ctl.Write([]byte{5, 1, 2})
			r := make([]byte, 2)
			if _, e = io.ReadFull(ctl, r); e != nil || r[1] != 2 {
				t.Fatal("SOCKS auth choice")
			}
			authMsg := append([]byte{1, byte(len(username))}, []byte(username)...)
			authMsg = append(authMsg, byte(len(password)))
			authMsg = append(authMsg, []byte(password)...)
			ctl.Write(authMsg)
			io.ReadFull(ctl, r)
			if r[1] != 0 {
				t.Fatal("SOCKS auth")
			}
			ctl.Write([]byte{5, 3, 0, 1, 0, 0, 0, 0, 0, 0})
			reply := make([]byte, 10)
			if _, e = io.ReadFull(ctl, reply); e != nil || reply[1] != 0 || reply[3] != 1 {
				t.Fatalf("UDP association: %v %v", reply, e)
			}
			relay := &net.UDPAddr{IP: net.IP(reply[4:8]), Port: int(binary.BigEndian.Uint16(reply[8:10]))}
			local, e := net.DialUDP("udp4", nil, relay)
			if e != nil {
				t.Fatal(e)
			}
			defer local.Close()
			local.SetDeadline(time.Now().Add(5 * time.Second))
			payload := []byte("udp-echo")
			frame := []byte{0, 0, 0, 1, 127, 0, 0, 1, 0, 0}
			binary.BigEndian.PutUint16(frame[8:10], uint16(echo.LocalAddr().(*net.UDPAddr).Port))
			local.Write(append(frame, payload...))
			result := make([]byte, 128)
			n, e := local.Read(result)
			if e != nil || n < 10 || string(result[10:n]) != string(payload) {
				t.Fatalf("UDP echo failed: %v", e)
			}
			// Wrong leaf pin cannot establish the official client, and never falls back.
			profile.Pin = hex.EncodeToString(make([]byte, 32))
			bad, _ := json.Marshal(profile)
			if badSession, e := Start(string(bad), "", port(t), username, password); e == nil {
				badSession.Close()
				t.Fatal("bad pin accepted")
			}
		})
	}
}
func TestRejectInsecureWithoutPin(t *testing.T) {
	if _, e := Config(Profile{Address: "192.0.2.1", Port: 443, SNI: "example.test", PinOnly: true}, ""); e == nil {
		t.Fatal("accepted unverified TLS")
	}
}

// The remote UDP FD is never usable until the Android broker acknowledges it.
func TestProtectAcknowledgement(t *testing.T) {
	for _, ack := range []byte{0, 1} {
		p := filepath.Join(t.TempDir(), "protect.sock")
		l, e := net.ListenUnix("unix", &net.UnixAddr{Name: p, Net: "unix"})
		if e != nil {
			t.Fatal(e)
		}
		done := make(chan error, 1)
		go func() {
			c, e := l.AcceptUnix()
			if e != nil {
				done <- e
				return
			}
			defer c.Close()
			b, anc := make([]byte, 1), make([]byte, 128)
			n, an, _, _, e := c.ReadMsgUnix(b, anc)
			if e != nil || n != 1 || b[0] != 1 {
				done <- fmt.Errorf("FD request: %v", e)
				return
			}
			messages, e := unix.ParseSocketControlMessage(anc[:an])
			if e != nil || len(messages) != 1 {
				done <- fmt.Errorf("control message: %v", e)
				return
			}
			fds, e := unix.ParseUnixRights(&messages[0])
			if e != nil || len(fds) != 1 {
				done <- fmt.Errorf("descriptor: %v", e)
				return
			}
			unix.Close(fds[0])
			_, e = c.Write([]byte{ack})
			done <- e
		}()
		f := factory{path: p}
		conn, e := f.New(&net.UDPAddr{IP: net.ParseIP("127.0.0.1"), Port: 443})
		if ack == 1 {
			if e != nil {
				t.Fatal(e)
			}
			conn.Close()
		} else if e == nil {
			conn.Close()
			t.Fatal("negative protect acknowledgement accepted")
		}
		if e = <-done; e != nil {
			t.Fatal(e)
		}
		l.Close()
	}
}
