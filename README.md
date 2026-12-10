# NodeDeck

A lightweight, responsive (Desktop & Mobile), and serverless personal control panel for monitoring and managing multiple Ubuntu VPS instances across providers (**Contabo** & **Biznet GIO**) from a single dashboard.

---

## Key Features

- **Real-Time Monitoring (via Go Agent)**
  - **RAM**, **Disk**, and **Bandwidth** (`RX` / `TX` rate & total traffic)
  - **Online / Offline** status & **Uptime**
  - **Docker Auto-Detect**: Automatically detects `/var/run/docker.sock` on VPS hosts running Docker and reports container counts (`Running/Total`), status, CPU %, RAM usage, and port mappings
- **Power Control (via Provider APIs)**
  - **Start**, **Restart**, and **Stop / Shutdown** directly from the panel
  - Supports **Contabo Compute API** and **Biznet GIO (OpenStack Nova API)**
- **Beszel-Inspired Responsive UI/UX**
  - **Desktop:** **2×2 grid** displaying all 4 VPS cards in a single view
  - **Mobile:** **1-column stack**, thumb-friendly action buttons (`44px` min height), bottom-sheet Docker details, and confirmation modals to prevent accidental taps

---

## Architecture

- **VPS Agent (`agent/`):** A single compiled **Go** binary (`vps-agent`) running as a `systemd` service on each Ubuntu VPS (~10–15 MB RAM), pushing metrics over HTTPS every 15 seconds.
- **Central Panel (`panel/`):** Hosted on **Cloudflare Workers** (Workers Static Assets for the UI + Worker API routes for heartbeats and provider power actions).
- **Database:** **Cloudflare D1** (SQLite) for storing latest server state and lightweight metric history within the Cloudflare Free Tier.

---

## Project Structure

```text
NodeDeck/
├── docs/
│   ├── AGENTS.md           # Project rules, stack conventions & security guidelines
│   └── Implementation.md   # Technical specification, API details & roadmap
├── panel/
│   └── index.html          # Beszel-inspired responsive UI prototype (Desktop & Mobile)
├── .gitignore
└── README.md
```

---

## Roadmap Status

- [x] **Phase 0:** Architecture documentation (`docs/AGENTS.md`, `docs/Implementation.md`) & UI prototype (`panel/index.html`)
- [x] **Phase 1:** Go Agent (`vps-agent`) + Ubuntu `systemd` installer script
- [x] **Phase 2:** Cloudflare Workers backend + Cloudflare D1 schema + live UI integration
- [x] **Phase 3:** Power Control integration (**Contabo API** & **Biznet GIO OpenStack API**)
- [x] **Phase 4:** Security hardening, panel authentication & deployment guide (`docs/Deployment.md`)

---

## Documentation
- [AGENTS.md](docs/AGENTS.md)
- [Implementation.md](docs/Implementation.md)
- [Deployment.md](docs/Deployment.md)
