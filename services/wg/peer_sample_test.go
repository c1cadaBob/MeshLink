package wg

import (
	"encoding/base64"
	"encoding/hex"
	"testing"
	"time"

	"github.com/VaalaCat/frp-panel/pb"
	"github.com/stretchr/testify/require"
)

type sampleConnections struct {
	*streamConnections
	connected time.Time
}

func (c *sampleConnections) ConnectTime(agent string) (time.Time, bool) {
	return c.connected, c.streamUp[agent]
}

func TestCurrentPeerSamplesUsesOnlyCurrentSessionDeltas(t *testing.T) {
	now := time.Now().Truncate(time.Second)
	cache := NewNetworkTopologyCache()
	connections := &sampleConnections{&streamConnections{streamUp: map[string]bool{"local": true}}, now.Add(-2 * time.Minute)}
	key := GenerateKeys().PublicKeyBase64
	raw, err := base64.StdEncoding.DecodeString(key)
	require.NoError(t, err)
	report := func(at time.Time, tx uint64, last time.Time) {
		cache.SetRuntimeInfoAt(1, &pb.WGDeviceRuntimeInfo{
			AgentId: "local",
			Peers: []*pb.WGPeerRuntimeInfo{{
				PublicKey: hex.EncodeToString(raw), TxBytes: tx, Endpoint: "192.0.2.1:51820",
				ActiveTransport: "udp", LastHandshakeTimeSec: uint64(last.Unix()),
			}},
		}, at)
	}
	samples := func() map[string]PeerSample {
		return CurrentPeerSamples(cache, connections, 1, "local", now)
	}

	report(now.Add(-time.Minute), 10, now.Add(-time.Minute))
	require.Zero(t, samples()[key].RateBps)
	report(now, 70, now)
	require.Equal(t, PeerSample{ReportedAtMs: now.UnixMilli(), RecentHandshake: true, RateBps: 8, Endpoint: "192.0.2.1:51820", Transport: "udp"}, samples()[key])
	connections.connected = now.Add(-time.Second)
	require.Zero(t, samples()[key].RateBps, "discard cross-session counter changes")
	now = now.Add(time.Minute)
	report(now, 70, now.Add(-time.Hour))
	require.Zero(t, samples()[key].RateBps)
	require.False(t, samples()[key].RecentHandshake)
	connections.connected = now.Add(time.Second)
	require.Empty(t, samples(), "outdated report after reconnect")
	now = now.Add(5 * time.Minute)
	require.Empty(t, samples())
	report(now, 200, now)
	require.Zero(t, samples()[key].RateBps, "long gap")
	connections.streamUp["local"] = false
	require.Empty(t, samples())
}
