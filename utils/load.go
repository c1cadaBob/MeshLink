package utils

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"github.com/fatedier/frp/pkg/config"
	v1 "github.com/fatedier/frp/pkg/config/v1"
	"github.com/fatedier/frp/pkg/config/v1/validation"
	"github.com/samber/lo"
)

func LoadContentWithTemplate(content []byte, values *config.Values) ([]byte, error) {
	return config.RenderWithTemplate(content, values)
}

func LoadConfigureFromContent(content []byte, c any, strict bool) error {
	ans, err := LoadContentWithTemplate(content, config.GetValues())
	if err != nil {
		return err
	}
	return config.LoadConfigure(ans, c, strict)
}

func LoadProxiesFromContent(content []byte) ([]v1.TypedProxyConfig, error) {
	allCfg := &v1.ClientConfig{}

	if err := LoadConfigureFromContent(content, allCfg, true); err != nil {
		return nil, err
	}

	return allCfg.Proxies, nil
}

func LoadVisitorsFromContent(content []byte) ([]v1.TypedVisitorConfig, error) {
	allCfg := &v1.ClientConfig{}

	if err := LoadConfigureFromContent(content, allCfg, true); err != nil {
		return nil, err
	}

	return allCfg.Visitors, nil
}

func LoadClientConfigNormal(content []byte, strict bool) (*v1.ClientConfig, error) {
	var (
		cliCfg *v1.ClientCommonConfig
	)

	allCfg := v1.ClientConfig{}
	if err := LoadConfigureFromContent(content, &allCfg, strict); err != nil {
		return nil, err
	}
	cliCfg = &allCfg.ClientCommonConfig
	cliCfg.Complete()
	allCfg.ClientCommonConfig = *cliCfg
	return &allCfg, nil
}

func LoadClientConfig(content []byte, strict bool) (
	*v1.ClientCommonConfig,
	[]v1.ProxyConfigurer,
	[]v1.VisitorConfigurer,
	error,
) {
	var (
		cliCfg      *v1.ClientCommonConfig
		proxyCfgs   = make([]v1.ProxyConfigurer, 0)
		visitorCfgs = make([]v1.VisitorConfigurer, 0)
	)

	allCfg := v1.ClientConfig{}
	if err := LoadConfigureFromContent(content, &allCfg, strict); err != nil {
		return nil, nil, nil, err
	}
	cliCfg = &allCfg.ClientCommonConfig
	for _, c := range allCfg.Proxies {
		proxyCfgs = append(proxyCfgs, c.ProxyConfigurer)
	}
	for _, c := range allCfg.Visitors {
		visitorCfgs = append(visitorCfgs, c.VisitorConfigurer)
	}

	if err := cliCfg.Complete(); err != nil {
		return nil, nil, nil, err
	}
	proxyCfgs, visitorCfgs = config.FilterClientConfigurers(cliCfg, proxyCfgs, visitorCfgs)
	proxyCfgs, visitorCfgs = CompleteClientConfigurers(cliCfg, proxyCfgs, visitorCfgs)
	return cliCfg, proxyCfgs, visitorCfgs, nil
}

func LoadServerConfig(content []byte, strict bool) (*v1.ServerConfig, error) {
	var (
		svrCfg = &v1.ServerConfig{}
	)
	if err := LoadConfigureFromContent(content, svrCfg, strict); err != nil {
		return nil, err
	}

	if err := svrCfg.Complete(); err != nil {
		return nil, err
	}
	if _, err := validation.NewConfigValidator(nil).ValidateServerConfig(svrCfg); err != nil {
		return nil, err
	}
	if err := ValidateServerTokenSource(svrCfg); err != nil {
		return nil, err
	}

	return svrCfg, nil
}

