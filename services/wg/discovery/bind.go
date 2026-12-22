// Package discovery obtains short-lived UDP candidates on an embedded
// WireGuard listener. No other socket can reliably observe the same NAT mapping.
package discovery

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/binary"
	"net"
	"net/netip"
	"os"
	"sync"
	"time"

	"github.com/VaalaCat/frp-panel/pb"
	"golang.zx2c4.com/wireguard/conn"
)

const (
	cookie         = 0x2112a442
	refresh        = 20 * time.Second
	responseWindow = 5 * time.Second
	MaxAge         = 100 * time.Second
)

type Bind struct {
	conn.Bind
	server   netip.AddrPort
	ipv6     bool
	mu       sync.Mutex
	pending  [12]byte
	deadline time.Time
	mapped   netip.AddrPort
	observed time.Time
}

// Only a local operator may choose a STUN server. Never dial a URL from a peer,
// runtime report, or web request. An unset/invalid address disables STUN.
func New(udp conn.Bind) *Bind {
	addr, _ := netip.ParseAddrPort(os.Getenv("MESHLINK_WG_STUN_SERVER"))
	if addr.Port() == 0 || !addr.Addr().IsGlobalUnicast() || addr.Addr().Zone() != "" || addr.Addr().Is4In6() {
		addr = netip.AddrPort{}
	}
	return &Bind{Bind: udp, server: addr, ipv6: os.Getenv("MESHLINK_WG_DISCOVER_IPV6") == "1"}
}

func (b *Bind) Run(ctx context.Context) {
	if !b.server.IsValid() {
		return
	}
	ticker := time.NewTicker(refresh)
	defer ticker.Stop()
	for ctx.Err() == nil {
		b.request()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (b *Bind) request() {
	server, err := b.Bind.ParseEndpoint(b.server.String())
	if err != nil {
		return
	}
	var packet [20]byte
	binary.BigEndian.PutUint16(packet[:2], 1)
	binary.BigEndian.PutUint32(packet[4:8], cookie)
	if _, err := rand.Read(packet[8:]); err != nil {
		return
	}
	b.mu.Lock()
	copy(b.pending[:], packet[8:])
	b.deadline = time.Now().Add(responseWindow)
	b.mu.Unlock()
	// UDP loss or a server outage simply lets the previous observation expire.
	_ = b.Bind.Send([][]byte{packet[:]}, server)
}

func (b *Bind) Open(port uint16) ([]conn.ReceiveFunc, uint16, error) {
	fns, actual, err := b.Bind.Open(port)
	if err != nil || !b.server.IsValid() {
		return fns, actual, err
	}
	for i, receive := range fns {
		fns[i] = func(packets [][]byte, sizes []int, eps []conn.Endpoint) (int, error) {
			n, err := receive(packets, sizes, eps)
			for j := 0; j < n; j++ {
				// Never reorder WireGuard's packet pool. A zero-size slot is ignored.
				if sizes[j] >= 20 && packets[j][0] == 1 && packets[j][1] == 1 && eps[j] != nil && eps[j].DstToString() == b.server.String() {
					b.consume(packets[j][:sizes[j]], time.Now())
					sizes[j] = 0
				}
			}
			return n, err
		}
	}
	return fns, actual, nil
}

func (b *Bind) consume(msg []byte, now time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if !now.Before(b.deadline) || len(msg) < 20 || !bytes.Equal(msg[8:20], b.pending[:]) {
		return
	}
	mapped, ok := decodeBinding(msg)
	if !ok || !Public(mapped.Addr()) || mapped.Addr().BitLen() != b.server.Addr().BitLen() {
		return
	}
	b.mapped, b.observed, b.deadline = mapped, now, time.Time{}
}

// RFC 8489 Binding Success, XOR-MAPPED-ADDRESS only. Ignore unknown attributes
// and reject malformed lengths including padding and duplicate mappings.
func decodeBinding(msg []byte) (netip.AddrPort, bool) {
	invalid := netip.AddrPort{}
	if len(msg) < 20 || len(msg) > 2048 || binary.BigEndian.Uint16(msg) != 0x0101 || int(binary.BigEndian.Uint16(msg[2:])) != len(msg)-20 || binary.BigEndian.Uint32(msg[4:]) != cookie {
		return invalid, false
	}
	var result netip.AddrPort
	for rest := msg[20:]; len(rest) > 0; {
		if len(rest) < 4 {
			return invalid, false
		}
		kind, n := binary.BigEndian.Uint16(rest), int(binary.BigEndian.Uint16(rest[2:]))
		padded := (n + 3) &^ 3
		if padded > len(rest)-4 {
			return invalid, false
		}
		value := rest[4 : 4+n]
		rest = rest[4+padded:]
		if kind != 0x20 {
			continue
		}
		if result.IsValid() || n < 4 || !((value[1] == 1 && n == 8) || (value[1] == 2 && n == 20)) {
			return invalid, false
		}
		port := binary.BigEndian.Uint16(value[2:]) ^ (cookie >> 16)
		if port == 0 {
			return invalid, false
		}
		var raw [16]byte
		for i, v := range value[4:] {
			raw[i] = v ^ msg[4+i]
		}
		ip, _ := netip.AddrFromSlice(raw[:n-4])
		result = netip.AddrPortFrom(ip, port)
	}
	return result, result.IsValid()
}

var excluded = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("240.0.0.0/4"),
}
var globalV6 = netip.MustParsePrefix("2000::/3")

func Public(ip netip.Addr) bool {
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Zone() != "" || ip.Is4In6() {
		return false
	}
	if ip.Is6() {
		return globalV6.Contains(ip)
	}
	for _, block := range excluded {
		if block.Contains(ip) {
			return false
		}
	}
	return true
}

func (b *Bind) Candidates(port uint32, now time.Time) []*pb.Endpoint {
	if b == nil {
		return nil
	}
	var out []*pb.Endpoint
	b.mu.Lock()
	if b.mapped.IsValid() && now.Sub(b.observed) < 2*refresh {
		out = append(out, &pb.Endpoint{Host: b.mapped.Addr().String(), Port: uint32(b.mapped.Port()), Type: "udp", DiscoverySource: "stun", DiscoveredAtMs: b.observed.UnixMilli()})
	}
	b.mu.Unlock()
	if b.ipv6 && port > 0 && port <= 65535 {
		addrs, _ := net.InterfaceAddrs()
		for _, addr := range addrs {
			prefix, err := netip.ParsePrefix(addr.String())
			if err == nil && prefix.Addr().Is6() && Public(prefix.Addr()) {
				out = append(out, &pb.Endpoint{Host: prefix.Addr().String(), Port: port, Type: "udp", DiscoverySource: "ipv6", DiscoveredAtMs: now.UnixMilli()})
				break
			}
		}
	}
	return out
}
