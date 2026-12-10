import { executeBiznetGioAction } from "./biznetgio";
import { executeContaboAction } from "./contabo";
import type { PowerAction, ProviderResult, ProviderSecrets } from "./types";

export type { PowerAction, ProviderResult, ProviderSecrets } from "./types";

/**
 * Parses provider strings like "contabo", "contabo:akun2", or "biznetgio:prod".
 */
export function parseProviderSpec(provider: string): { base: string; accountKey?: string } {
  const trimmed = provider.trim();
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx === -1) {
    return { base: trimmed.toLowerCase() };
  }
  const base = trimmed.slice(0, colonIdx).trim().toLowerCase();
  const accountKey = trimmed.slice(colonIdx + 1).trim();
  return { base, accountKey: accountKey || undefined };
}

/**
 * Routes a power action to the matching cloud provider adapter and account key.
 */
export async function dispatchPowerAction(
  provider: string,
  instanceId: string,
  action: PowerAction,
  secrets: ProviderSecrets,
  fetchFn: typeof fetch = fetch
): Promise<ProviderResult> {
  const { base, accountKey } = parseProviderSpec(provider);

  switch (base) {
    case "contabo":
      return executeContaboAction(instanceId, action, secrets, accountKey, fetchFn);
    case "biznetgio":
    case "biznet":
    case "biznet gio":
      return executeBiznetGioAction(instanceId, action, secrets, accountKey, fetchFn);
    default:
      return {
        ok: false,
        status: 400,
        message: `Unsupported or unconfigured provider '${provider}'. Set provider to 'contabo', 'contabo:<account>', 'biznetgio', or 'biznetgio:<account>'.`,
      };
  }
}
