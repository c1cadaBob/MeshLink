package frpc

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/fatedier/frp/client"
	v1 "github.com/fatedier/frp/pkg/config/v1"
	"github.com/samber/lo"
)

// Only the node administrator can authorize additional tunnel addresses.
// The FRP config (including credentials) is never copied into a second file.
// A backup must present a certificate for the same service identity as the
// primary. This is important for managed gateways with platform metadata.
func loadTunnelPool(c *v1.ClientCommonConfig) (*tunnelPool, error) {
	raw := os.Getenv("MESHLINK_FRP_TUNNEL_BACKUPS")
	if raw == "" {
		return nil, nil
	}
	var byPrimary map[string][]string
	if err := json.Unmarshal([]byte(raw), &byPrimary); err != nil {
		return nil, errors.New("invalid MESHLINK_FRP_TUNNEL_BACKUPS, expected a JSON object of address lists")
	}
	primary := net.JoinHostPort(c.ServerAddr, strconv.Itoa(c.ServerPort))
	backups := byPrimary[primary]
	if len(backups) == 0 {
		return nil, nil
	}
	if len(backups) > 4 {
		return nil, errors.New("too many backup tunnel entries (maximum 4 per gateway)")
	}
	tls := c.Transport.TLS
	if (tls.Enable != nil && !*tls.Enable) || tls.TrustedCaFile == "" {
		return nil, errors.New("backup tunnels require TLS and transport.tls.trustedCaFile")
	}
	pool := &tunnelPool{addresses: []string{primary}, dial: client.NewConnector}
	seen := map[string]bool{strings.ToLower(primary): true}
	for _, backup := range backups {
		host, port, err := net.SplitHostPort(backup)
		n, e := strconv.ParseUint(port, 10, 16)
		if err != nil || e != nil || n == 0 || strconv.Itoa(int(n)) != port || !validTunnelHost(host) || seen[strings.ToLower(backup)] {
			return nil, errors.New("invalid or duplicate backup tunnel, expected host:port or [IPv6]:port")
		}
		seen[strings.ToLower(backup)] = true
		pool.addresses = append(pool.addresses, backup)
	}
	return pool, nil
}

func validTunnelHost(host string) bool {
	if ip, err := netip.ParseAddr(host); err == nil {
		return ip.Zone() == "" && !ip.IsUnspecified() && !ip.IsMulticast()
	}
	if host == "" || len(host) > 253 {
		return false
	}
	for _, label := range strings.Split(host, ".") {
		if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for _, ch := range label {
			if !(ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z' || ch >= '0' && ch <= '9' || ch == '-') {
				return false
			}
		}
	}
	return true
}

type tunnelPool struct {
	addresses []string
	dial      func(context.Context, *v1.ClientCommonConfig) client.Connector
	mu        sync.Mutex
	active    *tunnelSession
}
type tunnelSession struct {
	pool      *tunnelPool
	ctx       context.Context
	config    *v1.ClientCommonConfig
	transport client.Connector
	first     net.Conn
	index     int
	elapsed   time.Duration
}

func (p *tunnelPool) newSession(ctx context.Context, c *v1.ClientCommonConfig) client.Connector {
	return &tunnelSession{pool: p, ctx: ctx, config: c}
}

// FRP creates a connector per control login. Only fail over while opening
// that transport. All subsequent work connections stay on the same gateway.
// Login rejection is authoritative and must never trigger credential retries
// against the other gateways.
func (s *tunnelSession) Open() error {
	start := time.Now()
	for i, addr := range s.pool.addresses {
		if err := s.ctx.Err(); err != nil {
			return err
		}
		cfg := *s.config
		if cfg.Transport.TLS.ServerName == "" {
			cfg.Transport.TLS.ServerName = cfg.ServerAddr
		}
		host, port, _ := net.SplitHostPort(addr)
		cfg.ServerAddr = host
		cfg.ServerPort, _ = strconv.Atoi(port)
		transport := s.pool.dial(s.ctx, &cfg)
		err := transport.Open()
		var first net.Conn
		if err == nil {
			first, err = transport.Connect()
		}
		if err != nil {
			if first != nil {
				_ = first.Close()
			}
			_ = transport.Close()
			continue
		}
		s.transport, s.first, s.index, s.elapsed = transport, first, i, time.Since(start)
		s.pool.mu.Lock()
		s.pool.active = s
		s.pool.mu.Unlock()
		return nil
	}
	return fmt.Errorf("all %d tunnel transports failed, check gateway listeners and TLS trust", len(s.pool.addresses))
}

func (s *tunnelSession) Connect() (net.Conn, error) {
	s.pool.mu.Lock()
	if s.first != nil {
		first := s.first
		s.first = nil
		s.pool.mu.Unlock()
		return first, nil
	}
	s.pool.mu.Unlock()
	if s.transport == nil {
		return nil, net.ErrClosed
	}
	return s.transport.Connect()
}

func (s *tunnelSession) Close() error {
	s.pool.mu.Lock()
	if s.pool.active == s {
		s.pool.active = nil
	}
	first := s.first
	s.first = nil
	s.pool.mu.Unlock()
	if first != nil {
		_ = first.Close()
	}
	if s.transport != nil {
		return s.transport.Close()
	}
	return nil
}

func (p *tunnelPool) observation() (*string, bool, uint32) {
	if p == nil {
		return nil, false, 0
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.active == nil {
		return nil, false, 0
	}
	i := p.active.index
	return lo.ToPtr(p.addresses[i]), i > 0, uint32(p.active.elapsed.Milliseconds())
}
