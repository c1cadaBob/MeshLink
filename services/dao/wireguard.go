package dao

import (
	"fmt"
	"strings"
	"time"

	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/VaalaCat/frp-panel/services/app"
	"gorm.io/gorm"
)

var ErrWireGuardPortInUse error = &app.RespError{Code: pb.RespCode_RESP_CODE_CONFLICT, Message: "listen port is already used on this node"}
var ErrWireGuardNameInUse error = &app.RespError{Code: pb.RespCode_RESP_CODE_CONFLICT, Message: "interface name is already used on this node"}

type WireGuardConflict struct {
	Field         string `json:"field"`
	Port          uint32 `json:"port,omitempty"`
	Protocol      string `json:"protocol,omitempty"`
	ResourceUUID  string `json:"resourceUuid,omitempty"`
	InterfaceName string `json:"interfaceName,omitempty"`
	DisplayName   string `json:"displayName,omitempty"`
}
type WireGuardConflictError struct {
	Reason    string              `json:"reason"`
	AgentID   string              `json:"agentId"`
	Conflicts []WireGuardConflict `json:"conflicts"`
}

func (e *WireGuardConflictError) Error() string {
	parts := make([]string, 0, len(e.Conflicts))
	for _, conflict := range e.Conflicts {
		if conflict.Port > 0 {
			parts = append(parts, fmt.Sprintf("%s %d (%s)", conflict.Protocol, conflict.Port, conflict.Field))
		} else {
			parts = append(parts, conflict.Field)
		}
	}
	return fmt.Sprintf("%s: %s", e.Unwrap().Error(), strings.Join(parts, ", "))
}
func (e *WireGuardConflictError) Unwrap() error {
	if e.Reason == "wireguard_interface_name_in_use" {
		return ErrWireGuardNameInUse
	}
	return ErrWireGuardPortInUse
}
func (e *WireGuardConflictError) DiagnosticDetails() any { return e }

func wireGuardConflictOwner(request, occupied *models.WireGuard, conflict WireGuardConflict) WireGuardConflict {
	// Device-wide constraints may encounter another owner's record. Do not expose its identity.
	if request.UserId == occupied.UserId && request.TenantId == occupied.TenantId && !occupied.DeletedAt.Valid {
		conflict.ResourceUUID = occupied.UUID
		conflict.InterfaceName = occupied.Name
		conflict.DisplayName = occupied.DisplayName
	}
	return conflict
}

type WireGuardQuery interface {
	GetWireGuardResourceIDByUUID(userInfo models.UserInfo, resourceTable, resourceUUID string) (uint32, error)
	GetWireGuardByID(userInfo models.UserInfo, id uint) (wireGuard *models.WireGuard, err error)
	AdminGetWireGuardByAgentIDAndInterfaceName(agentID, interfaceName string) (wireGuard *models.WireGuard, err error)
	GetWireGuardsByNetworkID(userInfo models.UserInfo, networkID uint) (wireGuards []*models.WireGuard, err error)
	GetWireGuardDisplayNamesByIDs(userInfo models.UserInfo, networkID uint, ids []uint) (names map[uint32]string, err error)
	GetWireGuardLocalAddressesByNetworkID(userInfo models.UserInfo, networkID uint) (addresses []string, err error)
	ListWireGuardsWithFilters(userInfo models.UserInfo, page, pageSize int, filter *models.WireGuardEntity, keyword string) (wireGuards []*models.WireGuard, err error)
	AdminListWireGuardsWithAgentID(agentID string) (wireGuards []*models.WireGuard, err error)
	AdminListWireGuardsWithNetworkIDs(networkIDs []uint) (wireGuards []*models.WireGuard, err error)
	CountWireGuardsWithFilters(userInfo models.UserInfo, filter *models.WireGuardEntity, keyword string) (count int64, err error)
	// CountWireGuardsByAccessPointWGID 统计以 apID 为接入点的成员数(D-ap 拒删守卫用)。
	CountWireGuardsByAccessPointWGID(userInfo models.UserInfo, apID uint) (count int64, err error)
}

type WireGuardMutation interface {
	CreateWireGuard(userInfo models.UserInfo, wg *models.WireGuard) (err error)
	UpdateWireGuard(userInfo models.UserInfo, id uint, wg *models.WireGuard) (err error)
	RotateWireGuardKey(userInfo models.UserInfo, id uint, privateKey string) error
	UpdateWireGuardConfGeneratedAt(userInfo models.UserInfo, id uint, version, at time.Time) error
	DeleteWireGuard(userInfo models.UserInfo, id uint) (err error)
}

