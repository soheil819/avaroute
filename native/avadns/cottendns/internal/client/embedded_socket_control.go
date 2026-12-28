package client

import "syscall"

// socketControlFunc matches net.Dialer.Control and net.ListenConfig.Control.
type socketControlFunc = func(network, address string, raw syscall.RawConn) error

func firstControl(controls []socketControlFunc) socketControlFunc {
	if len(controls) == 0 {
		return nil
	}
	return controls[0]
}

// SetEmbeddedSocketControl is called once before Run; it protects all socket
// creation in the supported legacy UDP/TCP resolver modes.
func (c *Client) SetEmbeddedSocketControl(control socketControlFunc) {
	c.socketControl = control
}

// EmbeddedReady is true only after upstream established the session, started
// runtime I/O, and successfully bound its authenticated SOCKS listener.
func (c *Client) EmbeddedReady() bool {
	return c != nil && c.runtimePhase.Load() == clientPhaseConnected && (c.cfg.TunnelMode != "cottenmax" || c.embeddedListenerReady.Load())
}
