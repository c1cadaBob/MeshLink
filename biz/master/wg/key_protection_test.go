package wg

import (
	"bytes"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/VaalaCat/frp-panel/services/app"
	"github.com/VaalaCat/frp-panel/services/dao"
	"github.com/gin-gonic/gin"
	"github.com/sirupsen/logrus"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/proto"
)

func TestPanelAndAgentKeyBoundaries(t *testing.T) {
	ctx, user := newLinkQueryTestCtx(t)
	network := createTestNetworkForAddress(t, ctx, user, "key-scope", "10.0.74.0/24")
	ap := createTestAccessPoint(t, ctx, user, network.ID, "key-ap", defs.TransportUDP)
	require.True(t, ap.ToAgentPB().GetPrivateKey() == ap.PrivateKey && ap.PrivateKey != "", "the owning agent needs its private key")
	created, err := CreateWireGuard(ctx, newExternalCreateReq(uint32(network.ID), uint32(ap.ID), "phone"))
	require.NoError(t, err)
	device := created.GetWireguardConfig()
	listed, err := ListWireGuards(ctx, &pb.ListWireGuardsRequest{Page: proto.Int32(1), PageSize: proto.Int32(10)})
	require.NoError(t, err)
	require.Len(t, listed.GetWireguardConfigs(), 2)
	for _, item := range listed.GetWireguardConfigs() {
		detail, err := GetWireGuard(ctx, &pb.GetWireGuardRequest{Id: &item.Id})
		require.NoError(t, err)
		for _, cfg := range []*pb.WireGuardConfig{item, detail.GetWireguardConfig()} {
			require.True(t, cfg.GetPublicKey() != "" && cfg.GetPrivateKey() == "" && cfg.GetPanelManagedKey(), "panel must return only the public identity and key mode")
		}
	}
	record, err := dao.NewQuery(ctx).GetWireGuardByID(user, uint(device.Id))
	require.NoError(t, err)
	require.NotEmpty(t, device.Uuid)
	var audit bytes.Buffer
	logger := logrus.New()
	logger.SetOutput(&audit)
	for _, actor := range []models.UserInfo{user, &models.UserEntity{UserID: 99, TenantID: user.GetTenantID()}, &models.UserEntity{UserID: user.GetUserID(), TenantID: 99}} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Set(defs.UserInfoKey, actor)
		requestCtx := app.NewContext(c, ctx.GetApp())
		requestCtx.SetLogger(logger)
		resp, err := WithResourceUUIDs(GetExternalDeviceConf)(requestCtx, &pb.GetExternalDeviceConfRequest{WireguardUuid: &device.Uuid})
		require.Contains(t, recorder.Header().Get("Cache-Control"), "no-store")
		if actor == user {
			require.NoError(t, err)
			require.True(t, strings.Contains(resp.GetConf(), record.PrivateKey), "authorized export did not contain the stored key")
		} else {
			require.Error(t, err)
			require.True(t, resp == nil)
			_, err = WithResourceUUIDs(RotateWireGuardKey)(requestCtx, &pb.RotateWireGuardKeyRequest{WireguardId: &device.Id})
			require.Error(t, err)
		}
	}
	events := audit.String()
	require.True(t, strings.Count(events, "wireguard key audit") == 5 && strings.Contains(events, "success=true") && strings.Contains(events, "success=false"))
	require.False(t, strings.Contains(events, record.PrivateKey) || strings.Contains(events, "PrivateKey") || strings.Contains(events, "[Interface]"))
}
