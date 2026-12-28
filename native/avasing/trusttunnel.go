// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"context"
	"errors"
	"net"

	"github.com/sagernet/sing-box/adapter"
	"github.com/sagernet/sing-box/adapter/outbound"
	"github.com/sagernet/sing-box/common/dialer"
	"github.com/sagernet/sing-box/common/tls"
	"github.com/sagernet/sing-box/log"
	"github.com/sagernet/sing-box/option"
	"github.com/sagernet/sing/common/auth"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
	tt "github.com/xchacha20-poly1305/sing-trusttunnel"
)

type trustTunnelOptions struct {
	option.DialerOptions
	option.ServerOptions
	option.OutboundTLSOptionsContainer
	Username string `json:"username"`
	Password string `json:"password"`
	QUIC     bool   `json:"quic"`
}
type trustTunnelOutbound struct {
	outbound.Adapter
	client *tt.Client
}

func registerTrustTunnel(registry *outbound.Registry) {
	outbound.Register[trustTunnelOptions](registry, "trusttunnel", newTrustTunnelOutbound)
}
func newTrustTunnelOutbound(ctx context.Context, _ adapter.Router, logger log.ContextLogger, tag string, o trustTunnelOptions) (adapter.Outbound, error) {
	if net.ParseIP(o.Server) == nil || o.ServerPort == 0 || o.Username == "" || o.Password == "" || len(o.Username) > 256 || len(o.Password) > 2048 || o.TLS == nil || !o.TLS.Enabled || o.TLS.Insecure {
		return nil, errors.New("invalid TrustTunnel profile")
	}
	protected, err := dialer.New(ctx, o.DialerOptions, false)
	if err != nil {
		return nil, err
	}
	conf, err := tls.NewClientWithOptions(tls.ClientOptions{Context: ctx, Logger: logger, ServerAddress: o.Server, Options: *o.TLS, DomainResolver: o.DomainResolver})
	if err != nil {
		return nil, err
	}
	c, err := tt.NewClient(tt.ClientOptions{Ctx: ctx, Detour: protected, Server: o.ServerOptions.Build(), Auth: auth.User{Username: o.Username, Password: o.Password}, TLSConfig: conf, QUIC: o.QUIC, UserAgents: tt.NewUserAgentFromAppName("AvaRoute")})
	if err != nil {
		return nil, err
	}
	return &trustTunnelOutbound{Adapter: outbound.NewAdapterWithDialerOptions("trusttunnel", tag, []string{N.NetworkTCP, N.NetworkUDP}, o.DialerOptions), client: c}, nil
}

func (t *trustTunnelOutbound) Start(stage adapter.StartStage, scope *adapter.Scope) error {
	if stage == adapter.StartStateInitialize {
		if err := t.client.Start(); err != nil {
			return err
		}
		scope.Add(t.client.Close)
	}
	return nil
}
func (t *trustTunnelOutbound) DialContext(ctx context.Context, network string, dest M.Socksaddr) (net.Conn, error) {
	if N.NetworkName(network) != N.NetworkTCP {
		return nil, errors.New("use TrustTunnel UDP packet interface")
	}
	return t.client.Dial(ctx, dest)
}
func (t *trustTunnelOutbound) ListenPacket(ctx context.Context, _ M.Socksaddr) (net.PacketConn, error) {
	return t.client.ListenPacket(ctx)
}
