package dao

import (
	"fmt"

	"github.com/VaalaCat/frp-panel/defs"
	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/services/wg"
	"gorm.io/gorm"
)

type EndpointQuery interface {
	GetEndpointByID(userInfo models.UserInfo, id uint) (endpoint *models.Endpoint, err error)
	ListEndpoints(userInfo models.UserInfo, page, pageSize int) (endpoints []*models.Endpoint, err error)
	CountEndpoints(userInfo models.UserInfo) (count int64, err error)
	ListEndpointsWithFilters(userInfo models.UserInfo, page, pageSize int, agentID string, wireguardID uint, keyword string) (endpoints []*models.Endpoint, err error)
	CountEndpointsWithFilters(userInfo models.UserInfo, agentID string, wireguardID uint, keyword string) (count int64, err error)
}

type EndpointMutation interface {
	CreateEndpoint(userInfo models.UserInfo, endpoint *models.EndpointEntity) (err error)
	UpdateEndpoint(userInfo models.UserInfo, id uint, endpoint *models.EndpointEntity) (err error)
	DeleteEndpoint(userInfo models.UserInfo, id uint) (err error)
}

type endpointQuery struct{ *queryImpl }
type endpointMutation struct{ *mutationImpl }

func newEndpointQuery(base *queryImpl) EndpointQuery          { return &endpointQuery{base} }
func newEndpointMutation(base *mutationImpl) EndpointMutation { return &endpointMutation{base} }

func ownedEndpointAssociation(userInfo models.UserInfo) func(*gorm.DB) *gorm.DB {
	return func(db *gorm.DB) *gorm.DB {
		return db.Where("user_id = ? AND tenant_id = ?", userInfo.GetUserID(), userInfo.GetTenantID())
	}
}

// 外部设备只使用接入点的 UDP 地址。直接修改端点不会更新接口时间，
// 在同一事务内仅清除相关设备的导出时间，避免其他接入点的配置也被标记过期。
func invalidateEndpointExports(tx *gorm.DB, user models.UserInfo, before, after *models.EndpointEntity) error {
	accessPoint := func(ep *models.EndpointEntity) uint {
		if ep == nil || wg.EndpointTransportNameFromFields(ep.Type, ep.Uri) != defs.TransportUDP {
			return 0
		}
		return ep.WireGuardIDOrZero()
	}
	oldID, newID := accessPoint(before), accessPoint(after)
	if oldID == newID && (oldID == 0 || (before.Host == after.Host && before.Port == after.Port)) {
		return nil
	}
	ids := make([]uint, 0, 2)
	if oldID != 0 {
		ids = append(ids, oldID)
	}
	if newID != 0 && newID != oldID {
		ids = append(ids, newID)
	}
	return tx.Model(&models.WireGuard{}).
		Where("user_id = ? AND tenant_id = ? AND member_kind = ?", user.GetUserID(), user.GetTenantID(), defs.WGMemberExternal).
		Where("access_point_wg_id IN ? AND conf_generated_at IS NOT NULL", ids).
		UpdateColumn("conf_generated_at", nil).Error
}

func (m *endpointMutation) CreateEndpoint(userInfo models.UserInfo, endpoint *models.EndpointEntity) error {
	if endpoint == nil {
		return fmt.Errorf("invalid endpoint entity")
	}
	if len(endpoint.Host) == 0 || endpoint.Port == 0 {
		return fmt.Errorf("invalid endpoint host or port")
	}
	endpoint.UserID = userInfo.GetUserID()
	endpoint.TenantID = userInfo.GetTenantID()
	db := m.ctx.GetApp().GetDBManager().GetDefaultDB()
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&models.Endpoint{EndpointEntity: endpoint}).Error; err != nil {
			return err
		}
		return invalidateEndpointExports(tx, userInfo, nil, endpoint)
	})
}

func (m *endpointMutation) UpdateEndpoint(userInfo models.UserInfo, id uint, endpoint *models.EndpointEntity) error {
	if id == 0 || endpoint == nil {
		return fmt.Errorf("invalid endpoint id or entity")
	}
	db := m.ctx.GetApp().GetDBManager().GetDefaultDB()
	return db.Transaction(func(tx *gorm.DB) error {
		var owned models.Endpoint
		if err := tx.Scopes(ownedEndpointAssociation(userInfo)).First(&owned, id).Error; err != nil {
			return err
		}
		endpoint.UserID, endpoint.TenantID = owned.UserID, owned.TenantID
		if err := tx.Model(&models.Endpoint{}).Scopes(ownedEndpointAssociation(userInfo)).Where("id = ?", id).
			Select("Host", "Port", "Type", "Uri", "AgentID", "WireGuardID").
			Updates(&models.Endpoint{EndpointEntity: endpoint}).Error; err != nil {
			return err
		}
		return invalidateEndpointExports(tx, userInfo, owned.EndpointEntity, endpoint)
	})
}

