import type {
  BiznetAccountCreds,
  BiznetServiceType,
  PowerAction,
  ProviderResult,
  ProviderSecrets,
} from "./types";

const PORTAL_API_BASE = "https://api.portal.biznetgio.com/v1";
const DEFAULT_KEYSTONE_URL = "https://keystone.neo.id/v3/auth/tokens";
const REQUEST_TIMEOUT_MS = 10_000;

const PORTAL_STATE_MAP: Record<PowerAction, string> = {
  start: "start",
  stop: "stop",
  restart: "reboot",
};

const NOVA_ACTION_PAYLOAD: Record<PowerAction, Record<string, unknown>> = {
  start: { "os-start": null },
  stop: { "os-stop": null },
  restart: { reboot: { type: "SOFT" } },
};

function resolveBiznetCreds(secrets: ProviderSecrets, accountKey?: string): BiznetAccountCreds {
  if (secrets.BIZNET_ACCOUNTS) {
    let map: Record<string, BiznetAccountCreds>;
    try {
      map = JSON.parse(secrets.BIZNET_ACCOUNTS) as Record<string, BiznetAccountCreds>;
    } catch {
      throw new Error("Invalid JSON in BIZNET_ACCOUNTS secret");
    }

    const key = accountKey || "default";
    if (map[key]) {
      return map[key];
    }
    const keys = Object.keys(map);
    if (!accountKey && keys.length === 1) {
      return map[keys[0]];
    }
    throw new Error(`Biznet GIO account '${key}' not found in BIZNET_ACCOUNTS`);
  }

  if (accountKey && accountKey !== "default") {
    throw new Error(
      `Biznet GIO account '${accountKey}' requested, but BIZNET_ACCOUNTS secret is not configured`
    );
  }

  if (secrets.BIZNET_API_KEY) {
    return {
      api_key: secrets.BIZNET_API_KEY,
      service_type: (secrets.BIZNET_SERVICE_TYPE as BiznetServiceType) || "neolite",
    };
  }

  const { BIZNET_AUTH_URL, BIZNET_NOVA_URL, BIZNET_USERNAME, BIZNET_PASSWORD, BIZNET_PROJECT_ID } =
    secrets;

  if (!BIZNET_NOVA_URL || !BIZNET_USERNAME || !BIZNET_PASSWORD || !BIZNET_PROJECT_ID) {
    throw new Error("Missing Biznet GIO credentials (set BIZNET_API_KEY or BIZNET_ACCOUNTS)");
  }

  return {
    auth_url: BIZNET_AUTH_URL,
    nova_url: BIZNET_NOVA_URL,
    username: BIZNET_USERNAME,
    password: BIZNET_PASSWORD,
    project_id: BIZNET_PROJECT_ID,
  };
}

function buildPortalStateUrl(accountId: string, serviceType: BiznetServiceType, state: string): string {
  const id = encodeURIComponent(accountId);
  switch (serviceType) {
    case "neolite-pro":
      return `${PORTAL_API_BASE}/neolite-pros/accounts/${id}/vm-state/${state}`;
    case "baremetal":
      return `${PORTAL_API_BASE}/baremetals/accounts/${id}/state/${state}`;
    case "neolite":
    default:
      return `${PORTAL_API_BASE}/neolites/accounts/${id}/vm-state/${state}`;
  }
}

async function executePortalApiAction(
  instanceId: string,
  action: PowerAction,
  creds: BiznetAccountCreds,
  fetchFn: typeof fetch
): Promise<ProviderResult> {
  const state = PORTAL_STATE_MAP[action];
  const serviceType = creds.service_type || "neolite";
  const url = buildPortalStateUrl(instanceId, serviceType, state);

  const resp = await fetchFn(url, {
    method: "PUT",
    headers: {
      "x-token": creds.api_key!,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    return {
      ok: false,
      status: resp.status,
      message: `Biznet GIO Portal ${action} failed (${resp.status}): ${errText.slice(0, 200)}`,
    };
  }

  return {
    ok: true,
    status: resp.status,
    message: `Biznet GIO ${action} command accepted for ${serviceType} account ${instanceId}`,
  };
}

async function fetchOpenStackToken(
  creds: BiznetAccountCreds,
  fetchFn: typeof fetch
): Promise<{ token: string; novaUrl: string }> {
  const authUrl = creds.auth_url || DEFAULT_KEYSTONE_URL;
  const authBody = {
    auth: {
      identity: {
        methods: ["password"],
        password: {
          user: {
            name: creds.username,
            domain: { id: "default" },
            password: creds.password,
          },
        },
      },
      scope: {
        project: {
          id: creds.project_id,
        },
      },
    },
  };

  const resp = await fetchFn(authUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(authBody),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Biznet GIO Keystone auth failed (${resp.status}): ${text.slice(0, 200)}`);
  }

  const token = resp.headers.get("X-Subject-Token");
  if (!token) {
    throw new Error("Biznet GIO Keystone response missing X-Subject-Token header");
  }

  return { token, novaUrl: creds.nova_url!.replace(/\/+$/, "") };
}

/**
 * Dispatches start, stop, or reboot to Biznet GIO via Portal API v1 (x-token) or OpenStack Nova.
 */
export async function executeBiznetGioAction(
  instanceId: string,
  action: PowerAction,
  secrets: ProviderSecrets,
  accountKey?: string,
  fetchFn: typeof fetch = fetch
): Promise<ProviderResult> {
  if (!instanceId) {
    return { ok: false, status: 400, message: "Missing Biznet GIO provider_instance_id" };
  }

  const creds = resolveBiznetCreds(secrets, accountKey);

  if (creds.api_key) {
    return executePortalApiAction(instanceId, action, creds, fetchFn);
  }

  const { token, novaUrl } = await fetchOpenStackToken(creds, fetchFn);
  const url = `${novaUrl}/servers/${encodeURIComponent(instanceId)}/action`;

  const resp = await fetchFn(url, {
    method: "POST",
    headers: {
      "X-Auth-Token": token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(NOVA_ACTION_PAYLOAD[action]),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    return {
      ok: false,
      status: resp.status,
      message: `Biznet GIO ${action} failed (${resp.status}): ${errText.slice(0, 200)}`,
    };
  }

  return {
    ok: true,
    status: resp.status,
    message: `Biznet GIO ${action} command accepted for server ${instanceId}`,
  };
}
