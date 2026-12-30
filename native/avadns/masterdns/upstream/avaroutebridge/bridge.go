// AvaRoute adapter for the MIT-licensed MasterDnsVPN 7198b45b86c7def2e226e41bcca3eca8ca2ea502.
// No RawlineMobile code is copied.
package avaroutebridge

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/netip"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode"

	"masterdnsvpn-go/internal/client"
	"masterdnsvpn-go/internal/config"
	"masterdnsvpn-go/internal/logger"
	"masterdnsvpn-go/internal/security"
)

type profile struct {
	Type            string                     `json:"type"`
	Domain          string                     `json:"domain"`
	Key             string                     `json:"mkey"`
	Encryption      *int                       `json:"encryption"`
	Resolvers       []string                   `json:"resolvers"`
	SystemResolvers []string                   `json:"system_resolvers"`
	Options         map[string]json.RawMessage `json:"options"`
}

var errProfile = errors.New("masterdns: invalid or unsupported profile")

func safeSecret(s string, max int) bool {
	return len(s) > 0 && len(s) <= max && strings.TrimSpace(s) == s &&
		strings.IndexFunc(s, func(r rune) bool { return unicode.IsControl(r) || unicode.In(r, unicode.Cf) }) < 0
}

func parse(data []byte, protectPath string, port int, user, pass string) (config.ClientConfig, error) {
	return parseWithPolicy(data, protectPath, port, user, pass, false)
}
func parseWithPolicy(data []byte, protectPath string, port int, user, pass string, desktop bool) (config.ClientConfig, error) {
	cfg := config.DefaultClientConfig()
	if len(data) == 0 || len(data) > 65536 || port < 1 || port > 65535 || !safeSecret(user, 255) || !safeSecret(pass, 255) ||
		(!desktop && protectPath == "") || len(protectPath) > 107 || strings.ContainsAny(protectPath, "\x00\r\n") {
		return cfg, errProfile
	}
	var p profile
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if d.Decode(&p) != nil || d.Decode(new(any)) != io.EOF || (p.Type != "" && p.Type != "masterdns" && p.Type != "stormdns") ||
		p.Encryption == nil || (*p.Encryption != 1 && (*p.Encryption < 3 || *p.Encryption > 5)) || !safeSecret(p.Key, 4096) {
		return cfg, errProfile
	}
	domainSeen := map[string]bool{}
	for _, item := range strings.Split(p.Domain, ",") {
		domain := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(item), "."))
		if !validDomain(domain) || domainSeen[domain] {
			return cfg, errProfile
		}
		domainSeen[domain] = true
		cfg.Domains = append(cfg.Domains, domain)
	}
	if len(cfg.Domains) == 0 || len(cfg.Domains) > 8 {
		return cfg, errProfile
	}
	list := p.Resolvers
	if len(list) == 0 {
		list = p.SystemResolvers
	}
	if len(list) < 1 || len(list) > 16 {
		return cfg, errProfile
	}
	seen := map[netip.AddrPort]bool{}
	cfg.ResolverMap = map[string]int{}
	for _, text := range list {
		ap, err := netip.ParseAddrPort(text)
		if err != nil {
			a, e := netip.ParseAddr(text)
			if e != nil {
				return cfg, errProfile
			}
			ap = netip.AddrPortFrom(a, 53)
		}
		ip := ap.Addr().Unmap()
		if ip.Zone() != "" || ip.IsUnspecified() || ip.IsMulticast() || ap.Port() == 0 {
			return cfg, errProfile
		}
		ap = netip.AddrPortFrom(ip, ap.Port())
		if seen[ap] {
			continue
		}
		seen[ap] = true
		cfg.Resolvers = append(cfg.Resolvers, config.ResolverAddress{IP: ip.String(), Port: int(ap.Port())})
		cfg.ResolverMap[ip.String()] = int(ap.Port())
	}
	cfg.ProtocolType = "SOCKS5"
	cfg.ListenIP = "127.0.0.1"
	cfg.ListenPort = port
	cfg.SOCKS5Auth = true
	cfg.SOCKS5User = user
	cfg.SOCKS5Pass = pass
	cfg.FDControlUnixSocket = protectPath
	cfg.EncryptionKey = p.Key
	cfg.DataEncryptionMethod = *p.Encryption
	// Embedded client must not persist configuration, credentials, cache, logs, or
	// ranked/scanned DNS endpoints. Never enable the interactive stdin reader.
	cfg.LocalDNSEnabled = false
	cfg.LocalDNSCachePersist = false
	cfg.AutoSaveRankedResolvers = false
	cfg.SaveMTUServersToFile = false
	cfg.InteractiveStatsEnabled = false
	cfg.LogLevel = "ERROR"
	cfg.RX_TX_Workers = 2
	cfg.TunnelProcessWorkers = 2
	cfg.MaxActiveResolvers = min(8, len(cfg.Resolvers)*len(cfg.Domains))
	cfg.MTUTestParallelism = min(8, len(cfg.Resolvers)*len(cfg.Domains))
	// The single-port CottenRouter multiplexer can accept the MTU probe
	// but fail burst qualification. Avoid that optional test by default.
	cfg.MicroBurstTestEnabled = false
	cfg.EmbeddedResolverTransport = "udp"
	cfg.MicroBurstParallelism = 4
	cfg.MTUTestTimeout = 1.5
	cfg.MTUTestRetries = 1
	seenOptions := map[string]bool{}
	for name, value := range p.Options {
		canonical := strings.ToUpper(name)
		if seenOptions[canonical] {
			return cfg, errProfile
		}
		seenOptions[canonical] = true
		switch canonical {
		case "MICRO_BURST_TEST_ENABLED":
			var enabled *bool
			if json.Unmarshal(value, &enabled) != nil || enabled == nil {
				return cfg, errProfile
			}
			cfg.MicroBurstTestEnabled = *enabled
		case "RESOLVER_TRANSPORT":
			var transport *string
			if json.Unmarshal(value, &transport) != nil || transport == nil || (*transport != "udp" && *transport != "tcp") {
				return cfg, errProfile
			}
			cfg.EmbeddedResolverTransport = *transport
		case "BASE_ENCODE_DATA":
			if json.Unmarshal(value, &cfg.BaseEncodeData) != nil {
				return cfg, errProfile
			}
		case "UPLOAD_COMPRESSION_TYPE", "DOWNLOAD_COMPRESSION_TYPE":
			var n int
			if json.Unmarshal(value, &n) != nil || n < 0 || n > 3 {
				return cfg, errProfile
			}
			if strings.ToUpper(name) == "UPLOAD_COMPRESSION_TYPE" {
				cfg.UploadCompressionType = n
			} else {
				cfg.DownloadCompressionType = n
			}
		case "RESOLVER_BALANCING_STRATEGY":
			var n int
			if json.Unmarshal(value, &n) != nil || n < 0 || n > 9 {
				return cfg, errProfile
			}
			cfg.ResolverBalancingStrategy = n
		default:
			return cfg, errProfile
		}
	}
	if cfg.EmbeddedResolverTransport == "tcp" && cfg.MicroBurstTestEnabled {
		return cfg, errProfile
	}
	// Requalification uses the same optional UDP burst technique; honor the
	// multiplex-safe selection throughout the session, not only startup.
	cfg.RecheckBurstTestEnabled = cfg.MicroBurstTestEnabled
	return cfg, nil
}

