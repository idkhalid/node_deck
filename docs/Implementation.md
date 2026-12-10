# Implementation Plan — NodeDeck

Technical reference for building a personal control panel for **4 Ubuntu VPS instances** (**Contabo** and **Biznet GIO**) using **Go Agent + Cloudflare Workers + Cloudflare D1**.

---

## 1. Architecture Overview

```mermaid
flowchart LR
    User["User Browser (Desktop / Mobile)"] --> Worker["Cloudflare Workers (Static UI + API)"]
    Worker <--> D1["Cloudflare D1 (SQLite)"]

    subgraph VPS["4x Ubuntu VPS (Contabo & Biznet GIO)"]
        A1["Go Agent 1 (systemd)"]
        A2["Go Agent 2 (systemd)"]
        A3["Go Agent 3 (systemd)"]
        A4["Go Agent 4 (systemd)"]
    end

    subgraph Providers["Provider REST APIs (Power Control)"]
        C["Contabo API"]
        B["Biznet GIO / OpenStack API"]
    end

    A1 -- "HTTPS POST /api/heartbeat (15s)" --> Worker
    A2 -- "HTTPS POST /api/heartbeat (15s)" --> Worker
    A3 -- "HTTPS POST /api/heartbeat (15s)" --> Worker
    A4 -- "HTTPS POST /api/heartbeat (15s)" --> Worker

    Worker -- "Start / Stop / Restart" --> C
    Worker -- "Start / Stop / Restart" --> B
```

### Why Go Agent + Cloudflare Workers + D1?
- **Go Agent (Single Binary):** Compiles to a single static executable (`vps-agent`), requires no runtime on Ubuntu, and consumes ~10–15 MB RAM.
- **Cloudflare Workers:** Hosts both the static UI and API routes on HTTPS 24/7 without needing an extra VPS or keeping a local PC running.
- **Cloudflare D1:** Free Tier supports **100,000 row writes/day**. With 4 VPS pushing every **15 seconds** (~23,040 writes/day), it fits comfortably within the Free Tier while keeping state persistent.
- **Provider APIs:** Power actions (especially **Start** when a VPS is powered off) must go through Contabo/Biznet GIO REST APIs because the OS is unreachable when stopped.

---

## 2. Feature Scope

### MVP (Phase 1–3)
1. **Dashboard Overview (4 VPS)**
   - **Online / Offline** status (derived from last heartbeat timestamp).
   - **RAM** usage (Used / Total / Percentage).
   - **Disk** usage (Used / Total / Percentage for `/`).
   - **Bandwidth** (`RX` / `TX` real-time rate + cumulative interface bytes).
   - **Docker Auto-Detect & Container Details** (shown automatically when Docker is running): summary badge (`Running/Total`) on the VPS card, plus a detail view listing container name, image, status/uptime, CPU %, RAM usage, and ports.
2. **Basic Power Control**
   - **Start**, **Restart**, and **Stop / Shutdown** buttons per VPS with a confirmation modal.
   - Automatic routing to **Contabo** or **Biznet GIO** provider adapters.

### UI/UX Design (Beszel-Inspired Responsive Layout)
- **Visual Style:** Minimalist dark-mode default (with light-mode toggle), crisp 1px borders, `tabular-nums` metrics, and color-coded progress bars (emerald < 70%, amber 70–84%, rose >= 85%).
- **Desktop (`>= 768px`):** **2×2 grid** so all 4 VPS cards fit in a single screen.
- **Mobile (`< 768px`):** **1-column vertical stack**, sticky header, `44px` minimum button height for thumb comfort, confirmation modal for power actions, and bottom-sheet modal for Docker container details.

### Future Enhancements (Phase 4+)
- Historical RAM & Bandwidth charts (24h/7d) queried from D1.
- Monthly bandwidth tracking (`vnstat --json` integration in Go Agent).
- Container-level actions (Start/Stop/Restart container) & last 50 lines log viewer.
- Webhook alerts (Telegram/Discord) when a VPS goes offline > 1 minute or RAM/Disk > 90%.

---

## 3. Go Agent Specification (`agent/`)

### Runtime & Deployment
- Language: **Go** (cross-compiled for `linux/amd64` or `linux/arm64` as a single binary `vps-agent`).
- Process Manager: `systemd` service (`/etc/systemd/system/vps-agent.service`) with `Restart=always`.
- Push Interval: **15 seconds** (configurable via flag/env).

### Linux Metric Sources
| Metric | Source | Notes |
| :--- | :--- | :--- |
| **RAM** | `/proc/meminfo` | Compute `MemTotal` and `MemAvailable` (`Used = Total - Available`) |
| **Disk** | `syscall.Statfs("/")` | Total, Used, Available bytes for root mount |
| **Bandwidth** | `/proc/net/dev` | Read `rx_bytes` & `tx_bytes` on primary interface; compute delta/sec |
| **Uptime** | `/proc/uptime` | System uptime in seconds |
| **Docker** | `/var/run/docker.sock` | Auto-detect; query Docker Engine API over Unix socket for container list, status, ports, and CPU/RAM stats (`available: false` if absent) |

