package frpconfig

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/VaalaCat/frp-panel/models"
	frpnative "github.com/fatedier/frp/pkg/config"
	v1 "github.com/fatedier/frp/pkg/config/v1"
	"github.com/fatedier/frp/pkg/naming"
	"gorm.io/datatypes"
)

const (
	xtcpFallbackKey     = "meshlink.xtcpFallback"
	xtcpFallbackVisitor = "@meshlink/stcp"
	xtcpFallbackSuffix  = "-meshlink-stcp"
)

// XTCPPairsWithName also reserves the generated service on other connectors
// using the same gateway. Ordinary names don't require parsing any metadata.
func XTCPPairsWithName(name, other string, view map[string]json.RawMessage) bool {
	if name+xtcpFallbackSuffix != other {
		return false
	}
	var protocol string
	var metadata map[string]string
	return json.Unmarshal(view["type"], &protocol) == nil && protocol == "xtcp" &&
		json.Unmarshal(view["metadatas"], &metadata) == nil && metadata[xtcpFallbackKey] == "stcp"
}

func qualifiedName(user, name string) string {
	if user == "" || strings.HasPrefix(name, user+".") {
		return name
	}
	return user + "." + name
}

func reserveFallbackName(common *v1.ClientCommonConfig, names map[string]bool, name string) (string, error) {
	fallback := name + xtcpFallbackSuffix
	if utf8.RuneCountInString(fallback) > 255 {
		return "", fmt.Errorf("XTCP fallback requires a name of at most %d characters", 255-len(xtcpFallbackSuffix))
	}
	qualified := qualifiedName(common.User, fallback)
	if names[qualified] {
		return "", fmt.Errorf("XTCP fallback name %q already exists, rename the conflicting entry", fallback)
	}
	if slices.Contains(common.Start, fallback) {
		return "", fmt.Errorf("XTCP fallback cannot be selected separately, use %q in start", name)
	}
	names[qualified] = true
	if slices.Contains(common.Start, name) {
		common.Start = append(slices.Clone(common.Start), fallback)
	}
	return fallback, nil
}

// A structured connector can contain both typed services and single-proxy
// source documents. Inspect only XTCP sources and never evaluate node templates.
func fallbackProvider(proxy *models.FRPClientProxy) (*v1.XTCPProxyConfig, error) {
	if len(proxy.RawConfig) == 0 {
		cfg, ok := proxy.TypedConfig.Data().Configurer().(*v1.XTCPProxyConfig)
		if !ok || cfg.Metadatas[xtcpFallbackKey] != "stcp" {
			return nil, nil
		}
		return cfg.Clone().(*v1.XTCPProxyConfig), nil
	}
	if proxy.ProxyType != "xtcp" {
		return nil, nil
	}
	source := ProxySource{Raw: proxy.RawConfig, Format: proxy.ConfigFormat}
	_, raw, err := decodeProxySource(source)
	if err != nil {
		// Unquoted numeric templates can only be parsed after node rendering.
		// They remain untouched unless the user requested an automatic pair.
		if !bytes.Contains(source.Raw, []byte(xtcpFallbackKey)) {
			return nil, nil
		}
		return nil, fmt.Errorf("XTCP fallback requires a parseable service source, check node templates")
	}
	metadatas, _ := raw["metadatas"].(map[string]any)
	if metadatas[xtcpFallbackKey] != "stcp" {
		return nil, nil
	}
	// Re-encoding a template in another format can change its meaning or
	// turn escaped literal braces into an executable template on the node.
	canonical, err := json.Marshal(raw)
	if err != nil || bytes.Contains(canonical, []byte("{{")) || bytes.Contains(source.Raw, []byte("{{")) {
		return nil, fmt.Errorf("automatic XTCP fallback requires a static service configuration without node templates")
	}
	var parsed v1.ClientConfig
	if err := frpnative.LoadConfigure(source.Raw, &parsed, true); err != nil || len(parsed.Proxies) != 1 {
		return nil, fmt.Errorf("XTCP fallback requires a valid XTCP service configuration")
	}
	cfg, ok := parsed.Proxies[0].ProxyConfigurer.(*v1.XTCPProxyConfig)
	if !ok || cfg.Name != proxy.Name || cfg.Metadatas[xtcpFallbackKey] != "stcp" {
		return nil, fmt.Errorf("XTCP fallback service identity mismatch")
	}
	return cfg, nil
}

