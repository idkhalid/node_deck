# NodeDeck

A lightweight, serverless personal control panel for monitoring and managing multiple Ubuntu VPS instances across providers (**Contabo** & **Biznet GIO**) from a single responsive web & PWA dashboard.

---

## Key Features

- **Real-Time Telemetry (Single-Binary Go Agent)**
  - **RAM**, **Disk**, and **Bandwidth** (`RX` / `TX` live rate & total traffic)
  - **Online / Offline** status & **Uptime**
  - **Ultra-lightweight:** Compiles to a single static Linux binary using ~8–10 MB RAM with zero runtime dependencies
- **Docker Auto-Detect**
  - Automatically detects `/var/run/docker.sock` when Docker is installed on a VPS
  - Displays `Running/Total` container badge on the server card and a detail view with container **Name**, **Image**, **Status**, **CPU %**, **RAM**, and **Ports**
- **Multi-Provider & Multi-Account Power Control**
  - **Start**, **Restart**, and **Stop / Shutdown** directly from the dashboard with confirmation modals
  - Supports **Contabo Compute API** and **Biznet GIO** (Portal API v1 & OpenStack Nova)
  - Supports **multiple accounts** per provider via `CONTABO_ACCOUNTS` and `BIZNET_ACCOUNTS` JSON secrets
- **Beszel-Inspired Responsive & PWA-Ready UI**
  - **Desktop:** **2×2 grid** displaying all 4 VPS cards in a single view
  - **Mobile / PWA:** **1-column stack**, sticky header, thumb-friendly `44px` action buttons, bottom-sheet Docker details, and installable as a home-screen app on iOS & Android

---

## Architecture

- **VPS Agent (`agent/`):** Single compiled **Go** binary (`vps-agent`) running as a `systemd` service on Ubuntu, pushing metrics over HTTPS every **15 seconds**.
- **Central Panel (`panel/`):** Hosted on **Cloudflare Workers** (Workers Static Assets for the UI + Worker API for heartbeats, auth, and provider power actions).
- **Database:** **Cloudflare D1** (SQLite) storing server state, Docker snapshots, and power action audit logs within the Cloudflare Free Tier.

---

## Quick Start

### 1. Deploy the Cloudflare Workers Panel
```bash
cd panel
npm install
npx wrangler login
npx wrangler d1 create nodedeck-db
# Copy the returned database_id into panel/wrangler.jsonc
npm run db:migrate:remote
```

Set your required secrets (`AGENT_SECRET`, `PANEL_SECRET`, and provider credentials):
```bash
npx wrangler secret put AGENT_SECRET
npx wrangler secret put PANEL_SECRET
npx wrangler secret put CONTABO_ACCOUNTS
npx wrangler secret put BIZNET_ACCOUNTS
npm run deploy
```

### 2. Install the Go Agent on Ubuntu VPS
Build the Linux binary from `agent/`:
```bash
bash build.sh
```
Copy `agent/bin/vps-agent-linux-amd64` and `agent/install-agent.sh` to your VPS, then run:
```bash
sed -i 's/\r$//' ~/install-agent.sh
sudo NODEDECK_SERVER_ID=my_vps \
     NODEDECK_ENDPOINT=https://your-panel.workers.dev/api/heartbeat \
     NODEDECK_TOKEN=your_agent_secret \
     bash ~/install-agent.sh ~/vps-agent-linux-amd64
```

For full setup details (including single-account options and multi-account JSON formats), see [Deployment.md](docs/Deployment.md).

---

## Project Structure

```text
NodeDeck/
├── agent/                  # Go vps-agent source, tests, build & systemd installer
├── panel/                  # Cloudflare Workers API, D1 migrations & responsive PWA UI
├── docs/
│   ├── AGENTS.md           # Project conventions & security rules
│   ├── Implementation.md   # Technical specification
│   └── Deployment.md       # Production deployment guide
└── README.md
```
