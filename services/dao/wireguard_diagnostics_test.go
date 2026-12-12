package dao

import (
	"github.com/VaalaCat/frp-panel/models"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestWireGuardConflictOwnerOnlyExposesOwnedInterface(t *testing.T) {
	request := &models.WireGuard{WireGuardEntity: &models.WireGuardEntity{UserId: 1, TenantId: 2}}
	other := &models.WireGuard{WireGuardEntity: &models.WireGuardEntity{UUID: "owned-interface", Name: "wg0", DisplayName: "Home", UserId: 1, TenantId: 2}}
	conflict := WireGuardConflict{Field: "listenPort", Port: 51820, Protocol: "UDP"}
	owned := wireGuardConflictOwner(request, other, conflict)
	require.Equal(t, "owned-interface", owned.ResourceUUID)
	require.Equal(t, "wg0", owned.InterfaceName)
	other.UserId = 3
	hidden := wireGuardConflictOwner(request, other, conflict)
	require.Empty(t, hidden.ResourceUUID)
	require.Empty(t, hidden.InterfaceName)
	require.Empty(t, hidden.DisplayName)
	require.Equal(t, uint32(51820), hidden.Port)
}
