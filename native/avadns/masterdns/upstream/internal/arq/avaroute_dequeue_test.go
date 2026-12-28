package arq

import (
	"testing"
	"time"

	Enums "masterdnsvpn-go/internal/enums"
)

type immediateDequeueFixture struct {
	*MockPacketEnqueuer
	a    *ARQ
	sent int
}

func (f *immediateDequeueFixture) PushTXPacket(priority int, typ uint8, sn uint16, fragment uint8, total uint8, compression uint8, ttl time.Duration, payload []byte) bool {
	if typ == Enums.PACKET_STREAM_RESEND || typ == Enums.PACKET_STREAM_DATA {
		f.sent++
		// Represent a writer that takes the retransmit before Push returns.
		f.a.NoteTXPacketDequeued(typ, sn, fragment)
	}
	return true
}

func TestAvaRouteRetransmitImmediateDequeueRetainsTimer(t *testing.T) {
	f := &immediateDequeueFixture{MockPacketEnqueuer: NewMockPacketEnqueuer()}
	a := NewARQ(1, 1, f, nil, 1200, nil, Config{WindowSize: 32, RTO: 0.1, MaxRTO: 0.5})
	f.a = a
	now := time.Now()
	a.sndBuf[9] = &arqDataItem{Data: []byte("synthetic"), CreatedAt: now.Add(-time.Second), LastSentAt: now.Add(-time.Second), Dispatched: true, CurrentRTO: 100 * time.Millisecond}
	a.checkRetransmits()
	if f.sent != 1 || !a.sndBuf[9].Dispatched {
		t.Fatal("writer's dequeue mark overwritten by retransmit")
	}
	// First retry was lost too: second RTO must schedule another retry.
	a.sndBuf[9].LastSentAt = time.Now().Add(-time.Second)
	a.checkRetransmits()
	if f.sent != 2 || !a.sndBuf[9].Dispatched {
		t.Fatal("lost retransmit became permanently unsendable")
	}
}
