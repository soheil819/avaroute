package xray

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
)

func TestAvaTunPingModes(t *testing.T) {
	for _, tc := range []struct {
		method, mode string
		count, peers int
	}{
		{http.MethodGet, "keepalive", 2, 1}, {http.MethodHead, "double", 2, 2}, {http.MethodGet, "single", 1, 1},
	} {
		t.Run(tc.method+"/"+tc.mode, func(t *testing.T) {
			var mu sync.Mutex
			var requests int
			peers := map[string]bool{}
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != tc.method {
					t.Error("wrong method")
				}
				mu.Lock()
				requests++
				peers[r.RemoteAddr] = true
				mu.Unlock()
				fmt.Fprintln(w, "pong")
			}))
			defer server.Close()
			results, err := PingBatchCustom([]PingBatchItem{{XrayJSON: `{"outbounds":[{"protocol":"freedom","tag":"direct"}]}`, OutboundTag: "direct"}}, 5, server.URL, tc.method, tc.mode)
			if err != nil || len(results) != 1 || !results[0].Success {
				t.Fatalf("probe failed: %v %v", results, err)
			}
			mu.Lock()
			defer mu.Unlock()
			if requests != tc.count || len(peers) != tc.peers {
				t.Fatalf("requests %d peers %d", requests, len(peers))
			}
		})
	}
}

func TestAvaTunPingHTTPStatus(t *testing.T) {
	for _, tc := range []struct {
		path    string
		status  int
		success bool
	}{
		{"/custom", 200, true}, {"/custom", 302, true},
		{"/custom", 403, false}, {"/custom", 500, false},
		{"/generate_204", 204, true}, {"/generate_204", 200, false},
	} {
		t.Run(fmt.Sprintf("%s/%d", tc.path, tc.status), func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(tc.status) }))
			defer server.Close()
			results, err := PingBatchCustom([]PingBatchItem{{XrayJSON: `{"outbounds":[{"protocol":"freedom","tag":"direct"}]}`, OutboundTag: "direct"}}, 5, server.URL+tc.path, http.MethodGet, "single")
			if err != nil || len(results) != 1 || results[0].Success != tc.success {
				t.Fatalf("status %d: result %v err %v", tc.status, results, err)
			}
		})
	}
}
