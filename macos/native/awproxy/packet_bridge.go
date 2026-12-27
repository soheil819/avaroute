package main

// OpenVPN passes an inherited AF_UNIX datagram socket: a datagram is one raw IP packet.
// No kernel interface, shell, route, or global DNS operation is used by this helper.
import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
)

func packetConfig(get func(string) string) ([]netip.Addr, []netip.Addr, int, int, int, error) {
	var addrs, dns []netip.Addr
	for _, key := range []string{"ifconfig_local", "ifconfig_ipv6_local"} {
		if raw := get(key); raw != "" {
			a, e := netip.ParseAddr(raw)
			if e != nil || a.Zone() != "" || a.IsUnspecified() {
				return nil, nil, 0, 0, 0, errors.New("invalid tunnel address")
			}
			addrs = append(addrs, a)
		}
	}
	for i := 1; i <= 128; i++ {
		parts := strings.Fields(get(fmt.Sprintf("foreign_option_%d", i)))
		if len(parts) != 3 || parts[0] != "dhcp-option" || (parts[1] != "DNS" && parts[1] != "DNS6") {
			continue
		}
		ip, e := netip.ParseAddr(parts[2])
		if e == nil && ip.Zone() == "" && len(dns) < 8 {
			dns = append(dns, ip)
		}
	}
	for i := 0; i <= 31 && len(dns) < 8; i++ {
		prefix := fmt.Sprintf("dns_server_%d_address_", i)
		for j := 1; j <= 8 && len(dns) < 8; j++ {
			if ip, e := netip.ParseAddr(get(prefix + strconv.Itoa(j))); e == nil && ip.Zone() == "" {
				dns = append(dns, ip)
			}
		}
	}
	if raw := get("AVA_OVPN_DNS"); raw != "" {
		dns = nil
		for _, value := range strings.Split(raw, ",") {
			ip, e := netip.ParseAddr(value)
			if e != nil || ip.Zone() != "" || len(dns) >= 8 {
				return nil, nil, 0, 0, 0, errors.New("invalid DNS override")
			}
			dns = append(dns, ip)
		}
	}
	fd, ef := strconv.Atoi(get("TUNTAP_SOCKET_FD"))
	port, ep := strconv.Atoi(get("AVA_OVPN_HTTP"))
	mtu, em := strconv.Atoi(get("TUNTAP_MTU"))
	if ef != nil || fd < 3 || ep != nil || port < 1024 || port > 65535 || em != nil || mtu < 576 || mtu > 9000 ||
		len(addrs) == 0 || get("TUNTAP_DEV_TYPE") != "tun" {
		return nil, nil, 0, 0, 0, errors.New("invalid bridge settings")
	}
	if raw := get("AVA_OVPN_MTU"); raw != "" {
		local, e := strconv.Atoi(raw)
		if e != nil || local < 576 || local > maxTunnelMTU {
			return nil, nil, 0, 0, 0, errors.New("invalid local MTU cap")
		}
		mtu = min(mtu, local)
	}
	if len(dns) == 0 {
		if addrs[0].Is4() {
			dns = []netip.Addr{netip.MustParseAddr("1.1.1.1")}
		} else {
			dns = []netip.Addr{netip.MustParseAddr("2606:4700:4700::1111")}
		}
	}
	return addrs, dns, mtu, fd, port, nil
}

func runPacketBridge() error {
	addrs, dns, mtu, fd, port, err := packetConfig(os.Getenv)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	stack, closePackets, err := packetStack(fd, mtu, addrs, dns, stop)
	if err != nil {
		return err
	}
	defer closePackets()
	listener, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(port))
	if err != nil {
		return errors.New("local bind")
	}
	defer listener.Close()
	if e := bridge(stack, listener, ctx.Done()); e != nil && ctx.Err() == nil {
		return errors.New("proxy bridge exited")
	}
	return nil
}

func packetStack(fd, mtu int, addrs, dns []netip.Addr, stop func()) (*netstack.Net, func(), error) {
	packetFD := os.NewFile(uintptr(fd), "inherited packet socket")
	if packetFD == nil {
		return nil, nil, errors.New("missing packet socket")
	}
	packets, err := net.FileConn(packetFD)
	packetFD.Close()
	if err != nil {
		return nil, nil, errors.New("packet socket not available")
	}
	local, ok := packets.LocalAddr().(*net.UnixAddr)
	if !ok || local.Net != "unixgram" {
		packets.Close()
		return nil, nil, errors.New("expected Unix datagram socket")
	}
	tun, stack, err := netstack.CreateNetTUN(addrs, dns, min(mtu, maxTunnelMTU))
	if err != nil {
		packets.Close()
		return nil, nil, errors.New("netstack setup failed")
	}
	go func() {
		defer stop()
		input := make([]byte, 65536)
		for {
			n, e := packets.Read(input)
			if e != nil || n < 1 {
				return
			}
			if v := input[0] >> 4; v != 4 && v != 6 {
				continue
			}
			if _, e = tun.Write([][]byte{input[:n]}, 0); e != nil {
				return
			}
		}
	}()
	go func() {
		defer stop()
		output := make([]byte, 65536)
		sizes := []int{0}
		for {
			n, e := tun.Read([][]byte{output}, sizes, 0)
			if e != nil {
				return
			}
			if n == 0 || sizes[0] == 0 {
				continue
			}
			if _, e = packets.Write(output[:sizes[0]]); e != nil {
				return
			}
		}
	}()
	return stack, func() { packets.Close(); tun.Close() }, nil
}
