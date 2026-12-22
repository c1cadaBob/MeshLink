package wg

import (
	"errors"
	"time"

	"github.com/VaalaCat/frp-panel/common"
	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/VaalaCat/frp-panel/services/app"
	"github.com/VaalaCat/frp-panel/services/dao"
	"github.com/VaalaCat/frp-panel/services/rpc"
)

var callGetWireGuardRuntimeInfo = func(ctx *app.Context, agentID, interfaceName string, resp *pb.GetWireGuardRuntimeInfoResponse) error {
	return rpc.CallAgentTyped(ctx, agentID, pb.Event_EVENT_GET_WIREGUARD_RUNTIME_INFO, &pb.GetWireGuardRuntimeInfoRequest{
		InterfaceName: &interfaceName,
	}, resp)
}

func GetWireGuardRuntimeInfo(ctx *app.Context, req *pb.GetWireGuardRuntimeInfoRequest) (*pb.GetWireGuardRuntimeInfoResponse, error) {
	log := ctx.Logger().WithField("op", "GetWireGuardRuntimeInfo")

	userInfo := common.GetUserInfo(ctx)
	if !userInfo.Valid() {
		log.Errorf("invalid user")
		return nil, errors.New("invalid user")
	}

	wgRecord, err := dao.NewQuery(ctx).GetWireGuardByID(userInfo, uint(req.GetId()))
	if err != nil {
		log.WithError(err).Errorf("get wireguard by id failed, agentID: [%s], id: [%d]", req.GetAgentId(), req.GetId())
		return nil, errors.New("get wireguard by id failed")
	}
	members, err := dao.NewQuery(ctx).GetWireGuardsByNetworkID(userInfo, wgRecord.NetworkID)
	if err != nil {
		return nil, errors.New("get network wireguards failed")
	}
	names, labelErr := buildWireGuardDisplayNames(members)
	if labelErr != nil {
		// behavior change: display labels are best effort and must not fail runtime reads.
		log.WithError(labelErr).WithField("network_id", wgRecord.NetworkID).WithField("wireguard_id", wgRecord.ID).
			Warn("build wireguard runtime display names partially failed")
	}

	if wgRecord.MemberKind == defs.WGMemberExternal {
		resp, err := externalRuntimeInfo(ctx, wgRecord, names)
		redactRuntimeSecrets(resp.GetWgDeviceRuntimeInfo())
		return resp, err
	}

	resp := &pb.GetWireGuardRuntimeInfoResponse{}
	if err := callGetWireGuardRuntimeInfo(ctx, wgRecord.AgentIDOrEmpty(), wgRecord.Name, resp); err != nil {
		log.WithError(err).Errorf("failed to call get wireguard runtime info with agentID: [%s], id: [%d]", wgRecord.AgentIDOrEmpty(), req.GetId())
		return nil, errors.New("failed to call get wireguard runtime info")
	}
	if info := resp.GetWgDeviceRuntimeInfo(); info != nil {
		info.AgentId = wgRecord.AgentIDOrEmpty()
		info.VirtualIp = wgRecord.LocalAddress
		info.DiscoveredEndpoints = validatedCandidates(wgRecord, info, discoveryRanges(), time.Now())
		// behavior change: runtime labels resolve current persisted display_name.
		fillRuntimeDisplayNames(info, uint32(wgRecord.ID), names)
	}

	redactRuntimeSecrets(resp.GetWgDeviceRuntimeInfo())
	return resp, nil
}

// 兼容仍会上报密钥的旧节点。只修改本次 RPC 返回值或已复制的外部设备观测，
// 不把未定义的 UAPI 扩展字段带入面板与运行缓存。
func redactRuntimeSecrets(info *pb.WGDeviceRuntimeInfo) {
	if info == nil {
		return
	}
	info.PrivateKey = ""
	info.Extra = nil
	for _, peer := range info.Peers {
		if peer != nil {
			peer.PresharedKey = ""
			peer.Extra = nil
		}
	}
	for _, peer := range info.PeerConfigMap {
		if peer != nil {
			peer.PresharedKey = ""
		}
	}
}
