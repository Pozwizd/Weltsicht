import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import type { SessionEventSnapshot, SessionState } from '../shared/session.js';
import { emptyDiagram, makeLink, makeNode, type RunState } from '../shared/workflow.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';
import { YIELD_REPAIR_PREFIX } from './sessions.js';

async function tempEnv(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const root = resolve(`.weltsicht/tests/m8-2-${crypto.randomUUID()}`);
  const cwd = resolve(root, 'workspace');
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  });
  return { root, cwd, database: resolve(root, 'runtime.sqlite') };
}

async function settle(runtime: Awaited<ReturnType<typeof openRuntime>>, run: RunState) {
  const ref = await runtime.getRunRef(run.id);
  await runtime.harness.waitForTask(ref.taskId, BACKGROUND_CONTEXT);
  return runtime.run(run.id);
}

test('AI node enforces maxTurns limit and fails cleanly on turn_limit', { timeout: 20000 }, async (t) => {
  const { database } = await tempEnv(t);
  const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
  faux.setResponses([
    () => fauxAssistantMessage([fauxToolCall('knowledge_list', {})], { stopReason: 'toolUse' }),
    () => fauxAssistantMessage([fauxToolCall('knowledge_list', {})], { stopReason: 'toolUse' }),
    () => fauxAssistantMessage('Не должно выполниться после лимита 2 раундов'),
  ]);

  const models = createModels();
  models.setProvider(faux.provider);
  const runtime = await openRuntime(database, models);
  try {
    const graph = emptyDiagram();
    const input = makeNode('input', 0, 0);
    const agent = makeNode('agent', 240, 0, 'Ограниченный агент');
    agent.config.provider = 'openai';
    agent.config.model = 'gpt-6-sol';
    agent.config.tools = ['knowledge_list'];
    agent.config.maxTurns = 2;
    agent.config.prompt = '{{input}}';
    const out = makeNode('output', 500, 0);
    graph.nodes = [input, agent, out];
    graph.links = [makeLink(input.id, agent.id), makeLink(agent.id, out.id)];

    const saved = await runtime.save(graph, 0);
    const run = await settle(
      runtime,
      await runtime.start(graph.id, saved.revision, 'Проверь базу', crypto.randomUUID()),
    );
    assert.equal(run.status, 'failed');
    assert.match(run.error, /maxTurns.*2 turns/i);
    assert.equal(faux.state.callCount, 2);
  } finally {
    await runtime.close();
  }
});

