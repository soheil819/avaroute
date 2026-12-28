// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

// A narrow TCP WebSocket client interoperable with erebe/wstunnel v11.1.0.
// See upstream tunnel/transport/{jwt,websocket}.rs (BSD-3-Clause):
// https://github.com/erebe/wstunnel/tree/v11.1.0/wstunnel/src/tunnel/transport
// The JWT is a route descriptor, not user authentication. The route is always
// the server's own explicit SOCKS5 bridge; the local machine never dials it.
import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gobwas/ws"
	"github.com/sagernet/sing-box/adapter"
	"github.com/sagernet/sing-box/adapter/outbound"
	"github.com/sagernet/sing-box/common/dialer"
	"github.com/sagernet/sing-box/common/tls"
	"github.com/sagernet/sing-box/log"
	"github.com/sagernet/sing-box/option"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
	"github.com/sagernet/sing/common/varbin"
	"github.com/sagernet/sing/protocol/socks/socks5"
)

var wstunnelPrefix = regexp.MustCompile(`^[A-Za-z0-9._~-]{1,128}$`)

type wstunnelOptions struct {
	option.DialerOptions
	option.ServerOptions
	option.OutboundTLSOptionsContainer
	Prefix     string `json:"prefix"`
	BridgePort uint16 `json:"bridge_port"`
	Authority  string `json:"authority"`
}

type wstunnelOutbound struct {
	outbound.Adapter
	protected         N.Dialer
	server            M.Socksaddr
	tlsConfig         tls.Config
	prefix, authority string
	bridgePort        uint16
}

func registerWstunnel(registry *outbound.Registry) {
	outbound.Register[wstunnelOptions](registry, "wstunnel", newWstunnelOutbound)
}

func newWstunnelOutbound(ctx context.Context, _ adapter.Router, logger log.ContextLogger, tag string, o wstunnelOptions) (adapter.Outbound, error) {
	if net.ParseIP(o.Server) == nil || o.ServerPort == 0 || o.BridgePort == 0 || !wstunnelPrefix.MatchString(o.Prefix) || o.Prefix == "." || o.Prefix == ".." ||
		o.Authority == "" || len(o.Authority) > 253 || strings.ContainsAny(o.Authority, "\x00\r\n /\\?#@%") || o.TLS == nil || !o.TLS.Enabled || o.TLS.Insecure || o.TLS.ServerName == "" {
		return nil, errors.New("invalid WSTunnel profile")
	}
	protected, err := dialer.New(ctx, o.DialerOptions, false)
	if err != nil {
		return nil, err
	}
	// WebSocket uses HTTP/1.1. No redirects, insecure TLS or alternative
	// dialer is permitted. The resolved endpoint stays on the protected socket.
	conf, err := tls.NewClientWithOptions(tls.ClientOptions{Context: ctx, Logger: logger, ServerAddress: o.Server, Options: *o.TLS, DomainResolver: o.DomainResolver})
	if err != nil {
		return nil, err
	}
	conf.SetNextProtos([]string{"http/1.1"})
	return &wstunnelOutbound{Adapter: outbound.NewAdapterWithDialerOptions("wstunnel", tag, []string{N.NetworkTCP}, o.DialerOptions), protected: protected, server: o.ServerOptions.Build(), tlsConfig: conf, prefix: o.Prefix, authority: net.JoinHostPort(strings.Trim(o.Authority, "[]"), strconv.Itoa(int(o.ServerPort))), bridgePort: o.BridgePort}, nil
}

func wstunnelRouteToken(port uint16) (string, error) {
	var id [16]byte
	var signingKey [32]byte
	if _, err := rand.Read(id[:]); err != nil {
		return "", err
	}
	if _, err := rand.Read(signingKey[:]); err != nil {
		return "", err
	}
	id[6] = (id[6] & 0x0f) | 0x40
	id[8] = (id[8] & 0x3f) | 0x80
	hs := hex.EncodeToString(id[:])
	uuid := hs[:8] + "-" + hs[8:12] + "-" + hs[12:16] + "-" + hs[16:20] + "-" + hs[20:]
	claims := struct {
		ID       string `json:"id"`
		Protocol any    `json:"p"`
		Remote   string `json:"r"`
		Port     uint16 `json:"rp"`
	}{uuid, map[string]any{"Tcp": map[string]bool{"proxy_protocol": false}}, "127.0.0.1", port}
	body, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	encode := base64.RawURLEncoding.EncodeToString
	message := encode([]byte(`{"typ":"JWT","alg":"HS256"}`)) + "." + encode(body)
	mac := hmac.New(sha256.New, signingKey[:])
	_, _ = mac.Write([]byte(message))
	return message + "." + encode(mac.Sum(nil)), nil
}

