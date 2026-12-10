import type { ContaboAccountCreds, PowerAction, ProviderResult, ProviderSecrets } from "./types";

const CONTABO_TOKEN_URL =
  "https://auth.contabo.com/auth/realms/contabo/protocol/openid-connect/token";
const CONTABO_API_BASE = "https://api.contabo.com/v1/compute/instances";
const REQUEST_TIMEOUT_MS = 10_000;

const ACTION_PATH_MAP: Record<PowerAction, string> = {
  start: "start",
  restart: "restart",
  stop: "shutdown",
};

function resolveContaboCreds(secrets: ProviderSecrets, accountKey?: string): ContaboAccountCreds {
  if (secrets.CONTABO_ACCOUNTS) {
    let map: Record<string, ContaboAccountCreds>;
    try {
      map = JSON.parse(secrets.CONTABO_ACCOUNTS) as Record<string, ContaboAccountCreds>;
    } catch {
      throw new Error("Invalid JSON in CONTABO_ACCOUNTS secret");
    }

    const key = accountKey || "default";
    if (map[key]) {
      return map[key];
    }
    const keys = Object.keys(map);
    if (!accountKey && keys.length === 1) {
      return map[keys[0]];
    }
    throw new Error(`Contabo account '${key}' not found in CONTABO_ACCOUNTS`);
  }

  if (accountKey && accountKey !== "default") {
    throw new Error(
      `Contabo account '${accountKey}' requested, but CONTABO_ACCOUNTS secret is not configured`
    );
  }

  const { CONTABO_CLIENT_ID, CONTABO_CLIENT_SECRET, CONTABO_API_USER, CONTABO_API_PASSWORD } =
    secrets;
  if (!CONTABO_CLIENT_ID || !CONTABO_CLIENT_SECRET || !CONTABO_API_USER || !CONTABO_API_PASSWORD) {
    throw new Error("Missing Contabo OAuth2 secrets");
  }

  return {
    client_id: CONTABO_CLIENT_ID,
    client_secret: CONTABO_CLIENT_SECRET,
    api_user: CONTABO_API_USER,
    api_password: CONTABO_API_PASSWORD,
  };
}

async function fetchContaboToken(
  creds: ContaboAccountCreds,
  fetchFn: typeof fetch
): Promise<string> {
  const form = new URLSearchParams({
    client_id: creds.client_id,
    client_secret: creds.client_secret,
    username: creds.api_user,
    password: creds.api_password,
    grant_type: "password",
  });

  const resp = await fetchFn(CONTABO_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Contabo auth failed (${resp.status}): ${text.slice(0, 200)}`);
  }

  const data = (await resp.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error("Contabo auth response missing access_token");
  }
  return data.access_token;
}

/**
 * Dispatches start, restart, or graceful shutdown to the Contabo Compute API.
 */
export async function executeContaboAction(
  instanceId: string,
  action: PowerAction,
  secrets: ProviderSecrets,
  accountKey?: string,
  fetchFn: typeof fetch = fetch
): Promise<ProviderResult> {
  if (!instanceId) {
    return { ok: false, status: 400, message: "Missing Contabo provider_instance_id" };
  }

  const creds = resolveContaboCreds(secrets, accountKey);
  const token = await fetchContaboToken(creds, fetchFn);
  const actionPath = ACTION_PATH_MAP[action];
  const url = `${CONTABO_API_BASE}/${encodeURIComponent(instanceId)}/actions/${actionPath}`;

  const resp = await fetchFn(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "x-request-id": crypto.randomUUID(),
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    return {
      ok: false,
      status: resp.status,
      message: `Contabo ${action} failed (${resp.status}): ${errText.slice(0, 200)}`,
    };
  }

  return {
    ok: true,
    status: resp.status,
    message: `Contabo ${action} command accepted for instance ${instanceId}`,
  };
}
