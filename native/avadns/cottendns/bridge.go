// SPDX-License-Identifier: GPL-3.0-or-later
// AvaRoute embedding of official CottenDNS (see README and upstream LICENSE).
package cottendns

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net"
	"net/netip"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode"

	"cottendns-go/internal/client"
	"cottendns-go/internal/config"
	"cottendns-go/internal/logger"
	"cottendns-go/internal/security"
	"github.com/BurntSushi/toml"
)

type profile struct {
	Type            string         `json:"type"`
	Domain          string         `json:"domain"`
	Key             string         `json:"mkey"`
	Encryption      *int           `json:"encryption"`
	Resolvers       []string       `json:"resolvers"`
	SystemResolvers []string       `json:"system_resolvers"`
	Options         map[string]any `json:"options"`
}

const startupTimeout = 35 * time.Second

// Restrict advanced options to bounded tuning knobs, never paths, endpoints,
// listener identity, DNS discovery, or unprotected transports.
var integerOptions = map[string][2]int64{
	"MIN_UPLOAD_MTU": {32, 512}, "MAX_UPLOAD_MTU": {32, 512}, "MIN_DOWNLOAD_MTU": {64, 4096}, "MAX_DOWNLOAD_MTU": {64, 4096},
	"RESOLVER_UDP_CONNECTION_POOL_SIZE": {1, 128}, "STREAM_QUEUE_INITIAL_CAPACITY": {8, 512}, "ORPHAN_QUEUE_INITIAL_CAPACITY": {4, 128},
	"DNS_RESPONSE_FRAGMENT_STORE_CAPACITY": {16, 1024}, "MTU_BACKGROUND_PARALLELISM": {1, 8}, "QNAME_LABEL_LENGTH": {1, 63},
	"MTU_PROBE_SAMPLES": {1, 4}, "EDNS_UDP_SIZE": {512, 4096},
}
var numberOptions = map[string][2]float64{
	"MTU_TEST_TIMEOUT_RESOLVERS": {0.25, 8}, "MTU_TEST_TIMEOUT_LOGS": {0.25, 8}, "SOCKS_UDP_ASSOCIATE_READ_TIMEOUT_SECONDS": {1, 300},
	"MTU_MAX_LOSS": {0, 1}, "MTU_GROUP_GAP_RATIO": {0, 1},
}
var boolOptions = map[string]bool{
	"LEGACY_SESSION_ID": true, "FAST_CONNECT": true, "ADAPTIVE_DUPLICATION": true, "DNS_EDNS_COOKIE": true, "MTU_ADAPTIVE_GROUPING": true,
}
var enumOptions = map[string][]string{
	"STARTUP_MODE": {"resolvers"}, "CONFIG_PRESET": {"default", "speed", "survival", "tcp-survival"}, "TUNNEL_MODE": {"legacy", "cottenmax"},
	"RESOLVER_IP_MODE": {"auto", "dual", "ipv4", "ipv6"}, "RESOLVER_TRANSPORT": {"auto", "udp", "tcp"},
}

