package frpc

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"fmt"
	"io"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/VaalaCat/frp-panel/services/frps"
	v1 "github.com/fatedier/frp/pkg/config/v1"
	"github.com/samber/lo"
	"github.com/stretchr/testify/require"
)

func TestTunnelBackupPolicy(t *testing.T) {
	c := &v1.ClientCommonConfig{ServerAddr: "a.example", ServerPort: 7000}
	require.NoError(t, c.Complete())
	for _, bad := range []string{"http://b.example:7000", "b.example:65536", "user@host:7000", "a.example:7000", "[::]:1"} {
		t.Setenv("MESHLINK_FRP_TUNNEL_BACKUPS", fmt.Sprintf(`{"a.example:7000":[%q]}`, bad))
		c.Transport.TLS.TrustedCaFile = "ca.pem"
		_, err := loadTunnelPool(c)
		require.Error(t, err)
	}
	t.Setenv("MESHLINK_FRP_TUNNEL_BACKUPS", `{"a.example:7000":["[2001:db8::1]:7001"]}`)
	c.Transport.TLS.TrustedCaFile = ""
	_, err := loadTunnelPool(c)
	require.Error(t, err)
	c.Transport.TLS.TrustedCaFile = "ca.pem"
	c.Transport.TLS.Enable = lo.ToPtr(false)
	_, err = loadTunnelPool(c)
	require.Error(t, err)
	c.Transport.TLS.Enable = lo.ToPtr(true)
	pool, err := loadTunnelPool(c)
	require.NoError(t, err)
	require.Len(t, pool.addresses, 2)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	require.ErrorIs(t, pool.newSession(ctx, c).Open(), context.Canceled)
	c.ServerAddr = "another.example"
	disabled, err := loadTunnelPool(c)
	require.NoError(t, err)
	require.Nil(t, disabled)
}

func tunnelTestCert(t *testing.T) (string, string) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	require.NoError(t, err)
	now := time.Now()
	leaf := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "gateway.test"}, DNSNames: []string{"gateway.test"}, NotBefore: now.Add(-time.Hour), NotAfter: now.Add(time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, leaf, leaf, pub, priv)
	require.NoError(t, err)
	key, err := x509.MarshalPKCS8PrivateKey(priv)
	require.NoError(t, err)
	dir := t.TempDir()
	write := func(name, kind string, data []byte) string {
		path := filepath.Join(dir, name)
		require.NoError(t, os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: kind, Bytes: data}), 0600))
		return path
	}
	return write("server.pem", "CERTIFICATE", der), write("key.pem", "PRIVATE KEY", key)
}

func tunnelPort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	require.NoError(t, err)
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func TestTunnelGatewayRecovery(t *testing.T) {
	if testing.Short() {
		t.Skip("starts two FRP gateways on loopback")
	}
	primary, secondary, external := tunnelPort(t), tunnelPort(t), tunnelPort(t)
	cert, key := tunnelTestCert(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	start := func(p int) func() {
		cfg := &v1.ServerConfig{BindAddr: "127.0.0.1", BindPort: p}
		cfg.Transport.TLS.CertFile, cfg.Transport.TLS.KeyFile = cert, key
		cfg.Transport.TLS.Force = true
		require.NoError(t, cfg.Complete())
		gw, err := frps.NewFRPServerService(cfg, nil)
		require.NoError(t, err)
		sub, stop := context.WithCancel(ctx)
		done := make(chan struct{})
		go func() { defer close(done); _ = gw.Run(sub) }()
		return func() { stop(); <-done }
	}
	stopPrimary := start(primary)
	stopBackup := start(secondary)
	t.Setenv("MESHLINK_FRP_TUNNEL_BACKUPS", fmt.Sprintf(`{"127.0.0.1:%d":["127.0.0.1:%d"]}`, primary, secondary))
	echo, err := net.Listen("tcp4", "127.0.0.1:0")
	require.NoError(t, err)
	defer echo.Close()
	go func() {
		for {
			c, e := echo.Accept()
			if e != nil {
				return
			}
			go func() { defer c.Close(); _, _ = io.Copy(c, c) }()
		}
	}()
	c := &v1.ClientCommonConfig{ServerAddr: "127.0.0.1", ServerPort: primary}
	c.Transport.TLS.TrustedCaFile = cert
	c.Transport.TLS.ServerName = "gateway.test"
	c.Transport.DialServerTimeout = 1
	require.NoError(t, c.Complete())
	proxy := &v1.TCPProxyConfig{RemotePort: external}
	proxy.Name = "test-tunnel"
	proxy.Type = "tcp"
	proxy.LocalIP = "127.0.0.1"
	proxy.LocalPort = echo.Addr().(*net.TCPAddr).Port
	proxy.Complete()
	svc, err := NewFRPClientService(c, []v1.ProxyConfigurer{proxy}, nil)
	require.NoError(t, err)
	pool := svc.(*frpClientService).tunnels
	require.NotNil(t, pool)
	wrong := *c
	wrong.Transport.TLS.ServerName = "mismatch.test"
	require.Error(t, pool.newSession(ctx, &wrong).Open(), "neither gateway may bypass certificate identity verification")
	done := make(chan struct{})
	go func() { defer close(done); _ = svc.Run(ctx) }()
	defer func() {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("client did not stop")
		}
	}()
	exchange := func(conn net.Conn) bool {
		if conn == nil {
			return false
		}
		_ = conn.SetDeadline(time.Now().Add(time.Second))
		if _, err := conn.Write([]byte("probe")); err != nil {
			return false
		}
		var buf [5]byte
		_, err := io.ReadFull(conn, buf[:])
		return err == nil && string(buf[:]) == "probe"
	}
	waitFor := func(backup bool) net.Conn {
		started := time.Now()
		var active net.Conn
		attempts := 0
		for time.Since(started) < 20*time.Second {
			conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", external), 300*time.Millisecond)
			attempts++
			if err == nil {
				addr, b, _ := pool.observation()
				if addr != nil && b == backup && exchange(conn) {
					active = conn
					break
				}
				conn.Close()
			}
			time.Sleep(100 * time.Millisecond)
		}
		require.NotNil(t, active)
		t.Logf("backup=%t recovery_ms=%d failed_new_connections=%d echo_bytes_each_way=5", backup, time.Since(started).Milliseconds(), attempts-1)
		return active
	}
	first := waitFor(false)
	defer first.Close()
	stopPrimary()
	require.False(t, exchange(first), "an established TCP connection cannot migrate between gateways")
	second := waitFor(true)
	defer second.Close()
	defer start(primary)()
	require.True(t, exchange(second), "bringing primary online must not evict a healthy backup")
	stopBackup()
	require.False(t, exchange(second))
	third := waitFor(false)
	third.Close()
	require.Equal(t, primary, c.ServerPort)
}
