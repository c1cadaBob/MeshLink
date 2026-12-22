package discovery

import (
	"encoding/binary"
	"net"
	"net/netip"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"golang.zx2c4.com/wireguard/conn"
)

func success(req []byte, addr netip.AddrPort) []byte {
	ip := addr.Addr().AsSlice()
	msg := make([]byte, 28+len(ip))
	copy(msg, req)
	msg[0] = 1
	msg[2], msg[3] = 0, byte(len(msg)-20)
	msg[21], msg[23], msg[25] = 0x20, byte(4+len(ip)), 1
	if len(ip) == 16 {
		msg[25] = 2
	}
	binary.BigEndian.PutUint16(msg[26:], addr.Port()^(cookie>>16))
	for i, v := range ip {
		msg[28+i] = v ^ msg[4+i]
	}
	return msg
}

func TestDiscoveryBinding(t *testing.T) {
	req := make([]byte, 20)
	req[1] = 1
	binary.BigEndian.PutUint32(req[4:], cookie)
	for i := 8; i < 20; i++ {
		req[i] = byte(i)
	}
	for _, s := range []string{"198.51.100.50:50120", "[2001:db8::3]:51820"} {
		want := netip.MustParseAddrPort(s)
		msg := success(req, want)
		got, ok := decodeBinding(msg)
		require.True(t, ok)
		require.Equal(t, want, got)
		for i := 0; i < len(msg); i++ {
			_, ok = decodeBinding(msg[:i])
			require.False(t, ok)
		}
		msg[23] = 255
		_, ok = decodeBinding(msg)
		require.False(t, ok)
	}
	for _, s := range []string{"127.0.0.1", "::1", "10.0.0.2", "100.64.0.1", "fc00::1", "169.254.169.254", "::ffff:192.0.2.1", "ff02::1"} {
		require.False(t, Public(netip.MustParseAddr(s)))
	}
}

func TestListenerSourceAndExpiry(t *testing.T) {
	server, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	require.NoError(t, err)
	defer server.Close()
	b := &Bind{Bind: conn.NewDefaultBind(), server: server.LocalAddr().(*net.UDPAddr).AddrPort()}
	receive, port, err := b.Open(0)
	require.NoError(t, err)
	defer b.Close()
	got := make(chan int, 16)
	for _, fn := range receive {
		go func() {
			n := b.BatchSize()
			packets := make([][]byte, n)
			sizes := make([]int, n)
			eps := make([]conn.Endpoint, n)
			for i := range packets {
				packets[i] = make([]byte, 2048)
			}
			for {
				count, err := fn(packets, sizes, eps)
				if err != nil {
					return
				}
				for i := 0; i < count; i++ {
					got <- sizes[i]
				}
			}
		}()
	}
	b.request()
	require.NoError(t, server.SetReadDeadline(time.Now().Add(3*time.Second)))
	req := make([]byte, 64)
	n, src, err := server.ReadFromUDP(req)
	require.NoError(t, err)
	require.Equal(t, 20, n)
	require.Equal(t, int(port), src.Port)
	want := netip.MustParseAddrPort("198.51.100.9:49153")
	send := func(sock *net.UDPConn, msg []byte, expected int) {
		_, err := sock.WriteToUDP(msg, src)
		require.NoError(t, err)
		select {
		case size := <-got:
			require.Equal(t, expected, size)
		case <-time.After(3 * time.Second):
			t.Fatal("listener timeout")
		}
	}
	foreign, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	require.NoError(t, err)
	defer foreign.Close()
	msg := success(req, want)
	send(foreign, msg, len(msg))
	msg[8] ^= 1
	send(server, msg, 0)
	require.Empty(t, b.Candidates(uint32(port), time.Now()))
	msg[8] ^= 1
	send(server, msg, 0)
	send(server, success(req, netip.MustParseAddrPort("198.51.100.9:49154")), 0)
	send(server, []byte{4, 0, 0, 0}, 4)
	candidates := b.Candidates(uint32(port), time.Now())
	require.Len(t, candidates, 1)
	require.Equal(t, want.Addr().String(), candidates[0].Host)
	require.Equal(t, uint32(want.Port()), candidates[0].Port)
	require.Empty(t, b.Candidates(uint32(port), time.Now().Add(2*refresh)))
}
