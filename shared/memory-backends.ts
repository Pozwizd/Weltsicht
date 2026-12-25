/**
 * One list of memory backends for thinking graphs, worldview files and the UI.
 */
export const EXTERNAL_MEMORY_BACKENDS = [
  'postgres',
  'qdrant',
  'pgvector',
  'hindsight',
  'graphiti',
  'http_webhook',
] as const;
export type ExternalMemoryBackend = (typeof EXTERNAL_MEMORY_BACKENDS)[number];

export const LOCAL_MEMORY_BACKENDS = [
  'markdown_inline',
  'markdown_file',
  'sqlite_local',
  'markdown_wiki',
  'local_bm25',
  'local_experiential',
] as const;
export type LocalMemoryBackend = (typeof LOCAL_MEMORY_BACKENDS)[number];

export type MemoryBackend = ExternalMemoryBackend | LocalMemoryBackend;

export const MEMORY_BACKENDS = [...LOCAL_MEMORY_BACKENDS, ...EXTERNAL_MEMORY_BACKENDS] as const;

/** Backends a worldview memory module may use. */
export const WORLDVIEW_BACKENDS = [
  'local_sqlite',
  'hindsight',
  'graphiti',
  'qdrant',
  'pgvector',
  'postgres',
  'http_webhook',
] as const;
export type WorldviewMemoryBackend = (typeof WORLDVIEW_BACKENDS)[number];

export function requiresMemoryConnection(backend: MemoryBackend): backend is ExternalMemoryBackend {
  return (EXTERNAL_MEMORY_BACKENDS as readonly string[]).includes(backend);
}

export function isMemoryBackend(value: unknown): value is MemoryBackend {
  return typeof value === 'string' && (MEMORY_BACKENDS as readonly string[]).includes(value);
}
