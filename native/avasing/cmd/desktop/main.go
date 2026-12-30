// SPDX-License-Identifier: GPL-3.0-or-later
// Private stdin only. Reuse the Android engine's validated registration and
// authenticated loopback SOCKS bridge, without Android socket protection.
package main

import (
	"avaroute/avasing"
	"context"
	"encoding/json"
	"io"
	"net"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func run() error {
	raw, err := io.ReadAll(io.LimitReader(os.Stdin, 65537))
	if err != nil {
		return err
	}
	var req struct {
		Outbounds []map[string]any `json:"outbounds"`
		Port      int              `json:"port"`
		Username  string           `json:"username"`
		Password  string           `json:"password"`
	}
	if len(raw) > 65536 {
		return syscall.EINVAL
	}
	if err = json.Unmarshal(raw, &req); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	for _, outbound := range req.Outbounds {
		host, ok := outbound["server"].(string)
		if !ok {
			return syscall.EINVAL
		}
		ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
		if err != nil || len(ips) == 0 {
			return syscall.EINVAL
		}
		ip := ips[0].IP
		if ip.IsLoopback() || ip.IsUnspecified() || ip.IsLinkLocalUnicast() || ip.IsMulticast() {
			return syscall.EINVAL
		}
		outbound["server"] = ip.String()
	}
	cfg, err := json.Marshal(req.Outbounds)
	if err != nil {
		return err
	}
	session, err := avasing.Start(string(cfg), "", req.Port, req.Username, req.Password)
	if err != nil {
		return err
	}
	defer session.Close()
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGTERM, syscall.SIGINT)
	defer signal.Stop(stop)
	<-stop
	return nil
}
func main() {
	if run() != nil {
		os.Exit(1)
	}
}
