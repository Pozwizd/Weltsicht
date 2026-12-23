/** SQLite persistence and API logic for worldviews. */
import { DatabaseSync } from 'node:sqlite';
import {
  compileWorldviewForAgent,
  compileWorldviewForChat,
  createWorldviewMemory,
  isPhaseDue,
} from '../shared/worldview-runtime.js';
import {
  WORLDVIEW_TEMPLATE_IDS,
  worldviewTemplate,
  type WorldviewTemplateId,
} from '../shared/worldview-templates.js';
import {
  countSecrets,
  emptyWorldview,
  parseWorldview,
  resolveCompactionPlan,
  sanitizeWorldviewForExport,
  validateWorldview,
  worldviewFileName,
  worldviewFromDiagram,
  type Worldview,
  type WorldviewMode,
} from '../shared/worldview.js';
import { parseDiagram, type Diagram } from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { currentLocale } from './locale.js';
import { createSqliteMemoryStore } from './worldview-loader.js';

const PREVIEW_WINDOWS = [128_000, 200_000, 1_000_000];
const windowOf = (value: unknown) => (typeof value === 'number' && value >= 1000 ? value : 128_000);

/** Ready-to-copy ways to use the exported file elsewhere. */
export function worldviewSnippets(worldview: Worldview, mode: WorldviewMode) {
  const file = worldviewFileName(worldview);
  const cli = [
    ...(mode === 'chat' ? [`npm run cli -- worldview chat "${file}"`] : []),
    `npm run cli -- worldview ${mode} "${file}" --input "Hello"`,
    `npm run cli -- worldview compile "${file}" --mode ${mode} --json`,
  ].join('\n');
  const use =
    mode === 'chat'
      ? `const chat = bundle.createChatSession(llm);
console.log((await chat.start()).openingMessage);
console.log((await chat.send('Hello')).reply);
await chat.end(); // reflection, consolidation, onCycleComplete`
      : `const result = await bundle.lifecycleRunner.run('Your task', llm);
console.log(result.reply, result.phases, result.diagnostics);
// bundle.tools and bundle.cognitiveGraph are there for your own agent loop`;
  const code = `// app.ts in the Weltsicht folder, run with: npx tsx app.ts
import { createPiCompletion, loadWorldviewFromFile } from './server/worldview-loader.js';

const bundle = await loadWorldviewFromFile('./${file}', {
  mode: '${mode}',
  memoryFile: '.weltsicht/worldview-memory.sqlite',
});
const llm = await createPiCompletion({ model: bundle.modelHint });
${use}
bundle.close();`;
  return { fileName: file, cli, code };
}

