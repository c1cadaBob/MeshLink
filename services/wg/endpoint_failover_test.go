package wg

import (
	"testing"
	"time"

	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/stretchr/testify/require"
)

// 失败后的入口仍在预连接图里。它只有通过握手，才进入承载 AllowedIPs 的路由表。
func TestEndpointFailoverRotatesOnlyOnNewMatchingReports(t *testing.T) {
	primary := dialPlannerEndpoint(10, "192.0.2.1")
	alternate := dialPlannerEndpoint(11, "2001:db8::3")
	websocket := wsEP("relay.example")
	websocket.Uri = "wss://relay.example/mesh"
	local := dialPlannerPeer(t, 1)
	remote := dialPlannerPeer(t, 2, websocket, alternate, primary)
	peers := []*models.WireGuard{local, remote}
	links := []*models.WireGuardLink{
		dialPlannerLink(1, 2, pb.WireGuardLinkDialMode_WIRE_GUARD_LINK_DIAL_MODE_AUTO),
		dialPlannerLink(2, 1, pb.WireGuardLinkDialMode_WIRE_GUARD_LINK_DIAL_MODE_AUTO),
	}
	cache, topology := NewRouteStateCache(), NewNetworkTopologyCache()
	policy := DefaultRoutingPolicy(nil, topology, nil)
	key, err := remote.DerivePublicKey()
	require.NoError(t, err)
	now := time.Now().Truncate(time.Second)
	report := func(at time.Time, ep *models.Endpoint, last int64) {
		topology.SetRuntimeInfoAt(local.ID, &pb.WGDeviceRuntimeInfo{
			Peers:         []*pb.WGPeerRuntimeInfo{{PublicKey: key, LastHandshakeTimeSec: uint64(last)}},
			PeerConfigMap: map[string]*pb.WireGuardPeerConfig{key: {Endpoint: ep.ToPB()}},
		}, at)
	}
	plan := func(at time.Time, want *models.Endpoint, expectChange bool) *RouteState {
		s, changed, err := PlanAllowedIPsWithState(cache, 1, peers, links, policy, at)
		require.NoError(t, err)
		require.Equal(t, expectChange, changed)
		require.Len(t, s.Adjs[1], 1)
		require.Same(t, want, s.Adjs[1][0].toEndpoint)
		require.Nil(t, s.Adjs[2][0].toEndpoint)
		return s
	}
	var switches []models.EndpointSwitch
	cache.OnChange(func(payload any) { switches = append(switches, payload.(*RouteChange).Switches...) })
	report(now, primary, 0)
	first := plan(now, primary, false)
	require.Empty(t, first.UsedEdges)
	plan(now.Add(time.Second), primary, false) // 重读缓存
	report(now.Add(10*time.Second), primary, 0)
	plan(now.Add(10*time.Second), primary, false) // 两次报告间隔不足
	report(now.Add(time.Minute), primary, 0)
	fallback := plan(now.Add(time.Minute), alternate, true)
	require.Empty(t, fallback.PeerConfigs[1])
	require.Len(t, switches, 1)
	require.Equal(t, models.EndpointSwitch{EdgeRef: models.EdgeRef{From: 1, To: 2}, Previous: "UDP", Next: "UDP", Candidate: 2, FailureSeconds: 60}, switches[0])
	require.NotEqual(t, first.PlanHash, fallback.PlanHash, "预连接入口切换也要触发下发")
	require.Same(t, primary, first.Adjs[1][0].toEndpoint, "旧快照必须保持只读")

	report(now.Add(2*time.Minute), primary, 0)
	plan(now.Add(2*time.Minute), alternate, false) // 旧配置再次上报
	report(now.Add(3*time.Minute), alternate, 0)
	plan(now.Add(3*time.Minute), alternate, false)
	report(now.Add(4*time.Minute), alternate, 0)
	plan(now.Add(4*time.Minute), websocket, true)
	report(now.Add(5*time.Minute), websocket, now.Unix())
	healthy := plan(now.Add(5*time.Minute), websocket, true)
	require.Equal(t, websocket.Uri, peerConfigByID(healthy.PeerConfigs[1], 2).GetEndpoint().GetUri())
	report(now.Add(6*time.Minute), websocket, now.Unix())
	plan(now.Add(6*time.Minute), websocket, true) // 握手过期，无直连路由
	report(now.Add(7*time.Minute), websocket, now.Unix())
	plan(now.Add(7*time.Minute), primary, true)
}