func cleanCredential(s string, min, max int) bool {
	return len(s) >= min && len(s) <= max && strings.TrimSpace(s) == s && strings.IndexFunc(s, unicode.IsControl) == -1
}
func validDomain(s string) bool {
	if len(s) < 1 || len(s) > 253 || net.ParseIP(s) != nil || !strings.Contains(s, ".") {
		return false
	}
	for _, label := range strings.Split(s, ".") {
		if len(label) < 1 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for _, c := range label {
			if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-') {
				return false
			}
		}
	}
	return true
}
func resolverAddresses(raw []string) ([]config.ResolverAddress, error) {
	if len(raw) < 1 || len(raw) > 16 {
		return nil, errors.New("explicit resolver required (1..16)")
	}
	seen := map[string]bool{}
	out := make([]config.ResolverAddress, 0, len(raw))
	for _, entry := range raw {
		entry = strings.TrimPrefix(strings.TrimSpace(entry), "udp://")
		ipLiteral, err := netip.ParseAddr(strings.Trim(entry, "[]"))
		port := 53
		if err != nil {
			host, p, e := net.SplitHostPort(entry)
			if e != nil {
				return nil, errors.New("literal resolver IP required")
			}
			ipLiteral, err = netip.ParseAddr(host)
			port, e = strconv.Atoi(p)
			if e != nil || port < 1 || port > 65535 {
				return nil, errors.New("invalid resolver port")
			}
		}
		if err != nil || !ipLiteral.IsValid() || ipLiteral.Zone() != "" || ipLiteral.IsUnspecified() || ipLiteral.IsMulticast() || ipLiteral == netip.MustParseAddr("255.255.255.255") {
			return nil, errors.New("invalid resolver IP")
		}
		ipLiteral = ipLiteral.Unmap()
		if runtime.GOOS == "android" && (ipLiteral.IsLoopback() || ipLiteral.IsLinkLocalUnicast() || ipLiteral.IsLinkLocalMulticast()) {
			return nil, errors.New("resolver address cannot be loopback or link-local")
		}
		ip := ipLiteral.String()
		key := net.JoinHostPort(ip, strconv.Itoa(port))
		if !seen[key] {
			out = append(out, config.ResolverAddress{IP: ip, Port: port})
			seen[key] = true
		}
	}
	return out, nil
}
func normalizeOptions(input map[string]any) (map[string]any, error) {
	out := map[string]any{}
	for name, value := range input {
		name = strings.ToUpper(name)
		if _, ok := out[name]; ok {
			return nil, errors.New("duplicate CottenDNS option")
		}
		switch {
		case integerOptions[name] != [2]int64{}:
			num, ok := value.(json.Number)
			if !ok {
				return nil, errors.New("invalid numeric CottenDNS option")
			}
			f, e := num.Float64()
			limits := integerOptions[name]
			if e != nil || math.IsNaN(f) || math.IsInf(f, 0) || math.Trunc(f) != f || f < float64(limits[0]) || f > float64(limits[1]) {
				return nil, errors.New("out-of-range CottenDNS option")
			}
			out[name] = int64(f)
		case numberOptions[name] != [2]float64{}:
			num, ok := value.(json.Number)
			if !ok {
				return nil, errors.New("invalid numeric CottenDNS option")
			}
			f, e := num.Float64()
			limits := numberOptions[name]
			if e != nil || math.IsNaN(f) || math.IsInf(f, 0) || f < limits[0] || f > limits[1] {
				return nil, errors.New("out-of-range CottenDNS option")
			}
			out[name] = f
		case boolOptions[name]:
			b, ok := value.(bool)
			if !ok {
				return nil, errors.New("invalid boolean CottenDNS option")
			}
			out[name] = b
		case enumOptions[name] != nil:
			s, ok := value.(string)
			if !ok {
				return nil, errors.New("invalid CottenDNS option")
			}
			s = strings.ToLower(s)
			allowed := false
			for _, v := range enumOptions[name] {
				if s == v {
					allowed = true
				}
			}
			if !allowed {
				return nil, errors.New("unsupported CottenDNS mode")
			}
			out[name] = s
		case name == "COTTENMAX_SERVER_PUBLIC_KEY":
			key, ok := value.(string)
			if !ok {
				return nil, errors.New("invalid CottenMax server public key")
			}
			decoded, e := base64.StdEncoding.DecodeString(key)
			if e != nil || len(decoded) != 32 {
				return nil, errors.New("invalid CottenMax server public key")
			}
			out[name] = key
		case name == "QUERY_TYPES":
			a, ok := value.([]any)
			if !ok || len(a) < 1 || len(a) > 6 {
				return nil, errors.New("invalid CottenDNS query types")
			}
			types := []string{}
			for _, v := range a {
				s, ok := v.(string)
				if !ok {
					return nil, errors.New("invalid CottenDNS query types")
				}
				s = strings.ToUpper(s)
				switch s {
				case "TXT", "A", "AAAA", "CNAME", "MX", "NULL":
					types = append(types, s)
				default:
					return nil, errors.New("unsupported CottenDNS query type")
				}
			}
			out[name] = types
		default:
			return nil, errors.New("unsupported CottenDNS option")
		}
	}
	return out, nil
}
func configFromJSON(data []byte, port int, username, password string) (config.ClientConfig, error) {
	var zero config.ClientConfig
	if len(data) < 2 || len(data) > 32768 || port < 1024 || port > 65535 || !cleanCredential(username, 16, 255) || !cleanCredential(password, 24, 255) {
		return zero, errors.New("invalid CottenDNS bridge parameters")
	}
	var p profile
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	d.UseNumber()
	if err := d.Decode(&p); err != nil {
		return zero, errors.New("invalid CottenDNS profile")
	}
	if err := d.Decode(new(any)); err != io.EOF {
		return zero, errors.New("trailing CottenDNS profile data")
	}
	if p.Type != "" && p.Type != "cottendns" || !cleanCredential(p.Key, 1, 2048) {
		return zero, errors.New("invalid CottenDNS domain/key/encryption")
	}
	domains := strings.FieldsFunc(p.Domain, func(r rune) bool { return r == ',' || r == ' ' })
	if len(domains) < 1 || len(domains) > 8 {
		return zero, errors.New("invalid CottenDNS domain list")
	}
	for i, domain := range domains {
		domains[i] = strings.TrimSuffix(domain, ".")
		if !validDomain(domains[i]) {
			return zero, errors.New("invalid CottenDNS domain")
		}
	}
	raw := p.Resolvers
	if len(raw) == 0 {
		raw = p.SystemResolvers
	}
	resolvers, err := resolverAddresses(raw)
	if err != nil {
		return zero, err
	}
	opts, err := normalizeOptions(p.Options)
	if err != nil {
		return zero, err
	}
	mode := config.TunnelLegacy
	if explicit, ok := opts["TUNNEL_MODE"].(string); ok {
		mode = explicit
	}
	if mode == config.TunnelLegacy && p.Encryption == nil {
		return zero, errors.New("legacy CottenDNS encryption is required")
	}
	if p.Encryption != nil {
		// Explicit legacy XOR is supported for old server contracts only.
		// Never infer it, probe other methods, accept plaintext/unauthenticated
		// ChaCha20, or downgrade an AES-GCM profile after a failed handshake.
		switch *p.Encryption {
		case 1, 3, 4, 5:
			opts["DATA_ENCRYPTION_METHOD"] = *p.Encryption
		default:
			return zero, errors.New("unsupported CottenDNS encryption method")
		}
	}
	// CottenMax uses its own ephemeral authenticated X25519/Ed25519 wire
	// mode and existing shared secret, not the legacy encryption-method ID.
	// If its link omits a method, retain the upstream internal config default.
	if mode == config.TunnelLegacy && opts["COTTENMAX_SERVER_PUBLIC_KEY"] != nil {
		return zero, errors.New("CottenMax pin on legacy profile")
	}

	// Mobile-safe defaults; user tuning cannot alter these identity/policy keys.
	for k, v := range map[string]any{
		"DOMAINS": domains, "ENCRYPTION_KEY": p.Key,
		"PROTOCOL_TYPE": "SOCKS5", "LISTEN_IP": "127.0.0.1", "LISTEN_PORT": port, "SOCKS5_AUTH": true, "SOCKS5_USER": username, "SOCKS5_PASS": password,
		"LOCAL_DNS_ENABLED": false, "LOCAL_DNS_CACHE_PERSIST_TO_FILE": false, "RESOLVER_DISCOVERY_ENABLED": false,
		"LOG_TO_FILE": false, "LOG_LEVEL": "ERROR", "STARTUP_MODE": "resolvers", "TUNNEL_MODE": mode,
		"RESOLVER_TLS_INSECURE_SKIP_VERIFY": false, "RESOLVER_HTTP3_FALLBACK": false,
		"RX_TX_WORKERS": 2, "TUNNEL_PROCESS_WORKERS": 2,
	} {
		opts[k] = v
	}
	if _, ok := opts["FAST_CONNECT"]; !ok {
		opts["FAST_CONNECT"] = true
	}
	if _, ok := opts["RESOLVER_TRANSPORT"]; !ok {
		opts["RESOLVER_TRANSPORT"] = "auto"
	}
	var b bytes.Buffer
	if err = toml.NewEncoder(&b).Encode(opts); err != nil {
		return zero, errors.New("invalid CottenDNS options")
	}
	cfg, err := config.LoadEmbeddedClientConfig(b.String(), resolvers)
	if err != nil {
		return zero, errors.New("CottenDNS options rejected by core")
	}
	if p.Encryption != nil && cfg.DataEncryptionMethod != *p.Encryption {
		return zero, errors.New("CottenDNS encryption method changed by core")
	}
	if cfg.TunnelMode != mode || cfg.ResolverDiscoveryEnabled || cfg.ListenIP != "127.0.0.1" || !cfg.SOCKS5Auth || cfg.LocalDNSEnabled || cfg.LogToFile {
		return zero, errors.New("invalid CottenDNS safety policy")
	}
	switch cfg.ResolverTransport {
	case "auto", "udp", "tcp":
	default:
		return zero, errors.New("unsupported resolver transport")
	}
	cfg.ApplyStartupModeMTU("resolvers")
	return cfg, nil
}

