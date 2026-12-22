package wg

import (
	"context"
	"encoding/hex"
	"errors"
	"testing"

	"github.com/VaalaCat/frp-panel/common"
	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/VaalaCat/frp-panel/services/app"
	"github.com/VaalaCat/frp-panel/services/dao"
	"github.com/samber/lo"
	"golang.zx2c4.com/wireguard/wgctrl/wgtypes"
	"google.golang.org/protobuf/proto"
)

func TestCheckExternalDevice_LiveAndScoped(t *testing.T) {
	fx := setupExternalRuntimeFixture(t, "live")
	dev, err := dao.NewQuery(fx.ctx).GetWireGuardByID(common.GetUserInfo(fx.ctx), uint(fx.extID))
	if err != nil {
		t.Fatal(err)
	}
	key, err := wgtypes.ParseKey(fx.pub)
	if err != nil {
		t.Fatal("invalid test fixture")
	}
	peer := &pb.WGPeerRuntimeInfo{
		PublicKey: hex.EncodeToString(key[:]), TxBytes: 30, RxBytes: 10,
		LastHandshakeTimeSec: 123, LastHandshakeTimeNsec: 333,
	}
	raw := proto.Clone(peer).(*pb.WGPeerRuntimeInfo)
	raw.PresharedKey, raw.Endpoint = "REDACTED", "example.invalid:443"
	raw.Extra = map[string]string{"internal": "omit"}
	other := &pb.WGPeerRuntimeInfo{PublicKey: "other"}
	report := &pb.WGDeviceRuntimeInfo{
		Peers: []*pb.WGPeerRuntimeInfo{other, raw}, PrivateKey: "REDACTED",
		Extra: map[string]string{"internal": "omit"}, RelayCapable: lo.ToPtr(false),
		InterfaceName: "n-live-ap", ListenPort: 51820,
	}
	original := callGetWireGuardRuntimeInfo
	defer func() { callGetWireGuardRuntimeInfo = original }()
	callGetWireGuardRuntimeInfo = func(ctx *app.Context, agentID, name string, resp *pb.GetWireGuardRuntimeInfoResponse) error {
		if _, ok := ctx.Deadline(); !ok || agentID != "c-live-ap" || name != "n-live-ap" {
			t.Fatal("must select the saved access point with a bounded deadline")
		}
		resp.Status = &pb.Status{Code: pb.RespCode_RESP_CODE_SUCCESS}
		resp.WgDeviceRuntimeInfo = report
		return nil
	}
	req := &pb.GetWireGuardRuntimeInfoRequest{Uuid: &dev.UUID, AgentId: lo.ToPtr("other"), InterfaceName: lo.ToPtr("other")}
	resp, err := WithResourceUUIDs(CheckExternalDevice)(fx.ctx, req)
	if err != nil {
		t.Fatal(err)
	}
	info := resp.GetWgDeviceRuntimeInfo()
	when := info.GetExtra()["observed_at_ms"]
	if when == "" || !proto.Equal(info, &pb.WGDeviceRuntimeInfo{
		Peers: []*pb.WGPeerRuntimeInfo{peer}, ListenPort: 51820, RelayCapable: lo.ToPtr(false),
		VirtualIp: dev.AccessPoint.LocalAddress,
		Extra: map[string]string{
			"access_point_uuid": dev.AccessPoint.UUID, "observed_at_ms": when,
			"udp_host": "h-udp", "udp_port": "443",
		},
	}) {
		t.Fatal("must return only this device's counters and authorized metadata")
	}
	report.Peers = []*pb.WGPeerRuntimeInfo{other}
	resp, err = CheckExternalDevice(fx.ctx, req)
	if err != nil || resp.GetWgDeviceRuntimeInfo() == nil || len(resp.GetWgDeviceRuntimeInfo().GetPeers()) != 0 {
		t.Fatal("a live report without this device must indicate a missing peer")
	}
}

func TestCheckExternalDevice_NoCacheFallback(t *testing.T) {
	fx := setupExternalRuntimeFixture(t, "offline")
	fx.ctx.GetApp().GetNetworkTopologyCache().SetRuntimeInfo(fx.apID, &pb.WGDeviceRuntimeInfo{
		Peers: []*pb.WGPeerRuntimeInfo{{PublicKey: fx.pub, TxBytes: 500, RxBytes: 300, LastHandshakeTimeSec: 123}},
	})
	original := callGetWireGuardRuntimeInfo
	defer func() { callGetWireGuardRuntimeInfo = original }()
	for _, reason := range []string{"offline", "empty", "wrong interface", "errno", "no status"} {
		callGetWireGuardRuntimeInfo = func(ctx *app.Context, agentID, name string, resp *pb.GetWireGuardRuntimeInfoResponse) error {
			resp.Status = &pb.Status{Code: pb.RespCode_RESP_CODE_SUCCESS}
			switch reason {
			case "offline":
				return errors.New("offline")
			case "wrong interface":
				resp.WgDeviceRuntimeInfo = &pb.WGDeviceRuntimeInfo{InterfaceName: "other"}
			case "errno":
				resp.WgDeviceRuntimeInfo = &pb.WGDeviceRuntimeInfo{Errno: 1}
			case "no status":
				resp.Status = nil
				resp.WgDeviceRuntimeInfo = &pb.WGDeviceRuntimeInfo{}
			}
			return nil
		}
		if resp, err := CheckExternalDevice(fx.ctx, &pb.GetWireGuardRuntimeInfoRequest{Id: &fx.extID}); err == nil || resp != nil {
			t.Fatalf("must not fall back to cached data for %s", reason)
		}
	}
}

func TestCheckExternalDevice_RejectsInvalidScope(t *testing.T) {
	fx := setupExternalRuntimeFixture(t, "scope")
	original := callGetWireGuardRuntimeInfo
	defer func() { callGetWireGuardRuntimeInfo = original }()
	callGetWireGuardRuntimeInfo = func(*app.Context, string, string, *pb.GetWireGuardRuntimeInfoResponse) error {
		t.Fatal("invalid scope must not reach RPC")
		return nil
	}
	reject := func(ctx *app.Context, id uint32) {
		t.Helper()
		if resp, err := CheckExternalDevice(ctx, &pb.GetWireGuardRuntimeInfoRequest{Id: &id}); err == nil || resp != nil {
			t.Fatal("expected a scope error")
		}
	}
	reject(fx.ctx, uint32(fx.apID))
	reject(fx.ctx.Background(), fx.extID)
	other := context.WithValue(context.Background(), defs.UserInfoKey, &models.UserEntity{UserID: 1, TenantID: 2})
	reject(app.NewContext(other, fx.ctx.GetApp()), fx.extID)
	db := fx.ctx.GetApp().GetDBManager().GetDefaultDB()
	if err := db.Model(&models.WireGuard{}).Where("id = ?", fx.apID).Update("network_id", 999).Error; err != nil {
		t.Fatal(err)
	}
	reject(fx.ctx, fx.extID)
}
