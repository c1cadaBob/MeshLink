package frpconfig

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
	"sort"
	"strings"

	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/VaalaCat/frp-panel/utils"
	frpnative "github.com/fatedier/frp/pkg/config"
	v1 "github.com/fatedier/frp/pkg/config/v1"
	"github.com/fatedier/frp/pkg/config/v1/validation"
	"github.com/samber/lo"
	"gorm.io/datatypes"
)

type ValidationResult struct {
	Valid           bool
	AgentCompatible bool
	Errors          []string
	Warnings        []string
	BlockingErrors  []string
}

type ClientConfig struct {
	Common   v1.ClientCommonConfig
	Proxies  []v1.ProxyConfigurer
	Visitors []v1.VisitorConfigurer
}

func DecodeClientCommonJSON(data []byte) (v1.ClientCommonConfig, error) {
	var config v1.ClientCommonConfig
	if err := json.Unmarshal(data, &config); err != nil {
		return config, err
	}
	return config, nil
}

func DecodeServerJSON(data []byte) (v1.ServerConfig, error) {
	var config v1.ServerConfig
	if err := json.Unmarshal(data, &config); err != nil {
		return config, err
	}
	return config, nil
}

func ClientConfigFromModels(
	client *models.FRPClient,
	proxies []*models.FRPClientProxy,
	visitors []*models.FRPClientVisitor,
) (ClientConfig, error) {
	if client == nil {
		return ClientConfig{}, fmt.Errorf("frp client is required")
	}
	proxies = append([]*models.FRPClientProxy(nil), proxies...)
	visitors = append([]*models.FRPClientVisitor(nil), visitors...)
	for _, proxy := range proxies {
		if proxy == nil {
			return ClientConfig{}, fmt.Errorf("nil frp client proxy")
		}
	}
	for _, visitor := range visitors {
		if visitor == nil {
			return ClientConfig{}, fmt.Errorf("nil frp client visitor")
		}
	}
	sort.Slice(proxies, func(i, j int) bool { return proxies[i].FRPClientProxyID < proxies[j].FRPClientProxyID })
	sort.Slice(visitors, func(i, j int) bool { return visitors[i].FRPClientVisitorID < visitors[j].FRPClientVisitorID })

	config := ClientConfig{Common: client.CommonConfig.Data()}
	var err error
	proxies, config.Visitors, err = projectXTCPConfig(&config.Common, proxies, visitors, true)
	if err != nil {
		return ClientConfig{}, err
	}
	for _, proxy := range proxies {
		if len(proxy.RawConfig) > 0 {
			var source v1.ClientConfig
			if err := frpnative.LoadConfigure(proxy.RawConfig, &source, true); err != nil {
				return ClientConfig{}, fmt.Errorf("proxy %s: %w", proxy.Name, err)
			}
			if len(source.Proxies) != 1 {
				return ClientConfig{}, fmt.Errorf("proxy %s requires exactly one source member", proxy.Name)
			}
			config.Proxies = append(config.Proxies, source.Proxies[0].ProxyConfigurer)
		} else {
			config.Proxies = append(config.Proxies, proxy.TypedConfig.Data().Configurer())
		}
	}
	names := lo.Map(config.Proxies, func(proxy v1.ProxyConfigurer, _ int) string {
		return proxy.GetBaseConfig().Name
	})
	names = append(names, lo.Map(config.Visitors, func(visitor v1.VisitorConfigurer, _ int) string { return visitor.GetBaseConfig().Name })...)
	if missing, _ := lo.Difference(config.Common.Start, names); len(missing) > 0 {
		return ClientConfig{}, fmt.Errorf("frp client start references missing proxies or visitors: %s", strings.Join(missing, ", "))
	}
	common, proxyConfigs, visitorConfigs, err := utils.CloneClientConfig(&config.Common, config.Proxies, config.Visitors)
	if err != nil {
		return ClientConfig{}, err
	}
	config = ClientConfig{Common: *common, Proxies: proxyConfigs, Visitors: visitorConfigs}
	result := ValidateClient(config)
	if !result.Valid {
		return ClientConfig{}, fmt.Errorf("invalid frp client config: %s", strings.Join(result.Errors, "; "))
	}
	return config, nil
}

