/** Node helpers for using a `*.weltsicht.json` file outside the Weltsicht UI. */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Models } from '@earendil-works/pi-ai/models';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import {
  compileWorldviewForAgent,
  compileWorldviewForChat,
  type CompileOptions,
  type CompleteFn,
  type MemoryRecord,
  type MemoryStore,
} from '../shared/worldview-runtime.js';
import {
  countSecrets,
  parseWorldview,
  validateWorldview,
  type ModelHint,
  type WorldviewMode,
} from '../shared/worldview.js';
import { FileCredentialStore } from './credentials.js';
import { applyDefaultModelFromEnv } from './default-model.js';
import { getDefaultModel } from '../shared/defaults.js';

export function createSqliteMemoryStore(path: string): MemoryStore & { close(): void } {
  const db = new DatabaseSync(path);
  db.exec(
    `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;
     CREATE TABLE IF NOT EXISTS worldview_memory (
       seq INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, module TEXT NOT NULL,
       category TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
     CREATE INDEX IF NOT EXISTS worldview_memory_scope ON worldview_memory (scope, module, seq);`,
  );
  const select = db.prepare(
    'SELECT module AS moduleId, category, text, at FROM worldview_memory WHERE scope = ? AND module = ? ORDER BY seq DESC LIMIT ?',
  );
  const insert = db.prepare(
    'INSERT INTO worldview_memory (scope, module, category, text, at) VALUES (?, ?, ?, ?, ?)',
  );
  return {
    async list(scopeId, moduleId, limit) {
      return (select.all(scopeId, moduleId, limit) as MemoryRecord[]).reverse().map((row) => ({ ...row }));
    },
    async add(scopeId, record) {
      insert.run(scopeId, record.moduleId, record.category, record.text, record.at);
    },
    close: () => db.close(),
  };
}

export async function readWorldviewFile(filePath: string) {
  const content = await readFile(resolve(filePath), 'utf8');
  const worldview = parseWorldview(content);
  return {
    worldview,
    secrets: countSecrets(content),
    issues: validateWorldview(worldview, worldview.metadata.locale),
  };
}

export type LoadOptions<M extends WorldviewMode> = CompileOptions & {
  mode: M;
  /** SQLite file for `local_sqlite` memory. Without it local memory lives only in the process. */
  memoryFile?: string;
};

type Bundle<M extends WorldviewMode> = M extends 'agent'
  ? ReturnType<typeof compileWorldviewForAgent>
  : ReturnType<typeof compileWorldviewForChat>;

export async function loadWorldviewFromFile<M extends WorldviewMode>(
  filePath: string,
  options: LoadOptions<M>,
) {
  const { worldview, secrets, issues } = await readWorldviewFile(filePath);
  let store: ReturnType<typeof createSqliteMemoryStore> | undefined;
  if (options.memoryFile) {
    await mkdir(dirname(resolve(options.memoryFile)), { recursive: true });
    store = createSqliteMemoryStore(resolve(options.memoryFile));
  }
  const compile: CompileOptions = {
    ...options,
    env: options.env ?? process.env,
    ...(store ? { store } : {}),
  };
  const bundle = (
    options.mode === 'agent'
      ? compileWorldviewForAgent(worldview, compile)
      : compileWorldviewForChat(worldview, compile)
  ) as Bundle<M>;
  return Object.assign(bundle, { issues, secrets, close: () => store?.close() });
}

export type PiCompletionOptions = {
  /** Database whose `.auth` folder holds the providers connected in the Weltsicht UI. */
  database?: string;
  models?: Models;
  model?: ModelHint;
};

/** A `complete` function on top of Pi AI, plus the model's context window. */
export async function createPiCompletion(options: PiCompletionOptions = {}) {
  let available = options.models;
  if (!available) {
    const database = resolve(
      options.database ?? process.env['WELTSICHT_DATABASE'] ?? '.weltsicht/runtime.sqlite',
    );
    await mkdir(dirname(database), { recursive: true });
    available = builtinModels({ credentials: await FileCredentialStore.open(`${database}.auth`) });
  }
  const models: Models = available;
  applyDefaultModelFromEnv();
  const fallback = options.model ?? getDefaultModel();
  const find = (wanted: ModelHint) => {
    const model = models.getModel(wanted.provider, wanted.model);
    if (!model) throw new Error(`Unknown model: ${wanted.provider}/${wanted.model}`);
    return model;
  };
  const complete: CompleteFn = async (request) => {
    const model = find(options.model ?? request.model ?? fallback);
    let system = request.system;
    const messages = [...request.messages];
    // Providers expect a user message first: an AI opening message goes into the system prompt.
    while (messages[0]?.role === 'assistant')
      system += `\n\nYou already opened the conversation with: ${messages.shift()!.content}`;
    if (!messages.length) messages.push({ role: 'user', content: '…' });
    const response = await models.completeSimple(model, {
      systemPrompt: system,
      messages: messages.map((message) =>
        message.role === 'user'
          ? { role: 'user' as const, content: message.content, timestamp: Date.now() }
          : {
              role: 'assistant' as const,
              content: [{ type: 'text' as const, text: message.content }],
              api: model.api,
              provider: model.provider,
              model: model.id,
              usage: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 0,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
              },
              stopReason: 'stop' as const,
              timestamp: Date.now(),
            },
      ),
    });
    if (response.stopReason === 'error' || response.stopReason === 'aborted')
      throw new Error(response.errorMessage || 'The model request failed.');
    return {
      text: response.content.map((part) => (part.type === 'text' ? part.text : '')).join(''),
      inputTokens: response.usage.input + response.usage.cacheRead + response.usage.cacheWrite,
    };
  };
  return { complete, contextWindowTokens: find(fallback).contextWindow, model: fallback, models };
}
