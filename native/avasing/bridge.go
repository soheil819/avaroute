// SPDX-License-Identifier: GPL-3.0-or-later
// Separate sing-box engine; AvaRoute's Xray TUN retains routing and traffic accounting.
package avasing

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"sync"

	box "github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/adapter/certificate"
	"github.com/sagernet/sing-box/adapter/endpoint"
	"github.com/sagernet/sing-box/adapter/inbound"
	"github.com/sagernet/sing-box/adapter/outbound"
	"github.com/sagernet/sing-box/adapter/service"
	"github.com/sagernet/sing-box/dns"
	"github.com/sagernet/sing-box/dns/transport/local"
	"github.com/sagernet/sing-box/option"
	"github.com/sagernet/sing-box/protocol/anytls"
	"github.com/sagernet/sing-box/protocol/direct"
	"github.com/sagernet/sing-box/protocol/shadowsocks"
	"github.com/sagernet/sing-box/protocol/shadowtls"
	"github.com/sagernet/sing-box/protocol/socks"
	"github.com/sagernet/sing-box/protocol/tuic"
)

type Session struct {
	instance *box.Box
	cancel   context.CancelFunc
	once     sync.Once
}

// Only the exact types this local bridge needs are registered, including a
// mandatory default direct implementation internal to Box. No fallback route
// is exposed to imported profiles; final always targets the selected proxy.
func RegistryContext(ctx context.Context) context.Context {
	in := inbound.NewRegistry()
	socks.RegisterInbound(in)
	anytls.RegisterInbound(in)
	tuic.RegisterInbound(in)
	shadowtls.RegisterInbound(in)
	shadowsocks.RegisterInbound(in)
	out := outbound.NewRegistry()
	direct.RegisterOutbound(out)
	anytls.RegisterOutbound(out)
	tuic.RegisterOutbound(out)
	registerMieru(out)
	registerNaive(in, out)
	registerTrustTunnel(out)
	registerShadowQuic(out)
	registerSudoku(out)
	registerWstunnel(out)
	shadowtls.RegisterOutbound(out)
	shadowsocks.RegisterOutbound(out)
	dnsRegistry := dns.NewTransportRegistry()
	local.RegisterTransport(dnsRegistry)
	return box.Context(ctx, in, out, endpoint.NewRegistry(), dnsRegistry, service.NewRegistry(), certificate.NewRegistry())
}

func Start(outboundJSON string, protectPath string, port int, username, password string) (*Session, error) {
	if len(outboundJSON) > 32768 || port < 1024 || port > 65535 || len(username) < 16 || len(password) < 24 {
		return nil, errors.New("invalid parameters")
	}
	var entries []map[string]any
	if err := json.Unmarshal([]byte(outboundJSON), &entries); err != nil || len(entries) < 1 || len(entries) > 2 {
		return nil, errors.New("invalid outbound")
	}
	for i, e := range entries {
		t, _ := e["type"].(string)
		tag, _ := e["tag"].(string)
		if i == 0 && (tag != "proxy" || (t != "anytls" && t != "tuic" && t != "shadowsocks" && t != "mieru" && t != "naive" && t != "trusttunnel" && t != "shadowquic" && t != "sudoku" && t != "wstunnel")) {
			return nil, errors.New("invalid final outbound")
		}
		if i == 1 && (t != "shadowtls" || tag != "carrier") {
			return nil, errors.New("invalid carrier")
		}
		if len(entries) == 2 && i == 0 && (t != "shadowsocks" || e["detour"] != "carrier") {
			return nil, errors.New("invalid chain")
		}
		if len(entries) == 1 && (t == "shadowsocks" || e["detour"] != nil) {
			return nil, errors.New("invalid single outbound")
		}
		if i == 1 && e["detour"] != nil {
			return nil, errors.New("invalid carrier detour")
		}
		// Native safety boundary: Kotlin resolves the selected endpoint on a
		// verified underlying network. No implicit DNS or supplied protect path.
		host, _ := e["server"].(string)
		if net.ParseIP(host) == nil {
			return nil, errors.New("server must be an IP")
		}
		if protectPath != "" && e["detour"] == nil {
			e["protect_path"] = protectPath
		}
		if e["detour"] == nil && t != "shadowsocks" && t != "mieru" && t != "sudoku" {
			tls, ok := e["tls"].(map[string]any)
			if !ok || tls["enabled"] != true || tls["insecure"] == true {
				return nil, errors.New("verified TLS required")
			}
		}
	}
	cfg := map[string]any{
		"log":       map[string]any{"disabled": true},
		"inbounds":  []any{map[string]any{"type": "socks", "tag": "bridge", "listen": "127.0.0.1", "listen_port": port, "users": []any{map[string]any{"username": username, "password": password}}}},
		"outbounds": entries,
		"route":     map[string]any{"final": "proxy"},
	}
	data, err := json.Marshal(cfg)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(RegistryContext(context.Background()))
	var options option.Options
	if err = options.UnmarshalJSONContext(ctx, data); err != nil {
		cancel()
		return nil, fmt.Errorf("invalid bridge config: %w", err)
	}
	instance, err := box.New(box.Options{Options: options, Context: ctx})
	if err != nil {
		cancel()
		return nil, err
	}
	if err = instance.Start(); err != nil {
		_ = instance.Close()
		cancel()
		return nil, err
	}
	return &Session{instance: instance, cancel: cancel}, nil
}
func (s *Session) Close() { s.once.Do(func() { _ = s.instance.Close(); s.cancel() }) }
