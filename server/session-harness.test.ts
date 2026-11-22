import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import { UsageDoc } from '@earendil-works/pi-durable';
import type { ConversationId } from '@earendil-works/pi-durable';
import type { SessionContextView, SessionState } from '../shared/session.js';
import { emptyDiagram, makeLink, makeNode } from '../shared/workflow.js';
import type { RunState } from '../shared/workflow.js';
import { FileCredentialStore } from './credentials.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

async function tempEnv(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const root = resolve(`.weltsicht/tests/harness-${crypto.randomUUID()}`);
  const cwd = resolve(root, 'workspace');
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  });
  return { root, cwd, database: resolve(root, 'runtime.sqlite') };
}

async function waitRun(base: string, runId: string): Promise<RunState> {
  for (let i = 0; i < 300; i++) {
    const run = (await (await fetch(`${base}/runs/${runId}`)).json()) as RunState;
    if (!['running', 'waiting'].includes(run.status)) return run;
    await delay(15);
  }
  throw new Error('Run timed out');
}

async function createTestModels(database: string, provider: ReturnType<typeof fauxProvider>['provider']) {
  const store = await FileCredentialStore.open(`${database}.auth`);
  const models = createModels({ credentials: store });
  models.setProvider(provider);
  return models;
}

async function startApi(runtime: Awaited<ReturnType<typeof openRuntime>>) {
  const server = createApi(runtime);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  const base = `http://127.0.0.1:${address.port}/api`;
  const post = (path: string, body: unknown = {}) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return {
    base,
    post,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    },
  };
}

function transcriptText(messages: { role: string; content: unknown }[]): string {
  return messages
    .map((m) =>
      typeof m.content === 'string'
        ? m.content
        : Array.isArray(m.content)
          ? m.content
              .filter((p): p is { type: 'text'; text: string } => p?.type === 'text')
              .map((p) => p.text)
              .join(' ')
          : '',
    )
    .join('\n');
}

