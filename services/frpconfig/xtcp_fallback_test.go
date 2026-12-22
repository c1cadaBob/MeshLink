package frpconfig

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/VaalaCat/frp-panel/utils"
	v1 "github.com/fatedier/frp/pkg/config/v1"
	"github.com/stretchr/testify/require"
	"gorm.io/datatypes"
)

func fallbackModels(t *testing.T) (*models.FRPClient, *models.FRPClientProxy, *models.FRPClientVisitor) {
	t.Helper()
	client := &models.FRPClient{ConfigMode: models.FRPConfigModeStructured, CommonConfig: datatypes.NewJSONType(v1.ClientCommonConfig{
		User: "team", Start: []string{"admin", "visit"},
	})}
	proxy := &models.FRPClientProxy{
		Name: "admin", ProxyType: "xtcp", ConfigFormat: pb.FRPConfigFormat_FRP_CONFIG_FORMAT_TOML,
		RawConfig: []byte(`[[proxies]]
name = "admin"
type = "xtcp"
secretKey = "EXAMPLE_ONLY"
localIP = "127.0.0.2"
localPort = 8080
allowUsers = ["team"]
[proxies.transport]
useCompression = true
[proxies.metadatas]
"meshlink.xtcpFallback" = "stcp"
other = "value"
`),
	}
	visitor, err := models.NewFRPClientVisitorConfig(&v1.XTCPVisitorConfig{
		VisitorBaseConfig: v1.VisitorBaseConfig{
			Name: "visit", Type: "xtcp", ServerName: "admin", SecretKey: "EXAMPLE_ONLY", BindPort: 9000,
		},
		FallbackTo: xtcpFallbackVisitor,
	})
	require.NoError(t, err)
	return client, proxy, &models.FRPClientVisitor{Name: "visit", VisitorType: "xtcp", TypedConfig: datatypes.NewJSONType(visitor)}
}

func TestXTCPFallbackManagedAndExportedPairs(t *testing.T) {
	client, p, v := fallbackModels(t)
	proxies := []*models.FRPClientProxy{p}
	visitors := []*models.FRPClientVisitor{v}
	original := string(p.RawConfig)
	// Service and visitor can be generated independently on separate nodes.
	provider, pair, err := ClientTargetFromModels(client, proxies, nil)
	require.NoError(t, err)
	require.Len(t, pair, 2)
	require.Contains(t, provider.Common.Start, "admin-meshlink-stcp")
	main := pair[0].TypedConfig.Data().Configurer().(*v1.XTCPProxyConfig)
	fallback := pair[1].TypedConfig.Data().Configurer().(*v1.STCPProxyConfig)
	require.Equal(t, "admin-meshlink-stcp", fallback.Name)
	require.Equal(t, main.AllowUsers, fallback.AllowUsers)
	require.Equal(t, main.Secretkey, fallback.Secretkey)
	require.Equal(t, main.ProxyBackend, fallback.ProxyBackend)
	require.True(t, fallback.Transport.UseCompression)
	require.Equal(t, map[string]string{"other": "value"}, fallback.Metadatas)
	require.Equal(t, original, string(p.RawConfig))
	fallback.AllowUsers[0] = "different"
	require.Equal(t, []string{"team"}, main.AllowUsers)
	again, _, err := projectXTCPConfig(&provider.Common, pair, nil, true)
	require.NoError(t, err)
	require.Len(t, again, 2)

	consumer, _, err := ClientTargetFromModels(client, nil, visitors)
	require.NoError(t, err)
	raw, err := BuildClientJSON(consumer)
	require.NoError(t, err)
	_, _, prepared, err := utils.LoadClientConfig(raw, true)
	require.NoError(t, err)
	require.Len(t, prepared, 2)
	primary := prepared[0].(*v1.XTCPVisitorConfig)
	backup := prepared[1].(*v1.STCPVisitorConfig)
	require.Equal(t, 1000, primary.FallbackTimeoutMs)
	require.Equal(t, "team.visit-meshlink-stcp", primary.FallbackTo)
	require.Equal(t, backup.Name, primary.FallbackTo)
	require.Equal(t, "team."+fallback.Name, backup.ServerName)
	require.Equal(t, -1, backup.BindPort)
	require.Equal(t, primary.SecretKey, backup.SecretKey)
	require.Equal(t, xtcpFallbackVisitor, v.TypedConfig.Data().Configurer().(*v1.XTCPVisitorConfig).FallbackTo)
	require.Equal(t, []string{"admin", "visit"}, client.CommonConfig.Data().Start)

	base, sources, err := ClientSourcesFromModels(client, proxies, visitors, false)
	require.NoError(t, err)
	raw, err = BuildClientSourceJSON(base, sources)
	require.NoError(t, err)
	require.NotContains(t, string(raw), xtcpFallbackKey)
	require.NotContains(t, string(raw), xtcpFallbackVisitor)
	config, result := ParseClientRaw(raw)
	require.True(t, result.Valid)
	require.Len(t, config.Proxies, 2)
	require.Len(t, config.Visitors, 2)
	require.Equal(t, "visit-meshlink-stcp", config.Visitors[0].(*v1.XTCPVisitorConfig).FallbackTo)
	require.Equal(t, "admin-meshlink-stcp", config.Visitors[1].GetBaseConfig().ServerName)
	require.ElementsMatch(t, []string{"admin", "visit", "admin-meshlink-stcp", "visit-meshlink-stcp"}, config.Common.Start)
}

