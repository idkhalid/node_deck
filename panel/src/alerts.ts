import type { Env, HeartbeatPayload, ServerRow } from "./types";

const HIGH_THRESHOLD = 90;
const RECOVERY_THRESHOLD = 85;
const OFFLINE_ALERT_MS = 120_000; // 2 minutes without heartbeat
const ONLINE_THRESHOLD_MS = 45_000;

export async function sendTelegramMessage(
  env: Env,
  htmlText: string,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; error?: string }> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return { ok: false, error: "Telegram secrets not configured" };
  }

  const url = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
  const resp = await fetchFn(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: env.TELEGRAM_CHAT_ID,
      text: htmlText,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(8_000),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    return { ok: false, error: `Telegram API ${resp.status}: ${errText.slice(0, 150)}` };
  }

  return { ok: true };
}

async function getAlertState(
  env: Env,
  serverId: string,
  alertType: string
): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT is_active FROM alert_states WHERE server_id = ?1 AND alert_type = ?2`
  )
    .bind(serverId, alertType)
    .first<{ is_active: number }>();

  return row?.is_active === 1;
}

async function setAlertState(
  env: Env,
  serverId: string,
  alertType: string,
  isActive: boolean
): Promise<void> {
  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO alert_states (server_id, alert_type, is_active, last_notified_at)
     VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(server_id, alert_type) DO UPDATE SET
       is_active = excluded.is_active,
       last_notified_at = excluded.last_notified_at`
  )
    .bind(serverId, alertType, isActive ? 1 : 0, nowIso)
    .run();
}

async function evaluateThreshold(
  env: Env,
  serverId: string,
  serverName: string,
  alertType: "ram_high" | "disk_high",
  label: string,
  percent: number
): Promise<void> {
  const wasActive = await getAlertState(env, serverId, alertType);

  if (!wasActive && percent >= HIGH_THRESHOLD) {
    await setAlertState(env, serverId, alertType, true);
    await sendTelegramMessage(
      env,
      `🔴 <b>NodeDeck Alert</b>\nServer: <b>${escapeHtml(serverName)}</b>\n${label} usage reached <b>${percent.toFixed(1)}%</b>`
    );
  } else if (wasActive && percent < RECOVERY_THRESHOLD) {
    await setAlertState(env, serverId, alertType, false);
    await sendTelegramMessage(
      env,
      `🟢 <b>NodeDeck Recovered</b>\nServer: <b>${escapeHtml(serverName)}</b>\n${label} usage dropped to <b>${percent.toFixed(1)}%</b>`
    );
  }
}

/**
 * Evaluates RAM and Disk thresholds on incoming agent heartbeats.
 */
export async function checkResourceAlerts(
  env: Env,
  serverId: string,
  serverName: string,
  payload: HeartbeatPayload
): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;

  if (payload.ram && typeof payload.ram.percent === "number") {
    await evaluateThreshold(env, serverId, serverName, "ram_high", "RAM", payload.ram.percent);
  }
  if (payload.disk && typeof payload.disk.percent === "number") {
    await evaluateThreshold(env, serverId, serverName, "disk_high", "Disk", payload.disk.percent);
  }

  // If server was previously marked offline, mark it back online immediately on heartbeat.
  const wasOffline = await getAlertState(env, serverId, "offline");
  if (wasOffline) {
    await setAlertState(env, serverId, "offline", false);
    await sendTelegramMessage(
      env,
      `🟢 <b>VPS Back Online</b>\nServer: <b>${escapeHtml(serverName)}</b> (${escapeHtml(serverId)})`
    );
  }
}

/**
 * Runs on Cron Trigger to detect servers that stopped sending heartbeats for > 2 minutes.
 */
export async function checkOfflineAlerts(env: Env): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;

  const { results } = await env.DB.prepare(
    `SELECT id, name, last_seen_at FROM servers`
  ).all<Pick<ServerRow, "id" | "name" | "last_seen_at">>();

  const nowMs = Date.now();
  for (const s of results ?? []) {
    const lastSeenMs = Date.parse(s.last_seen_at);
    if (!Number.isFinite(lastSeenMs)) continue;

    const ageMs = nowMs - lastSeenMs;
    const wasOffline = await getAlertState(env, s.id, "offline");

    if (!wasOffline && ageMs > OFFLINE_ALERT_MS) {
      await setAlertState(env, s.id, "offline", true);
      const mins = Math.floor(ageMs / 60_000);
      await sendTelegramMessage(
        env,
        `🔴 <b>VPS DOWN</b>\nServer: <b>${escapeHtml(s.name)}</b> (<code>${escapeHtml(s.id)}</code>)\nNo heartbeat for <b>${mins}m+</b>`
      );
    } else if (wasOffline && ageMs < ONLINE_THRESHOLD_MS) {
      await setAlertState(env, s.id, "offline", false);
      await sendTelegramMessage(
        env,
        `🟢 <b>VPS Back Online</b>\nServer: <b>${escapeHtml(s.name)}</b>`
      );
    }
  }
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
