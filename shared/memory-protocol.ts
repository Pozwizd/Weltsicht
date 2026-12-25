/**
 * Memory gateway contract v1: endpoints and request builders shared by thinking graphs
 * (`server/memory-engine.ts`) and `*.weltsicht.json` worldviews (`shared/worldview-runtime.ts`).
 * See docs/architecture/memory-gateway.md.
 */
import { MEMORY_QUERY_CHARS } from './limits';

export const MEMORY_PROTOCOL_VERSION = 1;

export const MEMORY_ENDPOINTS = {
  search: '/search',
  recall: '/recall',
  retain: '/retain',
  events: '/events',
  health: '/health',
} as const;

export type MemoryEndpoint = (typeof MEMORY_ENDPOINTS)[keyof typeof MEMORY_ENDPOINTS];

/** Maximum characters of a stored fact. */
export const MEMORY_FACT_CHARS = 8_000;

export type MemorySearchRequest = {
  query: string;
  collection: string;
  limit: number;
};

export type MemoryRecallRequest = {
  /** Transition period: both names carry the same scope so old gateways keep working. */
  bankId: string;
  namespace: string;
  query: string;
  customTypeId?: string;
  streamScope?: string;
};

export type MemoryRetainRequest = {
  bankId: string;
  namespace: string;
  /** Transition period: both names carry the same text. */
  content: string;
  fact: string;
  category: string;
  scope?: string;
  customTypeId?: string;
  streamScope?: string;
};

export type MemoryEventRequest = {
  namespace: string;
  at: number;
  workflowId: string;
  runId: string;
  nodeId: string;
  nodeLabel: string;
  summary: string;
};

export type MemoryGatewayError = { error: string };

export function buildSearchRequest(input: {
  query: string;
  collection: string;
  limit?: number;
}): MemorySearchRequest {
  return {
    query: input.query.slice(0, MEMORY_QUERY_CHARS),
    collection: input.collection,
    limit: input.limit ?? 5,
  };
}

export function buildRecallRequest(input: {
  scope: string;
  query: string;
  customTypeId?: string;
  streamScope?: string;
}): MemoryRecallRequest {
  return {
    bankId: input.scope,
    namespace: input.scope,
    query: input.query.slice(0, MEMORY_QUERY_CHARS),
    ...(input.customTypeId !== undefined ? { customTypeId: input.customTypeId } : {}),
    ...(input.streamScope !== undefined ? { streamScope: input.streamScope } : {}),
  };
}

export function buildRetainRequest(input: {
  scope: string;
  text: string;
  category: string;
  streamScope?: string;
  customTypeId?: string;
  includeScope?: boolean;
}): MemoryRetainRequest {
  const text = input.text.slice(0, MEMORY_FACT_CHARS);
  return {
    bankId: input.scope,
    namespace: input.scope,
    content: text,
    fact: text,
    category: input.category,
    ...(input.includeScope && input.streamScope !== undefined ? { scope: input.streamScope } : {}),
    ...(input.customTypeId !== undefined ? { customTypeId: input.customTypeId } : {}),
    ...(input.streamScope !== undefined ? { streamScope: input.streamScope } : {}),
  };
}

/** Turns a gateway response into text lines, accepting `summary`, `memories` and `results`. */
export function memoryResponseText(data: Record<string, unknown>, limit = Number.POSITIVE_INFINITY): string {
  if (typeof data['summary'] === 'string' && data['summary'].trim()) return data['summary'].trim();
  const list = Array.isArray(data['memories'])
    ? data['memories']
    : Array.isArray(data['results'])
      ? data['results']
      : null;
  if (list) {
    return list
      .slice(0, limit)
      .map((item) => `- ${typeof item === 'string' ? item : JSON.stringify(item)}`)
      .join('\n');
  }
  return JSON.stringify(data).slice(0, 4000);
}

export function memorySearchResults(data: Record<string, unknown>): unknown[] | null {
  if (Array.isArray(data['results'])) return data['results'];
  if (Array.isArray(data['memories'])) return data['memories'];
  return null;
}