// CloneClientConfig 深拷贝已补全的 FRP 强类型配置，避免重复补全名称和默认值。
func CloneClientConfig(commonCfg *v1.ClientCommonConfig, proxies []v1.ProxyConfigurer, visitors []v1.VisitorConfigurer) (*v1.ClientCommonConfig, []v1.ProxyConfigurer, []v1.VisitorConfigurer, error) {
	raw, err := json.Marshal(struct {
		*v1.ClientCommonConfig
		Proxies  []v1.ProxyConfigurer   `json:"proxies"`
		Visitors []v1.VisitorConfigurer `json:"visitors"`
	}{commonCfg, proxies, visitors})
	if err != nil {
		return nil, nil, nil, err
	}
	var copied v1.ClientConfig
	err = json.Unmarshal(raw, &copied)
	if err != nil {
		return nil, nil, nil, err
	}
	if err := copied.ClientCommonConfig.Complete(); err != nil {
		return nil, nil, nil, err
	}
	proxyCfgs := lo.Map(copied.Proxies, func(p v1.TypedProxyConfig, _ int) v1.ProxyConfigurer { return p.ProxyConfigurer })
	visitorCfgs := lo.Map(copied.Visitors, func(v v1.TypedVisitorConfig, _ int) v1.VisitorConfigurer { return v.VisitorConfigurer })
	proxyCfgs, visitorCfgs = CompleteClientConfigurers(&copied.ClientCommonConfig, proxyCfgs, visitorCfgs)
	return &copied.ClientCommonConfig,
		proxyCfgs, visitorCfgs, nil
}

// CloneServerConfig 深拷贝已补全的 FRPS 强类型配置。
func CloneServerConfig(cfg *v1.ServerConfig) (*v1.ServerConfig, error) {
	if cfg == nil {
		return nil, fmt.Errorf("frp server config is required")
	}
	raw, err := json.Marshal(cfg)
	if err != nil {
		return nil, err
	}
	copied := &v1.ServerConfig{}
	err = json.Unmarshal(raw, copied)
	if err != nil {
		return nil, err
	}
	if err := copied.Complete(); err != nil {
		return nil, err
	}
	if _, err := validation.NewConfigValidator(nil).ValidateServerConfig(copied); err != nil {
		return nil, err
	}
	return copied, nil
}

// CompleteClientConfigurers applies FRP defaults and the user namespace while
// avoiding duplicate prefixes when a parsed config is cloned more than once.
func CompleteClientConfigurers(common *v1.ClientCommonConfig, proxies []v1.ProxyConfigurer, visitors []v1.VisitorConfigurer) ([]v1.ProxyConfigurer, []v1.VisitorConfigurer) {
	proxies = config.CompleteProxyConfigurers(proxies)
	visitors = config.CompleteVisitorConfigurers(visitors)
	if common == nil || common.User == "" {
		return proxies, visitors
	}
	prefix := common.User + "."
	for _, proxy := range proxies {
		base := proxy.GetBaseConfig()
		if !strings.HasPrefix(base.Name, prefix) {
			base.Name = prefix + base.Name
		}
	}
	for _, visitor := range visitors {
		base := visitor.GetBaseConfig()
		if !strings.HasPrefix(base.Name, prefix) {
			base.Name = prefix + base.Name
		}
		if base.ServerUser != "" {
			if !strings.HasPrefix(base.ServerName, base.ServerUser+".") {
				base.ServerName = base.ServerUser + "." + base.ServerName
			}
		} else if !strings.HasPrefix(base.ServerName, prefix) {
			base.ServerName = prefix + base.ServerName
		}
	}
	return proxies, visitors
}

// ValidateServerTokenSource validates source settings and checks file sources
// are readable without logging or returning token contents.
func ValidateServerTokenSource(cfg *v1.ServerConfig) error {
	if cfg == nil {
		return nil
	}
	for _, source := range []*v1.ValueSource{cfg.Auth.TokenSource} {
		if source == nil {
			continue
		}
		if err := source.Validate(); err != nil {
			return err
		}
		if source.Type == "file" && source.File != nil {
			file, err := os.Open(source.File.Path)
			if err != nil {
				return fmt.Errorf("validate auth token source file: %w", err)
			}
			if err := file.Close(); err != nil {
				return fmt.Errorf("validate auth token source file: %w", err)
			}
		}
	}
	return nil
}
