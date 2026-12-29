// SPDX-License-Identifier: GPL-3.0-or-later
// AvaRoute integration of the upstream Lantern Soar engine.
package soar

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/netip"
	"strings"
	"time"

	upstream "github.com/getlantern/soar"
)

type settings struct {
	Transport            string `json:"transport"`
	Discovery            *bool  `json:"discovery"`
	Country              string `json:"country"`
	DiscoveryWant        int    `json:"discoveryWant"`
	DiscoveryConcurrency int    `json:"discoveryConcurrency"`
	DiscoveryPaceMs      int    `json:"discoveryPaceMs"`
	SafeQName            int    `json:"safeQName"`
	MaxQName             int    `json:"maxQName"`
	MaxAnswer            int    `json:"maxAnswer"`
	HoldMs               int    `json:"holdMs"`
	MaxInflight          int    `json:"maxInflight"`
	MaxPathWindow        int    `json:"maxPathWindow"`
	MaxStreams           int    `json:"maxStreams"`
	StreamWindowKiB      int    `json:"streamWindowKiB"`
	SendBufferKiB        int    `json:"sendBufferKiB"`
	SessionIdleSeconds   int    `json:"sessionIdleSeconds"`
	DialTimeoutSeconds   int    `json:"dialTimeoutSeconds"`
}

type profile struct {
	Type            string   `json:"type"`
	Domain          string   `json:"domain"`
	Pubkey          string   `json:"pubkey"`
	ServerPublicKey string   `json:"server_public_key"`
	Resolvers       []string `json:"resolvers"`
	SystemResolvers []string `json:"system_resolvers"`
	Soar            settings `json:"soar"`
}

func parseResolver(raw string) (netip.AddrPort, error) {
	raw = strings.TrimPrefix(strings.TrimSpace(raw), "udp://")
	var addr netip.AddrPort
	if ip, err := netip.ParseAddr(raw); err == nil {
		addr = netip.AddrPortFrom(ip, 53)
	} else {
		var err error
		addr, err = netip.ParseAddrPort(raw)
		if err != nil {
			return netip.AddrPort{}, errors.New("Soar resolver must be a numeric IP or IP:port")
		}
	}
	ip := addr.Addr().Unmap()
	if !ip.IsValid() || ip.IsUnspecified() || ip.IsMulticast() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.Zone() != "" || addr.Port() == 0 {
		return netip.AddrPort{}, errors.New("invalid Soar resolver")
	}
	return netip.AddrPortFrom(ip, addr.Port()), nil
}

func resolverAddresses(raw []string) ([]string, map[netip.AddrPort]struct{}, error) {
	if len(raw) < 1 || len(raw) > 16 {
		return nil, nil, errors.New("Soar requires 1–16 explicit numeric resolvers")
	}
	addresses := make([]string, 0, len(raw))
	allow := make(map[netip.AddrPort]struct{}, len(raw))
	for _, item := range raw {
		addr, err := parseResolver(item)
		if err != nil {
			return nil, nil, err
		}
		if _, ok := allow[addr]; !ok {
			allow[addr] = struct{}{}
			addresses = append(addresses, addr.String())
		}
	}
	return addresses, allow, nil
}

func canonicalDomain(domain string) (string, error) {
	domain = strings.TrimSuffix(strings.TrimSpace(domain), ".")
	if len(domain) < 3 || len(domain) > 45 || !strings.Contains(domain, ".") {
		return "", errors.New("invalid Soar zone")
	}
	for _, label := range strings.Split(domain, ".") {
		if len(label) < 1 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return "", errors.New("invalid Soar zone label")
		}
		for _, c := range label {
			if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-') {
				return "", errors.New("invalid Soar zone label")
			}
		}
	}
	return strings.ToLower(domain), nil
}
func canonicalKey(value string) ([]byte, error) {
	value = strings.TrimSpace(value)
	key, err := base64.StdEncoding.Strict().DecodeString(value)
	if err != nil {
		key, err = base64.RawStdEncoding.Strict().DecodeString(value)
	}
	if err != nil {
		key, err = base64.RawURLEncoding.Strict().DecodeString(value)
	}
	if err != nil || len(key) != ed25519.PublicKeySize || bytes.Equal(key, make([]byte, ed25519.PublicKeySize)) {
		return nil, errors.New("Soar requires a base64 32-byte Ed25519 public key")
	}
	return key, nil
}
func bounded(value, min, max int) bool { return value == 0 || value >= min && value <= max }

