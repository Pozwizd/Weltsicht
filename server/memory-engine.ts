import { lstat, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { Context } from '@earendil-works/chord/context';
import { BACKGROUND_CONTEXT, withoutAbortSignal } from '@earendil-works/chord/context';
import { defineDoc, defineDocFamily, defineExtension, defineTool } from '@earendil-works/pi-durable';
import type { Harness, ToolRegistration } from '@earendil-works/pi-durable';
import { num, obj, opt, str } from '@earendil-works/pi-schema';
import {
  isMemoryNode,
  MAX_MEMORY_PUSH_TOKENS,
  requiresMemoryConnection,
  resolveMemoryConnectionId,
  type CanvasNode,
  type Diagram,
  type MemorySlot,
  type RunState,
} from '../shared/workflow.js';
import type { StoredMemoryConnection } from './memory-connections.js';
import { tr } from './locale.js';
import type { KnowledgeStore } from './tools.js';
import { MEMORY_QUERY_CHARS, MEMORY_TIMEOUT_MS } from '../shared/limits.js';

export type MemoryBinding = {
  node: CanvasNode;
  slots: MemorySlot[];
};

export type MemoryRawEvent = {
  at: number;
  workflowId: string;
  runId: string;
  nodeId: string;
  nodeLabel: string;
  summary: string;
};

export type MemoryStateLedgerState = {
  vars: Record<string, string>;
  rawEvents: MemoryRawEvent[];
};

export type ExperientialBankState = {
  world: string[];
  experiences: { at: number; summary: string }[];
  mentalModels: Record<string, string>;
};

export type MemoryBindingsDocState = {
  bindings: MemoryBinding[];
  scopeFallback: string;
};

export const MEMORY_TOOLS_EXTENSION = 'weltsicht-memory';

export const MemoryBindingsDoc = defineDoc<MemoryBindingsDocState>({
  kind: 'weltsicht.memory-bindings',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ bindings: [], scopeFallback: '' }),
  checkpointWhen: (_v, _ops, info) => info.deltasSinceBase >= 16,
});

export const MemoryStateLedgerDoc = defineDocFamily<MemoryStateLedgerState, string>({
  kind: 'weltsicht.memory-state',
  version: 1,
  scope: 'session',
  family: true,
  initial: () => ({ vars: {}, rawEvents: [] }),
  checkpointWhen: (_v, _ops, info) => info.deltasSinceBase >= 20,
});

export const ExperientialBankDoc = defineDocFamily<ExperientialBankState, string>({
  kind: 'weltsicht.memory-experiential',
  version: 1,
  scope: 'session',
  family: true,
  initial: () => ({ world: [], experiences: [], mentalModels: {} }),
  checkpointWhen: (_v, _ops, info) => info.deltasSinceBase >= 16,
});

const CHARS_PER_TOKEN = 4;
const SAFE_SEGMENT = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_WIKI_FILE = /^[a-zA-Z0-9а-яА-ЯёЁ_.-]{1,100}\.md$/;

function safeNamespace(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 80);
  return cleaned && SAFE_SEGMENT.test(cleaned) ? cleaned : fallback;
}

function truncateTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return '';
  const limit = maxTokens * CHARS_PER_TOKEN;
  return text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 20))}\n...[truncated]`;
}

async function resolveSafeSubpath(baseDir: string, relFile: string): Promise<string | null> {
  const name = relFile.trim().replace(/\\/g, '/');
  if (!name || name.startsWith('/') || name.includes('..') || !SAFE_WIKI_FILE.test(name)) return null;
  const root = resolve(baseDir);
  await mkdir(root, { recursive: true });
  const realRoot = await realpath(root).catch(() => root);
  const candidate = resolve(realRoot, name);
  if (!candidate.startsWith(`${realRoot}${sep}`)) return null;
  const info = await lstat(candidate).catch(() => null);
  if (info && (info.isSymbolicLink() || !info.isFile())) return null;
  return candidate;
}

function scoreBm25Chunk(queryTerms: string[], text: string): number {
  if (!queryTerms.length || !text.trim()) return 0;
  const lower = text.toLowerCase();
  let score = 0;
  for (const term of queryTerms) {
    if (!term) continue;
    let idx = 0;
    let tf = 0;
    while ((idx = lower.indexOf(term, idx)) !== -1) {
      tf += 1;
      idx += term.length;
    }
    if (tf > 0) score += (tf * 2.2) / (tf + 1.2);
  }
  return score;
}

export type HttpMemoryResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

export type MemoryRetainResult = { ok: boolean; message: string };

export function createMemoryEngine(deps: {
  wikiRoot: string;
  harnessRef: { current?: Harness };
  knowledge: KnowledgeStore;
  getConnection: (id: string) => StoredMemoryConnection | undefined;
  fetchImpl?: typeof fetch;
}) {
  const fetchImpl = deps.fetchImpl ?? fetch;

  const ensureWikiDefaults = async (wikiNode: CanvasNode): Promise<string> => {
    const ns = safeNamespace(wikiNode.config.memorySourcePath || 'default-wiki', 'default-wiki');
    const dir = join(deps.wikiRoot, ns);
    await mkdir(dir, { recursive: true });
    const indexTarget = join(dir, 'index.md');
    const existingIndex = await lstat(indexTarget).catch(() => null);
    if (!existingIndex) {
      const seed =
        wikiNode.config.text.trim() ||
        tr(`# Living Wiki (${wikiNode.label})\n- [hot](hot.md) — актуальная сводка проекта`);
      await writeFile(indexTarget, seed, 'utf8');
    }
    return dir;
  };

  const readWikiFile = async (wikiNode: CanvasNode, fileName: string): Promise<string | null> => {
    const dir = await ensureWikiDefaults(wikiNode);
    const target = await resolveSafeSubpath(dir, fileName);
    if (!target) return null;
    return readFile(target, 'utf8').catch(() => null);
  };

  const writeWikiFile = async (wikiNode: CanvasNode, fileName: string, content: string): Promise<string> => {
    const dir = await ensureWikiDefaults(wikiNode);
    const target = await resolveSafeSubpath(dir, fileName);
    if (!target) throw new Error(tr('Допустимы только безопасные имена .md файлов без подкаталогов.'));
    if (Buffer.byteLength(content, 'utf8') > 500_000) {
      throw new Error(tr('Файл Living Wiki не должен превышать 500 КБ.'));
    }
    await writeFile(target, content, 'utf8');
    return tr(`Файл ${fileName} обновлён (${content.length} символов).`);
  };

  const httpMemoryCall = async (
    conn: StoredMemoryConnection,
    pathSuffix: string,
    payload: Record<string, unknown>,
  ): Promise<HttpMemoryResult> => {
    if (!conn.url.startsWith('http://') && !conn.url.startsWith('https://')) {
      return { ok: false, error: tr('Адрес подключения памяти не является HTTP(S)-шлюзом.') };
    }
    const targetUrl = `${conn.url}${pathSuffix}`;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (conn.secret) headers['authorization'] = `Bearer ${conn.secret}`;
    try {
      const res = await fetchImpl(targetUrl, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(MEMORY_TIMEOUT_MS),
        headers,
        body: JSON.stringify(payload),
      });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const json: unknown = await res.json().catch(() => null);
      return json && typeof json === 'object' && !Array.isArray(json)
        ? { ok: true, data: json as Record<string, unknown> }
        : { ok: false, error: tr('Ответ внешней памяти не является JSON-объектом.') };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };

  const stateScopeId = (node: CanvasNode, fallbackScope: string): string =>
    safeNamespace(node.config.memorySourcePath || fallbackScope || node.id, node.id);

  const bankScopeId = (node: CanvasNode, fallbackScope: string): string =>
    safeNamespace(node.config.memorySourcePath || fallbackScope || 'default-bank', 'default-bank');

  const resolveEffectiveMemoryKind = (
    node: CanvasNode,
  ): 'canon' | 'state' | 'wiki' | 'rag' | 'experiential' | 'webhook' => {
    if (node.type === 'memory_canon') return 'canon';
    if (node.type === 'memory_state') return 'state';
    if (node.type === 'memory_wiki') return 'wiki';
    if (node.type === 'memory_rag') return 'rag';
    if (node.type === 'memory_experiential') return 'experiential';
    const backend = node.config.memoryBackend;
    if (backend === 'markdown_inline' || backend === 'markdown_file') return 'canon';
    if (backend === 'sqlite_local' || backend === 'postgres') return 'state';
    if (backend === 'markdown_wiki') return 'wiki';
    if (backend === 'local_bm25' || backend === 'qdrant' || backend === 'pgvector') return 'rag';
    if (backend === 'http_webhook') return 'webhook';
    return 'experiential';
  };

  const recallWebhook = async (node: CanvasNode, scopeFallback: string, query: string): Promise<string> => {
    const conn = deps.getConnection(resolveMemoryConnectionId(node));
    if (!conn) return '';
    const remote = await httpMemoryCall(conn, '/recall', {
      namespace: node.config.memorySourcePath || conn.namespace || scopeFallback,
      query: query.slice(0, MEMORY_QUERY_CHARS),
      customTypeId: node.config.customTypeId || '',
      streamScope: node.config.memoryStreamScope,
    });
    if (!remote.ok) return '';
    const data = remote.data;
    if (typeof data['summary'] === 'string' && data['summary'].trim()) return data['summary'].trim();
    if (Array.isArray(data['memories'])) {
      return (data['memories'] as unknown[])
        .map((m) => (typeof m === 'string' ? `- ${m}` : `- ${JSON.stringify(m)}`))
        .join('\n');
    }
    if (Array.isArray(data['results'])) {
      return (data['results'] as unknown[])
        .map((m) => (typeof m === 'string' ? `- ${m}` : `- ${JSON.stringify(m)}`))
        .join('\n');
    }
    return JSON.stringify(data).slice(0, 4000);
  };

  const retainWebhook = async (
    node: CanvasNode,
    scopeFallback: string,
    fact: string,
    category = 'experience',
  ): Promise<MemoryRetainResult> => {
    const conn = deps.getConnection(resolveMemoryConnectionId(node));
    if (!conn) {
      return { ok: false, message: tr(`Подключение «${resolveMemoryConnectionId(node)}» не настроено.`) };
    }
    const remote = await httpMemoryCall(conn, '/retain', {
      namespace: node.config.memorySourcePath || conn.namespace || scopeFallback,
      fact: fact.slice(0, 8000),
      category,
      customTypeId: node.config.customTypeId || '',
      streamScope: node.config.memoryStreamScope,
    });
    return remote.ok
      ? { ok: true, message: tr(`Сохранено в Webhook (${conn.id}).`) }
      : {
          ok: false,
          message: `${tr(`Не удалось отправить запись в Webhook (${conn.id}).`)} ${remote.error}`.trim(),
        };
  };

  const buildBootHeader = async (
    bindings: readonly MemoryBinding[],
    sessionCwd?: string,
  ): Promise<string> => {
    const sections: string[] = [];
    for (const { node, slots } of bindings) {
      if (!slots.includes('onCycleBoot')) continue;
      const kind = resolveEffectiveMemoryKind(node);
      if (kind === 'canon') {
        let body = '';
        if (node.config.memoryBackend === 'markdown_file') {
          const src = node.config.memorySourcePath.trim();
          if (src && !src.includes('..') && !src.includes('\0')) {
            if (sessionCwd) {
              const realCwd = await realpath(resolve(sessionCwd)).catch(() => null);
              if (realCwd) {
                const candidate = resolve(realCwd, src);
                if (candidate.startsWith(`${realCwd}${sep}`)) {
                  body = await readFile(candidate, 'utf8').catch(() => '');
                }
              }
            }
            if (!body) {
              body = await deps.knowledge.read(src).catch(() => '');
            }
          }
          if (!body) body = node.config.text.trim();
        } else {
          body = node.config.text.trim();
        }
        if (body) {
          sections.push(
            `## [Canon / Rules: ${node.config.memorySourcePath || node.label}]\n${body.slice(0, 12000)}`,
          );
        }
      } else if (kind === 'wiki') {
        const indexMd = await readWikiFile(node, 'index.md');
        if (indexMd?.trim()) {
          sections.push(`## [Living Wiki Index: ${node.label}]\n${indexMd.trim().slice(0, 6000)}`);
        }
      } else if (kind === 'webhook' && node.config.text.trim()) {
        sections.push(`## [Custom Memory: ${node.label}]\n${node.config.text.trim().slice(0, 4000)}`);
      }
    }
    return sections.length ? `${tr('# Инициализация памяти (onCycleBoot)')}\n\n${sections.join('\n\n')}` : '';
  };

  const buildBeforeStepPush = async (
    bindings: readonly MemoryBinding[],
    scopeFallback: string,
    queryText: string,
    ctx: Context = BACKGROUND_CONTEXT,
  ): Promise<string> => {
    const harness = deps.harnessRef.current;
    const chunks: string[] = [];
    let usedTokens = 0;

    for (const { node, slots } of bindings) {
      if (!slots.includes('onBeforeStep')) continue;
      const remaining = MAX_MEMORY_PUSH_TOKENS - usedTokens;
      if (remaining <= 0) break;
      const allowance = Math.min(Math.max(0, node.config.memoryPushTokens || 0), remaining);
      if (allowance <= 0) continue;

      let rawSection = '';
      const kind = resolveEffectiveMemoryKind(node);
      if (kind === 'canon') {
        rawSection = node.config.text.trim();
      } else if (kind === 'state' && harness) {
        const scope = stateScopeId(node, scopeFallback);
        const doc = await harness.snapshot(MemoryStateLedgerDoc, scope, withoutAbortSignal(ctx));
        const vars = doc?.vars ?? {};
        const events = doc?.rawEvents ?? [];
        const parts: string[] = [];
        const entries = Object.entries(vars);
        if (entries.length) {
          parts.push(`${tr('Переменные')}: ${entries.map(([k, v]) => `${k}=${v}`).join('; ')}`);
        }
        if (events.length) {
          const recent = events
            .slice(-3)
            .map((e) => `- ${e.nodeLabel}: ${e.summary}`)
            .join('\n');
          parts.push(`${tr('Последние события')} (${events.length}):\n${recent}`);
        }
        rawSection = parts.join('\n');
      } else if (kind === 'wiki') {
        const hot = await readWikiFile(node, 'hot.md');
        if (hot?.trim()) rawSection = hot.trim();
      } else if (kind === 'rag') {
        const hits = await runRagSearch(node, queryText, 3);
        rawSection = hits;
      } else if (kind === 'webhook') {
        rawSection = await recallWebhook(node, scopeFallback, queryText);
      } else if (kind === 'experiential') {
        rawSection = await recallExperiential(node, scopeFallback, queryText, ctx);
      }

      const clipped = truncateTokens(rawSection.trim(), allowance);
      if (clipped) {
        usedTokens += Math.ceil(clipped.length / CHARS_PER_TOKEN);
        chunks.push(`### ${node.label}\n${clipped}`);
      }
    }

    return chunks.length ? `${tr('## Память шага (onBeforeStep · Push)')}\n${chunks.join('\n\n')}` : '';
  };

  const runRagSearch = async (node: CanvasNode, query: string, limit = 5): Promise<string> => {
    const cleanQuery = query.trim();
    if (!cleanQuery) return tr('Укажите непустой поисковый запрос.');
    if (requiresMemoryConnection(node.config.memoryBackend)) {
      const conn = deps.getConnection(resolveMemoryConnectionId(node));
      if (!conn) return tr(`Подключение RAG «${resolveMemoryConnectionId(node)}» не настроено.`);
      const remote = await httpMemoryCall(conn, '/search', {
        query: cleanQuery,
        collection: node.config.memorySourcePath || conn.namespace || 'default',
        limit,
      });
      if (remote.ok && Array.isArray(remote.data['results'])) {
        return (remote.data['results'] as unknown[])
          .slice(0, limit)
          .map((item, idx) =>
            typeof item === 'string' ? `[${idx + 1}] ${item}` : `[${idx + 1}] ${JSON.stringify(item)}`,
          )
          .join('\n');
      }
      return tr(`RAG-сервер ${conn.id} не вернул результатов или недоступен.`);
    }

    // Local BM25 over knowledge docs + local wiki
    const terms = cleanQuery
      .toLowerCase()
      .split(/[\s,.;:!?/\\()[\]{}"']+/)
      .filter((t) => t.length >= 2);
    const docs = await deps.knowledge.list();
    const candidates: { title: string; text: string; score: number }[] = [];
    for (const doc of docs) {
      const body = await deps.knowledge.read(doc.name).catch(() => '');
      const score = scoreBm25Chunk(terms, body);
      if (score > 0) candidates.push({ title: `knowledge/${doc.name}`, text: body, score });
    }
    const wikiNs = node.config.memorySourcePath?.trim();
    const wikiDir = wikiNs ? join(deps.wikiRoot, safeNamespace(wikiNs, 'default-wiki')) : deps.wikiRoot;
    const wikiFiles = await readdir(wikiDir, { withFileTypes: true }).catch(() => []);
    for (const entry of wikiFiles) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const body = await readFile(join(wikiDir, entry.name), 'utf8').catch(() => '');
      const score = scoreBm25Chunk(terms, body);
      if (score > 0) candidates.push({ title: `wiki/${entry.name}`, text: body, score });
    }
    candidates.sort((a, b) => b.score - a.score);
    if (!candidates.length) return 'Совпадений в локальной базе и Wiki не найдено.';
    return candidates
      .slice(0, limit)
      .map((c, idx) => `[${idx + 1}] ${c.title} (score ${c.score.toFixed(2)}):\n${c.text.slice(0, 1200)}`)
      .join('\n\n');
  };

  const recallExperiential = async (
    node: CanvasNode,
    scopeFallback: string,
    query: string,
    ctx: Context = BACKGROUND_CONTEXT,
  ): Promise<string> => {
    const bankId = bankScopeId(node, scopeFallback);
    if (requiresMemoryConnection(node.config.memoryBackend)) {
      const conn = deps.getConnection(resolveMemoryConnectionId(node));
      if (!conn) return '';
      const remote = await httpMemoryCall(conn, '/recall', {
        bankId: node.config.memorySourcePath || conn.namespace || bankId,
        query: query.slice(0, MEMORY_QUERY_CHARS),
      });
      if (!remote.ok) return '';
      const data = remote.data;
      if (typeof data['summary'] === 'string' && data['summary'].trim()) return data['summary'].trim();
      if (Array.isArray(data['memories'])) {
        return (data['memories'] as unknown[])
          .map((m) => (typeof m === 'string' ? `- ${m}` : `- ${JSON.stringify(m)}`))
          .join('\n');
      }
      return JSON.stringify(data).slice(0, 4000);
    }
    const harness = deps.harnessRef.current;
    if (!harness) return '';
    const bank = await harness.snapshot(ExperientialBankDoc, bankId, withoutAbortSignal(ctx));
    if (!bank) return '';
    const parts: string[] = [];
    for (const [k, v] of Object.entries(bank.mentalModels ?? {})) {
      parts.push(`${tr('Модель')}(${k}): ${v}`);
    }
    if (bank.experiences?.length) {
      parts.push(...bank.experiences.slice(-5).map((e) => `- ${e.summary}`));
    }
    return parts.join('\n');
  };

  const retainExperiential = async (
    node: CanvasNode,
    scopeFallback: string,
    fact: string,
    category = 'experience',
    ctx: Context = BACKGROUND_CONTEXT,
  ): Promise<MemoryRetainResult> => {
    const bankId = bankScopeId(node, scopeFallback);
    if (requiresMemoryConnection(node.config.memoryBackend)) {
      const conn = deps.getConnection(resolveMemoryConnectionId(node));
      if (!conn) {
        return { ok: false, message: tr(`Подключение «${resolveMemoryConnectionId(node)}» не настроено.`) };
      }
      const remote = await httpMemoryCall(conn, '/retain', {
        bankId: node.config.memorySourcePath || conn.namespace || bankId,
        scope: node.config.memoryStreamScope,
        category,
        content: fact.slice(0, 8000),
      });
      if (!remote.ok) {
        return {
          ok: false,
          message: `${tr(`Не удалось записать факт в ${conn.backend} (${conn.id}).`)} ${remote.error}`.trim(),
        };
      }
      return { ok: true, message: tr(`Факт сохранён в ${conn.backend} (${conn.id}).`) };
    }
    const harness = deps.harnessRef.current;
    if (!harness) return { ok: false, message: tr('Хранилище опыта недоступно.') };
    await harness.commit(async (tx) => {
      const doc = await tx.doc(ExperientialBankDoc, bankId, bankId);
      doc.experiences ??= [];
      doc.experiences.push({ at: Date.now(), summary: fact.slice(0, 2000) });
      if (doc.experiences.length > 200) doc.experiences = doc.experiences.slice(-200);
      doc.mentalModels ??= {};
      doc.mentalModels[category] = fact.slice(0, 1000);
    }, withoutAbortSignal(ctx));
    return { ok: true, message: tr(`Факт сохранён в локальный банк опыта «${bankId}».`) };
  };

  const loadPullBindings = async (
    api: Pick<import('@earendil-works/pi-durable').ToolExecutionApi, 'conversationId' | 'snapshot'>,
    toolCtx: Context,
  ): Promise<{ pullBindings: MemoryBinding[]; scopeFallback: string }> => {
    const doc = await api.snapshot(MemoryBindingsDoc, api.conversationId, toolCtx);
    const bindings = doc?.bindings ?? [];
    return {
      pullBindings: bindings.filter(({ slots }) => slots.includes('stepTools')),
      scopeFallback: doc?.scopeFallback || '',
    };
  };

  const memoryExtensionTools: ToolRegistration[] = [
    defineTool({
      name: 'state_get',
      description: 'Читает значение переменной из State & Ledger текущего графа/цикла.',
      parameters: obj({ key: str({ description: 'Имя переменной стейта.' }) }),
      replay: 'safe',
      execute: async (args, api, toolCtx) => {
        const { pullBindings, scopeFallback } = await loadPullBindings(api, toolCtx);
        const stateNode = pullBindings.find((b) => resolveEffectiveMemoryKind(b.node) === 'state')?.node;
        if (!stateNode)
          return { isError: true, output: [{ type: 'text', text: tr('State & Ledger не подключён.') }] };
        const doc = await api.snapshot(MemoryStateLedgerDoc, stateScopeId(stateNode, scopeFallback), toolCtx);
        const val = doc?.vars?.[args.key];
        return {
          output: [
            {
              type: 'text',
              text: val !== undefined ? val : tr(`(переменная «${args.key}» не задана)`),
            },
          ],
        };
      },
    }),
    defineTool({
      name: 'state_set',
      description: 'Сохраняет точную переменную в State & Ledger.',
      parameters: obj({
        key: str({ description: 'Ключ переменной.' }),
        value: str({ description: 'Строковое значение.' }),
      }),
      replay: 'unsafe',
      execute: async (args, api, toolCtx) => {
        const { pullBindings, scopeFallback } = await loadPullBindings(api, toolCtx);
        const stateNode = pullBindings.find((b) => resolveEffectiveMemoryKind(b.node) === 'state')?.node;
        const harness = deps.harnessRef.current;
        if (!stateNode || !harness)
          return { isError: true, output: [{ type: 'text', text: tr('State & Ledger недоступен.') }] };
        const scope = stateScopeId(stateNode, scopeFallback);
        await harness.commit(async (tx) => {
          const doc = await tx.doc(MemoryStateLedgerDoc, scope, scope);
          doc.vars ??= {};
          doc.vars[args.key.slice(0, 120)] = args.value.slice(0, 4000);
        }, withoutAbortSignal(toolCtx));
        return { output: [{ type: 'text', text: `${tr('Сохранено')}: ${args.key}=${args.value}` }] };
      },
    }),
    defineTool({
      name: 'ledger_query',
      description: 'Возвращает последние записи сырого журнала ходов (raw_events) из State & Ledger.',
      parameters: obj({ limit: opt(num({ description: 'Сколько последних событий вернуть (1..30).' })) }),
      replay: 'safe',
      execute: async (args, api, toolCtx) => {
        const { pullBindings, scopeFallback } = await loadPullBindings(api, toolCtx);
        const stateNode = pullBindings.find((b) => resolveEffectiveMemoryKind(b.node) === 'state')?.node;
        if (!stateNode)
          return { isError: true, output: [{ type: 'text', text: tr('State & Ledger не подключён.') }] };
        const doc = await api.snapshot(MemoryStateLedgerDoc, stateScopeId(stateNode, scopeFallback), toolCtx);
        const count = Math.max(1, Math.min(30, Math.round(args.limit ?? 10)));
        const events = (doc?.rawEvents ?? []).slice(-count);
        if (!events.length) return { output: [{ type: 'text', text: tr('Журнал raw_events пока пуст.') }] };
        return {
          output: [{ type: 'text', text: events.map((e) => `- [${e.nodeLabel}] ${e.summary}`).join('\n') }],
        };
      },
    }),
    defineTool({
      name: 'wiki_list',
      description: 'Список Markdown-страниц подключённой Living Wiki проекта.',
      parameters: obj({}),
      replay: 'safe',
      execute: async (_args, api, toolCtx) => {
        const { pullBindings } = await loadPullBindings(api, toolCtx);
        const wikiNode = pullBindings.find((b) => resolveEffectiveMemoryKind(b.node) === 'wiki')?.node;
        if (!wikiNode)
          return { isError: true, output: [{ type: 'text', text: tr('Living Wiki не подключена.') }] };
        const dir = await ensureWikiDefaults(wikiNode);
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
        const files = entries.filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => e.name);
        return { output: [{ type: 'text', text: files.length ? files.join('\n') : tr('(Wiki пуста)') }] };
      },
    }),
    defineTool({
      name: 'wiki_read',
      description: 'Читает Markdown-страницу Living Wiki (например, index.md, hot.md, architecture.md).',
      parameters: obj({ path: str({ description: 'Имя .md файла внутри каталога Wiki.' }) }),
      replay: 'safe',
      execute: async (args, api, toolCtx) => {
        const { pullBindings } = await loadPullBindings(api, toolCtx);
        const wikiNode = pullBindings.find((b) => resolveEffectiveMemoryKind(b.node) === 'wiki')?.node;
        if (!wikiNode)
          return { isError: true, output: [{ type: 'text', text: tr('Living Wiki не подключена.') }] };
        const text = await readWikiFile(wikiNode, args.path);
        if (text === null) {
          return {
            isError: true,
            output: [{ type: 'text', text: tr(`Страница Wiki «${args.path}» не найдена.`) }],
          };
        }
        return { output: [{ type: 'text', text }] };
      },
    }),
    defineTool({
      name: 'wiki_write',
      description: 'Создаёт или обновляет Markdown-страницу Living Wiki.',
      parameters: obj({
        path: str({ description: 'Имя .md файла внутри Wiki.' }),
        content: str({ description: 'Новое содержимое Markdown.' }),
      }),
      replay: 'unsafe',
      execute: async (args, api, toolCtx) => {
        const { pullBindings } = await loadPullBindings(api, toolCtx);
        const wikiNode = pullBindings.find((b) => resolveEffectiveMemoryKind(b.node) === 'wiki')?.node;
        if (!wikiNode)
          return { isError: true, output: [{ type: 'text', text: tr('Living Wiki не подключена.') }] };
        try {
          const msg = await writeWikiFile(wikiNode, args.path, args.content);
          return { output: [{ type: 'text', text: msg }] };
        } catch (error) {
          return {
            isError: true,
            output: [
              { type: 'text', text: tr(error instanceof Error ? error.message : 'Ошибка записи Wiki.') },
            ],
          };
        }
      },
    }),
    defineTool({
      name: 'rag_search',
      description: 'Поиск по справочным документам и базе знаний через подключённый Reference RAG.',
      parameters: obj({
        query: str({ description: 'Поисковый запрос.' }),
        limit: opt(num({ description: 'Максимум фрагментов (1..10).' })),
      }),
      replay: 'safe',
      execute: async (args, api, toolCtx) => {
        const { pullBindings } = await loadPullBindings(api, toolCtx);
        const ragNodes = pullBindings
          .filter((b) => resolveEffectiveMemoryKind(b.node) === 'rag')
          .map((b) => b.node);
        if (!ragNodes.length) {
          return { isError: true, output: [{ type: 'text', text: tr('Reference RAG не подключён.') }] };
        }
        const limit = Math.max(1, Math.min(10, Math.round(args.limit ?? 5)));
        const chunks = await Promise.all(ragNodes.map((n) => runRagSearch(n, args.query, limit)));
        return { output: [{ type: 'text', text: chunks.filter(Boolean).join('\n\n') }] };
      },
    }),
    defineTool({
      name: 'hindsight_recall',
      description: 'Запрашивает ментальные модели и факты опыта из Experiential Memory.',
      parameters: obj({ query: str({ description: 'Запрос по прошлому опыту или предпочтениям.' }) }),
      replay: 'safe',
      execute: async (args, api, toolCtx) => {
        const { pullBindings, scopeFallback } = await loadPullBindings(api, toolCtx);
        const expNode = pullBindings.find((b) => resolveEffectiveMemoryKind(b.node) === 'experiential')?.node;
        if (!expNode) {
          return {
            isError: true,
            output: [{ type: 'text', text: tr('Experiential Memory не подключена.') }],
          };
        }
        const out = await recallExperiential(expNode, scopeFallback, args.query, toolCtx);
        return { output: [{ type: 'text', text: out || tr('Релевантного опыта пока не найдено.') }] };
      },
    }),
    defineTool({
      name: 'hindsight_retain',
      description: 'Фиксирует важный факт опыта или предпочтение в Experiential Memory.',
      parameters: obj({
        fact: str({ description: 'Факт или наблюдение для долгой памяти.' }),
        category: opt(str({ description: 'Категория (experience, world, mental_model).' })),
      }),
      replay: 'unsafe',
      execute: async (args, api, toolCtx) => {
        const { pullBindings, scopeFallback } = await loadPullBindings(api, toolCtx);
        const expNode = pullBindings.find((b) => resolveEffectiveMemoryKind(b.node) === 'experiential')?.node;
        if (!expNode) {
          return {
            isError: true,
            output: [{ type: 'text', text: tr('Experiential Memory не подключена.') }],
          };
        }
        const result = await retainExperiential(
          expNode,
          scopeFallback,
          args.fact,
          args.category || 'experience',
          toolCtx,
        );
        return {
          ...(result.ok ? {} : { isError: true }),
          output: [{ type: 'text', text: result.message }],
        };
      },
    }),
    defineTool({
      name: 'custom_memory_query',
      description:
        'Запрашивает данные из подключённого пользовательского модуля памяти (HTTP Webhook / API).',
      parameters: obj({ query: str({ description: 'Поисковый запрос или ключ для внешней памяти.' }) }),
      replay: 'safe',
      execute: async (args, api, toolCtx) => {
        const { pullBindings, scopeFallback } = await loadPullBindings(api, toolCtx);
        const nodes = pullBindings
          .filter((b) => resolveEffectiveMemoryKind(b.node) === 'webhook')
          .map((b) => b.node);
        if (!nodes.length) {
          return {
            isError: true,
            output: [{ type: 'text', text: tr('Пользовательский Webhook памяти не подключён.') }],
          };
        }
        const results = await Promise.all(nodes.map((n) => recallWebhook(n, scopeFallback, args.query)));
        return {
          output: [{ type: 'text', text: results.filter(Boolean).join('\n\n') || tr('Данных не найдено.') }],
        };
      },
    }),
    defineTool({
      name: 'custom_memory_store',
      description:
        'Сохраняет факт или запись в подключённый пользовательский модуль памяти (HTTP Webhook / API).',
      parameters: obj({
        fact: str({ description: 'Текст факта или записи для сохранения.' }),
        category: opt(str({ description: 'Категория или тег записи.' })),
      }),
      replay: 'unsafe',
      execute: async (args, api, toolCtx) => {
        const { pullBindings, scopeFallback } = await loadPullBindings(api, toolCtx);
        const hookNode = pullBindings.find((b) => resolveEffectiveMemoryKind(b.node) === 'webhook')?.node;
        if (!hookNode) {
          return {
            isError: true,
            output: [{ type: 'text', text: tr('Пользовательский Webhook памяти не подключён.') }],
          };
        }
        const result = await retainWebhook(hookNode, scopeFallback, args.fact, args.category || 'custom');
        return {
          ...(result.ok ? {} : { isError: true }),
          output: [{ type: 'text', text: result.message }],
        };
      },
    }),
  ];

  const extension = defineExtension({
    name: MEMORY_TOOLS_EXTENSION,
    tools: memoryExtensionTools,
  });

  const selectStepTools = (bindings: readonly MemoryBinding[]): ToolRegistration[] => {
    const pullBindings = bindings.filter(({ slots }) => slots.includes('stepTools'));
    if (!pullBindings.length) return [];
    const allowed = new Set<string>();
    for (const b of pullBindings) {
      const kind = resolveEffectiveMemoryKind(b.node);
      if (kind === 'state') {
        allowed.add('state_get');
        allowed.add('state_set');
        allowed.add('ledger_query');
      } else if (kind === 'wiki') {
        allowed.add('wiki_list');
        allowed.add('wiki_read');
        allowed.add('wiki_write');
      } else if (kind === 'rag') {
        allowed.add('rag_search');
      } else if (kind === 'experiential') {
        allowed.add('hindsight_recall');
        allowed.add('hindsight_retain');
      } else if (kind === 'webhook') {
        allowed.add('custom_memory_query');
        allowed.add('custom_memory_store');
      }
    }
    return memoryExtensionTools.filter((tool) => allowed.has(tool.name));
  };

  const runAfterStep = async (
    bindings: readonly MemoryBinding[],
    event: MemoryRawEvent,
    ctx: Context = BACKGROUND_CONTEXT,
  ): Promise<void> => {
    const harness = deps.harnessRef.current;
    if (!harness) return;
    for (const { node, slots } of bindings) {
      if (!slots.includes('onAfterStep')) continue;
      const kind = resolveEffectiveMemoryKind(node);
      if (kind === 'state') {
        const scope = stateScopeId(node, event.workflowId);
        await harness.commit(async (tx) => {
          const doc = await tx.doc(MemoryStateLedgerDoc, scope, scope);
          doc.vars ??= {};
          doc.vars['last_step'] = event.nodeLabel;
          doc.vars['last_run_id'] = event.runId;
          if (node.config.memoryRawLedger !== 'off') {
            doc.rawEvents ??= [];
            doc.rawEvents.push({
              at: event.at,
              workflowId: event.workflowId,
              runId: event.runId,
              nodeId: event.nodeId,
              nodeLabel: event.nodeLabel,
              summary: event.summary.slice(0, 1500),
            });
            if (doc.rawEvents.length > 200) doc.rawEvents = doc.rawEvents.slice(-200);
          }
        }, withoutAbortSignal(ctx));
        if (requiresMemoryConnection(node.config.memoryBackend)) {
          const conn = deps.getConnection(resolveMemoryConnectionId(node));
          if (conn) {
            const remote = await httpMemoryCall(conn, '/events', {
              namespace: scope,
              ...event,
            });
            if (!remote.ok) {
              console.error(
                `[weltsicht] memory onAfterStep: не удалось отправить событие в ${conn.backend} (${conn.id}): ${remote.error}`,
              );
            }
          }
        }
      } else if (kind === 'experiential') {
        const result = await retainExperiential(
          node,
          event.workflowId,
          `${event.nodeLabel}: ${event.summary}`,
          'step',
          ctx,
        );
        if (!result.ok) console.error(`[weltsicht] memory onAfterStep: ${result.message}`);
      } else if (kind === 'webhook') {
        const result = await retainWebhook(
          node,
          event.workflowId,
          `${event.nodeLabel}: ${event.summary}`,
          'step',
        );
        if (!result.ok) console.error(`[weltsicht] memory onAfterStep: ${result.message}`);
      } else if (kind === 'wiki') {
        const prev = (await readWikiFile(node, 'hot.md')) ?? '';
        const next = `${prev ? prev + '\n' : ''}- [${event.nodeLabel}] ${event.summary.slice(0, 400)}`;
        await writeWikiFile(node, 'hot.md', next.slice(-20000));
      }
    }
  };

  const flushPreCompaction = async (
    bindings: readonly MemoryBinding[],
    scopeFallback: string,
    summaryText: string,
    ctx: Context = BACKGROUND_CONTEXT,
  ): Promise<void> => {
    for (const { node, slots } of bindings) {
      const kind = resolveEffectiveMemoryKind(node);
      if (kind === 'canon' || kind === 'rag') continue;
      if (kind === 'webhook') {
        const result = await retainWebhook(node, scopeFallback, summaryText, 'pre_compaction');
        if (!result.ok) console.error(`[weltsicht] memory pre-compaction: ${result.message}`);
      } else if (kind === 'experiential') {
        const result = await retainExperiential(node, scopeFallback, summaryText, 'pre_compaction', ctx);
        if (!result.ok) console.error(`[weltsicht] memory pre-compaction: ${result.message}`);
      } else if (kind === 'wiki') {
        const prev = (await readWikiFile(node, 'hot.md')) ?? '';
        const next = `${prev ? prev + '\n' : ''}- [Pre-Compaction Flush] ${summaryText.slice(0, 600)}`;
        await writeWikiFile(node, 'hot.md', next.slice(-20000));
      } else if (kind === 'state' && slots.includes('onAfterStep')) {
        await runAfterStep(
          [{ node, slots: ['onAfterStep'] }],
          {
            at: Date.now(),
            workflowId: scopeFallback,
            runId: 'pre-compaction',
            nodeId: '__pre_compaction__',
            nodeLabel: tr('Сброс перед сжатием'),
            summary: summaryText.slice(0, 1500),
          },
          ctx,
        );
      }
    }
  };

  const runCycleComplete = async (
    graph: Diagram,
    run: Readonly<RunState>,
    ctx: Context = BACKGROUND_CONTEXT,
  ): Promise<void> => {
    const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
    const handled = new Set<string>();
    for (const link of graph.links) {
      if (link.targetPort !== 'memory' || !(link.memorySlots ?? []).includes('onCycleComplete')) continue;
      const memNode = nodeById.get(link.from);
      if (!memNode || !isMemoryNode(memNode.type) || handled.has(memNode.id)) continue;
      handled.add(memNode.id);

      const summary = [
        `${tr('Задача')}: ${run.input.slice(0, 600)}`,
        `${tr('Итог')}: ${(run.output || tr('(пусто)')).slice(0, 2000)}`,
        `${tr('Шагов')}: ${run.steps.length}`,
      ].join('\n');

      const kind = resolveEffectiveMemoryKind(memNode);
      if (kind === 'experiential') {
        const result = await retainExperiential(memNode, graph.id, summary, 'cycle_complete', ctx);
        if (!result.ok) console.error(`[weltsicht] memory onCycleComplete: ${result.message}`);
      } else if (kind === 'webhook') {
        const result = await retainWebhook(memNode, graph.id, summary, 'cycle_complete');
        if (!result.ok) console.error(`[weltsicht] memory onCycleComplete: ${result.message}`);
      } else if (kind === 'wiki') {
        const prev = (await readWikiFile(memNode, 'hot.md')) ?? '';
        const entry = `\n## ${tr('Цикл')} (${new Date(run.finishedAt || Date.now()).toISOString()})\n${summary}\n`;
        await writeWikiFile(memNode, 'hot.md', `${prev}${entry}`.slice(-20000));
      } else if (kind === 'state') {
        await runAfterStep(
          [{ node: memNode, slots: ['onAfterStep'] }],
          {
            at: Date.now(),
            workflowId: graph.id,
            runId: run.id,
            nodeId: '__cycle__',
            nodeLabel: tr('Завершение цикла'),
            summary: run.output.slice(0, 1200),
          },
          ctx,
        );
      }
    }
  };

  return {
    extension,
    buildBootHeader,
    buildBeforeStepPush,
    selectStepTools,
    runAfterStep,
    flushPreCompaction,
    runCycleComplete,
  };
}
