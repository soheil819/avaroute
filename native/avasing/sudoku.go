// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"context"
	"errors"
	"net"
	"time"

	sd "github.com/metacubex/mihomo/transport/sudoku"
	"github.com/sagernet/sing-box/adapter"
	"github.com/sagernet/sing-box/adapter/outbound"
	"github.com/sagernet/sing-box/common/dialer"
	"github.com/sagernet/sing-box/log"
	"github.com/sagernet/sing-box/option"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
)

type sudokuOptions struct {
	option.DialerOptions
	option.ServerOptions
	Key      string `json:"key"`
	AEAD     string `json:"aead"`
	ASCII    string `json:"ascii"`
	HTTPMask string `json:"httpmask"`
	Packed   bool   `json:"packed"`
}
type sudokuOutbound struct {
	outbound.Adapter
	dialer N.Dialer
	server M.Socksaddr
	config sd.ProtocolConfig
}

func registerSudoku(registry *outbound.Registry) {
	outbound.Register[sudokuOptions](registry, "sudoku", newSudokuOutbound)
}
func newSudokuOutbound(ctx context.Context, _ adapter.Router, _ log.ContextLogger, tag string, o sudokuOptions) (adapter.Outbound, error) {
	if net.ParseIP(o.Server) == nil || o.ServerPort == 0 || o.Key == "" || len(o.Key) > 2048 {
		return nil, errors.New("invalid Sudoku profile")
	}
	if o.AEAD != "chacha20-poly1305" && o.AEAD != "aes-128-gcm" {
		return nil, errors.New("authenticated encryption required")
	}
	if o.HTTPMask != "off" && o.HTTPMask != "legacy" {
		return nil, errors.New("unsupported Sudoku HTTP mask")
	}
	table, err := sd.NormalizeTableType(o.ASCII)
	if err != nil {
		return nil, err
	}
	tables, err := sd.NewClientTablesWithCustomPatterns(sd.ClientAEADSeed(o.Key), table, "", nil)
	if err != nil {
		return nil, err
	}
	server := o.ServerOptions.Build()
	cfg := sd.DefaultConfig()
	cfg.ServerAddress = server.String()
	cfg.Key = o.Key
	cfg.AEADMethod = o.AEAD
	cfg.EnablePureDownlink = !o.Packed
	cfg.DisableHTTPMask = o.HTTPMask == "off"
	cfg.Tables = tables
	if err = cfg.Validate(); err != nil {
		return nil, err
	}
	protected, err := dialer.New(ctx, o.DialerOptions, false)
	if err != nil {
		return nil, err
	}
	return &sudokuOutbound{Adapter: outbound.NewAdapterWithDialerOptions("sudoku", tag, []string{N.NetworkTCP, N.NetworkUDP}, o.DialerOptions), dialer: protected, server: server, config: *cfg}, nil
}

func (s *sudokuOutbound) connection(ctx context.Context) (net.Conn, error) {
	raw, err := s.dialer.DialContext(ctx, "tcp", s.server)
	if err != nil {
		return nil, err
	}
	deadline := time.Now().Add(10 * time.Second)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	_ = raw.SetDeadline(deadline)
	cfg := s.config
	c, err := sd.ClientHandshake(raw, &cfg)
	if err != nil {
		_ = raw.Close()
		return nil, err
	}
	_ = c.SetDeadline(time.Time{})
	return c, nil
}
func (s *sudokuOutbound) DialContext(ctx context.Context, network string, dest M.Socksaddr) (net.Conn, error) {
	if N.NetworkName(network) != N.NetworkTCP {
		return nil, errors.New("use Sudoku UDP packet interface")
	}
	c, err := s.connection(ctx)
	if err != nil {
		return nil, err
	}
	addr, err := sd.EncodeAddress(dest.String())
	if err == nil {
		err = sd.WriteKIPMessage(c, sd.KIPTypeOpenTCP, addr)
	}
	if err != nil {
		_ = c.Close()
		return nil, err
	}
	return c, nil
}
func (s *sudokuOutbound) ListenPacket(ctx context.Context, _ M.Socksaddr) (net.PacketConn, error) {
	c, err := s.connection(ctx)
	if err != nil {
		return nil, err
	}
	if err = sd.WriteKIPMessage(c, sd.KIPTypeStartUoT, nil); err != nil {
		_ = c.Close()
		return nil, err
	}
	return sd.NewUoTPacketConn(c), nil
}
