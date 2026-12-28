// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"context"
	"crypto/x509"
	"errors"
	"net"

	q "github.com/metacubex/jls-quic-go"
	jt "github.com/metacubex/jls-tls"
	C "github.com/metacubex/mihomo/constant"
	sq "github.com/metacubex/mihomo/transport/shadowquic"
	"github.com/sagernet/sing-box/adapter"
	"github.com/sagernet/sing-box/adapter/outbound"
	"github.com/sagernet/sing-box/common/dialer"
	"github.com/sagernet/sing-box/log"
	"github.com/sagernet/sing-box/option"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
)

type shadowQuicOptions struct {
	option.DialerOptions
	option.ServerOptions
	option.OutboundTLSOptionsContainer
	Username string `json:"username"`
	Password string `json:"password"`
}
type shadowQuicOutbound struct {
	outbound.Adapter
	client *sq.Client
}

func registerShadowQuic(registry *outbound.Registry) {
	outbound.Register[shadowQuicOptions](registry, "shadowquic", newShadowQuicOutbound)
}
func newShadowQuicOutbound(ctx context.Context, _ adapter.Router, _ log.ContextLogger, tag string, o shadowQuicOptions) (adapter.Outbound, error) {
	if net.ParseIP(o.Server) == nil || o.ServerPort == 0 || o.Username == "" || o.Password == "" || len(o.Username) > 256 || len(o.Password) > 2048 || o.TLS == nil || !o.TLS.Enabled || o.TLS.Insecure || o.TLS.ServerName == "" {
		return nil, errors.New("invalid ShadowQUIC profile")
	}
	protected, err := dialer.New(ctx, o.DialerOptions, false)
	if err != nil {
		return nil, err
	}
	roots, err := x509.SystemCertPool()
	if err != nil || roots == nil {
		roots = x509.NewCertPool()
	}
	// Internal synthetic tests may supply their own root. User share links
	// cannot supply arbitrary certificates, or disable peer validation.
	if len(o.TLS.Certificate) > 0 {
		for _, cert := range o.TLS.Certificate {
			if !roots.AppendCertsFromPEM([]byte(cert)) {
				return nil, errors.New("invalid root")
			}
		}
	}
	alpn := []string(o.TLS.ALPN)
	if len(alpn) == 0 {
		alpn = []string{"h3"}
	}
	tlsCfg := &jt.Config{ServerName: o.TLS.ServerName, MinVersion: jt.VersionTLS13, RootCAs: roots, NextProtos: alpn,
		JLSConfig: &jt.JLSConfig{Enable: true, User: jt.JLSUser{Username: o.Username, Password: o.Password}}}
	server := o.ServerOptions.Build()
	client := sq.NewClient(&sq.ClientOption{CongestionController: "bbr", CWND: 32, Dial: func(ctx context.Context) (*q.Conn, error) {
		pc, err := protected.ListenPacket(ctx, server)
		if err != nil {
			return nil, err
		}
		transport := q.Transport{Conn: pc}
		transport.SetCreatedConn(true)
		transport.SetSingleUse(true)
		conn, err := transport.Dial(ctx, server.UDPAddr(), tlsCfg, &q.Config{Versions: sq.DefaultQUICVersions(), EnableDatagrams: true, MaxDatagramFrameSize: 1400})
		if err != nil {
			_ = pc.Close()
			return nil, err
		}
		if conn.ConnectionState().TLS.JLS.Status != jt.JLSAuthenticated {
			_ = conn.CloseWithError(0, "authentication failed")
			_ = pc.Close()
			return nil, errors.New("ShadowQUIC JLS authentication failed")
		}
		return conn, nil
	}})
	return &shadowQuicOutbound{Adapter: outbound.NewAdapterWithDialerOptions("shadowquic", tag, []string{N.NetworkTCP, N.NetworkUDP}, o.DialerOptions), client: client}, nil
}

func (s *shadowQuicOutbound) Start(stage adapter.StartStage, scope *adapter.Scope) error {
	if stage == adapter.StartStateInitialize {
		scope.Add(s.client.Close)
	}
	return nil
}
func sqMetadata(dest M.Socksaddr) *C.Metadata {
	return &C.Metadata{DstIP: dest.Addr, DstPort: dest.Port, Host: dest.Fqdn}
}
func (s *shadowQuicOutbound) DialContext(ctx context.Context, network string, dest M.Socksaddr) (net.Conn, error) {
	if N.NetworkName(network) != N.NetworkTCP {
		return nil, errors.New("use ShadowQUIC packet interface")
	}
	return s.client.DialContext(ctx, sqMetadata(dest))
}
func (s *shadowQuicOutbound) ListenPacket(ctx context.Context, dest M.Socksaddr) (net.PacketConn, error) {
	return s.client.ListenPacket(ctx, sqMetadata(dest))
}
