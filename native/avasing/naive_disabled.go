//go:build !with_naive_outbound

// SPDX-License-Identifier: GPL-3.0-or-later
package avasing

import (
	"github.com/sagernet/sing-box/adapter/inbound"
	"github.com/sagernet/sing-box/adapter/outbound"
)

func registerNaive(_ *inbound.Registry, _ *outbound.Registry) {}