func TestXTCPFallbackOptInAndScope(t *testing.T) {
	client, p, v := fallbackModels(t)
	proxies := []*models.FRPClientProxy{p}
	visitors := []*models.FRPClientVisitor{v}
	p.Stopped = true
	cfg, err := ClientRuntimeConfigFromModels(client, proxies, visitors)
	require.NoError(t, err)
	require.Empty(t, cfg.Proxies)
	p.Stopped = false
	client.CommonConfig = datatypes.NewJSONType(v1.ClientCommonConfig{Start: []string{"admin-meshlink-stcp"}})
	_, _, err = ClientTargetFromModels(client, proxies, visitors)
	require.ErrorContains(t, err, "cannot be selected separately")
	client.CommonConfig = datatypes.NewJSONType(v1.ClientCommonConfig{Start: []string{"unrelated"}})
	base, sources, err := ClientSourcesFromModels(client, proxies, visitors, true)
	require.NoError(t, err)
	require.Empty(t, base.Visitors)
	require.Empty(t, sources)
	client.CommonConfig = datatypes.NewJSONType(v1.ClientCommonConfig{})
	p.RawConfig = []byte(strings.ReplaceAll(string(p.RawConfig), "meshlink.xtcpFallback", "unrelated"))
	v.TypedConfig.Data().Configurer().(*v1.XTCPVisitorConfig).FallbackTo = "manual"
	cfg, err = ClientRuntimeConfigFromModels(client, proxies, visitors)
	require.NoError(t, err)
	require.Len(t, cfg.Proxies, 1)
	require.Len(t, cfg.Visitors, 1)
	require.Equal(t, "manual", cfg.Visitors[0].(*v1.XTCPVisitorConfig).FallbackTo)
	for _, protocol := range []string{"xtcp", "stcp", "sudp"} {
		var typed models.FRPClientProxyConfig
		require.NoError(t, json.Unmarshal([]byte(`{"type":"`+protocol+`","name":"admin","secretKey":"EXAMPLE_ONLY","metadatas":{"meshlink.xtcpFallback":"stcp"}}`), &typed))
		p.TypedConfig, p.RawConfig, p.ProxyType = datatypes.NewJSONType(typed), nil, protocol
		pair, _, err := projectXTCPConfig(&v1.ClientCommonConfig{}, proxies, nil, true)
		require.NoError(t, err)
		if protocol == "xtcp" {
			require.Len(t, pair, 2)
			require.Equal(t, "stcp", typed.Configurer().GetBaseConfig().Metadatas[xtcpFallbackKey])
		} else {
			require.Len(t, pair, 1)
		}
	}
}

