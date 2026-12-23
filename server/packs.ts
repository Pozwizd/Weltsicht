import type { WorkflowFragment } from '../shared/fragments.js';
import {
  packCounts,
  parsePack,
  parsePackMetadata,
  sanitizeSecrets,
  PACK_KIND,
  PACK_SCHEMA_VERSION,
  type ConflictStrategy,
  type PackImportResult,
  type PackItemKind,
  type PackPreview,
  type PackSummary,
  type WeltsichtPack,
} from '../shared/pack.js';
import {
  isMemoryNode,
  requiresMemoryConnection,
  SUBWORKFLOW_TOOL_PREFIX,
  type CustomCompactionTypeSpec,
  type CustomMemoryTypeSpec,
  type Diagram,
  type CanvasNode,
  type SavedWorkflow,
} from '../shared/workflow.js';
import type { HubStore } from './channels/store.js';
import { ApiError } from './errors.js';
import { currentLocale, tr } from './locale.js';
import { builtinPacks } from './packs-builtin.js';

export type PackWorkspace = {
  listWorkflows: () => Promise<SavedWorkflow[]>;
  saveWorkflow: (workflow: Diagram, expectedRevision: number) => Promise<unknown>;
  fragments: () => Promise<WorkflowFragment[]>;
  importFragment: (fragment: WorkflowFragment) => Promise<unknown>;
  customTypes: () => Promise<{
    memoryTypes: CustomMemoryTypeSpec[];
    compactionTypes: CustomCompactionTypeSpec[];
  }>;
  saveCustomMemoryType: (spec: CustomMemoryTypeSpec) => Promise<unknown>;
  saveCustomCompactionType: (spec: CustomCompactionTypeSpec) => Promise<unknown>;
};

const RISKY_TOOLS = new Set(['bash', 'powershell', 'write', 'edit']);

type Item = { id: string; title: string; value: unknown };

/** Content used to tell an identical item from a conflicting one: ignores timestamps and key order. */
function fingerprint(value: unknown): string {
  return JSON.stringify(value, (key, item: unknown) => {
    if (key === 'createdAt' || key === 'updatedAt') return undefined;
    if (item && typeof item === 'object' && !Array.isArray(item))
      return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
    return item;
  });
}

/** Node ids, labels and texts matter; template node ids are random, so compare them by position. */
function graphFingerprint(graph: { nodes: CanvasNode[]; links: Diagram['links']; title: string }): string {
  const index = new Map(graph.nodes.map((node, i) => [node.id, i]));
  return fingerprint({
    title: graph.title,
    nodes: graph.nodes.map((node) => ({ ...node, id: index.get(node.id) })),
    links: graph.links.map((link) => ({
      ...link,
      id: undefined,
      from: index.get(link.from),
      to: index.get(link.to),
    })),
  });
}

const workflowItem = (graph: Diagram): Item => ({
  id: graph.id,
  title: graph.title,
  value: graphFingerprint(graph),
});
const fragmentItem = (fragment: WorkflowFragment): Item => ({
  id: fragment.id,
  title: fragment.title,
  value: graphFingerprint(fragment),
});
const typeItem = (spec: CustomMemoryTypeSpec | CustomCompactionTypeSpec): Item => ({
  id: spec.id,
  title: spec.name,
  value: fingerprint(spec),
});