type wireGuardQuery struct{ *queryImpl }
type wireGuardMutation struct{ *mutationImpl }

func newWireGuardQuery(base *queryImpl) WireGuardQuery          { return &wireGuardQuery{base} }
func newWireGuardMutation(base *mutationImpl) WireGuardMutation { return &wireGuardMutation{base} }

func (m *wireGuardMutation) CreateWireGuard(userInfo models.UserInfo, wg *models.WireGuard) error {
	if err := validateWireGuardForCreate(wg); err != nil {
		return err
	}

	wg.UserId = uint32(userInfo.GetUserID())
	wg.TenantId = uint32(userInfo.GetTenantID())

	db := m.ctx.GetApp().GetDBManager().GetDefaultDB()
	if err := PrepareWireGuardPorts(db, wg); err != nil {
		return err
	}
	// Endpoint 的 Agent 归属校验及创建、复用、解绑由业务层维护。
	// 此处只保存 WireGuard，避免 GORM 自动写入未经业务层处理的关联端点。
	return db.Omit("AdvertisedEndpoints").Create(wg).Error
}

// PrepareWireGuardPorts 写库前调用：WsListenPort 为 0 时改成 ListenPort；同一 agent 上的其他接口
// （排除 wg.ID）占用了相同的 UDP 端口，或相同的实际 WS 端口（ws_listen_port 为 0 时取
// listen_port，agent 启动 WS 服务时就是这么取的）时，返回 ErrWireGuardPortInUse。
// AgentID 为 nil（external 成员）时不处理；值为 0 的一侧不检查。查询用 Unscoped，与唯一索引的范围一致。
func PrepareWireGuardPorts(tx *gorm.DB, wg *models.WireGuard) error {
	if wg == nil || wg.WireGuardEntity == nil || wg.AgentID == nil {
		return nil
	}
	if wg.WsListenPort == 0 {
		wg.WsListenPort = wg.ListenPort
	}

	var conditions []string
	var args []any
	if wg.ListenPort != 0 {
		conditions = append(conditions, "listen_port = ?")
		args = append(args, wg.ListenPort)
	}
	if wg.WsListenPort != 0 {
		conditions = append(conditions, "ws_listen_port = ?", "(ws_listen_port = 0 AND listen_port = ?)")
		args = append(args, wg.WsListenPort, wg.WsListenPort)
	}
	if len(conditions) == 0 {
		return nil
	}

	var occupied []models.WireGuard
	err := tx.Unscoped().Model(&models.WireGuard{}).
		Select("id", "uuid", "name", "display_name", "user_id", "tenant_id", "listen_port", "ws_listen_port", "deleted_at").
		Where("agent_id = ? AND id <> ?", *wg.AgentID, wg.ID).
		Where("("+strings.Join(conditions, " OR ")+")", args...).
		Order("id").Find(&occupied).Error
	if err != nil {
		return fmt.Errorf("check wireguard ports on agent %s: %w", *wg.AgentID, err)
	}
	if len(occupied) > 0 {
		diagnostic := &WireGuardConflictError{Reason: "wireguard_port_in_use", AgentID: *wg.AgentID}
		for _, other := range occupied {
			if wg.ListenPort != 0 && wg.ListenPort == other.ListenPort {
				diagnostic.Conflicts = append(diagnostic.Conflicts, wireGuardConflictOwner(wg, &other, WireGuardConflict{Field: "listenPort", Protocol: "UDP", Port: wg.ListenPort}))
			}
			otherWS := other.WsListenPort
			if otherWS == 0 {
				otherWS = other.ListenPort
			}
			if wg.WsListenPort != 0 && wg.WsListenPort == otherWS {
				diagnostic.Conflicts = append(diagnostic.Conflicts, wireGuardConflictOwner(wg, &other, WireGuardConflict{Field: "wsListenPort", Protocol: "TCP/WS", Port: wg.WsListenPort}))
			}
		}
		return diagnostic
	}
	if wg.Name != "" {
		var other models.WireGuard
		err := tx.Unscoped().Select("id", "uuid", "name", "display_name", "user_id", "tenant_id", "deleted_at").Where("agent_id = ? AND id <> ? AND name = ?", *wg.AgentID, wg.ID, wg.Name).Limit(1).Find(&other).Error
		if err != nil {
			return fmt.Errorf("check wireguard interface name: %w", err)
		}
		if other.ID != 0 {
			return &WireGuardConflictError{Reason: "wireguard_interface_name_in_use", AgentID: *wg.AgentID, Conflicts: []WireGuardConflict{wireGuardConflictOwner(wg, &other, WireGuardConflict{Field: "interfaceName"})}}
		}
	}
	return nil
}

