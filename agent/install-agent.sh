#!/usr/bin/env bash
set -euo pipefail

# NodeDeck Agent Ubuntu systemd installer
# Usage:
#   sudo NODEDECK_SERVER_ID=biznet-prod-01 \
#        NODEDECK_ENDPOINT=https://your-panel.workers.dev/api/heartbeat \
#        NODEDECK_TOKEN=your_secret_token \
#        bash install-agent.sh [path-to-vps-agent-binary]

if [[ "${EUID}" -ne 0 ]]; then
  echo "Error: please run as root (sudo bash install-agent.sh)" >&2
  exit 1
fi

ARCH="$(uname -m)"
DEFAULT_BIN="./bin/vps-agent-linux-amd64"
if [[ "${ARCH}" == "aarch64" || "${ARCH}" == "arm64" ]]; then
  DEFAULT_BIN="./bin/vps-agent-linux-arm64"
fi
if [[ ! -f "${DEFAULT_BIN}" && -f "./vps-agent" ]]; then
  DEFAULT_BIN="./vps-agent"
fi

BIN_PATH="${1:-${DEFAULT_BIN}}"
if [[ ! -f "${BIN_PATH}" ]]; then
  echo "Error: agent binary not found at '${BIN_PATH}'." >&2
  echo "Build it first with 'bash build.sh' or pass the binary path as the first argument." >&2
  exit 1
fi

SERVER_ID="${NODEDECK_SERVER_ID:-$(hostname)}"
ENDPOINT="${NODEDECK_ENDPOINT:-}"
TOKEN="${NODEDECK_TOKEN:-}"
INTERVAL="${NODEDECK_INTERVAL:-15}"

if [[ -z "${ENDPOINT}" ]]; then
  read -r -p "Heartbeat Endpoint URL (e.g. https://panel.workers.dev/api/heartbeat): " ENDPOINT
fi
if [[ -z "${TOKEN}" ]]; then
  read -r -s -p "Agent Bearer Token: " TOKEN
  echo
fi

if [[ -z "${ENDPOINT}" || -z "${TOKEN}" ]]; then
  echo "Error: NODEDECK_ENDPOINT and NODEDECK_TOKEN are required." >&2
  exit 1
fi

install -m 0755 "${BIN_PATH}" /usr/local/bin/vps-agent

cat > /etc/nodedeck-agent.env <<EOF
NODEDECK_SERVER_ID=${SERVER_ID}
NODEDECK_ENDPOINT=${ENDPOINT}
NODEDECK_TOKEN=${TOKEN}
NODEDECK_INTERVAL=${INTERVAL}
EOF
chmod 600 /etc/nodedeck-agent.env

cat > /etc/systemd/system/nodedeck-agent.service <<'EOF'
[Unit]
Description=NodeDeck VPS Monitoring Agent
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=/etc/nodedeck-agent.env
ExecStart=/usr/local/bin/vps-agent
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now nodedeck-agent

echo "NodeDeck agent installed and started!"
echo "Check status: systemctl status nodedeck-agent --no-pager"
echo "View logs:    journalctl -u nodedeck-agent -f"