func TestEndpointFailoverHonorsPinnedEndpointAndKernel(t *testing.T) {
	pinned := dialPlannerEndpoint(12, "2001:db8::4")
	remote := dialPlannerPeer(t, 2, wsEP("relay.example"), udpEP("192.0.2.1"), pinned)
	local := dialPlannerPeer(t, 1)
	local.BackendType = defs.WGBackendKernel
	require.Len(t, automaticEndpoints(local, remote), 2)
	peers := []*models.WireGuard{local, remote}
	active := dialPlannerLink(1, 2, pb.WireGuardLinkDialMode_WIRE_GUARD_LINK_DIAL_MODE_ACTIVE)
	active.ToEndpoint = pinned
	active.ToEndpointID = &pinned.ID
	links := []*models.WireGuardLink{active, dialPlannerLink(2, 1, pb.WireGuardLinkDialMode_WIRE_GUARD_LINK_DIAL_MODE_PASSIVE)}
	cache, topology := NewRouteStateCache(), NewNetworkTopologyCache()
	key, err := remote.DerivePublicKey()
	require.NoError(t, err)
	now := time.Now()
	for range 3 {
		topology.SetRuntimeInfoAt(local.ID, &pb.WGDeviceRuntimeInfo{
			Peers: []*pb.WGPeerRuntimeInfo{{PublicKey: key, Endpoint: "[2001:db8::4]:51820"}},
		}, now)
		s, changed, err := PlanAllowedIPsWithState(cache, 1, peers, links, DefaultRoutingPolicy(nil, topology, nil), now)
		require.NoError(t, err)
		require.False(t, changed)
		require.Same(t, pinned, s.Adjs[1][0].toEndpoint)
		require.Empty(t, s.endpointTrials)
		now = now.Add(time.Minute)
	}
}

func TestEndpointFailoverIgnoresStaleAndInterruptedReports(t *testing.T) {
	primary := udpEP("192.0.2.2")
	local := dialPlannerPeer(t, 1)
	remote := dialPlannerPeer(t, 2, primary, wsEP("relay.example"))
	cache, topology := NewRouteStateCache(), NewNetworkTopologyCache()
	key, err := remote.DerivePublicKey()
	require.NoError(t, err)
	now := time.Now().Truncate(time.Second)
	for _, event := range []struct {
		at, read  time.Duration
		handshake int64
	}{
		{-3 * time.Minute, 0, 0}, // 陈旧
		{time.Minute, time.Minute, 0},
		{2 * time.Minute, 2 * time.Minute, now.Unix()}, // 恢复后清空失败累计
		{3 * time.Minute, 3 * time.Minute, 0},
		{6 * time.Minute, 6 * time.Minute, 0}, // 中间观测中断
	} {
		topology.SetRuntimeInfoAt(local.ID, &pb.WGDeviceRuntimeInfo{
			Peers: []*pb.WGPeerRuntimeInfo{{PublicKey: key, Endpoint: "192.0.2.2:51820", LastHandshakeTimeSec: uint64(event.handshake)}},
		}, now.Add(event.at))
		s, _, err := PlanAllowedIPsWithState(cache, 1, []*models.WireGuard{local, remote}, nil, DefaultRoutingPolicy(nil, topology, nil), now.Add(event.read))
		require.NoError(t, err)
		require.Same(t, primary, s.Adjs[1][0].toEndpoint)
	}
}

func TestEndpointDiscoveryPreconnectNeedsHandshakeAndExcludesExternal(t *testing.T) {
	a, b := udpEP("192.0.2.1"), udpEP("2001:db8::2")
	a.DiscoverySource, b.DiscoverySource = "stun", "ipv6"
	local, remote := dialPlannerPeer(t, 1, a), dialPlannerPeer(t, 2, b)
	cache, topology := NewRouteStateCache(), NewNetworkTopologyCache()
	now := time.Now()
	topology.SetRuntimeInfoAt(1, &pb.WGDeviceRuntimeInfo{PingMap: map[uint32]uint32{2: 1}}, now)
	s, _, err := PlanAllowedIPsWithState(cache, 1, []*models.WireGuard{local, remote}, nil, DefaultRoutingPolicy(nil, topology, nil), now)
	require.NoError(t, err)
	require.Empty(t, s.UsedEdges, "仅 ICMP 采样不能取代握手")
	require.Same(t, b, s.Adjs[1][0].toEndpoint)
	require.Same(t, a, s.Adjs[2][0].toEndpoint)
	phone := wgNode(3, "", defs.WGMemberExternal)
	require.Nil(t, pickPeerEndpoint(phone, local, nil))
	require.Nil(t, pickPeerEndpoint(phone, local, a))
	report := func(from, to *models.WireGuard, endpoint *models.Endpoint) {
		key, err := to.DerivePublicKey()
		require.NoError(t, err)
		topology.SetRuntimeInfoAt(from.ID, &pb.WGDeviceRuntimeInfo{
			Peers: []*pb.WGPeerRuntimeInfo{{PublicKey: key, LastHandshakeTimeSec: uint64(now.Unix()), Endpoint: endpointTarget(endpoint.ToPB())}},
		}, now)
	}
	report(local, remote, b)
	report(remote, local, a)
	s, changed, err := PlanAllowedIPsWithState(cache, 1, []*models.WireGuard{local, remote}, nil, DefaultRoutingPolicy(nil, topology, nil), now)
	require.NoError(t, err)
	require.True(t, changed)
	require.Len(t, s.UsedEdges, 1)

	// 同一对端换了公网映射后，前一入口的握手不能确认新地址。
	replacement := udpEP("2001:db8::3")
	replacement.DiscoverySource = "ipv6"
	remote.AdvertisedEndpoints = []*models.Endpoint{replacement}
	s, changed, err = PlanAllowedIPsWithState(cache, 1, []*models.WireGuard{local, remote}, nil, DefaultRoutingPolicy(nil, topology, nil), now)
	require.NoError(t, err)
	require.True(t, changed)
	require.Empty(t, s.UsedEdges)

	key, err := remote.DerivePublicKey()
	require.NoError(t, err)
	topology.SetRuntimeInfoAt(local.ID, &pb.WGDeviceRuntimeInfo{
		Peers:         []*pb.WGPeerRuntimeInfo{{PublicKey: key, LastHandshakeTimeSec: uint64(now.Unix()), Endpoint: endpointTarget(b.ToPB())}},
		PeerConfigMap: map[string]*pb.WireGuardPeerConfig{key: {Endpoint: replacement.ToPB()}},
	}, now.Add(time.Second))
	s, _, err = PlanAllowedIPsWithState(cache, 1, []*models.WireGuard{local, remote}, nil, DefaultRoutingPolicy(nil, topology, nil), now.Add(time.Second))
	require.NoError(t, err)
	require.Empty(t, s.UsedEdges, "运行端点仍是旧地址时，新配置不能沿用旧握手")
}

