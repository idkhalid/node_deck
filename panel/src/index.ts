import { checkOfflineAlerts, checkResourceAlerts, sendTelegramMessage } from "./alerts";
import { verifyBearerToken } from "./auth";
import { dispatchPowerAction, type PowerAction } from "./providers";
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

async function handleHeartbeat(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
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

  const row = await env.DB.prepare(`SELECT name FROM servers WHERE id = ?1`)
    .bind(serverId)
    .first<{ name: string }>();

  ctx.waitUntil(checkResourceAlerts(env, serverId, row?.name || serverId, payload));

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
      provider_instance_id: row.provider_instance_id,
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

  const action = (body.action ?? "") as PowerAction;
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

  let result;
  try {
    result = await dispatchPowerAction(server.provider, server.provider_instance_id, action, env);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown provider error";
    result = { ok: false, status: 502, message: msg };
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO action_logs (server_id, action, status, message, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5)`
  )
    .bind(server.id, action, result.ok ? "success" : "error", result.message, nowIso)
    .run();

  return jsonResponse(
    {
      ok: result.ok,
      server_id: server.id,
      action,
      message: result.message,
    },
    result.ok ? 200 : result.status || 502
  );
}

async function handleUpdateServerConfig(
  request: Request,
  env: Env,
  serverId: string
): Promise<Response> {
  if (!checkPanelAuth(request, env)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let body: {
    name?: string;
    provider?: string;
    provider_instance_id?: string;
    ip_masked?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const existing = await env.DB.prepare(
    `SELECT id, name, provider, provider_instance_id, ip_masked FROM servers WHERE id = ?1`
  )
    .bind(serverId)
    .first<Pick<ServerRow, "id" | "name" | "provider" | "provider_instance_id" | "ip_masked">>();

  if (!existing) {
    return jsonResponse({ error: "Server not found" }, 404);
  }

  const nextName = body.name?.trim() || existing.name;
  const nextProvider = body.provider?.trim().toLowerCase() || existing.provider;
  const nextInstanceId =
    body.provider_instance_id !== undefined
      ? body.provider_instance_id.trim()
      : existing.provider_instance_id;
  const nextIp = body.ip_masked !== undefined ? body.ip_masked.trim() : existing.ip_masked;

  await env.DB.prepare(
    `UPDATE servers
     SET name = ?1, provider = ?2, provider_instance_id = ?3, ip_masked = ?4
     WHERE id = ?5`
  )
    .bind(nextName, nextProvider, nextInstanceId, nextIp, serverId)
    .run();

  return jsonResponse({
    ok: true,
    id: serverId,
    name: nextName,
    provider: nextProvider,
    provider_instance_id: nextInstanceId,
    ip_masked: nextIp,
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/api/health" && request.method === "GET") {
      return jsonResponse({ ok: true, service: "nodedeck-panel" });
    }

    if (pathname === "/api/auth/verify" && request.method === "POST") {
      if (!checkPanelAuth(request, env)) {
        return jsonResponse({ ok: false, error: "Invalid panel token" }, 401);
      }
      return jsonResponse({ ok: true });
    }

    if (pathname === "/api/heartbeat" && request.method === "POST") {
      return handleHeartbeat(request, env, ctx);
    }

    if (pathname === "/api/alerts/test" && request.method === "POST") {
      if (!checkPanelAuth(request, env)) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      const res = await sendTelegramMessage(
        env,
        `✅ <b>NodeDeck Test Alert</b>\nTelegram notifications are connected and working!`
      );
      return jsonResponse(res, res.ok ? 200 : 500);
    }

    if (pathname === "/api/servers" && request.method === "GET") {
      return handleGetServers(request, env);
    }

    const powerMatch = pathname.match(/^\/api\/servers\/([^/]+)\/power$/);
    if (powerMatch && request.method === "POST") {
      return handlePowerAction(request, env, decodeURIComponent(powerMatch[1]));
    }

    const serverMatch = pathname.match(/^\/api\/servers\/([^/]+)$/);
    if (serverMatch && request.method === "PATCH") {
      return handleUpdateServerConfig(request, env, decodeURIComponent(serverMatch[1]));
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(checkOfflineAlerts(env));
  },
};