func validateWireGuardForCreate(wg *models.WireGuard) error {
	if wg == nil || wg.WireGuardEntity == nil {
		return fmt.Errorf("invalid wireguard entity")
	}
	if wg.DisplayName == "" || wg.LocalAddress == "" || (wg.PrivateKey == "" && wg.PublicKey == "") {
		return fmt.Errorf("invalid wireguard fields")
	}
	if wg.MemberKind != defs.WGMemberExternal && wg.Name == "" {
		return fmt.Errorf("invalid wireguard fields")
	}
	return nil
}

func (m *wireGuardMutation) UpdateWireGuard(userInfo models.UserInfo, id uint, wg *models.WireGuard) error {
	if id == 0 || wg == nil || wg.WireGuardEntity == nil {
		return fmt.Errorf("invalid wireguard id or entity")
	}

	wg.UserId = uint32(userInfo.GetUserID())
	wg.TenantId = uint32(userInfo.GetTenantID())

	db := m.ctx.GetApp().GetDBManager().GetDefaultDB()

	wg.Model = gorm.Model{ID: id}
	if err := PrepareWireGuardPorts(db, wg); err != nil {
		return err
	}
	// 普通编辑不能覆盖并发轮换后的密钥或导出记录。端点由处理器单独绑定。
	return db.Select("*").Omit("CreatedAt", "uuid", "PrivateKey", "PublicKey", "ConfGeneratedAt",
		"AdvertisedEndpoints", "Network", "AccessPoint", "Agent").
		Where("id = ? AND user_id = ? AND tenant_id = ?", id, userInfo.GetUserID(), userInfo.GetTenantID()).
		Updates(wg).Error
}

// RotateWireGuardKey 只更新当前用户持有的面板生成密钥。旧的配置导出记录同时失效。
func (m *wireGuardMutation) RotateWireGuardKey(userInfo models.UserInfo, id uint, privateKey string) error {
	if id == 0 || privateKey == "" {
		return fmt.Errorf("invalid wireguard id or key")
	}
	result := m.ctx.GetApp().GetDBManager().GetDefaultDB().Model(&models.WireGuard{}).
		Where("id = ? AND user_id = ? AND tenant_id = ? AND private_key <> ''", id, userInfo.GetUserID(), userInfo.GetTenantID()).
		Updates(map[string]any{"private_key": privateKey, "public_key": "", "conf_generated_at": nil})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// UpdateWireGuardConfGeneratedAt 只记录生成时间，不触发 UpdatedAt 更新。设备在生成期间
// 被编辑或轮换时拒绝旧配置，避免把过期的密钥再次写回或标为最新。
func (m *wireGuardMutation) UpdateWireGuardConfGeneratedAt(userInfo models.UserInfo, id uint, version, at time.Time) error {
	if id == 0 {
		return fmt.Errorf("invalid wireguard id")
	}
	result := m.ctx.GetApp().GetDBManager().GetDefaultDB().Model(&models.WireGuard{}).
		Where("id = ? AND user_id = ? AND tenant_id = ? AND updated_at = ?", id, userInfo.GetUserID(), userInfo.GetTenantID(), version).
		UpdateColumn("conf_generated_at", at)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return fmt.Errorf("wireguard configuration changed during export; retry")
	}
	return nil
}

func (m *wireGuardMutation) DeleteWireGuard(userInfo models.UserInfo, id uint) error {
	if id == 0 {
		return fmt.Errorf("invalid wireguard id")
	}
	db := m.ctx.GetApp().GetDBManager().GetDefaultDB()
	return db.Unscoped().Where(&models.WireGuard{
		Model: gorm.Model{ID: id},
		WireGuardEntity: &models.WireGuardEntity{
			UserId:   uint32(userInfo.GetUserID()),
			TenantId: uint32(userInfo.GetTenantID()),
		},
	}).Delete(&models.WireGuard{}).Error
}

