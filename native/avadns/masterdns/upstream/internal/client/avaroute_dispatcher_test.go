package client

import (
	"context"
	"testing"
	"time"

	Enums "masterdnsvpn-go/internal/enums"
	"masterdnsvpn-go/internal/mlq"
)

// A pending keepalive must not be sent as someone else's orphan stream reset.
func TestAvaRouteOrphanAfterPingUsesOwnQueue(t *testing.T) {
	c := createTestClient(t)
	c.plannerQueue = make(chan plannerTask, 4)
	c.maxPackedBlocks = 1
	c.active_streams = map[uint16]*Stream_client{}
	ping := &Stream_client{client: c, StreamID: 0, txQueue: mlq.New[*clientStreamTXPacket](8)}
	c.active_streams[0] = ping
	c.bumpStreamSetVersion()
	if !ping.PushTXPacket(0, Enums.PACKET_PING, 7, 0, 0, 0, 0, []byte{}) {
		t.Fatal("ping not queued")
	}
	c.enqueueOrphanReset(Enums.PACKET_STREAM_RST, 99, 0)
	ctx, cancel := context.WithCancel(context.Background())
	c.asyncWG.Add(1)
	go c.asyncStreamDispatcher(ctx)
	defer func() { cancel(); c.asyncWG.Wait() }()
	select {
	case task := <-c.plannerQueue:
		if task.opts.PacketType != Enums.PACKET_STREAM_RST || task.opts.StreamID != 99 || task.selected != nil {
			t.Fatal("orphan reset was replaced by keepalive or given the wrong stream reference")
		}
	case <-time.After(time.Second):
		t.Fatal("dispatcher did not dequeue orphan")
	}
}