test(
  'session-aware graph runs shared turns, parallel forked critics into collect, and tracks exact UsageDoc deltas',
  { timeout: 25000 },
  async (t) => {
    const { cwd, database } = await tempEnv(t);
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });

    const seenByCall: { text: string }[] = [];
    faux.setResponses([
      // Turn 1: Author (shared) — intentionally long output to distinguish delta from Turn 2
      (ctx) => {
        seenByCall.push({ text: transcriptText(ctx.messages) });
        return fauxAssistantMessage('Черновик первого хода '.repeat(25));
      },
      // Turn 1: Critic A & Critic B (parallel forked)
      (ctx) => {
        seenByCall.push({ text: transcriptText(ctx.messages) });
        return fauxAssistantMessage('Замечание критика 1');
      },
      (ctx) => {
        seenByCall.push({ text: transcriptText(ctx.messages) });
        return fauxAssistantMessage('Замечание критика 2');
      },
      // Turn 2: Author (shared) — short output
      (ctx) => {
        seenByCall.push({ text: transcriptText(ctx.messages) });
        return fauxAssistantMessage('Короткий итог 2');
      },
      // Turn 2: Critics (parallel forked)
      (ctx) => {
        seenByCall.push({ text: transcriptText(ctx.messages) });
        return fauxAssistantMessage('Ок 2A');
      },
      (ctx) => {
        seenByCall.push({ text: transcriptText(ctx.messages) });
        return fauxAssistantMessage('Ок 2B');
      },
    ]);

    const models = await createTestModels(database, faux.provider);
    const runtime = await openRuntime(database, models);
    const api = await startApi(runtime);

    try {
      // Build graph: input -> Author(shared) -> [CriticA(forked), CriticB(forked)] -> collect -> output
      const diagram = emptyDiagram();
      diagram.title = 'Session Harness Graph';
      const input = makeNode('input', 80, 240);
      const author = makeNode('agent', 320, 240, 'Автор');
      author.config.sessionMode = 'shared';
      author.config.instructions = 'Автор';
      const criticA = makeNode('agent', 600, 140, 'Критик A');
      criticA.config.sessionMode = 'forked';
      criticA.config.instructions = 'Критик A';
      const criticB = makeNode('agent', 600, 340, 'Критик B');
      criticB.config.sessionMode = 'forked';
      criticB.config.instructions = 'Критик B';
      const collect = makeNode('collect', 880, 240);
      const output = makeNode('output', 1120, 240);
      output.config.text = '{{previous}}';
      diagram.nodes = [input, author, criticA, criticB, collect, output];
      diagram.links = [
        makeLink(input.id, author.id),
        makeLink(author.id, criticA.id),
        makeLink(author.id, criticB.id),
        makeLink(criticA.id, collect.id, 'default', 'items'),
        makeLink(criticB.id, collect.id, 'default', 'items'),
        makeLink(collect.id, output.id),
      ];

      const saveRes = await fetch(`${api.base}/workflows/${diagram.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflow: diagram, revision: 0 }),
      });
      assert.equal(saveRes.status, 200);

      const sessionRes = await api.post('/sessions', {
        title: 'Граф-сессия',
        workflowId: diagram.id,
        cwd,
      });
      assert.equal(sessionRes.status, 201);
      const session = (await sessionRes.json()) as SessionState;

      // Turn 1
      const turn1Res = await api.post(`/sessions/${session.id}/turns`, {
        input: 'Задача первого хода',
        requestId: 'turn-1',
      });
      assert.equal(turn1Res.status, 201);
      const turn1 = await waitRun(api.base, ((await turn1Res.json()) as RunState).id);
      assert.equal(turn1.status, 'completed');
      assert.equal(turn1.sessionId, session.id);
      assert.ok(turn1.output.includes('Замечание критика 1'));
      assert.ok(turn1.output.includes('Замечание критика 2'));

      const turn1AuthorStep = turn1.steps.find((s) => s.nodeId === author.id)!;
      assert.ok(turn1AuthorStep.entryId && turn1AuthorStep.entryId > 0);
      // Both forked critics saw Author's first-turn output in their forked session history
      assert.ok(seenByCall[1].text.includes('Черновик первого хода'));
      assert.ok(seenByCall[2].text.includes('Черновик первого хода'));

      // Turn 2
      const turn2Res = await api.post(`/sessions/${session.id}/turns`, {
        input: 'Задача второго хода',
        requestId: 'turn-2',
      });
      assert.equal(turn2Res.status, 201);
      const turn2 = await waitRun(api.base, ((await turn2Res.json()) as RunState).id);
      assert.equal(turn2.status, 'completed');

      // Author in Turn 2 saw Turn 1 history, while Critic replies from forked conversations did NOT pollute shared session
      assert.ok(seenByCall[3].text.includes('Задача первого хода'));
      assert.ok(seenByCall[3].text.includes('Черновик первого хода'));
      assert.ok(!seenByCall[3].text.includes('Замечание критика 1'));
      assert.ok(!seenByCall[3].text.includes('Замечание критика 2'));

      // Exact UsageDoc delta check: Turn 1 + Turn 2 shared author output equals total UsageDoc output on main conversation
      const turn2AuthorStep = turn2.steps.find((s) => s.nodeId === author.id)!;
      assert.ok(turn1AuthorStep.usage && turn2AuthorStep.usage);
      assert.ok(turn2AuthorStep.usage.output < turn1AuthorStep.usage.output);
      const mainUsage = await runtime.harness.snapshot(
        UsageDoc,
        session.conversationId as ConversationId,
        BACKGROUND_CONTEXT,
      );
      const mainOutputTotal = Object.values(mainUsage?.models ?? {}).reduce(
        (sum, item) => sum + (item.output ?? 0),
        0,
      );
      assert.equal(turn1AuthorStep.usage.output + turn2AuthorStep.usage.output, mainOutputTotal);
      const sessionAfter = (await (await fetch(`${api.base}/sessions/${session.id}`)).json()) as SessionState;
      assert.deepEqual(sessionAfter.runIds, [turn1.id, turn2.id]);
    } finally {
      await api.close();
    }
  },
);

test(
  'compact node executes structured_memory inside a session graph and acts as safe no-op outside sessions',
  { timeout: 25000 },
  async (t) => {
    const { cwd, database } = await tempEnv(t);
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      () => fauxAssistantMessage('Анализ первого шага'),
      () => fauxAssistantMessage('Анализ второго шага'),
      () => fauxAssistantMessage('Изолированный ответ'),
    ]);

    const models = await createTestModels(database, faux.provider);
    const runtime = await openRuntime(database, models, {
      compaction: { keepRecentTokens: 1, reserveTokens: 1000, backgroundTokens: 0 },
    });
    const api = await startApi(runtime);

    try {
      const diagram = emptyDiagram();
      diagram.title = 'Graph with Compact';
      const input = makeNode('input', 80, 240);
      const agent = makeNode('agent', 340, 240, 'Аналитик');
      agent.config.sessionMode = 'shared';
      const compact = makeNode('compact', 620, 240, 'Сжать');
      compact.config.compactionStrategy = 'structured_memory';
      compact.config.text = 'Фокус на фактах для {{input}}';
      const output = makeNode('output', 900, 240);
      output.config.text = '{{previous}}';
      diagram.nodes = [input, agent, compact, output];
      diagram.links = [
        makeLink(input.id, agent.id),
        makeLink(agent.id, compact.id),
        makeLink(compact.id, output.id),
      ];

      await fetch(`${api.base}/workflows/${diagram.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflow: diagram, revision: 0 }),
      });

      const session = (await (
        await api.post('/sessions', { title: 'Compact graph session', workflowId: diagram.id, cwd })
      ).json()) as SessionState;

      const t1 = await waitRun(
        api.base,
        (
          (await (
            await api.post(`/sessions/${session.id}/turns`, { input: 'Первый запрос' })
          ).json()) as RunState
        ).id,
      );
      assert.equal(t1.status, 'completed');
      assert.equal(t1.output, 'Анализ первого шага');

      const t2 = await waitRun(
        api.base,
        (
          (await (
            await api.post(`/sessions/${session.id}/turns`, { input: 'Второй запрос' })
          ).json()) as RunState
        ).id,
      );
      assert.equal(t2.status, 'completed');
      assert.equal(t2.output, 'Анализ второго шага');
      const compactStep = t2.steps.find((s) => s.nodeId === compact.id)!;
      assert.equal(compactStep.status, 'completed');

      const ctxView = (await (
        await fetch(`${api.base}/sessions/${session.id}/context`)
      ).json()) as SessionContextView;
      const comp = ctxView.entries.filter((e) => e.role === 'compaction').at(-1);
      assert.ok(comp, 'Expected compaction entry created by compact node');
      assert.ok(comp.text.includes('## Цели и ограничения'));
      assert.ok(comp.text.includes('Фокус на фактах для Второй запрос'));

      // Standalone run without session: compact node completes as no-op and preserves previous output
      const standaloneRes = await api.post(`/workflows/${diagram.id}/runs`, {
        revision: 1,
        input: 'Автономный запуск',
        requestId: 'standalone-compact',
      });
      assert.equal(standaloneRes.status, 201);
      const standalone = await waitRun(api.base, ((await standaloneRes.json()) as RunState).id);
      assert.equal(standalone.status, 'completed');
      assert.equal(standalone.output, 'Изолированный ответ');
    } finally {
      await api.close();
    }
  },
);
