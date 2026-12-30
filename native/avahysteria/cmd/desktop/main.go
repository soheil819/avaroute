// SPDX-License-Identifier: MIT
package main

import (
	"avaroute/avahysteria"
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
		Config   avahysteria.Profile `json:"config"`
		Port     int                 `json:"port"`
		Username string              `json:"username"`
		Password string              `json:"password"`
	}
	if len(raw) > 65536 {
		return syscall.EINVAL
	}
	if err = json.Unmarshal(raw, &req); err != nil {
		return err
	}
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer cancel()
	lookup, c := context.WithTimeout(ctx, 15*time.Second)
	ips, err := net.DefaultResolver.LookupIPAddr(lookup, req.Config.Address)
	c()
	if err != nil || len(ips) == 0 {
		return syscall.EINVAL
	}
	ip := ips[0].IP
	if ip.IsLoopback() || ip.IsUnspecified() || ip.IsLinkLocalUnicast() || ip.IsMulticast() {
		return syscall.EINVAL
	}
	req.Config.Address = ip.String()
	data, err := json.Marshal(req.Config)
	if err != nil {
		return err
	}
	session, err := avahysteria.Start(string(data), "", req.Port, req.Username, req.Password)
	if err != nil {
		return err
	}
	defer session.Close()
	<-ctx.Done()
	return nil
}
func main() {
	if run() != nil {
		os.Exit(1)
	}
}
