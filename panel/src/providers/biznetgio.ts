import type { PowerAction, ProviderResult, ProviderSecrets } from "./types";

const DEFAULT_KEYSTONE_URL = "https://keystone.neo.id/v3/auth/tokens";
const REQUEST_TIMEOUT_MS = 10_000;

const NOVA_ACTION_PAYLOAD: Record<PowerAction, Record<string, unknown>> = {
  start: { "os-start": null },
  stop: { "os-stop": null },
  restart: { reboot: { type: "SOFT" } },
};

async function fetchOpenStackToken(
  secrets: ProviderSecrets,
  fetchFn: typeof fetch
): Promise<{ token: string; novaUrl: string }> {
  const { BIZNET_AUTH_URL, BIZNET_NOVA_URL, BIZNET_USERNAME, BIZNET_PASSWORD, BIZNET_PROJECT_ID } =
    secrets;

  if (!BIZNET_NOVA_URL || !BIZNET_USERNAME || !BIZNET_PASSWORD || !BIZNET_PROJECT_ID) {
    throw new Error("Missing Biznet GIO OpenStack secrets");
  }

  const authUrl = BIZNET_AUTH_URL || DEFAULT_KEYSTONE_URL;
  const authBody = {
    auth: {
      identity: {
        methods: ["password"],
        password: {
          user: {
            name: BIZNET_USERNAME,
            domain: { id: "default" },
            password: BIZNET_PASSWORD,
          },
        },
      },
      scope: {
        project: {
          id: BIZNET_PROJECT_ID,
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

  return { token, novaUrl: BIZNET_NOVA_URL.replace(/\/+$/, "") };
}

/**
 * Dispatches start, stop, or soft reboot to Biznet GIO NEO Cloud via OpenStack Nova API.
 */
export async function executeBiznetGioAction(
  instanceId: string,
  action: PowerAction,
  secrets: ProviderSecrets,
  fetchFn: typeof fetch = fetch
): Promise<ProviderResult> {
  if (!instanceId) {
    return { ok: false, status: 400, message: "Missing Biznet GIO provider_instance_id" };
  }

  const { token, novaUrl } = await fetchOpenStackToken(secrets, fetchFn);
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