export function createPackService(workspace: PackWorkspace, store: HubStore) {
  const existing = async () => {
    const [workflows, fragments, types] = await Promise.all([
      workspace.listWorkflows(),
      workspace.fragments(),
      workspace.customTypes(),
    ]);
    return { workflows, fragments, ...types };
  };

  const validate = (raw: unknown): WeltsichtPack => {
    try {
      return parsePack(raw);
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный пак.');
    }
  };

  const stored = () =>
    store.listPacks().flatMap((row) => {
      try {
        return [{ pack: parsePack(JSON.parse(row.packJson)), source: row.source }];
      } catch {
        return []; // A pack written by an incompatible version is hidden, not fatal.
      }
    });

  const all = () => [
    ...stored(),
    ...builtinPacks(currentLocale()).map((pack) => ({ pack, source: 'builtin' as const })),
  ];

  const save = (raw: unknown, source: 'saved' | 'imported' = 'saved'): PackSummary => {
    const pack = sanitizeSecrets(validate(raw)).value;
    if (pack.metadata.id.startsWith('builtin-')) pack.metadata.id = crypto.randomUUID();
    if (store.listPacks().length >= 100 && !store.listPacks().some((row) => row.id === pack.metadata.id))
      throw new ApiError(422, 'В библиотеке уже 100 паков. Удалите ненужные.');
    store.savePack({ id: pack.metadata.id, packJson: JSON.stringify(pack), source, createdAt: Date.now() });
    return { metadata: pack.metadata, source, counts: packCounts(pack) };
  };

  const preview = async (raw: unknown): Promise<PackPreview> => {
    const pack = validate(raw);
    const current = await existing();
    const items: PackPreview['items'] = [];
    const compare = (kind: PackItemKind, incoming: Item[], present: Item[]) => {
      for (const item of incoming) {
        const match = present.find((other) => other.id === item.id);
        items.push({
          kind,
          id: item.id,
          title: item.title,
          state: !match ? 'new' : match.value === item.value ? 'duplicate' : 'conflict',
          sameTitle: present.some((other) => other.id !== item.id && other.title === item.title),
        });
      }
    };
    compare('memoryType', pack.customMemoryTypes.map(typeItem), current.memoryTypes.map(typeItem));
    compare(
      'compactionType',
      pack.customCompactionTypes.map(typeItem),
      current.compactionTypes.map(typeItem),
    );
    compare(
      'workflow',
      pack.workflows.map(workflowItem),
      current.workflows.map((item) => workflowItem(item.workflow)),
    );
    compare('fragment', pack.fragments.map(fragmentItem), current.fragments.map(fragmentItem));

    const nodes = [...pack.workflows, ...pack.fragments].flatMap((graph) => graph.nodes);
    const warnings: string[] = [];
    const risky = [
      ...new Set(nodes.flatMap((node) => node.config.tools).filter((tool) => RISKY_TOOLS.has(tool))),
    ];
    if (risky.length)
      warnings.push(
        `${tr('Графы пака используют инструменты, изменяющие файлы или запускающие команды')}: ${risky.join(', ')}`,
      );
    if (
      nodes.some((node) => isMemoryNode(node.type) && requiresMemoryConnection(node.config.memoryBackend)) ||
      pack.customMemoryTypes.some((spec) => requiresMemoryConnection(spec.backend))
    )
      warnings.push(tr('Есть внешняя память: настройте свои подключения, секреты в пак не входят.'));
    if (JSON.stringify(pack).includes('[REDACTED]'))
      warnings.push(tr('В паке есть удалённые секреты ([REDACTED]): замените их своими значениями.'));
    return { metadata: pack.metadata, items, warnings };
  };

  const importPack = async (raw: unknown, strategy: ConflictStrategy): Promise<PackImportResult> => {
    if (strategy !== 'skip' && strategy !== 'rename' && strategy !== 'overwrite')
      throw new ApiError(400, 'Стратегия конфликтов: skip, rename или overwrite.');
    const pack = validate(raw);
    const report = await preview(pack);
    const current = await existing();
    const state = new Map(report.items.map((item) => [`${item.kind}:${item.id}`, item.state]));
    const renamed = new Map<string, string>();
    for (const item of report.items) {
      if (strategy === 'rename' && item.state === 'conflict')
        renamed.set(`${item.kind}:${item.id}`, crypto.randomUUID());
    }
    const idOf = (kind: PackItemKind, id: string) => renamed.get(`${kind}:${id}`) ?? id;
    const suffixed = (title: string, limit: number, taken: string[]) => {
      for (let n = 2; ; n++) {
        const suffix = ` (${n})`;
        const candidate = title.slice(0, limit - suffix.length) + suffix;
        if (!taken.includes(candidate)) return candidate;
      }
    };

    /** Points references inside imported graphs at renamed items. */
    const rewire = (node: CanvasNode) => {
      if (node.config.customTypeId) {
        const kind = isMemoryNode(node.type) ? 'memoryType' : 'compactionType';
        node.config.customTypeId = idOf(kind, node.config.customTypeId);
      }
      if (node.config.compactionWorkflowId)
        node.config.compactionWorkflowId = idOf('workflow', node.config.compactionWorkflowId);
      node.config.tools = node.config.tools.map((tool) =>
        tool.startsWith(SUBWORKFLOW_TOOL_PREFIX)
          ? SUBWORKFLOW_TOOL_PREFIX + idOf('workflow', tool.slice(SUBWORKFLOW_TOOL_PREFIX.length))
          : tool,
      );
    };

    const result: PackImportResult = { items: [] };
    const apply = async (
      kind: PackItemKind,
      id: string,
      title: string,
      write: (newId: string, isRename: boolean) => Promise<unknown>,
    ) => {
      const status = state.get(`${kind}:${id}`);
      const newId = idOf(kind, id);
      const isRename = newId !== id;
      // Identical items are never written twice.
      if (status === 'duplicate' || (status === 'conflict' && strategy === 'skip')) {
        result.items.push({ kind, id, title, action: 'skipped' });
        return;
      }
      try {
        await write(newId, isRename);
        result.items.push({
          kind,
          id: newId,
          title,
          action: isRename ? 'renamed' : status === 'conflict' ? 'overwritten' : 'created',
        });
      } catch (error) {
        result.items.push({
          kind,
          id,
          title,
          action: 'failed',
          error: tr(error instanceof Error ? error.message : 'Ошибка сервера исполнения.'),
        });
      }
    };

    for (const spec of pack.customMemoryTypes) {
      await apply('memoryType', spec.id, spec.name, (id, isRename) =>
        workspace.saveCustomMemoryType({
          ...spec,
          id,
          name: isRename
            ? suffixed(
                spec.name,
                80,
                current.memoryTypes.map((item) => item.name),
              )
            : spec.name,
        }),
      );
    }
    for (const spec of pack.customCompactionTypes) {
      await apply('compactionType', spec.id, spec.name, (id, isRename) =>
        workspace.saveCustomCompactionType({
          ...spec,
          id,
          name: isRename
            ? suffixed(
                spec.name,
                80,
                current.compactionTypes.map((item) => item.name),
              )
            : spec.name,
          compactionWorkflowId: spec.compactionWorkflowId ? idOf('workflow', spec.compactionWorkflowId) : '',
        }),
      );
    }
    for (const graph of pack.workflows) {
      await apply('workflow', graph.id, graph.title, (id, isRename) => {
        const copy = structuredClone(graph);
        copy.id = id;
        if (isRename)
          copy.title = suffixed(
            graph.title,
            120,
            current.workflows.map((item) => item.workflow.title),
          );
        copy.nodes.forEach(rewire);
        const revision = current.workflows.find((item) => item.workflow.id === id)?.revision ?? 0;
        return workspace.saveWorkflow(copy, revision);
      });
    }
    for (const fragment of pack.fragments) {
      await apply('fragment', fragment.id, fragment.title, (id, isRename) => {
        const copy = structuredClone(fragment);
        copy.id = id;
        if (isRename)
          copy.title = suffixed(
            fragment.title,
            120,
            current.fragments.map((item) => item.title),
          );
        copy.nodes.forEach(rewire);
        return workspace.importFragment(copy);
      });
    }
    return result;
  };

  /** Builds a pack from the current workspace. Referenced types and graphs are included. */
  const exportPack = async (input: {
    metadata?: unknown;
    graph?: unknown;
    workflowIds?: unknown;
    fragmentIds?: unknown;
    memoryTypeIds?: unknown;
    compactionTypeIds?: unknown;
  }): Promise<{ pack: WeltsichtPack; redactions: number }> => {
    const ids = (value: unknown): Set<string> => {
      if (value === undefined) return new Set();
      if (!Array.isArray(value) || value.length > 200 || value.some((item) => typeof item !== 'string'))
        throw new ApiError(400, 'Некорректный список элементов экспорта.');
      return new Set(value as string[]);
    };
    const current = await existing();
    const workflowIds = ids(input.workflowIds);
    const fragmentIds = ids(input.fragmentIds);
    const memoryIds = ids(input.memoryTypeIds);
    const compactionIds = ids(input.compactionTypeIds);
    let metadata;
    try {
      metadata = parsePackMetadata(input.metadata);
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : 'Некорректные метаданные пака.');
    }

    const workflows = new Map<string, Diagram>();
    if (input.graph !== undefined) {
      const graph = validate({
        kind: PACK_KIND,
        schemaVersion: PACK_SCHEMA_VERSION,
        metadata,
        workflows: [input.graph],
      }).workflows[0];
      workflows.set(graph.id, graph);
    }
    const find = (id: string) => current.workflows.find((item) => item.workflow.id === id)?.workflow;
    for (const id of workflowIds) {
      const graph = workflows.get(id) ?? find(id);
      if (!graph) throw new ApiError(404, 'Граф для экспорта не найден.');
      workflows.set(id, graph);
    }
    const fragments = current.fragments.filter((item) => fragmentIds.has(item.id));
    if (fragments.length !== fragmentIds.size) throw new ApiError(404, 'Приём для экспорта не найден.');

    // Follow references until nothing new appears.
    const include = (id: string | undefined) => {
      const graph = id && !workflows.has(id) ? find(id) : undefined;
      if (graph) workflows.set(graph.id, graph);
    };
    const visit = (node: CanvasNode) => {
      if (node.config.customTypeId)
        (isMemoryNode(node.type) ? memoryIds : compactionIds).add(node.config.customTypeId);
      include(node.config.compactionWorkflowId);
      for (const tool of node.config.tools)
        if (tool.startsWith(SUBWORKFLOW_TOOL_PREFIX)) include(tool.slice(SUBWORKFLOW_TOOL_PREFIX.length));
    };
    fragments.forEach((fragment) => fragment.nodes.forEach(visit));
    for (const graph of workflows.values()) graph.nodes.forEach(visit);
    for (const spec of current.compactionTypes) {
      if (!compactionIds.has(spec.id)) continue;
      include(spec.compactionWorkflowId);
    }
    for (const graph of workflows.values()) graph.nodes.forEach(visit);

    const raw: WeltsichtPack = {
      kind: PACK_KIND,
      schemaVersion: PACK_SCHEMA_VERSION,
      metadata,
      workflows: [...workflows.values()],
      fragments,
      customMemoryTypes: current.memoryTypes.filter((spec) => memoryIds.has(spec.id)),
      customCompactionTypes: current.compactionTypes.filter((spec) => compactionIds.has(spec.id)),
    };
    const clean = sanitizeSecrets(raw);
    return { pack: validate(clean.value), redactions: clean.redactions };
  };

  return {
    list: (): PackSummary[] =>
      all().map(({ pack, source }) => ({ metadata: pack.metadata, source, counts: packCounts(pack) })),
    get: (id: string): WeltsichtPack => {
      const found = all().find(({ pack }) => pack.metadata.id === id);
      if (!found) throw new ApiError(404, 'Пак не найден.');
      return found.pack;
    },
    save,
    remove: (id: string): void => {
      if (!store.deletePack(id)) throw new ApiError(404, 'Пак не найден.');
    },
    preview,
    importPack,
    exportPack,
  };
}
