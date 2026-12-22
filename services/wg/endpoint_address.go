package wg

import (
	"net"
	"net/netip"
	"strconv"
	"strings"
)

// 老记录的 Host 可以是裸 IP、带方括号的 IPv6 或已含端口的地址。
// 只有一整对 IPv6 方括号可以去掉，畸形地址留给调用方拒绝。
func endpointHost(raw string) string {
	host := strings.TrimSpace(raw)
	if parsed, _, err := net.SplitHostPort(host); err == nil {
		return parsed
	}
	if strings.HasPrefix(host, "[") && strings.HasSuffix(host, "]") {
		if ip, err := netip.ParseAddr(host[1 : len(host)-1]); err == nil && ip.Is6() {
			return ip.String()
		}
	}
	return host
}

// 单独保存的 Port 优先。旧记录没有 Port 时仅接受 Host 中有效的数字端口。
func endpointHostPort(raw string, port uint32) string {
	host := endpointHost(raw)
	if host == "" || strings.ContainsAny(host, "[]") || port > 65535 {
		return ""
	}
	if port == 0 {
		_, rawPort, err := net.SplitHostPort(strings.TrimSpace(raw))
		if err != nil {
			return ""
		}
		n, err := strconv.ParseUint(rawPort, 10, 16)
		if err != nil || n == 0 {
			return ""
		}
		port = uint32(n)
	}
	return net.JoinHostPort(host, strconv.FormatUint(uint64(port), 10))
}
