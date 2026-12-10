# AGENTS.md — NodeDeck

Working guidelines for AI agents and contributors developing **NodeDeck** (a personal panel for monitoring and controlling 4 Ubuntu VPS instances across **Contabo** and **Biznet GIO**).

---

## 1. Project Goal
Build a lightweight, fast, and secure centralized panel for:
- **Real-time Monitoring** via a Go Agent: **RAM**, **Disk**, **Bandwidth** (RX/TX), uptime, online status, and **Docker container details** (auto-detected when Docker is active on a VPS).
- **Power Control** via Provider APIs: **Start**, **Stop/Shutdown**, and **Restart** across all managed VPS instances.

---

## 2. Core Tech Stack & Architecture
This project uses a **Serverless Panel + Lightweight Push Agent** architecture:
1. **VPS Agent (`agent/`)**: A single compiled **Go** binary (`vps-agent`) running as a `systemd` service on each Ubuntu VPS. It collects OS metrics (`/proc/meminfo`, `/proc/net/dev`, `statvfs`) and **Docker** metrics via `/var/run/docker.sock` (when available), then pushes JSON payloads over HTTPS every **15 seconds**.
2. **Central Panel (`panel/`)**: Hosted on **Cloudflare Workers**, serving:
   - **Workers Static Assets**: The Beszel-inspired responsive web dashboard (`index.html`).
   - **Worker API**: Receives agent heartbeats, serves server metrics to the UI, and invokes **Provider REST APIs** via `fetch()` for power actions (especially **Start** when a VPS is powered off).
3. **Database**: **Cloudflare D1** (SQLite) for storing current server metrics, Docker snapshots, and lightweight history.
4. **Provider Adapters**:
   - **Contabo**: Compute API (`/v1/compute/instances/{instanceId}/actions/{start|shutdown|stop|restart}`).
   - **Biznet GIO**: OpenStack Nova API (`os-start`, `os-stop`, `reboot`) / Biznet GIO Portal API.

---

## 3. Planned Directory Structure
```text
NodeDeck/
├── docs/
│   ├── AGENTS.md           # Project rules, stack conventions & security guidelines
│   └── Implementation.md   # Technical specification & implementation roadmap
├── agent/                  # Go agent source code + systemd installer script
├── panel/                  # Cloudflare Workers backend (wrangler.toml, src/) & static UI
└── .gitignore
```

---

## 4. Security Rules (Mandatory)
- **Never commit credentials**: API keys, OAuth client secrets, Bearer tokens, OpenStack credentials, or `.dev.vars` must never be committed to Git. Always use **Wrangler Secrets** (`wrangler secret put`) in production and `.dev.vars` locally.
- **Agent–Panel Authentication**: Every heartbeat request from an agent must include `Authorization: Bearer <AGENT_SECRET>` validated using constant-time comparison.
- **Panel Authentication**: Protect the dashboard and power-control endpoints behind authentication (e.g., Cloudflare Access or session/token auth) before public deployment.
- **Least Privilege**: For Docker monitoring, prefer *read-only* access to `/var/run/docker.sock` unless container control features are explicitly enabled.
- **Destructive Action Confirmation**: `Stop`, `Force Stop`, and `Restart` actions in the UI must require a confirmation modal before calling the backend API.

---

## 5. Development Standards
- **Minimal VPS Footprint**: The Go agent must use minimal RAM (~10–15 MB) and negligible CPU, with zero external runtime dependencies on the target Ubuntu servers.
- **Cloudflare Free Tier Awareness**: Keep the default agent push interval at **15 seconds** (4 VPS × 4 pushes/min × 60 × 24 = 23,040 writes/day, well within Cloudflare D1's 100,000 free row writes/day and Workers' 100,000 free requests/day). Avoid Cloudflare KV for frequent heartbeats due to its 1,000 writes/day free limit.
- **Modular Provider Adapters**: Isolate Contabo and Biznet GIO API logic behind a uniform provider interface (`start()`, `stop()`, `restart()`).
- **Resilient Error Handling**: One offline VPS or a failing provider API call must never block or crash dashboard rendering for the remaining VPS instances (enforce explicit timeouts on all `fetch()` calls).
- **Keep Docs Updated**: Reflect any schema, endpoint, or architectural changes in `docs/Implementation.md`.
