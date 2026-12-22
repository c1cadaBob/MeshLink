package wg

import (
	"cmp"
	"encoding/base64"
	"encoding/hex"
	"slices"
	"strings"
	"time"

	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
)

// 轮换只认 Master 对当前入口的连续新报告。一个 keepalive 周期内不试两次，
// 也不因轮询面板反复读取同一份报告而把所有入口依次试一遍。
const (
	endpointRetryDelay = 30 * time.Second
	endpointReportTTL  = 2 * defs.ReportWireGuardRuntimeInfoDuration
)

type endpointTrial struct {
	target      string
	failedSince time.Time
}

// 自动入口先试手动 UDP，再试临时发现的 UDP，最后尝试已配置且双方都支持的 WS/WSS。
// 不改变原列表顺序，避免影响外部设备导出和手动指定入口。
func automaticEndpoints(from, to *models.WireGuard) []*models.Endpoint {
	entries := usableEndpoints(from, to)
	rank := func(ep *models.Endpoint) int {
		if endpointTransportName(ep) == defs.TransportWS {
			return 2
		}
		if ep.DiscoverySource != "" {
			return 1
		}
		return 0
	}
	slices.SortStableFunc(entries, func(a, b *models.Endpoint) int {
		return cmp.Or(cmp.Compare(rank(a), rank(b)), cmp.Compare(a.ID, b.ID))
	})
	return entries
}

// 仅比较实际拨号所用的地址。该函数也在 Master 运行，不在此解析 DNS。
func endpointTarget(ep *pb.Endpoint) string {
	if ep.GetUri() != "" {
		return ep.GetUri()
	}
	return endpointHostPort(ep.GetHost(), ep.GetPort())
}

// selectAutomaticEndpoints 在 SPF 之前更新当前的有向入口。即使 SPF 暂时移除
// 直连边，预连接仍从 adjs 收到候选并保持空 AllowedIPs，握手成功后再恢复路由。
func selectAutomaticEndpoints(adjs map[uint][]Edge, peers map[uint]*models.WireGuard,
	previous *RouteState, policy RoutingPolicy, now time.Time) (map[[2]uint]endpointTrial, []models.EndpointSwitch) {
	var switches []models.EndpointSwitch
	trials := make(map[[2]uint]endpointTrial)
	for from, edges := range adjs {
		local := peers[from]
		if isExternalMember(local) {
			continue
		}
		for i := range edges {
			e := &edges[i]
			remote := peers[e.to]
			if e.toEndpoint != nil || e.dialMode != pb.WireGuardLinkDialMode_WIRE_GUARD_LINK_DIAL_MODE_ACTIVE || isExternalMember(remote) {
				continue
			}
			options := automaticEndpoints(local, remote)
			if len(options) == 0 {
				continue
			}
			e.toEndpoint = options[0]
			key := [2]uint{from, e.to}
			var trial endpointTrial
			if previous != nil {
				trial = previous.endpointTrials[key]
			}
			if len(options) == 1 {
				// A temporary absence of other candidates must not dislodge
				// a healthy fallback when discovery resumes.
				if trial.target != "" && trial.target == endpointTarget(options[0].ToPB()) {
					trials[key] = endpointTrial{target: trial.target}
				}
				continue
			}
			index := slices.IndexFunc(options, func(ep *models.Endpoint) bool {
				return endpointTarget(ep.ToPB()) == trial.target
			})
			if index < 0 {
				index = 0
				trial = endpointTrial{target: endpointTarget(options[index].ToPB())}
			}
			report := observeEndpoint(local, remote, trial.target, policy, now)
			failure := report.failedAt
			switch {
			case failure.IsZero():
				trial.failedSince = time.Time{}
			case trial.failedSince.IsZero() || failure.Sub(trial.failedSince) > endpointReportTTL:
				trial.failedSince = failure
			case failure.Sub(trial.failedSince) >= endpointRetryDelay:
				prior := options[index]
				index = (index + 1) % len(options)
				switches = append(switches, models.EndpointSwitch{
					EdgeRef:  models.EdgeRef{From: uint32(from), To: uint32(e.to)},
					Previous: transportLabel(prior), Next: transportLabel(options[index]),
					Candidate: index + 1, FailureSeconds: int64(failure.Sub(trial.failedSince) / time.Second),
				})
				trial = endpointTrial{target: endpointTarget(options[index].ToPB())}
			}
			e.toEndpoint = options[index]
			trials[key] = trial
		}
	}
	return trials, switches
}

func transportLabel(ep *models.Endpoint) string {
	if endpointTransportName(ep) == defs.TransportUDP {
		return "UDP"
	}
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(ep.Uri)), "wss://") {
		return "WSS"
	}
	return "WS"
}

type endpointObservation struct {
	failedAt        time.Time
	recentHandshake bool
}

// 必须匹配公钥和实际下发的入口。配置未抵达时，旧入口的失败不能算在新入口上。
// 缺失、过期或来自上次连接的报告均没有表决权，ICMP 和 TCP 延迟不参与切换。
func observeEndpoint(local, remote *models.WireGuard, target string, policy RoutingPolicy, now time.Time) endpointObservation {
	cache := policy.NetworkTopologyCache
	if cache == nil || target == "" {
		return endpointObservation{}
	}
	summary := cache.GetRuntimeSummary(local.ID)
	at := time.UnixMilli(summary.GetReportedAtMs())
	if !summary.GetRunning() || at.After(now) || now.Sub(at) > endpointReportTTL {
		return endpointObservation{}
	}
	if policy.Connections != nil {
		connection := policy.Connections.Get(local.AgentIDOrEmpty())
		if connection == nil || at.Before(connection.ConnectedAt) {
			return endpointObservation{}
		}
	}
	info, ok := cache.GetRuntimeInfo(local.ID)
	if !ok || info == nil || info.GetErrno() != 0 ||
		(info.GetAgentId() != "" && info.GetAgentId() != local.AgentIDOrEmpty()) ||
		(info.GetInterfaceName() != "" && info.GetInterfaceName() != local.Name) {
		return endpointObservation{}
	}
	key, err := remote.DerivePublicKey()
	if err != nil {
		return endpointObservation{}
	}
	raw, _ := base64.StdEncoding.DecodeString(key)
	hexKey := hex.EncodeToString(raw)
	var report endpointObservation
	for _, peer := range info.GetPeers() {
		if peer.GetPublicKey() != key && peer.GetPublicKey() != hexKey {
			continue
		}
		address := peer.GetEndpoint()
		if cfg, exists := info.GetPeerConfigMap()[peer.GetPublicKey()]; exists {
			// A config snapshot can race a device update. An old runtime endpoint
			// cannot confirm a newly discovered mapping.
			if cfg.GetEndpoint().GetDiscoverySource() != "" && address != target {
				continue
			}
			address = endpointTarget(cfg.GetEndpoint())
		}
		if address != target {
			continue
		}
		sec := peer.GetLastHandshakeTimeSec()
		handshake := time.Unix(int64(sec), int64(peer.GetLastHandshakeTimeNsec()))
		if sec == 0 || (policy.HandshakeDeadThreshold > 0 && at.Sub(handshake) > policy.HandshakeDeadThreshold) {
			report.failedAt = at
			continue
		}
		if handshake.UnixMilli() <= at.UnixMilli() && now.Sub(handshake) <= policy.HandshakeDeadThreshold {
			return endpointObservation{recentHandshake: true}
		}
	}
	return report
}
