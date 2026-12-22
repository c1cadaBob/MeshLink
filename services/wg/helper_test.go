package wg_test

import (
	"testing"

	"github.com/VaalaCat/frp-panel/services/wg"
	"golang.zx2c4.com/wireguard/wgctrl/wgtypes"
)

func TestGenerateKeys(t *testing.T) {
	keys := wg.GenerateKeys()
	if keys.PrivateKey == (wgtypes.Key{}) || keys.PublicKey != keys.PrivateKey.PublicKey() {
		t.Fatal("inconsistent WireGuard key pair")
	}
	if keys.PrivateKeyBase64 != keys.PrivateKey.String() || keys.PublicKeyBase64 != keys.PublicKey.String() {
		t.Fatal("incorrect WireGuard key encoding")
	}
}
