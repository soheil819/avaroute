// SPDX-License-Identifier: GPL-3.0-or-later
package main

import (
	engine "avaroute/avadns/soar"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/signal"
	"syscall"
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
	sess, err := engine.Start(ctx, req.Config, "", req.Port, req.Username, req.Password)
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
