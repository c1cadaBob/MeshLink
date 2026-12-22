package wg

import (
	"net/netip"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/VaalaCat/frp-panel/services/app"
	wgsvc "github.com/VaalaCat/frp-panel/services/wg"
	"github.com/VaalaCat/frp-panel/services/wg/discovery"
)

// The Master must opt in independently of the Agent. Only IP literals within
// operator-managed public ranges are eligible, never a hostname or a URI.
func discoveryRanges() []netip.Prefix {
	var out []netip.Prefix
	for _, item := range strings.Split(os.Getenv("MESHLINK_WG_DISCOVERY_CIDRS"), ",") {
		if prefix, err := netip.ParsePrefix(strings.TrimSpace(item)); err == nil && prefix.Bits() > 0 {
			out = append(out, prefix)
		}
	}
	return out
}

func validatedCandidates(w *models.WireGuard, info *pb.WGDeviceRuntimeInfo, allowed []netip.Prefix, now time.Time) []*pb.Endpoint {
	if len(allowed) == 0 || w == nil || w.WireGuardEntity == nil || w.MemberKind == defs.WGMemberExternal ||
		w.BackendType == defs.WGBackendKernel || info == nil || info.GetErrno() != 0 || info.GetAgentId() != w.AgentIDOrEmpty() || info.GetInterfaceName() != w.Name ||
		info.GetListenPort() == 0 || (w.ListenPort != 0 && info.GetListenPort() != w.ListenPort) || len(info.DiscoveredEndpoints) > 2 {
		return nil
	}
	var out []*pb.Endpoint
	seen := map[string]bool{}
	for _, ep := range info.DiscoveredEndpoints {
		if ep == nil || ep.Port == 0 || ep.Port > 65535 || ep.Type != defs.TransportUDP || ep.Uri != "" || seen[ep.DiscoverySource] {
			continue
		}
		ip, err := netip.ParseAddr(ep.Host)
		if err != nil || !discovery.Public(ip) || !slices.ContainsFunc(allowed, func(p netip.Prefix) bool { return p.Contains(ip) }) {
			continue
		}
		if ep.DiscoverySource != "stun" && !(ep.DiscoverySource == "ipv6" && ip.Is6() && ep.Port == info.GetListenPort()) {
			continue
		}
		age := now.Sub(time.UnixMilli(ep.DiscoveredAtMs))
		if age < -5*time.Second || age >= discovery.MaxAge {
			continue
		}
		seen[ep.DiscoverySource] = true
		out = append(out, &pb.Endpoint{Host: ip.String(), Port: ep.Port, Type: defs.TransportUDP, AgentId: w.AgentIDOrEmpty(), WireguardId: uint32(w.ID), DiscoverySource: ep.DiscoverySource, DiscoveredAtMs: ep.DiscoveredAtMs})
	}
	return out
}

// Work only on the network-scoped planning request. Never add transient
// addresses to editable interface records or external device exports.
func addDiscoveredEndpoints(ctx *app.Context, peers []*models.WireGuard, now time.Time) {
	allowed := discoveryRanges()
	if len(allowed) == 0 {
		return
	}
	for i, w := range peers {
		if w == nil || w.WireGuardEntity == nil || w.MemberKind == defs.WGMemberExternal {
			continue
		}
		summary := CurrentWireGuardRuntimeSummary(ctx, w.ID, w.AgentIDOrEmpty(), now)
		if !summary.GetRunning() {
			continue
		}
		info, _ := ctx.GetApp().GetNetworkTopologyCache().GetRuntimeInfo(w.ID)
		candidates := validatedCandidates(w, info, allowed, now)
		if len(candidates) == 0 {
			continue
		}
		clone := *w
		clone.AdvertisedEndpoints = slices.Clone(w.AdvertisedEndpoints)
		for _, ep := range candidates {
			if slices.ContainsFunc(clone.AdvertisedEndpoints, func(saved *models.Endpoint) bool {
				return saved != nil && saved.EndpointEntity != nil && wgsvc.EndpointTransportName(saved) == defs.TransportUDP && strings.Trim(saved.Host, "[]") == ep.Host && saved.Port == ep.Port
			}) {
				continue
			}
			clone.AdvertisedEndpoints = append(clone.AdvertisedEndpoints, &models.Endpoint{EndpointEntity: &models.EndpointEntity{
				Host: ep.Host, Port: ep.Port, Type: defs.TransportUDP, AgentID: w.AgentIDOrEmpty(), WireGuardID: &w.ID,
				DiscoverySource: ep.DiscoverySource, DiscoveredAtMs: ep.DiscoveredAtMs,
			}})
		}
		peers[i] = &clone
	}
}

func sameCandidates(a, b []*pb.Endpoint) bool {
	return slices.EqualFunc(a, b, func(x, y *pb.Endpoint) bool {
		return x.GetHost() == y.GetHost() && x.GetPort() == y.GetPort() && x.GetDiscoverySource() == y.GetDiscoverySource()
	})
}
