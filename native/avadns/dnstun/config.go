// SPDX-License-Identifier: GPL-3.0-or-later
package dnstun

import (
	"bytes"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"github.com/net2share/vaydns/client"
	"github.com/net2share/vaydns/dns"
	"github.com/net2share/vaydns/turbotunnel"
	"io"
	"net"
	"net/url"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

var invalid = errors.New("invalid DNS tunnel profile")
var domainLabel = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$`)

type backendConfig struct {
	Type     string `json:"type"`
	User     string `json:"user"`
	Password string `json:"password"`
	PK       string `json:"pk"`
	Method   string `json:"method"`
}
type config struct {
	Type            string            `json:"type"`
	Domain          string            `json:"domain"`
	Pubkey          string            `json:"pubkey"`
	Resolvers       []string          `json:"resolvers"`
	SystemResolvers []string          `json:"system_resolvers"`
	ResolverIPs     map[string]string `json:"resolver_ips"`
	RecordType      string            `json:"record_type"`
	Compat          bool              `json:"dnstt_compat"`
	ClientIDSize    int               `json:"clientid_size"`
	IdleTimeout     string            `json:"idle_timeout"`
	Keepalive       string            `json:"keepalive"`
	Backend         backendConfig     `json:"backend"`
}
type resolver struct {
	kind, addr, authority, serverName string
	url                               *url.URL
	rootCAs                           *x509.CertPool
}
type profile struct {
	domain          dns.Name
	key             []byte
	wire            turbotunnel.WireConfig
	rrType          uint16
	maxQnameLen     int
	idle, keepalive time.Duration
	resolvers       []resolver
	backend         backendConfig
}

func validName(s string) bool {
	if len(s) == 0 || len(s) > 253 {
		return false
	}
	s = strings.TrimSuffix(s, ".")
	for _, label := range strings.Split(s, ".") {
		if !domainLabel.MatchString(label) {
			return false
		}
	}
	return true
}
func validIP(s string) bool {
	ip := net.ParseIP(s)
	return ip != nil && !ip.IsUnspecified() && !ip.IsMulticast() && (runtime.GOOS != "android" || !ip.IsLoopback())
}
func credential(s string) bool { return len(s) <= 255 && !strings.ContainsAny(s, "\x00\r\n") }
func resolverAddress(spec string, ips map[string]string) (resolver, error) {
	if len(spec) > 1024 || spec != strings.TrimSpace(spec) {
		return resolver{}, invalid
	}
	if strings.HasPrefix(spec, "https://") || strings.HasPrefix(spec, "tls://") {
		u, err := url.Parse(spec)
		if err != nil || u.User != nil || u.Fragment != "" || u.RawQuery != "" || u.Hostname() == "" || u.Opaque != "" {
			return resolver{}, invalid
		}
		if !validName(u.Hostname()) && net.ParseIP(u.Hostname()) == nil {
			return resolver{}, invalid
		}
		ip := u.Hostname()
		if !validIP(ip) {
			ip = ips[spec]
		}
		if !validIP(ip) {
			return resolver{}, invalid
		}
		port := u.Port()
		if port == "" {
			if u.Scheme == "https" {
				port = "443"
			} else {
				port = "853"
			}
		}
		n, e := strconv.Atoi(port)
		if e != nil || n < 1 || n > 65535 {
			return resolver{}, invalid
		}
		kind := "doh"
		if u.Scheme == "tls" {
			kind = "dot"
			if u.Path != "" || u.RawPath != "" {
				return resolver{}, invalid
			}
		} else if u.Path != "/dns-query" || u.RawPath != "" {
			return resolver{}, invalid
		}
		return resolver{kind: kind, addr: net.JoinHostPort(ip, port), authority: net.JoinHostPort(u.Hostname(), port), serverName: u.Hostname(), url: u}, nil
	}
	spec = strings.TrimPrefix(spec, "udp://")
	host, port, err := net.SplitHostPort(spec)
	if err != nil {
		host = strings.Trim(spec, "[]")
		port = "53"
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 || !validIP(host) {
		return resolver{}, invalid
	}
	return resolver{kind: "udp", addr: net.JoinHostPort(host, port)}, nil
}
func parseProfile(data []byte) (profile, error) {
	var c config
	var p profile
	if len(data) == 0 || len(data) > 32768 {
		return p, invalid
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if d.Decode(&c) != nil || d.Decode(new(any)) != io.EOF {
		return p, invalid
	}
	if (c.Type != "dnstt" && c.Type != "vaydns") || !validName(c.Domain) || len(c.Pubkey) != 64 {
		return p, invalid
	}
	key, e := hex.DecodeString(c.Pubkey)
	if e != nil {
		return p, invalid
	}
	zero := true
	for _, b := range key {
		zero = zero && b == 0
	}
	if zero {
		return p, invalid
	}
	p.key = key
	p.domain, e = dns.ParseName(strings.TrimSuffix(c.Domain, "."))
	if e != nil {
		return p, invalid
	}
	compat := c.Type == "dnstt" || c.Compat
	id := c.ClientIDSize
	rr := strings.ToLower(c.RecordType)
	if rr == "" {
		rr = "txt"
	}
	p.maxQnameLen = 101
	p.idle = client.DefaultIdleTimeout
	p.keepalive = client.DefaultKeepAlive
	if compat {
		if (id != 0 && id != 8) || rr != "txt" {
			return p, invalid
		}
		id = 8
		p.maxQnameLen = 253
		p.idle = 2 * time.Minute
		p.keepalive = 10 * time.Second
	} else if id == 0 {
		id = 2
	}
	if id < 1 || id > 8 {
		return p, invalid
	}
	p.wire = turbotunnel.WireConfig{ClientIDSize: id, Compat: compat}
	switch rr {
	case "txt", "cname", "a", "aaaa", "mx", "ns", "srv":
	default:
		return p, invalid
	}
	p.rrType, e = dns.ParseRecordType(rr)
	if e != nil {
		return p, invalid
	}
	if c.IdleTimeout != "" {
		p.idle, e = time.ParseDuration(c.IdleTimeout)
		if e != nil {
			return p, invalid
		}
	}
	if c.Keepalive != "" {
		p.keepalive, e = time.ParseDuration(c.Keepalive)
		if e != nil {
			return p, invalid
		}
	}
	if p.keepalive < time.Second || p.keepalive > time.Minute || p.idle <= p.keepalive || p.idle > 10*time.Minute {
		return p, invalid
	}
	list := c.Resolvers
	if len(list) == 0 {
		list = c.SystemResolvers
	}
	if len(list) == 0 || len(list) > 8 {
		return p, invalid
	}
	for _, spec := range list {
		r, e := resolverAddress(spec, c.ResolverIPs)
		if e != nil {
			return p, e
		}
		p.resolvers = append(p.resolvers, r)
	}
	if (c.Backend.Type != "socks" && c.Backend.Type != "socks5" && c.Backend.Type != "") || c.Backend.PK != "" || c.Backend.Method != "" || !credential(c.Backend.User) || !credential(c.Backend.Password) || (c.Backend.User == "") != (c.Backend.Password == "") {
		return p, invalid
	}
	p.backend = c.Backend
	return p, nil
}
