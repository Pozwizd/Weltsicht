import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import type { SessionContextView, SessionState } from '../shared/session.js';
import { worldviewTemplate } from '../shared/worldview-templates.js';
import { FileCredentialStore } from './credentials.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

async function tempEnv(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const root = resolve('.weltsicht/tests/wv-sessions-' + crypto.randomUUID());
  await mkdir(root, { recursive: true });
  t.after(async () => {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  });
  return { root, database: resolve(root, 'runtime.sqlite') };
}

async function waitFor<T>(read: () => Promise<T>, matches: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 400; i++) {
    const value = await read();
    if (matches(value)) return value;
    await delay(15);
  }
  throw new Error('Timed out waiting for condition');
}

export async function openTestRuntime(database: string, faux: ReturnType<typeof fauxProvider>) {
  const store = await FileCredentialStore.open(database + '.auth');
  const models = createModels({ credentials: store });
  models.setProvider(faux.provider);
  return openRuntime(database, models);
}

async function startApi(runtime: Awaited<ReturnType<typeof openRuntime>>) {
  const server = createApi(runtime);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No server address');
  const base = 'http://127.0.0.1:' + address.port + '/api';
  const post = (path: string, body: unknown = {}) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const put = (path: string, body: unknown) =>
    fetch(base + path, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const get = async <T>(path: string) => (await (await fetch(base + path)).json()) as T;
  return {
    base,
    post,
    put,
    get,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    },
  };
}

test(
  'sessions.create with worldviewId snapshots the worldview and applies table 5.1',
  { timeout: 30000 },
  async (t) => {
    const { database } = await tempEnv(t);
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    const runtime = await openTestRuntime(database, faux);
    const api = await startApi(runtime);
    try {
      const template = worldviewTemplate('thinking-companion', 'ru');
      const longCanon = 'КАНОН-НАЧАЛО ' + 'к'.repeat(60_000) + ' КАНОН-КОНЕЦ';
      const created = await api.post('/worldviews', {
        worldview: {
          ...template,
          identity: { ...template.identity, canon: longCanon },
          compaction: { ...template.compaction, triggerPercent: 60, keepRecentPercent: 25 },
          targets: {
            chat: { model: { provider: 'openai', model: 'gpt-6-sol' } },
            agent: { toolPolicy: 'deny', maxTurns: 7 },
          },
        },
      });
      assert.equal(created.status, 201);
      const worldviewId = ((await created.json()) as { worldview: { metadata: { id: string } } }).worldview
        .metadata.id;

      const res = await api.post('/sessions', { worldviewId });
      assert.equal(res.status, 201, await res.clone().text());
      const session = (await res.json()) as SessionState;
      assert.equal(session.worldviewId, worldviewId);
      assert.equal(session.worldviewName, 'Партнёр по мышлению');
      assert.equal(session.title, 'Партнёр по мышлению');
      assert.ok(session.instructions.includes('КАНОН-КОНЕЦ'), 'long canon is not truncated');
      assert.ok(session.instructions.length > 60_000);
      assert.ok(session.instructions.includes(template.identity.openingMessage));
      assert.equal(session.maxTurns, 7);
      assert.deepEqual(
        session.toolRules?.map((rule) => [rule.tool, rule.effect]),
        [['*', 'deny']],
      );

      const context = await api.get<SessionContextView>('/sessions/' + session.id + '/context');
      assert.ok(
        context.entries.some(
          (entry) => entry.role === 'assistant' && entry.text === template.identity.openingMessage,
        ),
        'opening message is the first assistant entry',
      );
      const window = context.contextWindow;
      assert.equal(context.compactionThresholds.reserveTokens, Math.round(window * 0.4));
      assert.equal(context.compactionThresholds.keepRecentTokens, Math.round(window * 0.25));

      // Editing the worldview does not change the running session.
      const edited = await api.put('/worldviews/' + worldviewId, {
        worldview: {
          ...template,
          metadata: { ...template.metadata, id: worldviewId },
          identity: { ...template.identity, canon: 'НОВЫЙ КАНОН' },
        },
      });
      assert.equal(edited.status, 200, await edited.clone().text());
      const after = await api.get<SessionState>('/sessions/' + session.id);
      assert.ok(after.instructions.includes('КАНОН-КОНЕЦ'));
      assert.ok(!after.instructions.includes('НОВЫЙ КАНОН'));

      // Ordinary sessions keep the 20 000 char limit.
      const plain = (await (
        await api.post('/sessions', { instructions: 'x'.repeat(30_000) })
      ).json()) as SessionState;
      assert.equal(plain.instructions.length, 20_000);

      // Fork copies the snapshot.
      const head = context.entries.at(-1)!;
      const forkRes = await api.post('/sessions/' + session.id + '/fork', { at: head.id });
      assert.equal(forkRes.status, 201, await forkRes.clone().text());
      const fork = (await forkRes.json()) as SessionState;
      assert.equal(fork.worldviewId, worldviewId);
      const list = await api.get<SessionState[]>('/sessions');
      assert.ok(list.some((item) => item.id === fork.id && item.worldviewName === 'Партнёр по мышлению'));

      const missing = await api.post('/sessions', { worldviewId: 'nope' });
      assert.equal(missing.status, 404);
    } finally {
      await api.close();
    }
  },
);