// Filter by metadata before decoding so stopped or unselected invalid sources
// cannot prevent the active services from converging.
func ClientRuntimeConfigFromModels(client *models.FRPClient, proxies []*models.FRPClientProxy, visitors []*models.FRPClientVisitor) (ClientConfig, error) {
	if client == nil {
		return ClientConfig{}, fmt.Errorf("frp client is required")
	}
	common := client.CommonConfig.Data()
	active := []*models.FRPClientProxy{}
	selectedVisitors := []*models.FRPClientVisitor{}
	for _, proxy := range proxies {
		if proxy == nil {
			return ClientConfig{}, fmt.Errorf("nil frp client proxy")
		}
		if !proxy.Stopped && (len(common.Start) == 0 || slices.Contains(common.Start, proxy.Name)) {
			active = append(active, proxy)
		}
	}
	for _, visitor := range visitors {
		if visitor == nil {
			return ClientConfig{}, fmt.Errorf("nil frp client visitor")
		}
		if len(common.Start) == 0 || slices.Contains(common.Start, visitor.Name) {
			selectedVisitors = append(selectedVisitors, visitor)
		}
	}
	copied := *client
	common.Start = nil
	copied.CommonConfig = datatypes.NewJSONType(common)
	return ClientConfigFromModels(&copied, active, selectedVisitors)
}

// ClientTargetFromModels keeps proxy sources separate for rendering on managed
// agents, whose local visitor names include the connector's user prefix.
func ClientTargetFromModels(client *models.FRPClient, proxies []*models.FRPClientProxy, visitors []*models.FRPClientVisitor) (ClientConfig, []*models.FRPClientProxy, error) {
	if client == nil {
		return ClientConfig{}, nil, fmt.Errorf("frp client is required")
	}
	base := ClientConfig{Common: client.CommonConfig.Data()}
	visitors = slices.Clone(visitors)
	for _, v := range visitors {
		if v == nil {
			return ClientConfig{}, nil, fmt.Errorf("nil frp client visitor")
		}
	}
	sort.Slice(visitors, func(i, j int) bool { return visitors[i].FRPClientVisitorID < visitors[j].FRPClientVisitorID })
	var err error
	proxies, base.Visitors, err = projectXTCPConfig(&base.Common, proxies, visitors, true)
	return base, proxies, err
}