func (m *endpointMutation) DeleteEndpoint(userInfo models.UserInfo, id uint) error {
	if id == 0 {
		return fmt.Errorf("invalid endpoint id")
	}
	db := m.ctx.GetApp().GetDBManager().GetDefaultDB()
	return db.Transaction(func(tx *gorm.DB) error {
		var owned models.Endpoint
		if err := tx.Scopes(ownedEndpointAssociation(userInfo)).First(&owned, id).Error; err != nil {
			return err
		}
		if err := tx.Unscoped().Scopes(ownedEndpointAssociation(userInfo)).Delete(&models.Endpoint{}, id).Error; err != nil {
			return err
		}
		return invalidateEndpointExports(tx, userInfo, owned.EndpointEntity, nil)
	})
}

func (q *endpointQuery) GetEndpointByID(userInfo models.UserInfo, id uint) (*models.Endpoint, error) {
	if id == 0 {
		return nil, fmt.Errorf("invalid endpoint id")
	}
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var e models.Endpoint
	if err := db.Preload("WireGuard", ownedWireGuardAssociation(userInfo)).Where("user_id = ? AND tenant_id = ?", userInfo.GetUserID(), userInfo.GetTenantID()).
		Where(&models.Endpoint{Model: gorm.Model{ID: id}}).First(&e).Error; err != nil {
		return nil, err
	}
	return &e, nil
}

func (q *endpointQuery) ListEndpoints(userInfo models.UserInfo, page, pageSize int) ([]*models.Endpoint, error) {
	if page < 1 || pageSize < 1 {
		return nil, fmt.Errorf("invalid page or page size")
	}
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	var list []*models.Endpoint
	offset := (page - 1) * pageSize
	if err := db.Preload("WireGuard", ownedWireGuardAssociation(userInfo)).Where("user_id = ? AND tenant_id = ?", userInfo.GetUserID(), userInfo.GetTenantID()).
		Offset(offset).Limit(pageSize).Find(&list).Error; err != nil {
		return nil, err
	}
	return list, nil
}

func (q *endpointQuery) CountEndpoints(userInfo models.UserInfo) (int64, error) {
	var count int64
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()
	if err := db.Model(&models.Endpoint{}).
		Where("user_id = ? AND tenant_id = ?", userInfo.GetUserID(), userInfo.GetTenantID()).
		Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

// ListEndpointsWithFilters 根据 agentID / wireguardID / keyword 过滤端点
func (q *endpointQuery) ListEndpointsWithFilters(userInfo models.UserInfo, page, pageSize int, agentID string, wireguardID uint, keyword string) ([]*models.Endpoint, error) {
	if page < 1 || pageSize < 1 {
		return nil, fmt.Errorf("invalid page or page size")
	}
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()

	// 若指定 agentID，先校验归属
	if len(agentID) > 0 {
		if _, err := newAgentQuery(q.queryImpl).GetAgent(userInfo, agentID); err != nil {
			return nil, err
		}
	}

	var list []*models.Endpoint
	offset := (page - 1) * pageSize
	query := applyEndpointReadFilters(db.Model(&models.Endpoint{}), userInfo, agentID, wireguardID, keyword).
		Preload("WireGuard", ownedWireGuardAssociation(userInfo))
	if err := query.Offset(offset).Limit(pageSize).Find(&list).Error; err != nil {
		return nil, err
	}
	return list, nil
}

func (q *endpointQuery) CountEndpointsWithFilters(userInfo models.UserInfo, agentID string, wireguardID uint, keyword string) (int64, error) {
	db := q.ctx.GetApp().GetDBManager().GetDefaultDB()

	if len(agentID) > 0 {
		if _, err := newAgentQuery(q.queryImpl).GetAgent(userInfo, agentID); err != nil {
			return 0, err
		}
	}

	var count int64
	query := applyEndpointReadFilters(db.Model(&models.Endpoint{}), userInfo, agentID, wireguardID, keyword)
	if err := query.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func applyEndpointReadFilters(db *gorm.DB, userInfo models.UserInfo, agentID string, wireguardID uint, keyword string) *gorm.DB {
	db = db.Where("endpoints.user_id = ? AND endpoints.tenant_id = ?", userInfo.GetUserID(), userInfo.GetTenantID())
	if len(agentID) > 0 {
		db = db.Where("endpoints.agent_id = ?", agentID)
	}
	if wireguardID > 0 {
		db = db.Where("endpoints.wire_guard_id = ?", wireguardID)
	}
	if len(keyword) > 0 {
		// behavior change: keyword includes readable owner names and treats LIKE metacharacters as literal text.
		like := literalLikePattern(keyword)
		db = db.Where(`endpoints.host LIKE ? ESCAPE '!' OR endpoints.uri LIKE ? ESCAPE '!' OR endpoints.type LIKE ? ESCAPE '!' OR endpoints.agent_id LIKE ? ESCAPE '!' OR EXISTS (
			SELECT 1 FROM wireguards
			WHERE wireguards.id = endpoints.wire_guard_id
				AND wireguards.user_id = endpoints.user_id
				AND wireguards.tenant_id = endpoints.tenant_id
				AND wireguards.deleted_at IS NULL
				AND wireguards.display_name LIKE ? ESCAPE '!'
		)`, like, like, like, like, like)
	}
	return db
}
