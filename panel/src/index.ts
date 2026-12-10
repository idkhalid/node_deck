import { verifyBearerToken } from "./auth";
import type { Env, HeartbeatPayload, ServerRow } from "./types";

const ONLINE_THRESHOLD_MS = 45_000;
const VALID_POWER_ACTIONS = new Set(["start", "restart", "stop"]);

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function checkPanelAuth(request: Request, env: Env): boolean {
  if (!env.PANEL_SECRET) {
    return true;
  }
  return verifyBearerToken(request, env.PANEL_SECRET);
}

async function handleHeartbeat(request: Request, env: Env): Promise<Response> {
  if (!verifyBearerToken(request, env.AGENT_SECRET)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let payload: HeartbeatPayload;
  try {
    payload = (await request.json()) as HeartbeatPayload;
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  if (!payload || typeof payload.server_id !== "string" || payload.server_id.trim() === "") {
    return jsonResponse({ error: "server_id is required" }, 400);
  }

  const serverId = payload.server_id.trim();
  const nowIso = new Date().toISOString();
  const metricsJson = JSON.stringify(payload);

  // Upsert server row while preserving existing display name, provider, and instance ID if configured.
  await env.DB.prepare(
    `INSERT INTO servers (id, name, provider, provider_instance_id, ip_masked, last_seen_at, metrics_json)
     VALUES (?1, ?1, 'unknown', '', '', ?2, ?3)
     ON CONFLICT(id) DO UPDATE SET
       last_seen_at = excluded.last_seen_at,
       metrics_json = excluded.metrics_json`
  )
    .bind(serverId, nowIso, metricsJson)
    .run();

  return jsonResponse({ ok: true, server_id: serverId, received_at: nowIso });
}

async function handleGetServers(request: Request, env: Env): Promise<Response> {
  if (!checkPanelAuth(request, env)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const { results } = await env.DB.prepare(
    `SELECT id, name, provider, provider_instance_id, ip_masked, last_seen_at, metrics_json
     FROM servers
     ORDER BY name ASC`
  ).all<ServerRow>();

  const nowMs = Date.now();
  const servers = (results ?? []).map((row) => {
    let metrics: HeartbeatPayload | null = null;
    try {
      metrics = JSON.parse(row.metrics_json) as HeartbeatPayload;
    } catch {
      metrics = null;
    }
    const lastSeenMs = Date.parse(row.last_seen_at);
    const online = Number.isFinite(lastSeenMs) && nowMs - lastSeenMs < ONLINE_THRESHOLD_MS;

    return {
      id: row.id,
      name: row.name,
      provider: row.provider,
      ip_masked: row.ip_masked || "-",
      online,
      last_seen_at: row.last_seen_at,
      metrics,
    };
  });

  return jsonResponse({ servers, timestamp: new Date().toISOString() });
}

async function handlePowerAction(request: Request, env: Env, serverId: string): Promise<Response> {
  if (!checkPanelAuth(request, env)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let body: { action?: string };
  try {
    body = (await request.json()) as { action?: string };
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const action = body.action ?? "";
  if (!VALID_POWER_ACTIONS.has(action)) {
    return jsonResponse({ error: "Invalid action. Must be start, restart, or stop." }, 400);
  }

  const server = await env.DB.prepare(
    `SELECT id, name, provider, provider_instance_id FROM servers WHERE id = ?1`
  )
    .bind(serverId)
    .first<Pick<ServerRow, "id" | "name" | "provider" | "provider_instance_id">>();

  if (!server) {
    return jsonResponse({ error: "Server not found" }, 404);
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO action_logs (server_id, action, status, message, created_at)
     VALUES (?1, ?2, 'pending_phase3', ?3, ?4)`
  )
    .bind(server.id, action, `Provider '${server.provider}' adapter not yet configured (Phase 3)`, nowIso)
    .run();

  return jsonResponse(
    {
      ok: false,
      message: `Power control (${action}) for '${server.provider}' will be enabled in Phase 3.`,
    },
    501
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/api/health" && request.method === "GET") {
      return jsonResponse({ ok: true, service: "nodedeck-panel" });
    }

    if (pathname === "/api/heartbeat" && request.method === "POST") {
      return handleHeartbeat(request, env);
    }

    if (pathname === "/api/servers" && request.method === "GET") {
      return handleGetServers(request, env);
    }

    const powerMatch = pathname.match(/^\/api\/servers\/([^/]+)\/power$/);
    if (powerMatch && request.method === "POST") {
      return handlePowerAction(request, env, decodeURIComponent(powerMatch[1]));
    }

    return env.ASSETS.fetch(request);
  },
};