### Heartbeat JSON Payload
```json
{
  "server_id": "biznet-prod-01",
  "timestamp": "2026-12-10T14:35:00Z",
  "uptime_seconds": 86420,
  "ram": {
    "total_bytes": 8589934592,
    "used_bytes": 3221225472,
    "percent": 37.5
  },
  "disk": {
    "mount": "/",
    "total_bytes": 107374182400,
    "used_bytes": 42949672960,
    "percent": 40.0
  },
  "network": {
    "interface": "eth0",
    "rx_bytes_total": 15420981234,
    "tx_bytes_total": 9821341200,
    "rx_bytes_per_sec": 124500,
    "tx_bytes_per_sec": 45200
  },
  "docker": {
    "available": true,
    "running": 2,
    "total": 3,
    "containers": [
      {
        "id": "a1b2c3d4e5f6",
        "name": "nginx-proxy",
        "image": "nginx:alpine",
        "state": "running",
        "status": "Up 5 days",
        "cpu_percent": 0.4,
        "mem_used_bytes": 33554432,
        "ports": ["80:80", "443:443"]
      }
    ]
  }
}
```

---

## 4. Cloudflare Workers & D1 Specification (`panel/`)

### API Endpoints
- `GET /` — Serves static dashboard (`panel/index.html`) via Workers Static Assets.
- `POST /api/heartbeat` — Authenticates `Authorization: Bearer <AGENT_SECRET>` and upserts the latest server metrics & Docker JSON into D1.
- `GET /api/servers` — Returns the 4 VPS records with latest metrics and computed online/offline status (`now - last_seen < 45s`).
- `POST /api/servers/:id/power` — Validates action (`start` | `restart` | `stop`) and dispatches to the configured provider adapter.

### D1 Schema (Initial)
- `servers`: `id`, `name`, `provider` (`contabo` | `biznetgio`), `provider_instance_id`, `ip_masked`, `last_seen_at`, `metrics_json`
- `action_logs`: `id`, `server_id`, `action`, `status`, `message`, `created_at`

---

## 5. Provider API Integration (Power Control)

### A. Contabo API
- **Auth:** OAuth2 Client Credentials (`client_id`, `client_secret`, `api_user`, `api_password`) stored in Wrangler Secrets.
- **Required Headers:** `Authorization: Bearer <ACCESS_TOKEN>`, `x-request-id: <UUIDv4>`.
- **Endpoints:**
  - **Start:** `POST https://api.contabo.com/v1/compute/instances/{instanceId}/actions/start`
  - **Graceful Shutdown:** `POST https://api.contabo.com/v1/compute/instances/{instanceId}/actions/shutdown`
  - **Force Stop:** `POST https://api.contabo.com/v1/compute/instances/{instanceId}/actions/stop`
  - **Restart:** `POST https://api.contabo.com/v1/compute/instances/{instanceId}/actions/restart`
- **Note:** Standard compute instances are supported; Storage VPS SKUs may have API restrictions.

### B. Biznet GIO API (NEO Cloud)
NEO Cloud runs on **OpenStack**, supporting:
1. **OpenStack Nova REST API (Recommended):**
   - **Auth:** Obtain `X-Auth-Token` from Keystone (`openrc.sh` / Horizon NEO credentials).
   - **Endpoint:** `POST /v2.1/{tenant_id}/servers/{server_id}/action`
   - **Payloads:**
     - Start: `{"os-start": null}`
     - Stop: `{"os-stop": null}`
     - Restart: `{"reboot": {"type": "SOFT"}}` or `{"reboot": {"type": "HARD"}}`
2. **Biznet GIO Portal API:** Uses an API Key from `portal.biznetgio.com` for portal-managed services.

---

## 6. Implementation Roadmap

### Phase 1 — Go Agent (`vps-agent`)
- [x] Initialize Go module in `agent/` and implement `/proc` readers (RAM, Disk, Bandwidth, Uptime).
- [x] Implement Docker auto-detect client over `/var/run/docker.sock`.
- [x] Implement HTTPS heartbeat sender (15s interval + `Bearer` token).
- [x] Create `install-agent.sh` to install the binary and register the `systemd` service on Ubuntu.

### Phase 2 — Cloudflare Workers & D1 Backend
- [x] Initialize Wrangler project in `panel/` with Workers Static Assets + D1 binding.
- [x] Create D1 migration for `servers` and `action_logs` tables.
- [x] Implement `/api/heartbeat` and `/api/servers` endpoints.
- [x] Connect `panel/index.html` to live `/api/servers` polling.

### Phase 3 — Provider Power Control
- [x] Implement `ContaboProvider` (OAuth2 token fetch + Start/Shutdown/Restart).
- [x] Implement `BiznetGioProvider` (OpenStack Keystone auth + Nova Start/Stop/Reboot).
- [x] Wire `POST /api/servers/:id/power` to the UI confirmation modal.

### Phase 4 — Hardening & Deployment
- [x] Add panel authentication (token unlock modal + `/api/auth/verify`, compatible with Cloudflare Access).
- [x] Document Wrangler Secrets setup for all tokens and provider credentials (`docs/Deployment.md`).
- [ ] Deploy `vps-agent` to all 4 Ubuntu VPS instances and verify live monitoring + power actions.
