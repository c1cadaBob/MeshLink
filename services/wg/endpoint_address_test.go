package wg

import (
	"testing"

	"github.com/VaalaCat/frp-panel/pb"
)

func TestEndpointHostPortSupportsIPv6AndLegacyValues(t *testing.T) {
	tests := []struct {
		name string
		host string
		port uint32
		want string
	}{
		{name: "raw ipv6", host: "2001:db8::42", port: 51820, want: "[2001:db8::42]:51820"},
		{name: "bracketed ipv6", host: "[2001:db8::42]", port: 51820, want: "[2001:db8::42]:51820"},
		{name: "legacy host port", host: "[2001:db8::42]:51820", want: "[2001:db8::42]:51820"},
		{name: "ipv4", host: "198.51.100.10", port: 51820, want: "198.51.100.10:51820"},
		{name: "missing port", host: "2001:db8::1"},
		{name: "zero inline port", host: "[2001:db8::1]:0"},
		{name: "out of range", host: "example.test", port: 65536},
		{name: "invalid inline port", host: "example.test:99999"},
		{name: "invalid brackets", host: "[2001:db8::42", port: 443},
		{name: "hostname", host: "relay.example.test", port: 443, want: "relay.example.test:443"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := endpointHostPort(tt.host, tt.port); got != tt.want {
				t.Fatalf("endpointHostPort(%q, %d) = %q, want %q", tt.host, tt.port, got, tt.want)
			}
		})
	}
}

func TestEndpointHostRemovesIPv6BracketsAndPort(t *testing.T) {
	if got := endpointHost("[2001:db8::42]:51820"); got != "2001:db8::42" {
		t.Fatalf("endpointHost() = %q, want 2001:db8::42", got)
	}
}

func TestPeerEndpointIPv6OnBothBackends(t *testing.T) {
	for _, endpoint := range []*pb.Endpoint{
		{Host: "2001:db8::42", Port: 51820},
		{Host: "[2001:db8::42]", Port: 51820},
		{Host: "[2001:db8::42]:51820"},
		{Uri: "udp://[2001:db8::42]:51820"},
	} {
		const want = "[2001:db8::42]:51820"
		if got := normalizeEndpoint(endpoint); got != want {
			t.Fatalf("embedded endpoint = %q, want %q", got, want)
		}
		peer, _ := testPeerPB(t)
		peer.Endpoint = endpoint
		cfg, err := peerToWgtypesConfig(peer, false)
		if err != nil || cfg.Endpoint.String() != want {
			t.Fatalf("kernel endpoint = %v, error = %v", cfg.Endpoint, err)
		}
	}
}