func validDomain(s string) bool {
	if len(s) < 3 || len(s) > 200 || !strings.Contains(s, ".") {
		return false
	}
	for _, label := range strings.Split(s, ".") {
		if len(label) < 1 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for _, c := range label {
			if !((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-') {
				return false
			}
		}
	}
	return true
}

type session struct {
	cancel context.CancelFunc
	done   chan struct{}
	once   sync.Once
}

func (s *session) Close() error {
	s.once.Do(s.cancel)
	<-s.done
	return nil
}

// Start only succeeds when the upstream client has authenticated its tunnel
// and created its own SOCKS5 listener. The ready signal originates inside the
// upstream runtime, never an arbitrary process already bound on this port.
func Start(ctx context.Context, data []byte, protectPath string, port int, user, password string) (io.Closer, error) {
	return start(ctx, data, protectPath, port, user, password, false)
}

// Explicit desktop entrypoint. The Android and existing protected APIs never
// accept an empty protection path.
func StartDesktop(ctx context.Context, data []byte, port int, user, password string) (io.Closer, error) {
	if runtime.GOOS != "darwin" {
		return nil, errProfile
	}
	return start(ctx, data, "", port, user, password, true)
}
func start(ctx context.Context, data []byte, protectPath string, port int, user, password string, desktop bool) (io.Closer, error) {
	if ctx == nil || ctx.Err() != nil {
		return nil, errors.New("masterdns: canceled")
	}
	cfg, err := parseWithPolicy(data, protectPath, port, user, password, desktop)
	if err != nil {
		return nil, err
	}
	codec, err := security.NewCodec(cfg.DataEncryptionMethod, cfg.EncryptionKey)
	if err != nil {
		return nil, errProfile
	}
	// Zero value logger has no writers. It suppresses domains, resolver addresses,
	// destination names, and errors rather than copying CLI logs to the app.
	c := client.New(cfg, &logger.Logger{}, codec)
	if c.BuildConnectionMap() != nil {
		c.Close()
		return nil, errProfile
	}
	ready := make(chan struct{})
	c.SetEmbeddedReady(ready)
	runctx, cancel := context.WithCancel(ctx)
	s := &session{cancel: cancel, done: make(chan struct{})}
	go func() { defer close(s.done); _ = c.Run(runctx) }()
	timeout := time.NewTimer(45 * time.Second)
	defer timeout.Stop()
	select {
	case <-ready:
		if runctx.Err() != nil {
			s.Close()
			return nil, errors.New("masterdns: canceled")
		}
		select {
		case <-s.done:
			s.Close()
			return nil, errors.New("masterdns: core stopped")
		default:
		}
		return s, nil
	case <-s.done:
		s.Close()
		return nil, errors.New("masterdns: core stopped before session")
	case <-ctx.Done():
		s.Close()
		return nil, errors.New("masterdns: canceled")
	case <-timeout.C:
		s.Close()
		return nil, errors.New("masterdns: session startup timeout on selected DNS resolver")
	}
}