test(
  'AI node durable onYield validates answer, self-repairs once, and fails after max repairs',
  { timeout: 25000 },
  async (t) => {
    const { database } = await tempEnv(t);
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    const promptsSeen: string[] = [];
    faux.setResponses([
      () => fauxAssistantMessage('Черновик без метки'),
      (transcript) => {
        promptsSeen.push(JSON.stringify(transcript.messages.at(-1)));
        return fauxAssistantMessage('Готово: VERIFIED_OK');
      },
      () => fauxAssistantMessage('Первый ответ без метки'),
      () => fauxAssistantMessage('Второй ответ тоже без метки'),
    ]);

    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(database, models);
    try {
      const graph = emptyDiagram();
      const input = makeNode('input', 0, 0);
      const agent = makeNode('agent', 240, 0, 'Проверяемый узел');
      agent.config.provider = 'openai';
      agent.config.model = 'gpt-6-sol';
      agent.config.yieldCheckOperator = 'contains';
      agent.config.yieldCheckValue = 'VERIFIED_OK';
      agent.config.prompt = '{{input}}';
      const out = makeNode('output', 500, 0);
      graph.nodes = [input, agent, out];
      graph.links = [makeLink(input.id, agent.id), makeLink(agent.id, out.id)];

      const saved = await runtime.save(graph, 0);
      const okRun = await settle(
        runtime,
        await runtime.start(graph.id, saved.revision, 'Задача 1', crypto.randomUUID()),
      );
      assert.equal(okRun.status, 'completed', okRun.error);
      assert.equal(okRun.output, 'Готово: VERIFIED_OK');
      assert.ok(promptsSeen[0]?.includes(YIELD_REPAIR_PREFIX));

      const failRun = await settle(
        runtime,
        await runtime.start(graph.id, saved.revision, 'Задача 2', crypto.randomUUID()),
      );
      assert.equal(failRun.status, 'failed');
      assert.match(failRun.error, /не прошёл проверку onYield/i);
      assert.equal(faux.state.callCount, 4);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'coding session exposes turn_limit runFailure, recovers via POST /api/sessions/:id/continue, and runs codemode',
  { timeout: 25000 },
  async (t) => {
    const { cwd, database } = await tempEnv(t);
    await writeFile(resolve(cwd, 'hello.txt'), 'HELLO_FROM_FILE', 'utf8');

    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      () => fauxAssistantMessage([fauxToolCall('read', { path: 'hello.txt' })], { stopReason: 'toolUse' }),
      (transcript) => {
        const last = transcript.messages.at(-1);
        const text =
          last?.role === 'toolResult'
            ? last.content
                .filter((p) => p.type === 'text')
                .map((p) => p.text)
                .join('\n')
            : '';
        return fauxAssistantMessage(`Ответ после continue: ${text}`);
      },
      () =>
        fauxAssistantMessage(
          [fauxToolCall('codemode', { code: "return await tools.read({ path: 'hello.txt' });" })],
          { stopReason: 'toolUse' },
        ),
      (transcript) => {
        const last = transcript.messages.at(-1);
        const text =
          last?.role === 'toolResult'
            ? last.content
                .filter((p) => p.type === 'text')
                .map((p) => p.text)
                .join('\n')
            : '';
        return fauxAssistantMessage(`Ответ из session codemode: ${text}`);
      },
    ]);

    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(database, models);
    const server = createApi(runtime);
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port');
    const base = `http://127.0.0.1:${address.port}/api`;

    try {
      const createRes = await fetch(`${base}/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Guard Session',
          cwd,
          tools: ['read'],
          toolPolicy: 'auto',
          toolExecutionMode: 'direct',
          maxTurns: 1,
        }),
      });
      assert.equal(createRes.status, 201);
      const session = (await createRes.json()) as SessionState;
      assert.equal(session.toolExecutionMode, 'direct');
      assert.equal(session.maxTurns, 1);

      const watch = await runtime.sessions.watch(session.id);
      let latestSnap: SessionEventSnapshot = watch.value;
      const waiters: Array<{
        check: (s: SessionEventSnapshot) => boolean;
        resolve: (s: SessionEventSnapshot) => void;
      }> = [];
      const waitForSnap = (check: (s: SessionEventSnapshot) => boolean) => {
        if (check(latestSnap)) return Promise.resolve(latestSnap);
        return new Promise<SessionEventSnapshot>((resolveSnap) => {
          waiters.push({ check, resolve: resolveSnap });
        });
      };
      watch.start(async (call) => {
        if (call.kind !== 'value') return;
        latestSnap = call.value;
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].check(latestSnap)) {
            waiters.splice(i, 1)[0].resolve(latestSnap);
          }
        }
      });
      try {
        const msgRes = await fetch(`${base}/sessions/${session.id}/messages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content: 'Прочитай hello.txt', mode: 'followUp' }),
        });
        assert.equal(msgRes.status, 202);
        await runtime.harness.waitForIdle(BACKGROUND_CONTEXT);

        const stoppedSnap = await waitForSnap((s) => !s.busy && s.runFailure?.reason === 'turn_limit');
        assert.equal(stoppedSnap.busy, false);
        assert.equal(stoppedSnap.runFailure?.reason, 'turn_limit');
        assert.equal(stoppedSnap.runFailure?.recoverable, true);

        const contRes = await fetch(`${base}/sessions/${session.id}/continue`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        assert.equal(contRes.status, 202);
        await runtime.harness.waitForIdle(BACKGROUND_CONTEXT);

        const continuedSnap = await waitForSnap(
          (s) =>
            !s.busy && s.runFailure === null && /Ответ после continue/.test(s.entries.at(-1)?.text ?? ''),
        );
        assert.equal(continuedSnap.busy, false);
        assert.equal(continuedSnap.runFailure, null);
        assert.match(continuedSnap.entries.at(-1)?.text ?? '', /Ответ после continue:.*HELLO_FROM_FILE/s);

        const patchRes = await fetch(`${base}/sessions/${session.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ toolExecutionMode: 'codemode', maxTurns: 3 }),
        });
        assert.equal(patchRes.status, 200);
        const updatedSession = (await patchRes.json()) as SessionState;
        assert.equal(updatedSession.toolExecutionMode, 'codemode');
        assert.equal(updatedSession.maxTurns, 3);

        const cmMsgRes = await fetch(`${base}/sessions/${session.id}/messages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content: 'Запусти codemode', mode: 'followUp' }),
        });
        assert.equal(cmMsgRes.status, 202);
        await runtime.harness.waitForIdle(BACKGROUND_CONTEXT);

        const finalSnap = await waitForSnap(
          (s) => !s.busy && /Ответ из session codemode/.test(s.entries.at(-1)?.text ?? ''),
        );
        assert.match(finalSnap.entries.at(-1)?.text ?? '', /Ответ из session codemode:.*HELLO_FROM_FILE/s);
      } finally {
        await watch.stop();
      }
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);