// ClientSourcesFromModels prepares unrendered source transport. The runtime
// projection is used for exports; control targets carry every proxy separately.
func ClientSourcesFromModels(client *models.FRPClient, proxies []*models.FRPClientProxy, visitors []*models.FRPClientVisitor, runtime bool) (ClientConfig, []ProxySource, error) {
	if client == nil {
		return ClientConfig{}, nil, fmt.Errorf("frp client is required")
	}
	base := ClientConfig{Common: client.CommonConfig.Data()}
	start := base.Common.Start
	proxies = append([]*models.FRPClientProxy(nil), proxies...)
	visitors = append([]*models.FRPClientVisitor(nil), visitors...)
	for _, proxy := range proxies {
		if proxy == nil {
			return ClientConfig{}, nil, fmt.Errorf("nil frp client proxy")
		}
	}
	for _, visitor := range visitors {
		if visitor == nil {
			return ClientConfig{}, nil, fmt.Errorf("nil frp client visitor")
		}
	}
	sort.Slice(proxies, func(i, j int) bool { return proxies[i].FRPClientProxyID < proxies[j].FRPClientProxyID })
	sort.Slice(visitors, func(i, j int) bool { return visitors[i].FRPClientVisitorID < visitors[j].FRPClientVisitorID })
	if runtime {
		proxies = slices.DeleteFunc(proxies, func(proxy *models.FRPClientProxy) bool {
			return proxy.Stopped || (len(start) > 0 && !slices.Contains(start, proxy.Name))
		})
		visitors = slices.DeleteFunc(visitors, func(visitor *models.FRPClientVisitor) bool {
			return len(start) > 0 && !slices.Contains(start, visitor.Name)
		})
		base.Common.Start = nil
	}
	var err error
	proxies, base.Visitors, err = projectXTCPConfig(&base.Common, proxies, visitors, false)
	if err != nil {
		return ClientConfig{}, nil, err
	}
	sources := []ProxySource{}
	for _, proxy := range proxies {
		if len(proxy.RawConfig) > 0 {
			if proxy.WorkerID != nil && proxy.WorkerTarget == nil {
				return ClientConfig{}, nil, fmt.Errorf("worker proxy source requires its target snapshot")
			}
			sources = append(sources, ProxySource{Raw: bytes.Clone(proxy.RawConfig), Format: proxy.ConfigFormat, WorkerTarget: proxy.WorkerTarget})
		} else {
			raw, err := json.Marshal(proxy.TypedConfig.Data())
			if err != nil {
				return ClientConfig{}, nil, err
			}
			if proxy.TypedConfig.Data().Configurer() == nil {
				return ClientConfig{}, nil, fmt.Errorf("proxy config is required")
			}
			source, err := json.Marshal(map[string]any{"proxies": []json.RawMessage{raw}})
			if err != nil {
				return ClientConfig{}, nil, err
			}
			sources = append(sources, ProxySource{Raw: source, Format: pb.FRPConfigFormat_FRP_CONFIG_FORMAT_JSON})
		}
	}
	return base, sources, nil
}

func ParseClientRaw(raw []byte) (ClientConfig, ValidationResult) {
	parsed, err := utils.LoadClientConfigNormal(raw, true)
	if err != nil {
		return ClientConfig{}, invalidResult(err)
	}
	config := ClientConfig{
		Common: parsed.ClientCommonConfig,
		Proxies: lo.Map(parsed.Proxies, func(config v1.TypedProxyConfig, _ int) v1.ProxyConfigurer {
			return config.ProxyConfigurer
		}),
		Visitors: lo.Map(parsed.Visitors, func(config v1.TypedVisitorConfig, _ int) v1.VisitorConfigurer {
			return config.VisitorConfigurer
		}),
	}
	return config, ValidateClient(config)
}

func ParseServerRaw(raw []byte) (v1.ServerConfig, ValidationResult) {
	parsed := &v1.ServerConfig{}
	err := utils.LoadConfigureFromContent(raw, parsed, true)
	if err != nil {
		return v1.ServerConfig{}, invalidResult(err)
	}
	if err := parsed.Complete(); err != nil {
		return v1.ServerConfig{}, invalidResult(err)
	}
	return *parsed, ValidateServer(*parsed)
}

func ValidateClient(config ClientConfig) ValidationResult {
	result := ValidationResult{AgentCompatible: true}
	for _, proxy := range config.Proxies {
		if proxy == nil {
			result.Errors = append(result.Errors, "nil frp proxy config")
		}
	}
	for _, visitor := range config.Visitors {
		if visitor == nil {
			result.Errors = append(result.Errors, "nil frp visitor config")
		}
	}
	if len(result.Errors) == 0 {
		common, proxies, visitors, err := utils.CloneClientConfig(&config.Common, config.Proxies, config.Visitors)
		if err != nil {
			result.Errors = errorStrings(err)
			return result
		}
		proxies, visitors = utils.CompleteClientConfigurers(common, proxies, visitors)
		warning, err := validation.ValidateAllClientConfig(common, proxies, visitors, nil)
		result.Warnings = errorStrings(warning)
		result.Errors = errorStrings(err)
		result.Valid = err == nil
	}
	if err := CheckClientAgentCompatibility(&config.Common); err != nil {
		result.AgentCompatible = false
		result.Errors = append(result.Errors, errorStrings(err)...)
	}
	return result
}