func TestXTCPFallbackRejectsCollisionsAndInvalidSettings(t *testing.T) {
	client, p, v := fallbackModels(t)
	_, _, err := ClientTargetFromModels(client, []*models.FRPClientProxy{p, {Name: "team.admin-meshlink-stcp"}}, nil)
	require.ErrorContains(t, err, "already exists")
	_, _, err = ClientTargetFromModels(client, []*models.FRPClientProxy{{Name: "visit-meshlink-stcp"}}, []*models.FRPClientVisitor{v})
	require.ErrorContains(t, err, "already exists")
	xtcp := v.TypedConfig.Data().Configurer().(*v1.XTCPVisitorConfig)
	xtcp.ServerUser = "provider"
	for _, timeout := range []int{-1, 1, 20000, 20001} {
		xtcp.FallbackTimeoutMs = timeout
		cfg, _, err := ClientTargetFromModels(client, nil, []*models.FRPClientVisitor{v})
		if timeout < 0 || timeout > 20000 {
			require.ErrorContains(t, err, "fallbackTimeoutMs")
		} else {
			require.NoError(t, err)
			require.Equal(t, timeout, cfg.Visitors[0].(*v1.XTCPVisitorConfig).FallbackTimeoutMs)
			require.Equal(t, "provider", cfg.Visitors[1].GetBaseConfig().ServerUser)
		}
	}
	xtcp.SecretKey = ""
	_, _, err = ClientTargetFromModels(client, nil, []*models.FRPClientVisitor{v})
	require.ErrorContains(t, err, "secretKey")
	p.RawConfig = []byte(strings.ReplaceAll(string(p.RawConfig), "EXAMPLE_ONLY", ""))
	_, _, err = ClientTargetFromModels(client, []*models.FRPClientProxy{p}, nil)
	require.ErrorContains(t, err, "secretKey")
}

func TestXTCPFallbackRejectsNodeTemplatesWithoutRendering(t *testing.T) {
	client, p, _ := fallbackModels(t)
	p.RawConfig = []byte(strings.ReplaceAll(string(p.RawConfig), "EXAMPLE_ONLY", "{{ .Envs.EXAMPLE_KEY }}"))
	_, _, err := ClientTargetFromModels(client, []*models.FRPClientProxy{p}, nil)
	require.ErrorContains(t, err, "static service")
	require.NotContains(t, err.Error(), "EXAMPLE_KEY")
}

func TestXTCPFallbackGatewayNameLimit(t *testing.T) {
	for _, tc := range []struct {
		label, localPrefix, wirePrefix string
		managed                        bool
	}{
		{"managed", "", "team.team.", true},
		{"already qualified", "team.", "team.team.", true},
		{"native export", "", "team.", false},
	} {
		t.Run(tc.label, func(t *testing.T) {
			client, proxy, _ := fallbackModels(t)
			source := string(proxy.RawConfig)
			name := tc.localPrefix + strings.Repeat("网", 255-len(tc.wirePrefix)-len(xtcpFallbackSuffix))
			project := func(name string) error {
				proxy.Name = name
				proxy.RawConfig = []byte(strings.ReplaceAll(source, "admin", name))
				if tc.managed {
					_, _, err := ClientTargetFromModels(client, []*models.FRPClientProxy{proxy}, nil)
					return err
				}
				_, _, err := ClientSourcesFromModels(client, []*models.FRPClientProxy{proxy}, nil, false)
				return err
			}
			require.NoError(t, project(name))
			require.ErrorContains(t, project(name+"站"), "255 characters with user prefixes")
		})
	}
}
