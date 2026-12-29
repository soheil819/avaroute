package client

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/netip"
	"time"
)

// Explicit embedded transport. One framed exchange per protected TCP socket
// allows routers which close connections after each answer.
func (c *Client) usesTCPResolver() bool { return c.cfg.EmbeddedResolverTransport == "tcp" }

func (c *Client) exchangeTCPDNS(ctx context.Context, resolverLabel string, packet []byte, timeout time.Duration, sent func(string)) ([]byte, string, error) {
	ap, err := netip.ParseAddrPort(resolverLabel)
	if err != nil || ap.Port() == 0 || len(packet) < 12 || len(packet) > 65535 || timeout <= 0 {
		return nil, "", errors.New("invalid TCP DNS exchange")
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	dialer := net.Dialer{Control: c.protectControl}
	conn, err := dialer.DialContext(ctx, "tcp", ap.String())
	if err != nil {
		return nil, "", err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return nil, "", err
	}
	local := conn.LocalAddr().String()
	frame := make([]byte, len(packet)+2)
	binary.BigEndian.PutUint16(frame, uint16(len(packet)))
	copy(frame[2:], packet)
	if _, err := io.Copy(conn, bytes.NewReader(frame)); err != nil {
		return nil, "", err
	}
	if sent != nil {
		sent(local)
	}
	var header [2]byte
	if _, err := io.ReadFull(conn, header[:]); err != nil {
		return nil, local, err
	}
	n := int(binary.BigEndian.Uint16(header[:]))
	if n < 12 {
		return nil, local, errors.New("malformed TCP DNS response")
	}
	response := make([]byte, n)
	if _, err := io.ReadFull(conn, response); err != nil {
		return nil, local, err
	}
	if response[2]&0x80 == 0 || !bytes.Equal(response[:2], packet[:2]) {
		return nil, local, errors.New("unexpected TCP DNS response")
	}
	return response, local, nil
}

func (c *Client) asyncTCPWriterWorker(ctx context.Context) {
	defer c.asyncWG.Done()
	for {
		select {
		case <-ctx.Done():
			return
		case task, ok := <-c.encodedTXChannel:
			if !ok {
				return
			}
			c.signalWriterQueueSpace()
			for _, frame := range task.frames {
				if ctx.Err() != nil {
					break
				}
				if frame.addr == nil || len(frame.packet) == 0 {
					continue
				}
				response, local, err := c.exchangeTCPDNS(ctx, frame.addr.String(), frame.packet, c.tunnelPacketTimeout, func(local string) {
					c.balancer.TrackResolverSend(frame.packet, frame.addr.String(), local, frame.serverKey, time.Now(), c.tunnelPacketTimeout)
				})
				if err != nil {
					continue
				}
				buffer := c.getRuntimeUDPBuffer()
				n := copy(buffer, response)
				select {
				case c.rxChannel <- asyncReadPacket{data: buffer[:n], addr: frame.addr, localAddr: local}:
				default:
					c.putRuntimeUDPBuffer(buffer)
					c.onRXDrop(frame.addr)
				}
			}
			if !task.wasPacked && task.selected != nil {
				task.selected.ReleaseTXPacket(task.item)
			}
		}
	}
}