func (o *wstunnelOutbound) DialContext(ctx context.Context, network string, dest M.Socksaddr) (net.Conn, error) {
	if N.NetworkName(network) != N.NetworkTCP {
		return nil, errors.New("WSTunnel TCP only")
	}
	handshakeCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	token, err := wstunnelRouteToken(o.bridgePort)
	if err != nil {
		return nil, err
	}
	raw, err := o.protected.DialContext(handshakeCtx, N.NetworkTCP, o.server)
	if err != nil {
		return nil, errors.New("WSTunnel transport failed")
	}
	stop := context.AfterFunc(handshakeCtx, func() { _ = raw.Close() })
	deadline, _ := handshakeCtx.Deadline()
	if err = raw.SetDeadline(deadline); err != nil {
		stop()
		_ = raw.Close()
		return nil, err
	}
	secured, err := tls.ClientHandshake(handshakeCtx, raw, o.tlsConfig)
	if err != nil {
		stop()
		_ = raw.Close()
		return nil, errors.New("WSTunnel TLS verification failed")
	}
	u := url.URL{Scheme: "wss", Host: o.authority, Path: "/" + o.prefix + "/events"}
	dial := ws.Dialer{Protocols: []string{"v1", "authorization.bearer." + token}}
	br, handshake, err := dial.Upgrade(secured, &u)
	if err != nil || handshake.Protocol != "v1" || len(handshake.Extensions) != 0 {
		stop()
		_ = secured.Close()
		return nil, errors.New("WSTunnel upgrade failed")
	}
	var reader io.Reader = secured
	if br != nil {
		reader = br
	}
	c := &wstunnelConn{Conn: secured, reader: reader}
	err = wstunnelSocksConnect(c, dest)
	if err == nil {
		err = c.SetDeadline(time.Time{})
	}
	if !stop() && err == nil {
		err = handshakeCtx.Err()
	}
	if err != nil {
		_ = c.Close()
		return nil, errors.New("WSTunnel SOCKS5 connect failed")
	}
	return c, nil
}

func (o *wstunnelOutbound) ListenPacket(context.Context, M.Socksaddr) (net.PacketConn, error) {
	return nil, errors.New("WSTunnel UDP unavailable")
}

// The remote SOCKS5 bridge is explicitly no-auth. Only CONNECT is used. It
// is not legitimate to try a UDP ASSOCIATE, arbitrary second bridge, or direct
// connection if the server responds with another greeting or rejects CONNECT.
func wstunnelSocksConnect(c net.Conn, dest M.Socksaddr) error {
	if _, err := c.Write([]byte{5, 1, 0}); err != nil {
		return err
	}
	var reply [2]byte
	if _, err := io.ReadFull(c, reply[:]); err != nil {
		return err
	}
	if reply != [2]byte{5, 0} {
		return errors.New("unsupported SOCKS5 bridge authentication")
	}
	if err := socks5.WriteRequest(c, socks5.Request{Command: socks5.CommandConnect, Destination: dest}); err != nil {
		return err
	}
	response, err := socks5.ReadResponse(varbin.StubReader(c))
	if err != nil {
		return err
	}
	if response.ReplyCode != socks5.ReplyCodeSuccess {
		return errors.New("SOCKS5 bridge CONNECT rejected")
	}
	return nil
}

// The upstream TLS mode deliberately disables WebSocket masking (both sides
// default --websocket-mask-frame=false). Generic RFC6455 clients always mask
// outgoing client frames and corrupt the SOCKS5 payload against this server.
// Use gobwas framing only, with bounded frames, strict server-side header
// validation, explicit ping/pong and synchronized unmasked writes. TLS is
// mandatory; the plaintext variant is never supported.
type wstunnelConn struct {
	net.Conn
	reader  io.Reader
	state   ws.State
	pending []byte
	writeMu sync.Mutex
}

func (c *wstunnelConn) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	for len(c.pending) == 0 {
		header, err := ws.ReadHeader(c.reader)
		if err != nil {
			return 0, err
		}
		if err = ws.CheckHeader(header, c.state|ws.StateClientSide); err != nil {
			return 0, err
		}
		if header.Length > 1024*1024 {
			return 0, errors.New("WSTunnel frame too large")
		}
		payload := make([]byte, int(header.Length))
		if _, err = io.ReadFull(c.reader, payload); err != nil {
			return 0, err
		}
		switch header.OpCode {
		case ws.OpBinary, ws.OpContinuation:
			if header.Fin {
				c.state = c.state.Clear(ws.StateFragmented)
			} else {
				c.state = c.state.Set(ws.StateFragmented)
			}
			c.pending = payload
		case ws.OpPing:
			if err = c.writeFrame(ws.NewPongFrame(payload)); err != nil {
				return 0, err
			}
		case ws.OpPong:
		case ws.OpClose:
			_ = c.writeFrame(ws.NewCloseFrame(payload))
			return 0, io.EOF
		default:
			return 0, errors.New("unexpected WSTunnel non-binary data")
		}
	}
	n := copy(p, c.pending)
	c.pending = c.pending[n:]
	return n, nil
}
func (c *wstunnelConn) writeFrame(frame ws.Frame) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	return ws.WriteFrame(c.Conn, frame)
}
func (c *wstunnelConn) Write(p []byte) (int, error) {
	written := 0
	for len(p) > 0 {
		n := len(p)
		if n > 128*1024 {
			n = 128 * 1024
		}
		if err := c.writeFrame(ws.NewBinaryFrame(p[:n])); err != nil {
			return written, err
		}
		written += n
		p = p[n:]
	}
	return written, nil
}