func TestDiagnosticCacheNeverPublishesDamagedOrReplacedKey(t *testing.T) {
	a := dialPlannerPeer(t, 1)
	b := dialPlannerPeer(t, 2, udpEP("192.0.2.2"))
	peers := []*models.WireGuard{a, b}
	links := []*models.WireGuardLink{
		dialPlannerLink(1, 2, pb.WireGuardLinkDialMode_WIRE_GUARD_LINK_DIAL_MODE_AUTO),
		dialPlannerLink(2, 1, pb.WireGuardLinkDialMode_WIRE_GUARD_LINK_DIAL_MODE_AUTO),
	}
	cache := NewRouteStateCache()
	policy := DefaultRoutingPolicy(nil, nil, nil)
	now := time.Now()
	prev, _, err := PlanAllowedIPsWithState(cache, 1, peers, links, policy, now)
	require.NoError(t, err)
	b.PublicKey = "malformed"
	_, _, err = PlanAllowedIPsWithState(cache, 1, peers, links, policy, now.Add(time.Second))
	require.Error(t, err)
	_, ok := prev.CachedDiagnosticEdges(peers, links, policy, now.Add(time.Second))
	require.True(t, ok)
	_, ok = prev.CachedDiagnosticEdges(peers, links, policy, now.Add(policy.RouteSwitchCooldown))
	require.False(t, ok)
	links[0].LatencyMs++
	_, ok = prev.CachedDiagnosticEdges(peers, links, policy, now.Add(time.Second))
	require.False(t, ok)
	links[0].LatencyMs--
	b.PublicKey = GenerateKeys().PublicKeyBase64
	_, ok = prev.CachedDiagnosticEdges(peers, links, policy, now.Add(time.Second))
	require.False(t, ok)
	next, changed, err := PlanAllowedIPsWithState(cache, 1, peers, links, policy, now.Add(2*time.Second))
	require.NoError(t, err)
	require.True(t, changed)
	require.True(t, next.PeerConfigs[1][0].GetPublicKey() == b.PublicKey)
}

func TestHealthyFallbackSurvivesDiscoveryGap(t *testing.T) {
	udp, ws := udpEP("192.0.2.2"), wsEP("relay.example")
	udp.DiscoverySource = "stun"
	peers := map[uint]*models.WireGuard{1: dialPlannerPeer(t, 1), 2: dialPlannerPeer(t, 2, ws)}
	now := time.Now()
	key := [2]uint{1, 2}
	prev := &RouteState{endpointTrials: map[[2]uint]endpointTrial{key: {target: endpointTarget(ws.ToPB()), failedSince: now.Add(-time.Minute)}}}
	for _, endpoints := range [][]*models.Endpoint{{ws}, {udp, ws}} {
		peers[2].AdvertisedEndpoints = endpoints
		graph := map[uint][]Edge{1: {{to: 2, dialMode: pb.WireGuardLinkDialMode_WIRE_GUARD_LINK_DIAL_MODE_ACTIVE}}}
		trials, switches := selectAutomaticEndpoints(graph, peers, prev, DefaultRoutingPolicy(nil, nil, nil), now)
		require.Same(t, ws, graph[1][0].toEndpoint)
		require.Empty(t, switches)
		require.True(t, trials[key].failedSince.IsZero())
		prev = &RouteState{endpointTrials: trials}
	}
}