type session struct {
	cancel    context.CancelFunc
	done      chan struct{}
	result    error
	closeOnce sync.Once
}

func (s *session) Close() error {
	s.closeOnce.Do(s.cancel)
	<-s.done
	return s.result
}

// Start waits for upstream handshake and authenticated loopback listener. A
// resolver socket is never used until Android has positively acknowledged its
// protection FD. A blank protection address is accepted only on non-Android
// hosts for local interoperability testing.
func Start(ctx context.Context, configJSON []byte, protectPath string, port int, username, password string) (io.Closer, error) {
	cfg, err := configFromJSON(configJSON, port, username, password)
	if err != nil {
		return nil, err
	}
	if ctx == nil || ctx.Err() != nil {
		return nil, errors.New("cancelled CottenDNS startup")
	}
	if runtime.GOOS == "android" && protectPath == "" {
		return nil, errors.New("socket protection required")
	}
	if len(protectPath) > 100 || strings.IndexByte(protectPath, 0) >= 0 {
		return nil, errors.New("invalid protect address")
	}
	codec, err := security.NewCodec(cfg.DataEncryptionMethod, cfg.EncryptionKey)
	if err != nil {
		return nil, errors.New("invalid CottenDNS encryption")
	}
	log := logger.New("CottenDNS", "ERROR")
	log.SwapConsoleWriter(io.Discard)
	app := client.New(cfg, log, codec)
	app.SetEmbeddedSocketControl(func(network, address string, raw syscall.RawConn) error {
		if protectPath == "" {
			return nil
		} // host-only fixture
		var protectionErr error
		err := raw.Control(func(fd uintptr) { protectionErr = protectFD(protectPath, int(fd)) })
		if err != nil {
			return err
		}
		return protectionErr
	})
	if err := app.BuildConnectionMap(); err != nil {
		return nil, errors.New("CottenDNS resolver map rejected")
	}
	runCtx, cancel := context.WithCancel(ctx)
	s := &session{cancel: cancel, done: make(chan struct{})}
	go func() {
		err := app.Run(runCtx)
		if err != nil {
			s.result = errors.New("CottenDNS session failed")
		}
		close(s.done)
	}()
	timer := time.NewTimer(startupTimeout)
	defer timer.Stop()
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-s.done:
			_ = s.Close()
			return nil, errors.New("CottenDNS runtime stopped before readiness")
		case <-ctx.Done():
			_ = s.Close()
			return nil, ctx.Err()
		case <-timer.C:
			_ = s.Close()
			return nil, errors.New("CottenDNS session or SOCKS readiness timed out")
		case <-ticker.C:
			if app.EmbeddedReady() {
				return s, nil
			}
		}
	}
}
