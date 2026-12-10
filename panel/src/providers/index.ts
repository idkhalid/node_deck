import { executeBiznetGioAction } from "./biznetgio";
import { executeContaboAction } from "./contabo";
import type { PowerAction, ProviderResult, ProviderSecrets } from "./types";

export type { PowerAction, ProviderResult, ProviderSecrets } from "./types";

/**
 * Routes a power action to the matching cloud provider adapter.
 */
export async function dispatchPowerAction(
  provider: string,
  instanceId: string,
  action: PowerAction,
  secrets: ProviderSecrets,
  fetchFn: typeof fetch = fetch
): Promise<ProviderResult> {
  const normalized = provider.trim().toLowerCase();

  switch (normalized) {
    case "contabo":
      return executeContaboAction(instanceId, action, secrets, fetchFn);
    case "biznetgio":
    case "biznet":
    case "biznet gio":
      return executeBiznetGioAction(instanceId, action, secrets, fetchFn);
    default:
      return {
        ok: false,
        status: 400,
        message: `Unsupported or unconfigured provider '${provider}'. Set provider to 'contabo' or 'biznetgio'.`,
      };
  }
}
