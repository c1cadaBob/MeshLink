package client

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/VaalaCat/frp-panel/biz/agent"
	"github.com/VaalaCat/frp-panel/models"
	"github.com/VaalaCat/frp-panel/pb"
	"github.com/VaalaCat/frp-panel/services/frpc"
	v1 "github.com/fatedier/frp/pkg/config/v1"
	"github.com/fatedier/frp/server"
	"github.com/stretchr/testify/require"
	"gorm.io/datatypes"
)

// Use loopback-only FRPS and an unavailable local STUN server. No XTCP
// tunnel can form, so the only path to the backend is the generated STCP pair.
func TestManagedXTCPFallsBackToSTCP(t *testing.T) {
	freePort := func() int {
		l, err := net.Listen("tcp", "127.0.0.1:0")
		require.NoError(t, err)
		port := l.Addr().(*net.TCPAddr).Port
		require.NoError(t, l.Close())
		return port
	}
	serverConfig := &v1.ServerConfig{BindAddr: "127.0.0.1", BindPort: freePort(), ProxyBindAddr: "127.0.0.1"}
	require.NoError(t, serverConfig.Complete())
	gateway, err := server.NewService(serverConfig)
	require.NoError(t, err)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go gateway.Run(ctx)
	defer gateway.Close()
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "private response")
	}))
	defer backend.Close()
	controller := frpc.NewFRPClientManager()
	defer controller.DeleteAll()
	connector := func(id, start string) *models.FRPClient {
		return &models.FRPClient{
			FRPClientID: id, Version: 1, ConfigMode: models.FRPConfigModeStructured,
			DesiredState: pb.FRPDesiredState_FRP_DESIRED_STATE_RUNNING,
			CommonConfig: datatypes.NewJSONType(v1.ClientCommonConfig{
				ServerAddr: "127.0.0.1", ServerPort: serverConfig.BindPort, User: "test",
				NatHoleSTUNServer: "127.0.0.1:1", Start: []string{start},
			}),
		}
	}
	proxy := &models.FRPClientProxy{
		Name: "admin", ProxyType: "xtcp", ConfigFormat: pb.FRPConfigFormat_FRP_CONFIG_FORMAT_JSON,
		RawConfig: []byte(fmt.Sprintf(`{"proxies":[{"name":"admin","type":"xtcp","localIP":"127.0.0.1","localPort":%d,"secretKey":"EXAMPLE_ONLY","allowUsers":["test"],"metadatas":{"meshlink.xtcpFallback":"stcp"}}]}`, backend.Listener.Addr().(*net.TCPAddr).Port)),
	}
	provider, err := buildFRPClientTarget(connector("provider", "admin"), []*models.FRPClientProxy{proxy}, nil)
	require.NoError(t, err)
	require.Len(t, provider.ProxyConfigs, 2)
	require.NoError(t, agent.ApplyFRPClient(ctx, controller, provider))
	port := freePort()
	var visitor models.FRPClientVisitorConfig
	require.NoError(t, json.Unmarshal([]byte(fmt.Sprintf(`{"name":"visit","type":"xtcp","serverName":"admin","bindAddr":"127.0.0.1","bindPort":%d,"secretKey":"EXAMPLE_ONLY","fallbackTo":"@meshlink/stcp","fallbackTimeoutMs":50}`, port)), &visitor))
	consumer, err := buildFRPClientTarget(connector("consumer", "visit"), nil, []*models.FRPClientVisitor{
		{Name: "visit", TypedConfig: datatypes.NewJSONType(visitor)},
	})
	require.NoError(t, err)
	require.NoError(t, agent.ApplyFRPClient(ctx, controller, consumer))
	client := &http.Client{Timeout: time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	require.Eventually(t, func() bool {
		started := time.Now()
		resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d", port))
		if err != nil {
			return false
		}
		defer resp.Body.Close()
		content, err := io.ReadAll(resp.Body)
		if err != nil || string(content) != "private response" {
			return false
		}
		t.Logf("STCP response after %v (XTCP timeout 50ms)", time.Since(started))
		return true
	}, 10*time.Second, 100*time.Millisecond)
}
