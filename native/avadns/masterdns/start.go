// Package masterdns integrates the pinned official MasterDnsVPN client. StormDNS
// is a compatible share-URI variant of this wire protocol, not a second engine.
package masterdns

import (
	"context"
	"io"

	"masterdnsvpn-go/avaroutebridge"
)

func Start(ctx context.Context, configJSON []byte, protectPath string, port int, username, password string) (io.Closer, error) {
	return avaroutebridge.Start(ctx, configJSON, protectPath, port, username, password)
}
