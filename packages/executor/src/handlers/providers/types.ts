export interface ProviderRequest {
  model: string;
  prompt: string;
  system: string;
  json: boolean;
  temperature?: number;
  maxTokens: number;
  baseUrl: string;
  env: Readonly<Record<string, string | undefined>>;
  fetch: typeof fetch;
  signal: AbortSignal;
  timeoutMs: number;
  log(level: 'info' | 'warn' | 'error', message: string): void;
}

export interface ProviderResult {
  text: string;
  usage: Record<string, unknown>;
}

export type Provider = (request: ProviderRequest) => Promise<ProviderResult>;
