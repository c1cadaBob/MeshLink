package wg

import (
	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/stretchr/testify/require"
	"testing"
	"time"
)

func TestCandidateScope(t *testing.T) {
	ctx, _ := newLinkQueryTestCtx(t)
	w := testWireGuardWithDisplayName(t, 1, "agent", "first")
	now := time.Now()
	w.ListenPort = 51820
	candidate := &pb.Endpoint{Host: "198.51.100.7", Port: 45000, Type: "udp", DiscoverySource: "stun", DiscoveredAtMs: now.UnixMilli(), AgentId: "forged", WireguardId: 10}
	info := &pb.WGDeviceRuntimeInfo{AgentId: w.AgentIDOrEmpty(), InterfaceName: w.Name, ListenPort: w.ListenPort, DiscoveredEndpoints: []*pb.Endpoint{candidate}}
	t.Setenv("MESHLINK_WG_DISCOVERY_CIDRS", "")
	require.Empty(t, validatedCandidates(w, info, discoveryRanges(), now))
	t.Setenv("MESHLINK_WG_DISCOVERY_CIDRS", "198.51.100.0/24,2001:db8::/32")
	permitted := discoveryRanges()
	require.Empty(t, validatedCandidates(w, info, permitted, now.Add(2*time.Minute)))
	candidate.Uri = "wss://example.test"
	require.Empty(t, validatedCandidates(w, info, permitted, now))
	candidate.Uri = ""
	for _, host := range []string{"192.0.2.7", "127.0.0.1", "example.test", "198.51.100.7:1"} {
		candidate.Host = host
		require.Empty(t, validatedCandidates(w, info, permitted, now))
	}
	candidate.Host = "198.51.100.7"
	peers := []*models.WireGuard{w}
	ctx.GetApp().GetNetworkTopologyCache().SetRuntimeInfo(w.ID, info)
	addDiscoveredEndpoints(ctx, peers, now)
	require.Empty(t, peers[0].AdvertisedEndpoints)
	ctx.GetApp().SetControlConnections(&listRuntimeConnections{agentID: w.AgentIDOrEmpty(), online: true, connectedAt: now.Add(-time.Minute)})
	addDiscoveredEndpoints(ctx, peers, time.Now())
	require.Len(t, peers[0].AdvertisedEndpoints, 1)
	ep := peers[0].AdvertisedEndpoints[0].ToPB()
	require.Equal(t, uint32(w.ID), ep.WireguardId)
	require.Equal(t, w.AgentIDOrEmpty(), ep.AgentId)
	require.Equal(t, "stun", ep.DiscoverySource)
	require.Empty(t, w.AdvertisedEndpoints)
	candidate.Host = "2001:db8::7"
	candidate.DiscoverySource = "ipv6"
	require.Empty(t, validatedCandidates(w, info, permitted, now))
	candidate.Port = w.ListenPort
	require.Len(t, validatedCandidates(w, info, permitted, now), 1)
	w.MemberKind = "external"
	require.Empty(t, validatedCandidates(w, info, permitted, now))
}
