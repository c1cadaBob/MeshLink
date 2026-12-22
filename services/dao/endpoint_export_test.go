package dao

import (
	"fmt"
	"testing"
	"time"

	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/models"
	"github.com/stretchr/testify/require"
)

func TestEndpointChangesInvalidateOnlyLinkedExternalExports(t *testing.T) {
	ctx, owner := newDaoTestCtx(t)
	db := ctx.GetApp().GetDBManager().GetDefaultDB()
	m := NewMutation(ctx)
	stamp := time.Now().UTC().Truncate(time.Second)
	next := 0
	member := func(kind string, accessPoint *uint, userID, tenantID uint32) uint {
		next++
		row := &models.WireGuard{WireGuardEntity: &models.WireGuardEntity{
			MemberKind: kind, UserId: userID, TenantId: tenantID, NetworkID: 1,
			DisplayName: fmt.Sprintf("member-%d", next), LocalAddress: fmt.Sprintf("10.0.0.%d/32", next),
			AccessPointWGID: accessPoint, ConfGeneratedAt: &stamp,
		}}
		require.NoError(t, db.Create(row).Error)
		return row.ID
	}
	ap := member(defs.WGMemberManaged, nil, 1, 1)
	other := member(defs.WGMemberManaged, nil, 1, 1)
	device := member(defs.WGMemberExternal, &ap, 1, 1)
	otherDevice := member(defs.WGMemberExternal, &other, 1, 1)
	foreignUser := member(defs.WGMemberExternal, &ap, 2, 1)
	foreignTenant := member(defs.WGMemberExternal, &ap, 1, 2)
	check := func(id uint, stale bool) {
		t.Helper()
		var row models.WireGuard
		require.NoError(t, db.First(&row, id).Error)
		require.Equal(t, stale, row.ConfGeneratedAt == nil, "member %d", id)
	}
	refresh := func(id uint) {
		t.Helper()
		require.NoError(t, db.Model(&models.WireGuard{}).Where("id = ?", id).UpdateColumn("conf_generated_at", stamp).Error)
	}
	ep := &models.EndpointEntity{Host: "gateway.example", Port: 51820, Type: defs.TransportUDP, WireGuardID: &ap}
	require.NoError(t, m.CreateEndpoint(owner, ep))
	check(device, true)
	refresh(device)
	var saved models.Endpoint
	require.NoError(t, db.Where("uuid = ?", ep.UUID).First(&saved).Error)

	// 无变化、无权限的保存都不能作废导出。
	require.NoError(t, m.UpdateEndpoint(owner, saved.ID, ep))
	check(device, false)
	otherOwner := &models.UserEntity{UserID: 1, TenantID: 2}
	ep.Port = 10022
	require.Error(t, m.UpdateEndpoint(otherOwner, saved.ID, ep))
	require.Error(t, m.DeleteEndpoint(otherOwner, saved.ID))
	check(device, false)

	require.NoError(t, m.UpdateEndpoint(owner, saved.ID, ep))
	check(device, true)
	check(otherDevice, false)
	refresh(device)
	ep.WireGuardID = &other
	require.NoError(t, m.UpdateEndpoint(owner, saved.ID, ep))
	check(device, true)
	check(otherDevice, true)
	refresh(device)
	refresh(otherDevice)
	require.NoError(t, m.DeleteEndpoint(owner, saved.ID))
	check(device, false)
	check(otherDevice, true)
	check(foreignUser, false)
	check(foreignTenant, false)
	check(ap, false)

	// 仅 WebSocket 的地址不进入原生客户端配置。
	ep.Type, ep.WireGuardID = defs.TransportWS, &ap
	require.NoError(t, m.CreateEndpoint(owner, ep))
	check(device, false)
}

func TestEndpointExportInvalidationFailureRollsBackPortChange(t *testing.T) {
	ctx, owner := newDaoTestCtx(t)
	db := ctx.GetApp().GetDBManager().GetDefaultDB()
	ap := uint(3)
	ep := &models.EndpointEntity{Host: "gateway.example", Port: 51820, Type: defs.TransportUDP, WireGuardID: &ap}
	require.NoError(t, NewMutation(ctx).CreateEndpoint(owner, ep))
	var saved models.Endpoint
	require.NoError(t, db.Where("uuid = ?", ep.UUID).First(&saved).Error)
	now := time.Now()
	require.NoError(t, db.Create(&models.WireGuard{WireGuardEntity: &models.WireGuardEntity{
		MemberKind: defs.WGMemberExternal, UserId: 1, TenantId: 1, AccessPointWGID: &ap, ConfGeneratedAt: &now,
	}}).Error)
	require.NoError(t, db.Exec(`CREATE TRIGGER fail_export_reset BEFORE UPDATE OF conf_generated_at ON wireguards
		BEGIN SELECT RAISE(ABORT, 'test rollback'); END`).Error)
	ep.Port = 10022
	require.ErrorContains(t, NewMutation(ctx).UpdateEndpoint(owner, saved.ID, ep), "test rollback")
	got, err := NewQuery(ctx).GetEndpointByID(owner, saved.ID)
	require.NoError(t, err)
	require.EqualValues(t, 51820, got.Port)
}
