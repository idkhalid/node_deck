export type PowerAction = "start" | "restart" | "stop";

export interface ProviderResult {
  ok: boolean;
  status: number;
  message: string;
}

export interface ContaboAccountCreds {
  client_id: string;
  client_secret: string;
  api_user: string;
  api_password: string;
}

export type BiznetServiceType = "neolite" | "neolite-pro" | "baremetal";

export interface BiznetAccountCreds {
  // Option 1: Biznet GIO Portal API v1 (Recommended — only needs api_key)
  api_key?: string;
  service_type?: BiznetServiceType;

  // Option 2: OpenStack Nova API (for NEO Virtual Compute)
  auth_url?: string;
  nova_url?: string;
  username?: string;
  password?: string;
  project_id?: string;
}

export interface ProviderSecrets {
  // Multi-account JSON maps (recommended for 2+ accounts)
  CONTABO_ACCOUNTS?: string;
  BIZNET_ACCOUNTS?: string;

  // Single-account Contabo fallback
  CONTABO_CLIENT_ID?: string;
  CONTABO_CLIENT_SECRET?: string;
  CONTABO_API_USER?: string;
  CONTABO_API_PASSWORD?: string;

  // Single-account Biznet GIO Portal API fallback (simple)
  BIZNET_API_KEY?: string;
  BIZNET_SERVICE_TYPE?: string;

  // Single-account Biznet GIO OpenStack fallback
  BIZNET_AUTH_URL?: string;
  BIZNET_NOVA_URL?: string;
  BIZNET_USERNAME?: string;
  BIZNET_PASSWORD?: string;
  BIZNET_PROJECT_ID?: string;
}
