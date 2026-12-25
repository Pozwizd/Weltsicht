import { parseDiagram, parseCustomCompactionType, parseCustomMemoryType, tr } from './workflow';
import type { CustomCompactionTypeSpec, CustomMemoryTypeSpec, Diagram } from './workflow';
import type { WorkflowFragment } from './fragments';
import { sanitizeSecretTree } from './secrets.js';

export const PACK_KIND = 'weltsicht-pack';
export const PACK_SCHEMA_VERSION = 1;
export const PACK_FILE_SUFFIX = '.weltsicht-pack.json';
export const PACK_MAX_BYTES = 2_000_000;

export type PackMetadata = {
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  tags: string[];
  createdAt: number;
};

export type WeltsichtPack = {
  kind: typeof PACK_KIND;
  schemaVersion: typeof PACK_SCHEMA_VERSION;
  metadata: PackMetadata;
  workflows: Diagram[];
  fragments: WorkflowFragment[];
  customMemoryTypes: CustomMemoryTypeSpec[];
  customCompactionTypes: CustomCompactionTypeSpec[];
};

export type PackItemKind = 'workflow' | 'fragment' | 'memoryType' | 'compactionType';
export type ConflictStrategy = 'skip' | 'rename' | 'overwrite';

export type PackSummary = {
  metadata: PackMetadata;
  source: 'builtin' | 'saved' | 'imported';
  counts: Record<PackItemKind, number>;
};

export type PackPreview = {
  metadata: PackMetadata;
  items: {
    kind: PackItemKind;
    id: string;
    title: string;
    /** new: no item with this id; duplicate: identical item exists; conflict: same id, other content. */
    state: 'new' | 'duplicate' | 'conflict';
    sameTitle: boolean;
  }[];
  warnings: string[];
};

export type PackImportResult = {
  items: {
    kind: PackItemKind;
    id: string;
    title: string;
    action: 'created' | 'renamed' | 'overwritten' | 'skipped' | 'failed';
    error?: string;
  }[];
};

export { REDACTED } from './secrets.js';

/** Removes credential fields and redacts credential-looking substrings anywhere in a value. */
export function sanitizeSecrets<T>(value: T): { value: T; redactions: number } {
  return sanitizeSecretTree(value, { secretFields: 'remove' });
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(tr('Некорректный пак.'));
  return value as Record<string, unknown>;
}

function str(value: unknown, limit: number, fallback = ''): string {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.length > limit) throw new Error(tr('Некорректные метаданные пака.'));
  return value.trim();
}

function list(value: unknown, limit: number): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > limit) throw new Error(tr('Слишком много элементов в паке.'));
  return value;
}

export function parsePackMetadata(raw: unknown): PackMetadata {
  const meta = record(raw);
  const id = str(meta['id'], 100) || crypto.randomUUID();
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error(tr('Некорректные метаданные пака.'));
  const name = str(meta['name'], 120);
  if (!name) throw new Error(tr('Укажите название пака.'));
  const createdAt = Number(meta['createdAt']);
  return {
    id,
    name,
    description: str(meta['description'], 1000),
    author: str(meta['author'], 120),
    version: str(meta['version'], 40) || '1.0.0',
    tags: [...new Set(list(meta['tags'], 20).map((tag) => str(tag, 40)))].filter(Boolean),
    createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Date.now(),
  };
}

export function parseFragment(raw: unknown): WorkflowFragment {
  const data = record(raw);
  if (data['version'] !== 1) throw new Error(tr('Некорректный приём.'));
  const graph = parseDiagram({
    version: 3,
    id: data['id'],
    title: data['title'],
    nodes: data['nodes'],
    links: data['links'],
  });
  const ports = (value: unknown) =>
    list(value, 2000).map((item) => {
      const port = record(item);
      return {
        nodeId: str(port['nodeId'], 100),
        portId: str(port['portId'], 100),
        name: str(port['name'], 300),
      };
    });
  const createdAt = Number(data['createdAt']);
  return {
    version: 1,
    id: graph.id,
    title: graph.title,
    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
    nodes: graph.nodes,
    links: graph.links,
    inputs: ports(data['inputs']),
    outputs: ports(data['outputs']),
  };
}

function unique<T extends { id: string }>(items: T[]): T[] {
  if (new Set(items.map((item) => item.id)).size !== items.length)
    throw new Error(tr('В паке повторяются идентификаторы.'));
  return items;
}

/** Validates an untrusted pack and returns a normalized copy; throws on any invalid item. */
export function parsePack(raw: unknown): WeltsichtPack {
  const data = record(raw);
  if (data['kind'] !== PACK_KIND) throw new Error(tr('Это не файл пака Weltsicht.'));
  if (data['schemaVersion'] !== PACK_SCHEMA_VERSION)
    throw new Error(tr('Неподдерживаемая версия схемы пака.'));
  const pack: WeltsichtPack = {
    kind: PACK_KIND,
    schemaVersion: PACK_SCHEMA_VERSION,
    metadata: parsePackMetadata(data['metadata']),
    workflows: unique(list(data['workflows'], 50).map((item) => parseDiagram(item))),
    fragments: unique(list(data['fragments'], 200).map(parseFragment)),
    customMemoryTypes: unique(list(data['customMemoryTypes'], 50).map(parseCustomMemoryType)),
    customCompactionTypes: unique(list(data['customCompactionTypes'], 50).map(parseCustomCompactionType)),
  };
  if (JSON.stringify(pack).length > PACK_MAX_BYTES) throw new Error(tr('Пак превышает 2 МБ.'));
  return pack;
}

export function packCounts(pack: WeltsichtPack): Record<PackItemKind, number> {
  return {
    workflow: pack.workflows.length,
    fragment: pack.fragments.length,
    memoryType: pack.customMemoryTypes.length,
    compactionType: pack.customCompactionTypes.length,
  };
}