export function createWorldviewStore(path: string, options: { fetchImpl?: typeof fetch } = {}) {
  const db = new DatabaseSync(path);
  db.exec(
    'PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000; CREATE TABLE IF NOT EXISTS worldviews (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)',
  );
  const memoryStore = createSqliteMemoryStore(path);

  const parse = (raw: unknown): Worldview => {
    try {
      return parseWorldview(raw, currentLocale());
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный файл.');
    }
  };
  const find = (id: string): Worldview | undefined => {
    const row = db.prepare('SELECT data FROM worldviews WHERE id = ?').get(id) as
      | { data: string }
      | undefined;
    return row ? parseWorldview(row.data) : undefined;
  };
  const get = (id: string): Worldview => {
    const found = find(id);
    if (!found) throw new ApiError(404, 'Взгляд на мир не найден.');
    return found;
  };
  /** Everything that reaches the database is sanitized first. */
  const write = (source: Worldview) => {
    const { worldview, redacted } = sanitizeWorldviewForExport(source);
    db.prepare(
      'INSERT INTO worldviews (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at',
    ).run(worldview.metadata.id, JSON.stringify(worldview), worldview.metadata.updatedAt);
    return { worldview, redacted, issues: validateWorldview(worldview, currentLocale()) };
  };
  const asCopy = (worldview: Worldview): Worldview => {
    const id = crypto.randomUUID();
    // Copies must not share memory with the original.
    return {
      ...worldview,
      metadata: { ...worldview.metadata, id },
      memory: { ...worldview.memory, scopeId: `wv-${id}` },
    };
  };

  return {
    list: () =>
      (db.prepare('SELECT data FROM worldviews ORDER BY updated_at DESC').all() as { data: string }[]).map(
        (row) => {
          const { id, name, description, locale, updatedAt } = parseWorldview(row.data).metadata;
          return { id, name, description, locale, updatedAt };
        },
      ),
    templates: () =>
      WORLDVIEW_TEMPLATE_IDS.map((id) => {
        const { metadata } = worldviewTemplate(id, currentLocale());
        return { id, name: metadata.name, description: metadata.description };
      }),
    get: (id: string) => {
      const worldview = get(id);
      return { worldview, redacted: 0, issues: validateWorldview(worldview, currentLocale()) };
    },
    create: (input: Record<string, unknown>) => {
      const locale = currentLocale();
      if (input['templateId'] !== undefined) {
        const templateId = input['templateId'] as WorldviewTemplateId;
        if (!WORLDVIEW_TEMPLATE_IDS.includes(templateId))
          throw new ApiError(400, 'Неизвестный шаблон взгляда на мир.');
        return write(worldviewTemplate(templateId, locale));
      }
      if (input['graph'] !== undefined) {
        let graph: Diagram;
        try {
          graph = parseDiagram(input['graph']);
        } catch (error) {
          throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный граф.');
        }
        return write(worldviewFromDiagram(graph, locale));
      }
      const worldview = input['worldview'] === undefined ? emptyWorldview(locale) : parse(input['worldview']);
      return write(find(worldview.metadata.id) ? asCopy(worldview) : worldview);
    },
    update: (id: string, raw: unknown) => {
      const previous = get(id);
      const next = parse(raw);
      if (next.metadata.id !== id) throw new ApiError(400, 'ID взгляда на мир не совпадает.');
      return write({
        ...next,
        metadata: {
          ...next.metadata,
          createdAt: previous.metadata.createdAt,
          updatedAt: new Date().toISOString(),
        },
      });
    },
    remove: (id: string) => {
      get(id);
      db.prepare('DELETE FROM worldviews WHERE id = ?').run(id);
      return { ok: true };
    },
    exportFile: (id: string) => {
      const { worldview, redacted } = sanitizeWorldviewForExport(get(id));
      return {
        fileName: worldviewFileName(worldview),
        content: `${JSON.stringify(worldview, null, 2)}\n`,
        redacted,
      };
    },
    preview: (content: unknown) => {
      const { worldview } = sanitizeWorldviewForExport(parse(content));
      return {
        worldview,
        redacted: countSecrets(content),
        issues: validateWorldview(worldview, currentLocale()),
        exists: Boolean(find(worldview.metadata.id)),
      };
    },
    import: (content: unknown, strategy: unknown = 'copy') => {
      const parsed = parse(content);
      const redacted = countSecrets(content);
      const worldview = find(parsed.metadata.id) && strategy !== 'replace' ? asCopy(parsed) : parsed;
      return { ...write(worldview), redacted };
    },
    /** The saved worldview, or an unsaved draft sent by the editor. */
    resolveDraft: (id: string, draft: unknown): Worldview => (draft === undefined ? get(id) : parse(draft)),
    compile: (worldview: Worldview, mode: unknown, contextWindowTokens: unknown) => {
      if (mode !== 'chat' && mode !== 'agent') throw new ApiError(400, 'Режим должен быть chat или agent.');
      const agent = mode === 'agent' ? compileWorldviewForAgent(worldview) : undefined;
      const bundle = agent ?? compileWorldviewForChat(worldview);
      return {
        mode,
        systemPrompt: bundle.systemPrompt,
        openingMessage: bundle.openingMessage,
        compaction: resolveCompactionPlan(worldview.compaction, windowOf(contextWindowTokens)),
        windows: PREVIEW_WINDOWS.map((size) => resolveCompactionPlan(worldview.compaction, size)),
        phases: bundle.phases,
        graph: worldview.cognitiveGraph
          ? { title: worldview.cognitiveGraph.title, nodes: worldview.cognitiveGraph.nodes.length }
          : null,
        ...(agent ? { policy: agent.policy, tools: agent.tools.map((tool) => tool.name) } : {}),
        snippets: worldviewSnippets(worldview, mode),
      };
    },
    checkMemory: async (worldview: Worldview) => {
      const memory = createWorldviewMemory(worldview, {
        env: process.env,
        store: memoryStore,
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
      const modules = await memory.check();
      return { ok: modules.every((item) => item.ok), modules };
    },
    simulate: (worldview: Worldview, input: Record<string, unknown>) => {
      const used =
        typeof input['usedTokens'] === 'number' && input['usedTokens'] >= 0 ? input['usedTokens'] : 0;
      const turns =
        typeof input['turns'] === 'number' ? Math.min(200, Math.max(1, Math.round(input['turns']))) : 12;
      const due = (event: 'turn' | 'session_end', turnCount: number) =>
        worldview.lifecycle.phases
          .filter(
            (phase) =>
              phase.type !== 'dialogue' && isPhaseDue(phase, { event, turnCount, now: 0, lastRunAt: 0 }),
          )
          .map((phase) => phase.type);
      return {
        compaction: resolveCompactionPlan(worldview.compaction, windowOf(input['contextWindowTokens']), used),
        turns: Array.from({ length: turns }, (_, index) => ({
          turn: index + 1,
          phases: due('turn', index + 1),
        })),
        sessionEnd: due('session_end', turns),
      };
    },
    close: () => {
      memoryStore.close();
      db.close();
    },
  };
}
