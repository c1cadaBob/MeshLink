package wg

import (
	"encoding/base64"
	"encoding/hex"
	"time"

	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/services/app"
)

type PeerSample struct {
	ReportedAtMs        int64
	RecentHandshake     bool
	RateBps             float64
	Endpoint, Transport string
}

// CurrentPeerSamples associates a direction with the exact peer key, never just
// an Agent. Discard cross-session deltas and partially updated snapshots.
func CurrentPeerSamples(cache app.NetworkTopologyCache, connections app.ControlConnections, id uint, agent string, now time.Time) map[string]PeerSample {
	if cache == nil || connections == nil || agent == "" || connections.Get(agent) == nil {
		return nil
	}
	connected, ok := connections.ConnectTime(agent)
	if !ok {
		return nil
	}
	summary := cache.GetRuntimeSummary(id)
	at := time.UnixMilli(summary.GetReportedAtMs())
	if !summary.GetRunning() || at.Before(connected) || at.After(now) || now.Sub(at) > 2*defs.ReportWireGuardRuntimeInfoDuration {
		return nil
	}
	info, ok := cache.GetRuntimeInfo(id)
	if !ok || info == nil || info.GetErrno() != 0 || info.GetAgentId() != "" && info.GetAgentId() != agent {
		return nil
	}
	threshold := DefaultRoutingPolicy(nil, nil, nil).HandshakeDeadThreshold
	rates := cache.GetPeerRates(id)
	out := make(map[string]PeerSample, len(info.GetPeers()))
	for _, p := range info.GetPeers() {
		key := p.GetPublicKey()
		if key == "" {
			continue
		}
		if raw, err := hex.DecodeString(key); err == nil && len(raw) == 32 {
			key = base64.StdEncoding.EncodeToString(raw)
		}
		last := time.Unix(int64(p.GetLastHandshakeTimeSec()), int64(p.GetLastHandshakeTimeNsec()))
		sample := PeerSample{
			ReportedAtMs:    summary.GetReportedAtMs(),
			RecentHandshake: p.GetLastHandshakeTimeSec() > 0 && now.Sub(last) <= threshold && last.UnixMilli() <= summary.GetReportedAtMs(),
			Endpoint:        p.GetEndpoint(), Transport: p.GetActiveTransport(),
		}
		if r, ok := rates[p.GetPublicKey()]; ok && !r.StartedAt.Before(connected) && r.SampledAt.UnixMilli() == summary.GetReportedAtMs() && r.SampledAt.Sub(r.StartedAt) <= 2*defs.ReportWireGuardRuntimeInfoDuration {
			sample.RateBps = r.TxBps + r.RxBps
		}
		out[key] = sample
	}
	if current, ok := connections.ConnectTime(agent); !ok || !current.Equal(connected) || cache.GetRuntimeSummary(id).GetReportedAtMs() != summary.GetReportedAtMs() {
		return nil
	}
	return out
}
