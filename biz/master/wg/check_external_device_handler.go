package wg

import (
	"context"
	"errors"
	"strconv"
	"time"

	"github.com/VaalaCat/frp-panel/common"
	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/VaalaCat/frp-panel/services/app"
	"github.com/VaalaCat/frp-panel/services/dao"
	"github.com/gin-gonic/gin"
)

// CheckExternalDevice 只向外部设备绑定的接入点实时取样，失败时禁止用周期快照代替。
func CheckExternalDevice(ctx *app.Context, req *pb.GetWireGuardRuntimeInfoRequest) (*pb.GetWireGuardRuntimeInfoResponse, error) {
	user := common.GetUserInfo(ctx)
	if user == nil || !user.Valid() {
		return nil, errors.New("invalid user")
	}
	q := dao.NewQuery(ctx)
	dev, err := q.GetWireGuardByID(user, uint(req.GetId()))
	if err != nil || dev.MemberKind != defs.WGMemberExternal {
		return nil, errors.New("external device unavailable")
	}
	ap, err := q.GetWireGuardByID(user, dev.AccessPointWGIDOrZero())
	if err != nil || !externalAccessPointMatches(dev, ap) {
		return nil, errors.New("external device access point unavailable")
	}

	parent := ctx.GetCtx()
	if c, ok := parent.(*gin.Context); ok && c.Request != nil {
		c.Header("Cache-Control", "private, no-store")
		parent = c.Request.Context()
	}
	requestCtx, cancel := context.WithTimeout(parent, 6*time.Second)
	defer cancel()
	sample := &pb.GetWireGuardRuntimeInfoResponse{}
	err = callGetWireGuardRuntimeInfo(app.NewContext(requestCtx, ctx.GetApp()), ap.AgentIDOrEmpty(), ap.Name, sample)
	raw := sample.GetWgDeviceRuntimeInfo()
	if err != nil || requestCtx.Err() != nil || sample.GetStatus() == nil || sample.GetStatus().GetCode() != pb.RespCode_RESP_CODE_SUCCESS ||
		raw == nil || raw.GetErrno() != 0 || (raw.GetInterfaceName() != "" && raw.GetInterfaceName() != ap.Name) {
		return nil, errors.New("live access point runtime unavailable")
	}

	// 仅返回本设备的观测值。旧节点可能还会附带其他成员、密钥和接入地址。
	info := &pb.WGDeviceRuntimeInfo{
		ListenPort:   raw.GetListenPort(),
		RelayCapable: raw.RelayCapable,
		VirtualIp:    ap.LocalAddress,
		Extra: map[string]string{
			"access_point_uuid": ap.UUID,
			"observed_at_ms":    strconv.FormatInt(time.Now().UnixMilli(), 10),
		},
	}
	if ep := externalUDPEndpoint(ap); ep != nil {
		info.Extra["udp_host"] = ep.Host
		info.Extra["udp_port"] = strconv.FormatUint(uint64(ep.Port), 10)
	}
	if peer := matchExternalRuntimePeer(raw, dev); peer != nil {
		info.Peers = []*pb.WGPeerRuntimeInfo{{
			PublicKey:             peer.GetPublicKey(),
			RxBytes:               peer.GetRxBytes(),
			TxBytes:               peer.GetTxBytes(),
			LastHandshakeTimeSec:  peer.GetLastHandshakeTimeSec(),
			LastHandshakeTimeNsec: peer.GetLastHandshakeTimeNsec(),
		}}
	}
	return &pb.GetWireGuardRuntimeInfoResponse{
		Status:              &pb.Status{Code: pb.RespCode_RESP_CODE_SUCCESS, Message: "success"},
		WgDeviceRuntimeInfo: info,
	}, nil
}
