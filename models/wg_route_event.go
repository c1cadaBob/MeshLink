package models

import (
	"gorm.io/datatypes"
	"gorm.io/gorm"
)

// EdgeRef 是路由翻动事件里对一条边的最小引用（避免直接依赖 services/wg 的 Edge/EdgeKey 类型）。
type EdgeRef struct {
	From uint32 `json:"from"`
	To   uint32 `json:"to"`
}

// EndpointSwitch only persists the transport and candidate ordinal, never a URL.
type EndpointSwitch struct {
	EdgeRef
	Previous       string `json:"previous"`
	Next           string `json:"next"`
	Candidate      int    `json:"candidate"`
	FailureSeconds int64  `json:"failureSeconds"`
}

// RouteChangeSummary 记录一次路由翻动新增/移除的边集合。
type RouteChangeSummary struct {
	Switches []EndpointSwitch `json:"switches,omitempty"`
	Added    []EdgeRef        `json:"added"`
	Removed  []EdgeRef        `json:"removed"`
}

// WGRouteEvent 路由翻动事件（spec §6.2）：低频、排障价值高，落库不落内存。
type WGRouteEvent struct {
	gorm.Model
	NetworkID     uint   `gorm:"index"`
	PlanHash      string `gorm:"type:varchar(64)"`
	ChangeSummary datatypes.JSONType[RouteChangeSummary]
}

func (*WGRouteEvent) TableName() string {
	return "wg_route_events"
}
