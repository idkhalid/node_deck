export type PowerAction = "start" | "restart" | "stop";

export interface ProviderResult {
  ok: boolean;
  status: number;
  message: string;
}

export interface ProviderSecrets {
  CONTABO_CLIENT_ID?: string;
  CONTABO_CLIENT_SECRET?: string;
  CONTABO_API_USER?: string;
  CONTABO_API_PASSWORD?: string;
  BIZNET_AUTH_URL?: string;
  BIZNET_NOVA_URL?: string;
  BIZNET_USERNAME?: string;
  BIZNET_PASSWORD?: string;
  BIZNET_PROJECT_ID?: string;
}
