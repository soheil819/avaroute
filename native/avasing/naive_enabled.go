//go:build with_naive_outbound

// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"github.com/sagernet/sing-box/adapter/inbound"
	"github.com/sagernet/sing-box/adapter/outbound"
	"github.com/sagernet/sing-box/protocol/naive"
	_ "github.com/sagernet/sing-box/protocol/naive/quic"
)

func registerNaive(in *inbound.Registry, out *outbound.Registry) {
	naive.RegisterInbound(in)
	naive.RegisterOutbound(out)
}
