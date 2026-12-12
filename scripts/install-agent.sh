#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# Linux amd64 installer for the MeshLink build deployed on this server.
# Usage: sudo bash install-agent.sh <agent-id> <agent-secret> [api-url]
if [[ ${EUID} -ne 0 ]]; then
  echo 'Run this installer with sudo.' >&2
  exit 1
fi
if [[ $# -lt 2 || $# -gt 3 ]]; then
  echo 'Usage: sudo bash install-agent.sh <agent-id> <agent-secret> [api-url]' >&2
  exit 1
fi
if [[ $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
  echo 'This download supports Linux amd64 (x86_64).' >&2
  exit 1
fi
for program in curl sha256sum systemctl install mktemp; do
  command -v "$program" >/dev/null || { echo "Missing command: $program" >&2; exit 1; }
done
[[ -d /run/systemd/system ]] || { echo 'A running systemd is required.' >&2; exit 1; }

agent_id=$1
agent_secret=$2
api_url=${3:-http://212.189.107.185}
api_url=${api_url%/}
case "$api_url" in
  http://*) rpc_url="ws://${api_url#http://}/api/v2/wsgrpc" ;;
  https://*) rpc_url="wss://${api_url#https://}/api/v2/wsgrpc" ;;
  *) echo 'The API URL must use http:// or https://.' >&2; exit 1 ;;
esac

env_file=/etc/frpp-v02/agent.env
if [[ -f "$env_file" ]]; then
  existing_id=$(sed -n 's/^AGENT_ID=//p' "$env_file")
  existing_id=${existing_id#\"}
  existing_id=${existing_id%\"}
  if [[ -n "$existing_id" && "$existing_id" != "$agent_id" ]]; then
    echo 'Another Agent identity is already installed on this machine.' >&2
    exit 1
  fi
fi

curl --fail --silent --show-error --connect-timeout 10 --max-time 20 "$api_url/" -o /dev/null
stage_dir=$(mktemp -d /tmp/meshlink-install.XXXXXX)
trap 'rm -rf -- "$stage_dir"' EXIT
binary_url='http://212.189.107.185/downloads/frp-panel-linux-amd64'
binary_sha256='6db6f431393b3b3fa4db80daf7f104f0ec10df04535f1fe9ad497d48cb3f7885'
echo 'Downloading MeshLink (includes FRPC)...'
curl --fail --location --show-error --retry 3 --connect-timeout 15 --max-time 600 \
  "$binary_url" -o "$stage_dir/frp-panel"
printf '%s  %s\n' "$binary_sha256" "$stage_dir/frp-panel" | sha256sum --check --status
chmod 755 "$stage_dir/frp-panel"
"$stage_dir/frp-panel" version

if systemctl is-active --quiet frpp-agent-v02.service; then
  systemctl stop frpp-agent-v02.service
fi
install -d -m 755 /usr/local/bin /etc/frpp-v02
install -m 755 "$stage_dir/frp-panel" /usr/local/bin/frp-panel.new
mv -f /usr/local/bin/frp-panel.new /usr/local/bin/frp-panel
/usr/local/bin/frp-panel install agent \
  --id "$agent_id" --secret "$agent_secret" \
  --api-url "$api_url" --rpc-url "$rpc_url"
install -d -m 755 /etc/systemd/system/frpp-agent-v02.service.d
cat > /etc/systemd/system/frpp-agent-v02.service.d/network.conf <<'UNIT'
[Unit]
Wants=network-online.target
After=network-online.target
UNIT
systemctl daemon-reload
systemctl enable frpp-agent-v02.service
/usr/local/bin/frp-panel start agent
systemctl is-active --quiet frpp-agent-v02.service
echo 'Installed and started. Automatic reconnect and boot startup are enabled.'
echo 'Logs: sudo journalctl -u frpp-agent-v02 -f'
