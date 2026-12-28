// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"context"
	"errors"
	"net"

	mieru "github.com/enfein/mieru/v3/apis/client"
	mc "github.com/enfein/mieru/v3/apis/common"
	"github.com/enfein/mieru/v3/apis/model"
	pb "github.com/enfein/mieru/v3/pkg/appctl/appctlpb"
	"github.com/sagernet/sing-box/adapter"
	"github.com/sagernet/sing-box/adapter/outbound"
	"github.com/sagernet/sing-box/common/dialer"
	"github.com/sagernet/sing-box/log"
	"github.com/sagernet/sing-box/option"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
	"google.golang.org/protobuf/proto"
)

type mieruOptions struct {
	option.DialerOptions
	option.ServerOptions
	Username  string `json:"username"`
	Password  string `json:"password"`
	Transport string `json:"transport"`
	MTU       int32  `json:"mtu,omitempty"`
}

// Only the selected, pre-resolved server is reachable by the transport dialer.
// The sing-box dialer uses the same Android protect_path as our other engines.
type mieruUnderlay struct {
	d      N.Dialer
	server M.Socksaddr
}

func (m mieruUnderlay) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	dest := M.ParseSocksaddr(address)
	if dest.String() != m.server.String() || N.NetworkName(network) != N.NetworkTCP {
		return nil, errors.New("invalid Mieru underlay")
	}
	return m.d.DialContext(ctx, network, dest)
}
func (m mieruUnderlay) ListenPacket(ctx context.Context, network, laddr, raddr string) (net.PacketConn, error) {
	dest := M.ParseSocksaddr(raddr)
	if laddr != "" || dest.String() != m.server.String() || N.NetworkName(network) != N.NetworkUDP {
		return nil, errors.New("invalid Mieru packet underlay")
	}
	return m.d.ListenPacket(ctx, dest)
}

type mieruOutbound struct {
	outbound.Adapter
	client mieru.Client
}

func registerMieru(registry *outbound.Registry) {
	outbound.Register[mieruOptions](registry, "mieru", newMieruOutbound)
}
func newMieruOutbound(ctx context.Context, _ adapter.Router, _ log.ContextLogger, tag string, o mieruOptions) (adapter.Outbound, error) {
	if net.ParseIP(o.Server) == nil || o.ServerPort == 0 || len(o.Username) == 0 || len(o.Password) == 0 || len(o.Username) > 256 || len(o.Password) > 2048 {
		return nil, errors.New("invalid Mieru profile")
	}
	mtu := o.MTU
	if mtu == 0 {
		mtu = 1400
	}
	if mtu < 1200 || mtu > 1500 {
		return nil, errors.New("invalid Mieru MTU")
	}
	var transport pb.TransportProtocol
	switch o.Transport {
	case "TCP":
		transport = pb.TransportProtocol_TCP
	case "UDP":
		transport = pb.TransportProtocol_UDP
	default:
		return nil, errors.New("invalid Mieru transport")
	}
	d, err := dialer.New(ctx, o.DialerOptions, false)
	if err != nil {
		return nil, err
	}
	underlay := mieruUnderlay{d, o.ServerOptions.Build()}
	c := mieru.NewClient()
	err = c.Store(&mieru.ClientConfig{Profile: &pb.ClientProfile{
		ProfileName: proto.String("avaroute"), User: &pb.User{Name: proto.String(o.Username), Password: proto.String(o.Password)},
		Servers:       []*pb.ServerEndpoint{{IpAddress: proto.String(o.Server), PortBindings: []*pb.PortBinding{{Port: proto.Int32(int32(o.ServerPort)), Protocol: transport.Enum()}}}},
		HandshakeMode: pb.HandshakeMode_HANDSHAKE_STANDARD.Enum(), Mtu: proto.Int32(mtu),
	}, Dialer: underlay, PacketDialer: underlay})
	if err != nil {
		return nil, err
	}
	return &mieruOutbound{Adapter: outbound.NewAdapterWithDialerOptions("mieru", tag, []string{N.NetworkTCP, N.NetworkUDP}, o.DialerOptions), client: c}, nil
}
func (m *mieruOutbound) Start(stage adapter.StartStage, scope *adapter.Scope) error {
	if stage != adapter.StartStateInitialize {
		return nil
	}
	if err := m.client.Start(); err != nil {
		return err
	}
	scope.Add(m.client.Stop)
	return nil
}
func mieruDestination(network string, dest M.Socksaddr) (model.NetAddrSpec, error) {
	var addr model.NetAddrSpec
	addr.Net = network
	err := addr.AddrSpec.From(dest.String())
	return addr, err
}
func (m *mieruOutbound) DialContext(ctx context.Context, network string, dest M.Socksaddr) (net.Conn, error) {
	if N.NetworkName(network) != N.NetworkTCP {
		return nil, errors.New("use Mieru UDP packet interface")
	}
	addr, err := mieruDestination("tcp", dest)
	if err != nil {
		return nil, err
	}
	return m.client.DialContext(ctx, addr)
}
func (m *mieruOutbound) ListenPacket(ctx context.Context, dest M.Socksaddr) (net.PacketConn, error) {
	addr, err := mieruDestination("udp", dest)
	if err != nil {
		return nil, err
	}
	c, err := m.client.DialContext(ctx, addr)
	if err != nil {
		return nil, err
	}
	return mc.NewUDPAssociateWrapper(mc.NewPacketOverStreamTunnel(c), mc.UDPAssociateReadFromFQDN{}), nil
}
