package wg

import (
	"errors"
	"fmt"
	"time"

	"github.com/VaalaCat/frp-panel/common"
	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/VaalaCat/frp-panel/services/app"
	"github.com/VaalaCat/frp-panel/services/dao"
	"github.com/VaalaCat/frp-panel/services/wg"
)

func GetNetworkTopology(ctx *app.Context, req *pb.GetNetworkTopologyRequest) (*pb.GetNetworkTopologyResponse, error) {
	log := ctx.Logger().WithField("op", "GetNetworkTopology")

	userInfo := common.GetUserInfo(ctx)
	if !userInfo.Valid() {
		return nil, errors.New("invalid user")
	}

	networkID := uint(req.GetId())
	if networkID == 0 {
		return nil, errors.New("invalid id")
	}

	q := dao.NewQuery(ctx)

	peers, err := q.GetWireGuardsByNetworkID(userInfo, networkID)
	if err != nil {
		log.WithError(err).Errorf("failed to get wireguard peers by network id: %d", networkID)
		return nil, err
	}
	links, err := q.ListWireGuardLinksByNetwork(userInfo, networkID)
	if err != nil {
		log.WithError(err).Errorf("failed to get wireguard links by network id: %d", networkID)
		return nil, err
	}

	if len(peers) == 0 {
		log.Errorf("no wireguard peers found")
		return nil, fmt.Errorf("no wireguard peers found")
	}

	policy := buildRoutingPolicy(ctx, peers)

	// 候选与转发图使用同一轮入口选择，避免另行计算时又指向失效的首选入口。
	state, _, err := wg.PlanAllowedIPsWithState(ctx.GetApp().GetRouteStateCache(), networkID, peers, links, policy, time.Now())
	if err != nil {
		return nil, err
	}
	adjs := adjsToPB(state.Adjs)
	if req.GetSpf() {
		adjs = peerConfigsToPBAdjs(state.PeerConfigs, state.Adjs)
	}
	annotateTopologyEdges(ctx, adjs, state, peers)

	return &pb.GetNetworkTopologyResponse{
		Status: &pb.Status{Code: pb.RespCode_RESP_CODE_SUCCESS, Message: "success"},
		Adjs:   adjs,
	}, nil
}

// annotateTopologyEdges 只读本端缓存的Peer观测；配置端点不能代替实际连接端点。
func annotateTopologyEdges(ctx *app.Context, adjs map[uint32]*pb.WireGuardLinks, st *wg.RouteState, peers []*models.WireGuard) {
	topoCache := ctx.GetApp().GetNetworkTopologyCache()
	pkByWGID := peerPublicKeyByWGID(peers)

	now := time.Now()
	agents := make(map[uint32]string, len(peers))
	for _, m := range peers {
		if m != nil && m.WireGuardEntity != nil {
			agents[uint32(m.ID)] = m.AgentIDOrEmpty()
		}
	}
	for ownerID, links := range adjs {
		samples := wg.CurrentPeerSamples(topoCache, ctx.GetApp().GetControlConnections(), uint(ownerID), agents[ownerID], now)
		for _, l := range links.GetLinks() {
			key := wg.NormalizeEdgeKey(uint(ownerID), uint(l.GetToWireguardId()))
			if st != nil {
				_, l.InUse = st.UsedEdges[key]
			}
			sample := samples[pkByWGID[uint(l.GetToWireguardId())]]
			l.ReportedAtMs = sample.ReportedAtMs
			l.RecentHandshake = sample.RecentHandshake
			l.RateBps = sample.RateBps
			l.ActiveTransport = sample.Transport
			l.RuntimeEndpoint = nil
			if sample.ReportedAtMs > 0 {
				l.RuntimeEndpoint = &sample.Endpoint
			}
		}
	}
}
