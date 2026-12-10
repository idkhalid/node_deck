# Deployment Guide — NodeDeck

Step-by-step instructions to deploy the **Cloudflare Workers + D1** panel and install the **Go Agent (`vps-agent`)** on your 4 Ubuntu VPS instances.

---

## 1. Deploy the Cloudflare Workers Panel

### A. Create the D1 Database & Apply Schema
```bash
cd panel
npm install
npx wrangler login
npx wrangler d1 create nodedeck-db
```
Copy the returned `database_id` into `panel/wrangler.jsonc`, then apply the remote migration:
```bash
npm run db:migrate:remote
```

### B. Set Wrangler Secrets
Generate strong random tokens for `AGENT_SECRET` and `PANEL_SECRET`, then configure your provider credentials:
```bash
npx wrangler secret put AGENT_SECRET
npx wrangler secret put PANEL_SECRET

# Contabo Compute API
npx wrangler secret put CONTABO_CLIENT_ID
npx wrangler secret put CONTABO_CLIENT_SECRET
npx wrangler secret put CONTABO_API_USER
npx wrangler secret put CONTABO_API_PASSWORD

# Biznet GIO NEO Cloud (OpenStack)
npx wrangler secret put BIZNET_AUTH_URL
npx wrangler secret put BIZNET_NOVA_URL
npx wrangler secret put BIZNET_USERNAME
npx wrangler secret put BIZNET_PASSWORD
npx wrangler secret put BIZNET_PROJECT_ID
```

### C. Deploy to Cloudflare
```bash
npm run deploy
```
Note your deployed URL (e.g., `https://nodedeck-panel.<your-subdomain>.workers.dev`).

*(Optional)* For extra SSO protection, place **Cloudflare Zero Trust / Access** in front of your custom domain or `*.workers.dev` route.

---

## 2. Deploy the Go Agent to Each Ubuntu VPS

### A. Build the Linux Binary
From `agent/`:
```bash
# On Linux/macOS/WSL:
bash build.sh

# Or on Windows PowerShell:
$env:CGO_ENABLED="0"; $env:GOOS="linux"; $env:GOARCH="amd64"
go build -ldflags="-s -w" -o bin/vps-agent-linux-amd64 .
```

### B. Copy & Install on Each VPS
Copy `agent/bin/vps-agent-linux-amd64` and `agent/install-agent.sh` to each VPS, then run:
```bash
sudo NODEDECK_SERVER_ID=biznet-prod-01 \
     NODEDECK_ENDPOINT=https://nodedeck-panel.<your-subdomain>.workers.dev/api/heartbeat \
     NODEDECK_TOKEN=<YOUR_AGENT_SECRET> \
     bash install-agent.sh ./vps-agent-linux-amd64
```

Verify the service is running:
```bash
sudo systemctl status nodedeck-agent --no-pager
sudo journalctl -u nodedeck-agent -f
```

---

## 3. Configure Providers in the Dashboard
1. Open your deployed panel URL and unlock it with your `PANEL_SECRET`.
2. Within ~15 seconds, each VPS will appear automatically.
3. Click the **gear icon** on each VPS card to set:
   - **Display Name**
   - **Provider** (`Biznet GIO` or `Contabo`)
   - **Provider Instance ID** (Contabo numeric instance ID or Biznet GIO OpenStack server UUID)
   - **Display IP (Masked)**
4. Test **Restart / Stop / Start** from the confirmation modal.
