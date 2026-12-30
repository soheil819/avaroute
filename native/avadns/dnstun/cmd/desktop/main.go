// SPDX-License-Identifier: GPL-3.0-or-later
package main

import (
	engine "avaroute/avadns/dnstun"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

func run() error {
	raw, err := io.ReadAll(io.LimitReader(os.Stdin, 65537))
	if err != nil {
		return err
	}
	var req struct {
		Config   json.RawMessage `json:"config"`
		Port     int             `json:"port"`
		Username string          `json:"username"`
		Password string          `json:"password"`
	}
	if len(raw) > 65536 {
		return syscall.EINVAL
	}
	if err = json.Unmarshal(raw, &req); err != nil {
		return err
	}
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer cancel()
	var cfg map[string]any
	if json.Unmarshal(req.Config, &cfg) != nil {
		return syscall.EINVAL
	}
	if _, provided := cfg["resolver_ips"]; provided {
		return syscall.EINVAL
	}
	pins := map[string]string{}
	if entries, ok := cfg["resolvers"].([]any); ok {
		for _, item := range entries {
			text, ok := item.(string)
			if !ok {
				return syscall.EINVAL
			}
			if strings.HasPrefix(text, "https://") || strings.HasPrefix(text, "tls://") {
				u, e := url.Parse(text)
				if e != nil || u.User != nil || u.Hostname() == "" {
					return syscall.EINVAL
				}
				if net.ParseIP(u.Hostname()) != nil {
					continue
				}
				lookup, c := context.WithTimeout(ctx, 10*time.Second)
				ips, e := net.DefaultResolver.LookupIPAddr(lookup, u.Hostname())
				c()
				if e != nil || len(ips) == 0 {
					return syscall.EINVAL
				}
				ip := ips[0].IP
				if ip.IsLoopback() || ip.IsUnspecified() || ip.IsMulticast() || ip.IsLinkLocalUnicast() {
					return syscall.EINVAL
				}
				pins[text] = ip.String()
			}
		}
	}
	if len(pins) > 0 {
		cfg["resolver_ips"] = pins
	}
	data, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	sess, err := engine.Start(ctx, data, "", req.Port, req.Username, req.Password)
	if err != nil {
		return err
	}
	defer sess.Close()
	<-ctx.Done()
	return nil
}
func main() {
	if run() != nil {
		os.Exit(1)
	}
}
