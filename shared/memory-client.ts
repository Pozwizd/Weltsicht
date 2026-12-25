/**
 * HTTP client for memory gateway contract v1. Never throws: every call reports `ok`, `error` and `latencyMs`.
 */
import { MEMORY_TIMEOUT_MS } from './limits';
import type { MemoryEndpoint } from './memory-protocol';

export type MemoryCallResult =
  | { ok: true; data: Record<string, unknown>; latencyMs: number }
  | { ok: false; error: string; status?: number; latencyMs: number };

export type MemoryClientOptions = {
  baseUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Localized messages; defaults are Russian. */
  messages?: {
    notHttp?: string;
    notJson?: string;
  };
};

export type MemoryClient = {
  call(path: MemoryEndpoint, payload: Record<string, unknown>): Promise<MemoryCallResult>;
};

/** Removes secrets from an error message: bearer tokens and URL credentials. */
export function scrubMemoryError(message: string, token?: string): string {
  let text = message.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  text = text.replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[REDACTED]@');
  if (token && token.length >= 4) text = text.split(token).join('[REDACTED]');
  return text;
}

export function createMemoryClient(options: MemoryClientOptions): MemoryClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.baseUrl.trim().replace(/\/+$/, '');
  const token = options.token?.trim() || undefined;
  return {
    async call(path, payload) {
      const started = Date.now();
      const fail = (error: string, status?: number): MemoryCallResult => ({
        ok: false,
        error: scrubMemoryError(error, token),
        ...(status === undefined ? {} : { status }),
        latencyMs: Date.now() - started,
      });
      if (!/^https?:\/\//i.test(base))
        return fail(options.messages?.notHttp ?? 'Адрес подключения памяти не является HTTP(S)-шлюзом.');
      try {
        const headers: Record<string, string> = { 'content-type': 'application/json' };
        if (token) headers['authorization'] = `Bearer ${token}`;
        const response = await fetchImpl(`${base}${path}`, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(options.timeoutMs ?? MEMORY_TIMEOUT_MS),
          headers,
          body: JSON.stringify(payload),
        });
        if (!response.ok) {
          const body: unknown = await response.json().catch(() => null);
          const detail =
            body && typeof body === 'object' && typeof (body as Record<string, unknown>)['error'] === 'string'
              ? `: ${(body as Record<string, unknown>)['error'] as string}`
              : '';
          return fail(`HTTP ${response.status}${detail}`.slice(0, 500), response.status);
        }
        const json: unknown = await response.json().catch(() => null);
        if (!json || typeof json !== 'object' || Array.isArray(json))
          return fail(options.messages?.notJson ?? 'Ответ внешней памяти не является JSON-объектом.');
        return { ok: true, data: json as Record<string, unknown>, latencyMs: Date.now() - started };
      } catch (error) {
        const nested =
          error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
        return fail((error instanceof Error ? error.message : String(error)) + nested);
      }
    },
  };
}
