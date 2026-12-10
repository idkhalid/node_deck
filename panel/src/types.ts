import type { ProviderSecrets } from "./providers/types";

export interface Env extends ProviderSecrets {
  DB: D1Database;
  ASSETS: Fetcher;
  AGENT_SECRET?: string;
  PANEL_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}

export interface HeartbeatPayload {
  server_id: string;
  timestamp: string;
  uptime_seconds: number;
  ram: {
    total_bytes: number;
    used_bytes: number;
    percent: number;
  };
  disk: {
    mount: string;
    total_bytes: number;
    used_bytes: number;
    percent: number;
  };
  network: {
    interface: string;
    rx_bytes_total: number;
    tx_bytes_total: number;
    rx_bytes_per_sec: number;
    tx_bytes_per_sec: number;
  };
  docker: {
    available: boolean;
    running: number;
    total: number;
    containers?: Array<{
      id: string;
      name: string;
      image: string;
      state: string;
      status: string;
      cpu_percent: number;
      mem_used_bytes: number;
      ports?: string[];
    }>;
  };
}

export interface ServerRow {
  id: string;
  name: string;
  provider: string;
  provider_instance_id: string;
  ip_masked: string;
  last_seen_at: string;
  metrics_json: string;
}
