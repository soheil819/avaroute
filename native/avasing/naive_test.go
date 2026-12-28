//go:build with_naive_outbound

// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
	"time"
)

// The official sing-box Naive server and official Chromium-based client
// exchange real HTTP traffic over a local, verified TLS connection.
func TestNaiveRoundTrip(t *testing.T) {
	for _, quic := range []bool{false, true} {
		name := "h2"
		network := "tcp"
		if quic {
			name = "h3"
			network = "udp"
		}
		t.Run(name, func(t *testing.T) {
			cp, kp, _ := cert(t)
			origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "naive-ok") }))
			defer origin.Close()
			port := freePort(t, network)
			startSynthetic(t, []any{map[string]any{"type": "naive", "tag": "server", "listen": "127.0.0.1", "listen_port": port, "network": network, "users": []any{map[string]any{"username": "fixture", "password": "synthetic-secret"}}, "tls": map[string]any{"enabled": true, "certificate": cp, "key": kp}}})
			data, _ := json.Marshal([]any{map[string]any{"type": "naive", "tag": "proxy", "server": "127.0.0.1", "server_port": port, "username": "fixture", "password": "synthetic-secret", "quic": quic, "tls": map[string]any{"enabled": true, "server_name": "localhost", "certificate": cp, "insecure": false}}})
			bp := freePort(t, "tcp")
			user := "synthetic-user-1234"
			password := "synthetic-password-very-long"
			b, err := Start(string(data), "", bp, user, password)
			if err != nil {
				t.Fatal(err)
			}
			defer b.Close()
			proxy := &url.URL{Scheme: "socks5", Host: "127.0.0.1:" + strconv.Itoa(bp), User: url.UserPassword(user, password)}
			httpClient := http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxy)}, Timeout: 12 * time.Second}
			res, err := httpClient.Get(origin.URL)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			body, err := io.ReadAll(res.Body)
			if err != nil || string(body) != "naive-ok" {
				t.Fatalf("invalid response: %v", err)
			}
		})
	}
}

// Regression for an otherwise valid credentials pair with a colon in the
// username: the official server must split HTTP Basic at the first colon.
// This compares the same verified TLS endpoint and password in both cases.
func TestNaiveHTTPBasicCredentials(t *testing.T) {
	for _, tc := range []struct {
		name, userName string
		wantOK         bool
	}{
		{"colon_free", "sb_naive_42", true},
		{"colon_in_user", "sb:naive:42", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cp, kp, _ := cert(t)
			origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "naive-ok") }))
			defer origin.Close()
			port := freePort(t, "tcp")
			startSynthetic(t, []any{map[string]any{"type": "naive", "tag": "server", "listen": "127.0.0.1", "listen_port": port, "network": "tcp", "users": []any{map[string]any{"username": tc.userName, "password": "synthetic-secret"}}, "tls": map[string]any{"enabled": true, "certificate": cp, "key": kp}}})
			data, _ := json.Marshal([]any{map[string]any{"type": "naive", "tag": "proxy", "server": "127.0.0.1", "server_port": port, "username": tc.userName, "password": "synthetic-secret", "tls": map[string]any{"enabled": true, "server_name": "localhost", "certificate": cp, "insecure": false}}})
			bp := freePort(t, "tcp")
			user, password := "synthetic-user-1234", "synthetic-password-very-long"
			b, err := Start(string(data), "", bp, user, password)
			if err != nil {
				t.Fatal(err)
			}
			defer b.Close()
			proxy := &url.URL{Scheme: "socks5", Host: "127.0.0.1:" + strconv.Itoa(bp), User: url.UserPassword(user, password)}
			client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxy)}, Timeout: 12 * time.Second}
			res, err := client.Get(origin.URL)
			if !tc.wantOK {
				if res != nil {
					res.Body.Close()
				}
				if err == nil {
					t.Fatal("unexpectedly accepted colon-bearing username")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			body, err := io.ReadAll(res.Body)
			if err != nil || string(body) != "naive-ok" {
				t.Fatalf("invalid response: %v", err)
			}
		})
	}
}