// projectXTCPConfig creates native FRP resources in a copy of the connector
// snapshot. The database and the editor keep a single service. No new agent
// capability is needed to consume the resulting STCP proxy.
func projectXTCPConfig(common *v1.ClientCommonConfig, proxies []*models.FRPClientProxy, visitors []*models.FRPClientVisitor, managed bool) ([]*models.FRPClientProxy, []v1.VisitorConfigurer, error) {
	// Both kinds share the start list. A generated name must never cause an
	// unrelated service or visitor to be selected.
	names := make(map[string]bool, len(proxies)+len(visitors))
	for _, proxy := range proxies {
		if proxy == nil {
			return nil, nil, fmt.Errorf("nil frp proxy config")
		}
		names[qualifiedName(common.User, proxy.Name)] = true
	}
	configs := make([]v1.VisitorConfigurer, 0, len(visitors))
	for _, visitor := range visitors {
		if visitor == nil || visitor.TypedConfig.Data().Configurer() == nil {
			return nil, nil, fmt.Errorf("nil frp visitor config")
		}
		cfg := visitor.TypedConfig.Data().Configurer()
		names[qualifiedName(common.User, cfg.GetBaseConfig().Name)] = true
		configs = append(configs, cfg)
	}
	projected, err := projectXTCPProxies(common, proxies, names, managed)
	if err != nil {
		return nil, nil, err
	}
	configs, err = projectXTCPVisitors(common, configs, names, managed)
	return projected, configs, err
}

func projectXTCPProxies(common *v1.ClientCommonConfig, proxies []*models.FRPClientProxy, names map[string]bool, managed bool) ([]*models.FRPClientProxy, error) {
	out := slices.Clone(proxies)
	for i, proxy := range proxies {
		if proxy.Stopped {
			continue
		}
		cfg, err := fallbackProvider(proxy)
		if err != nil {
			return nil, err
		}
		if cfg == nil {
			continue
		}
		if strings.TrimSpace(cfg.Secretkey) == "" {
			return nil, fmt.Errorf("XTCP fallback requires a service secretKey")
		}
		name, err := reserveFallbackName(common, names, cfg.Name)
		if err != nil {
			return nil, err
		}
		// Managed agents qualify local names in CompleteClientConfigurers.
		// FRP then adds the wire prefix for both managed and native clients.
		// A longer wire name would invalidate the gateway's traffic batch.
		localName := name
		if managed {
			localName = qualifiedName(common.User, name)
		}
		if utf8.RuneCountInString(naming.AddUserPrefix(common.User, localName)) > 255 {
			return nil, fmt.Errorf("XTCP fallback service name exceeds 255 characters with user prefixes, shorten the service name")
		}
		delete(cfg.Metadatas, xtcpFallbackKey)
		stcp := &v1.STCPProxyConfig{
			ProxyBaseConfig: cfg.ProxyBaseConfig.Clone(),
			Secretkey:       cfg.Secretkey,
			AllowUsers:      slices.Clone(cfg.AllowUsers),
		}
		stcp.Name, stcp.Type = name, string(v1.ProxyTypeSTCP)
		for _, member := range []v1.ProxyConfigurer{cfg, stcp} {
			typed, err := models.NewFRPClientProxyConfig(member)
			if err != nil {
				return nil, err
			}
			child := *proxy
			child.RawConfig = nil
			child.Name, child.ProxyType = typed.Name(), typed.Type()
			child.TypedConfig = datatypes.NewJSONType(typed)
			if member == cfg {
				out[i] = &child
			} else {
				child.FRPClientProxyID = ""
				out = append(out, &child)
			}
		}
	}
	return out, nil
}

// The visitor often lives on a different machine. Its local opt-in points to
// the same deterministic remote name without ever fetching the provider key.
func projectXTCPVisitors(common *v1.ClientCommonConfig, visitors []v1.VisitorConfigurer, names map[string]bool, managed bool) ([]v1.VisitorConfigurer, error) {
	out := slices.Clone(visitors)
	for i, visitor := range visitors {
		cfg, ok := visitor.(*v1.XTCPVisitorConfig)
		if !ok || cfg.FallbackTo != xtcpFallbackVisitor {
			continue
		}
		if strings.TrimSpace(cfg.SecretKey) == "" {
			return nil, fmt.Errorf("XTCP fallback requires a visitor secretKey")
		}
		if cfg.FallbackTimeoutMs < 0 || cfg.FallbackTimeoutMs > 20000 {
			return nil, fmt.Errorf("XTCP fallbackTimeoutMs must be between 1 and 20000 ms or 0 for the default")
		}
		name, err := reserveFallbackName(common, names, cfg.Name)
		if err != nil {
			return nil, err
		}
		main := cfg.Clone().(*v1.XTCPVisitorConfig)
		main.FallbackTo = name
		if managed {
			main.FallbackTo = qualifiedName(common.User, name)
		}
		fallback := &v1.STCPVisitorConfig{VisitorBaseConfig: cfg.VisitorBaseConfig.Clone()}
		fallback.Name, fallback.Type = name, string(v1.VisitorTypeSTCP)
		fallback.ServerName += xtcpFallbackSuffix
		fallback.BindPort = -1
		// Only the public-facing visitor should start the plugin.
		fallback.Plugin = v1.TypedVisitorPluginOptions{}
		out[i] = main
		out = append(out, fallback)
	}
	return out, nil
}
