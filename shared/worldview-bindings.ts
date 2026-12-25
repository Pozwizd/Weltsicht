/**
 * «Взгляд на мир» → session memory bindings.
 * Turns worldview memory modules into the `MemoryBinding` shape the graph memory engine reads,
 * and finds a stored memory connection by either its ID or the env variable name a worldview file uses.
 */
import { makeNode, type CanvasNode, type MemoryBackend, type MemorySlot } from './workflow';
import type { Worldview, WorldviewMemoryModule } from './worldview';

/** Same shape as `MemoryBinding` in `server/memory-engine.ts` (shared code cannot import the server). */
export type WorldviewMemoryBinding = { node: CanvasNode; slots: MemorySlot[] };

const MODULE_NODE_TYPES = {
  canon: 'memory_canon',
  state: 'memory_state',
  wiki: 'memory_wiki',
  rag: 'memory_rag',
  experiential: 'memory_experiential',
  custom: 'memory_custom',
} as const;

const LOCAL_BACKENDS: Record<WorldviewMemoryModule['type'], MemoryBackend> = {
  canon: 'markdown_inline',
  state: 'sqlite_local',
  wiki: 'markdown_wiki',
  rag: 'local_bm25',
  experiential: 'local_experiential',
  custom: 'sqlite_local',
};

/** Connection IDs become env names by upper-casing and replacing other characters with `_`. */
export function normalizeMemoryConnectionKey(id: string): string {
  return id
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_');
}

const ENV_NAME = /^WELTSICHT_MEMORY_([A-Z0-9_]{1,80}?)_(?:URL|KEY)$/;

/**
 * Finds a connection by its exact ID, by an env variable name (`WELTSICHT_MEMORY_<ID>_URL` / `_KEY`),
 * or by a case/punctuation-insensitive form of the ID. Exact ID wins.
 */
export function resolveMemoryConnectionRef<T extends { id: string }>(
  connections: readonly T[],
  key: string | undefined,
): T | undefined {
  const raw = key?.trim();
  if (!raw) return undefined;
  const exact = connections.find((item) => item.id === raw);
  if (exact) return exact;
  const env = ENV_NAME.exec(raw);
  const needle = env ? env[1] : normalizeMemoryConnectionKey(raw);
  if (!needle) return undefined;
  return connections.find((item) => normalizeMemoryConnectionKey(item.id) === needle);
}

/** The connection key a module refers to: its endpoint env variable, if any. */
export function moduleConnectionKey(module: WorldviewMemoryModule): string {
  return module.endpointEnvVar ?? module.apiKeyEnvVar ?? '';
}

function backendFor(module: WorldviewMemoryModule): MemoryBackend {
  return module.backend === 'local_sqlite' ? LOCAL_BACKENDS[module.type] : module.backend;
}

export function worldviewModuleToBinding(
  module: WorldviewMemoryModule,
  scopeId: string,
  connections: readonly { id: string }[] = [],
): WorldviewMemoryBinding {
  const node = makeNode(MODULE_NODE_TYPES[module.type], 0, 0, module.label);
  node.id = module.id;
  const key = moduleConnectionKey(module);
  const resolved = resolveMemoryConnectionRef(connections, key);
  const envMiddle = ENV_NAME.exec(key)?.[1];
  node.config = {
    ...node.config,
    memoryBackend: backendFor(module),
    memoryConnectionId: resolved?.id ?? (envMiddle ? envMiddle.toLowerCase() : key),
    memorySourcePath: module.namespace?.trim() || `${scopeId}-${module.id}`,
    memoryPushTokens: module.pushTokens,
    text: module.content,
  };
  if (module.type === 'wiki' && !module.namespace?.trim())
    node.config.memorySourcePath = `${scopeId}-${module.id}`.replace(/[^a-zA-Z0-9_-]+/g, '_');
  return { node, slots: [...module.slots] };
}

/** All memory modules of a worldview as session bindings, in file order. */
export function worldviewMemoryBindings(
  worldview: Worldview,
  connections: readonly { id: string }[] = [],
): WorldviewMemoryBinding[] {
  return worldview.memory.modules.map((module) =>
    worldviewModuleToBinding(module, worldview.memory.scopeId, connections),
  );
}