func (q *wireGuardQuery) GetWireGuardByID(userInfo models.UserInfo, id uint) (*models.WireGuard, error) {
	if id == 0 {
		return nil, fmt.Errorf("invalid wireguard id")
	}
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var m models.WireGuard
	if err := db.
		Preload("AdvertisedEndpoints", ownedEndpointAssociation(userInfo)).
		Preload("Network", ownedWireGuardAssociation(userInfo)).
		Preload("AccessPoint", ownedWireGuardAssociation(userInfo)).
		Where("id = ? AND user_id = ? AND tenant_id = ?", id, userInfo.GetUserID(), userInfo.GetTenantID()).
		First(&m).Error; err != nil {
		return nil, err
	}
	return &m, nil
}

func (q *wireGuardQuery) AdminGetWireGuardByAgentIDAndInterfaceName(agentID, interfaceName string) (*models.WireGuard, error) {
	if agentID == "" || interfaceName == "" {
		return nil, fmt.Errorf("invalid client id or interface name")
	}
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var m models.WireGuard

	if err := db.Where(&models.WireGuard{WireGuardEntity: &models.WireGuardEntity{
		AgentID: &agentID,
		Name:    interfaceName,
	}}).First(&m).Error; err != nil {
		return nil, err
	}
	return &m, nil
}

func (q *wireGuardQuery) GetWireGuardsByNetworkID(userInfo models.UserInfo, networkID uint) ([]*models.WireGuard, error) {
	if networkID == 0 {
		return nil, fmt.Errorf("invalid network id")
	}
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var list []*models.WireGuard
	if err := db.Preload("Network", ownedWireGuardAssociation(userInfo)).
		Preload("AccessPoint", ownedWireGuardAssociation(userInfo)).
		Preload("AdvertisedEndpoints", ownedEndpointAssociation(userInfo)).
		Where(&models.WireGuard{WireGuardEntity: &models.WireGuardEntity{
			UserId:    uint32(userInfo.GetUserID()),
			TenantId:  uint32(userInfo.GetTenantID()),
			NetworkID: networkID,
		}}).
		Find(&list).Error; err != nil {
		return nil, err
	}
	return list, nil
}

func (q *wireGuardQuery) GetWireGuardDisplayNamesByIDs(userInfo models.UserInfo, networkID uint, ids []uint) (map[uint32]string, error) {
	names := make(map[uint32]string, len(ids))
	if len(ids) == 0 {
		return names, nil
	}
	if networkID == 0 {
		return nil, fmt.Errorf("invalid network id")
	}
	type wireGuardDisplayName struct {
		ID          uint
		DisplayName string
	}
	var rows []wireGuardDisplayName
	// behavior change: route history labels read only requested current rows in the verified owner/network scope.
	if err := q.ctx.GetApp().GetDBManager().GetDefaultDB().Model(&models.WireGuard{}).
		Select("id", "display_name").
		Where(&models.WireGuard{WireGuardEntity: &models.WireGuardEntity{
			UserId: uint32(userInfo.GetUserID()), TenantId: uint32(userInfo.GetTenantID()), NetworkID: networkID,
		}}).
		Where("id IN ?", ids).
		Find(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		names[uint32(row.ID)] = row.DisplayName
	}
	return names, nil
}

func (q *wireGuardQuery) GetWireGuardLocalAddressesByNetworkID(userInfo models.UserInfo, networkID uint) ([]string, error) {
	if networkID == 0 {
		return nil, fmt.Errorf("invalid network id")
	}
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var list []string
	if err := db.Model(&models.WireGuard{}).Where(&models.WireGuard{WireGuardEntity: &models.WireGuardEntity{
		UserId:    uint32(userInfo.GetUserID()),
		TenantId:  uint32(userInfo.GetTenantID()),
		NetworkID: networkID,
	}}).Pluck("local_address", &list).Error; err != nil {
		return nil, err
	}
	return list, nil
}