func ValidateServer(config v1.ServerConfig) ValidationResult {
	if blocking := CheckServerConfigBlocking(config); len(blocking) > 0 {
		return ValidationResult{Errors: blocking, BlockingErrors: blocking}
	}
	copied, err := utils.CloneServerConfig(&config)
	if err != nil {
		return invalidResult(err)
	}
	if err := copied.Complete(); err != nil {
		return invalidResult(err)
	}
	warning, err := validation.NewConfigValidator(nil).ValidateServerConfig(copied)
	if copied.Auth.TokenSource != nil {
		warning = validation.AppendError(warning, fmt.Errorf("auth tokenSource is resolved on the FRP server; check its availability there"))
	}
	issues := append(errorStrings(err), errorStrings(warning)...)
	return ValidationResult{
		Valid:           err == nil,
		AgentCompatible: err == nil,
		Errors:          issues,
		Warnings:        errorStrings(warning),
	}
}

func CheckClientAgentCompatibility(common *v1.ClientCommonConfig) error {
	if common == nil {
		return fmt.Errorf("frp client common config is required")
	}
	if len(common.IncludeConfigFiles) > 0 {
		return fmt.Errorf("frp client includes are not supported")
	}
	if len(common.FeatureGates) > 0 || common.DNSServer != "" || common.VirtualNet.Address != "" || common.WebServer.Port != 0 {
		return fmt.Errorf("managed frp clients do not support featureGates, dnsServer, virtualNet or webServer yet")
	}
	return nil
}

func BuildClientJSON(config ClientConfig) ([]byte, error) {
	// Keep local names in sync with start. The agent filters by these names
	// before applying its user namespace, while native frpc qualifies on wire.
	user := config.Common.User
	config.Common.User = ""
	common, proxies, visitors, err := utils.CloneClientConfig(&config.Common, config.Proxies, config.Visitors)
	if err != nil {
		return nil, err
	}
	common.User = user
	return json.Marshal(v1.ClientConfig{
		ClientCommonConfig: *common,
		Proxies: lo.Map(proxies, func(config v1.ProxyConfigurer, _ int) v1.TypedProxyConfig {
			return v1.TypedProxyConfig{ProxyConfigurer: config}
		}),
		Visitors: lo.Map(visitors, func(config v1.VisitorConfigurer, _ int) v1.TypedVisitorConfig {
			return v1.TypedVisitorConfig{VisitorConfigurer: config}
		}),
	})
}

func BuildServerJSON(config v1.ServerConfig) ([]byte, error) {
	copied, err := utils.CloneServerConfig(&config)
	if err != nil {
		return nil, err
	}
	return json.Marshal(copied)
}

func invalidResult(err error) ValidationResult {
	return ValidationResult{Errors: errorStrings(err)}
}

func errorStrings(err error) []string {
	if err == nil {
		return nil
	}
	if joined, ok := err.(interface{ Unwrap() []error }); ok {
		return lo.FlatMap(joined.Unwrap(), func(item error, _ int) []string { return errorStrings(item) })
	}
	return []string{err.Error()}
}

// PreviewServerSource converts the full document without evaluating node templates.
// The caller keeps its source until the user adopts the returned preview.
func PreviewServerSource(raw []byte, format, target pb.FRPConfigFormat) ([]byte, []byte, error) {
	doc, err := decodeConfigDocument(ProxySource{Raw: raw, Format: format})
	if err != nil {
		return nil, nil, err
	}
	var projection []byte
	var config v1.ServerConfig
	if err := frpnative.LoadConfigure(raw, &config, true); err == nil {
		projection, err = json.Marshal(config)
		if err != nil {
			return nil, nil, err
		}
	}
	if target == pb.FRPConfigFormat_FRP_CONFIG_FORMAT_UNSPECIFIED || target == format {
		return bytes.Clone(raw), projection, nil
	}
	if err := proxyConversionTypes(doc, target); err != nil {
		return nil, projection, err
	}
	converted, err := encodeProxyDocument(doc, target)
	return converted, projection, err
}