func parseConfig(data []byte) (upstream.Config, map[netip.AddrPort]struct{}, time.Duration, error) {
	var p profile
	var zero upstream.Config
	if len(data) < 1 || len(data) > 32768 {
		return zero, nil, 0, errors.New("invalid Soar configuration length")
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&p); err != nil {
		return zero, nil, 0, errors.New("invalid Soar configuration")
	}
	if decoder.Decode(new(any)) != io.EOF {
		return zero, nil, 0, errors.New("unexpected extra Soar configuration")
	}
	if p.Type != "" && p.Type != "soar" {
		return zero, nil, 0, errors.New("invalid Soar engine type")
	}
	zone, err := canonicalDomain(p.Domain)
	if err != nil {
		return zero, nil, 0, err
	}
	keyString := p.Pubkey
	if keyString == "" {
		keyString = p.ServerPublicKey
	}
	key, err := canonicalKey(keyString)
	if err != nil {
		return zero, nil, 0, err
	}
	if p.Pubkey != "" && p.ServerPublicKey != "" {
		other, e := canonicalKey(p.ServerPublicKey)
		if e != nil || !bytes.Equal(key, other) {
			return zero, nil, 0, errors.New("conflicting Soar keys")
		}
	}
	raw := p.Resolvers
	if len(raw) == 0 {
		raw = p.SystemResolvers
	}
	addresses, allow, err := resolverAddresses(raw)
	if err != nil {
		return zero, nil, 0, err
	}
	// A WhiteDNS discovery request is confined to the validated resolver list.
	// The pinned upstream patch omits host/bundled/public/range candidates.
	// An explicit user override replaces the profile list even in this mode.
	s := p.Soar
	country := strings.ToUpper(s.Country)
	if country != "" && (len(country) != 2 || country[0] < 'A' || country[0] > 'Z' || country[1] < 'A' || country[1] > 'Z') {
		return zero, nil, 0, errors.New("invalid Soar discovery country")
	}
	if !bounded(s.DiscoveryWant, 1, 16) || !bounded(s.DiscoveryConcurrency, 1, 16) || !bounded(s.DiscoveryPaceMs, 1, 60000) {
		return zero, nil, 0, errors.New("Soar discovery settings out of range")
	}
	discovery := upstream.Discovery{
		Enabled:                s.Discovery != nil && *s.Discovery,
		Country:                country,
		Want:                   s.DiscoveryWant,
		Concurrency:            s.DiscoveryConcurrency,
		Pace:                   time.Duration(s.DiscoveryPaceMs) * time.Millisecond,
		ExplicitCandidatesOnly: true,
	}
	seeds := addresses
	if discovery.Enabled {
		// Use the first requested resolver immediately, and allow the official
		// discovery scheduler to authenticate the rest at the requested pace.
		// The independent FD protection hooks still enforce the complete list.
		seeds = addresses[:1]
		discovery.Candidates = addresses[1:]
	}
	transport := s.Transport
	switch transport {
	case "", "auto":
		transport = "auto"
	case "off", "udp":
		transport = "off"
	case "on":
	case "only", "tcp":
		transport = "only"
	default:
		return zero, nil, 0, errors.New("unsupported Soar transport")
	}
	if !bounded(s.SafeQName, 1, 253) || !bounded(s.MaxQName, 1, 253) || s.SafeQName != 0 && s.MaxQName != 0 && s.SafeQName > s.MaxQName || !bounded(s.MaxAnswer, 512, 1232) || !bounded(s.HoldMs, 1, 1500) || !bounded(s.MaxInflight, 1, 1024) || !bounded(s.MaxPathWindow, 1, 256) || !bounded(s.MaxStreams, 1, 256) || !bounded(s.StreamWindowKiB, 1, 1024) || !bounded(s.SendBufferKiB, 1, 512) || !bounded(s.SessionIdleSeconds, 1, 110) || !bounded(s.DialTimeoutSeconds, 1, 120) {
		return zero, nil, 0, errors.New("Soar advanced settings out of range")
	}
	seconds := s.DialTimeoutSeconds
	if seconds == 0 {
		seconds = 90
	}
	return upstream.Config{Zone: zone, ServerKey: ed25519.PublicKey(key), Resolvers: seeds, Discovery: discovery, SafeQName: s.SafeQName, MaxQName: s.MaxQName, MaxAnswer: s.MaxAnswer, MaxInflight: s.MaxInflight, MaxPathWindow: s.MaxPathWindow, MaxStreams: s.MaxStreams, StreamWindow: uint64(s.StreamWindowKiB) * 1024, SendBuffer: s.SendBufferKiB * 1024, Hold: time.Duration(s.HoldMs) * time.Millisecond, SessionIdle: time.Duration(s.SessionIdleSeconds) * time.Second, TCP: transport}, allow, time.Duration(seconds) * time.Second, nil
}