func (q *wireGuardQuery) ListWireGuardsWithFilters(userInfo models.UserInfo, page, pageSize int, filter *models.WireGuardEntity, keyword string) ([]*models.WireGuard, error) {
	if page < 1 || pageSize < 1 {
		return nil, fmt.Errorf("invalid page or page size")
	}
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var list []*models.WireGuard
	offset := (page - 1) * pageSize

	scoped := applyWireGuardReadFilters(db.Model(&models.WireGuard{}), userInfo, filter, keyword).
		Preload("AdvertisedEndpoints", ownedEndpointAssociation(userInfo)).
		Preload("Network", ownedWireGuardAssociation(userInfo)).
		Preload("AccessPoint", ownedWireGuardAssociation(userInfo))
	if err := scoped.Order("wireguards.id ASC").Offset(offset).Limit(pageSize).Find(&list).Error; err != nil {
		return nil, err
	}
	return list, nil
}

func (q *wireGuardQuery) AdminListWireGuardsWithAgentID(agentID string) ([]*models.WireGuard, error) {
	if agentID == "" {
		return nil, nil
	}
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var list []*models.WireGuard
	if err := db.Where(&models.WireGuard{WireGuardEntity: &models.WireGuardEntity{AgentID: &agentID}}).
		Preload("AdvertisedEndpoints").Preload("Network").Preload("AccessPoint").Find(&list).Error; err != nil {
		return nil, err
	}
	return list, nil
}

func (q *wireGuardQuery) AdminListWireGuardsWithNetworkIDs(networkIDs []uint) ([]*models.WireGuard, error) {
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var list []*models.WireGuard
	if err := db.Where("network_id IN ?", networkIDs).
		Preload("AdvertisedEndpoints").Preload("Network").Preload("AccessPoint").Find(&list).Error; err != nil {
		return nil, err
	}
	return list, nil
}

func (q *wireGuardQuery) CountWireGuardsWithFilters(userInfo models.UserInfo, filter *models.WireGuardEntity, keyword string) (int64, error) {
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var count int64
	base := applyWireGuardReadFilters(db.Model(&models.WireGuard{}), userInfo, filter, keyword)
	if err := base.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func ownedWireGuardAssociation(userInfo models.UserInfo) func(*gorm.DB) *gorm.DB {
	return func(db *gorm.DB) *gorm.DB {
		return db.Where("user_id = ? AND tenant_id = ?", userInfo.GetUserID(), userInfo.GetTenantID())
	}
}

func applyWireGuardReadFilters(db *gorm.DB, userInfo models.UserInfo, filter *models.WireGuardEntity, keyword string) *gorm.DB {
	db = db.Where("wireguards.user_id = ? AND wireguards.tenant_id = ?", userInfo.GetUserID(), userInfo.GetTenantID())
	if filter != nil {
		if filter.AgentID != nil && *filter.AgentID != "" {
			db = db.Where("wireguards.agent_id = ?", *filter.AgentID)
		}
		if filter.NetworkID != 0 {
			db = db.Where("wireguards.network_id = ?", filter.NetworkID)
		}
	}
	if len(keyword) > 0 {
		// behavior change: keyword includes readable names and treats LIKE metacharacters as literal text.
		like := literalLikePattern(keyword)
		tagsColumn := "wireguards.tags"
		if db.Dialector.Name() == "sqlite" {
			tagsColumn = "CAST(wireguards.tags AS TEXT)"
		}
		db = db.Where(fmt.Sprintf(`wireguards.display_name LIKE ? ESCAPE '!' OR wireguards.name LIKE ? ESCAPE '!' OR wireguards.local_address LIKE ? ESCAPE '!' OR
			wireguards.agent_id LIKE ? ESCAPE '!' OR %s LIKE ? ESCAPE '!' OR EXISTS (
				SELECT 1 FROM networks
				WHERE networks.id = wireguards.network_id
					AND networks.user_id = wireguards.user_id
					AND networks.tenant_id = wireguards.tenant_id
					AND networks.deleted_at IS NULL
					AND networks.name LIKE ? ESCAPE '!'
			)`, tagsColumn), like, like, like, like, like, like)
	}
	return db
}

func (q *wireGuardQuery) CountWireGuardsByAccessPointWGID(userInfo models.UserInfo, apID uint) (int64, error) {
	if apID == 0 {
		return 0, fmt.Errorf("invalid access point id")
	}
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var count int64
	if err := db.Model(&models.WireGuard{}).
		Where(&models.WireGuard{WireGuardEntity: &models.WireGuardEntity{
			UserId:   uint32(userInfo.GetUserID()),
			TenantId: uint32(userInfo.GetTenantID()),
		}}).
		Where("access_point_wg_id = ?", apID).
		Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}
