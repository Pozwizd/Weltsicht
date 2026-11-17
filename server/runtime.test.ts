import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import {
  emptyDiagram,
  makeLink,
  makeNode,
  parseDiagram,
  templateDiagram,
  validateWorkflow,
} from '../shared/workflow.js';
import type { RunState } from '../shared/workflow.js';
import { ApiError, openRuntime } from './runtime.js';
import { createApi } from './http.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of ['', '-wal', '-shm', '.auth']) {
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
    }
  });
  return path;
}
async function settle(runtime: Awaited<ReturnType<typeof openRuntime>>, run: RunState) {
  const ref = await runtime.getRunRef(run.id);
  await runtime.harness.waitForTask(ref.taskId, BACKGROUND_CONTEXT);
  return runtime.run(run.id);
}

test(
  'executes a real Pi Durable graph, stores revisions and deduplicates requests',
  { timeout: 15000 },
  async (t) => {
    const path = await database(t);
    const runtime = await openRuntime(path);
    try {
      const graph = templateDiagram('starter');
      assert.deepEqual(validateWorkflow(graph), []);
      assert.deepEqual(parseDiagram(JSON.parse(JSON.stringify(graph))), graph);
      const saved = await runtime.save(graph, 0);
      await assert.rejects(
        runtime.save(graph, 0),
        (error) => error instanceof ApiError && error.status === 409,
      );
      const first = await runtime.start(graph.id, saved.revision, 'Спроектировать обучение', 'request-1');
      const duplicate = await runtime.start(graph.id, saved.revision, 'Спроектировать обучение', 'request-1');
      assert.equal(first.id, duplicate.id);
      const result = await settle(runtime, first);
      assert.equal(result.status, 'completed');
      assert.equal(result.steps.length, 3);
      assert.match(result.output, /Спроектировать обучение/);
      assert.match(result.output, /Отделяй факты/);
      assert.ok(result.steps.every((step) => step.status === 'completed'));
      await assert.rejects(runtime.start(graph.id, 1, 'Другой ввод', 'request-1'), ApiError);
    } finally {
      await runtime.close();
    }
    const reopened = await openRuntime(path);
    try {
      assert.equal((await reopened.list()).length, 1);
      const runs = await reopened.runs((await reopened.list())[0].workflow.id);
      assert.equal(runs[0].status, 'completed');
    } finally {
      await reopened.close();
    }
  },
);

test('executes only the chosen condition branch', { timeout: 15000 }, async (t) => {
  const runtime = await openRuntime(await database(t));
  try {
    const graph = templateDiagram('decision');
    const saved = await runtime.save(graph, 0);
    for (const [input, expected, label] of [
      ['Что делать?', 'Нужен анализ', 'true'],
      ['Собрать план', 'Прямой ответ', 'false'],
    ]) {
      const run = await settle(
        runtime,
        await runtime.start(graph.id, saved.revision, input, crypto.randomUUID()),
      );
      assert.equal(run.status, 'completed');
      const executed = run.steps.filter((step) => step.status !== 'skipped');
      assert.equal(executed.length, 3);
      assert.equal(executed[1].branch, label);
      assert.equal(executed[2].label, expected);
      assert.equal(run.steps.filter((step) => step.status === 'skipped').length, 1);
    }
    const invalid = structuredClone(graph);
    invalid.links.push(makeLink(graph.nodes[2].id, graph.nodes[1].id));
    assert.ok(validateWorkflow(invalid).length > 0);
  } finally {
    await runtime.close();
  }
});

test(
  'AI nodes use actual durable conversations with configured instructions and previous outputs',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    const requests: string[] = [];
    faux.setResponses(
      ['Анализ', 'Замечания', 'Итог'].map((answer) => (transcript) => {
        requests.push(JSON.stringify(transcript));
        return fauxAssistantMessage(answer);
      }),
    );
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const graph = templateDiagram('research');
      await runtime.save(graph, 0);
      const run = await settle(
        runtime,
        await runtime.start(graph.id, 1, 'Исходная задача', crypto.randomUUID()),
      );
      assert.equal(run.status, 'completed');
      assert.equal(run.output, 'Итог');
      assert.equal(faux.state.callCount, 3);
      assert.match(requests[0], /Исследуй задачу/);
      assert.match(requests[1], /Анализ/);
      assert.match(requests[2], /Замечания/);
      assert.equal(run.steps[2].input, 'Исходная задача: Исходная задача\n\nАнализ:\nАнализ');
    } finally {
      await runtime.close();
    }
  },
);

test('resumes a durable sleep after reopening SQLite and supports abort', { timeout: 15000 }, async (t) => {
  const path = await database(t);
  let runtime = await openRuntime(path);
  const graph = emptyDiagram();
  graph.nodes = [makeNode('input', 0, 0), makeNode('wait', 300, 0), makeNode('output', 600, 0)];
  graph.nodes[1].config.seconds = 1;
  graph.links = [
    makeLink(graph.nodes[0].id, graph.nodes[1].id),
    makeLink(graph.nodes[1].id, graph.nodes[2].id),
  ];
  try {
    await runtime.save(graph, 0);
    const run = await runtime.start(graph.id, 1, 'Сохрани эту задачу', crypto.randomUUID());
    for (let i = 0; i < 100; i++) {
      if ((await runtime.run(run.id)).steps.some((s) => s.status === 'waiting')) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok((await runtime.run(run.id)).steps.some((s) => s.status === 'waiting'));
    await runtime.close();
    runtime = await openRuntime(path);
    const result = await settle(runtime, run);
    assert.equal(result.status, 'completed');
    assert.equal(result.output, 'Сохрани эту задачу');
    assert.equal(result.steps.length, 3);
    graph.nodes[1].config.seconds = 60;
    await runtime.save(graph, 1);
    const stopped = await runtime.start(graph.id, 2, 'Останови', crypto.randomUUID());
    await runtime.stop(stopped.id);
    const final = await settle(runtime, stopped);
    assert.equal(final.status, 'aborted');
    assert.equal(final.steps.filter((s) => s.type === 'output').length, 0);
  } finally {
    await runtime.close();
  }
});

test('HTTP API persists graphs and streams committed execution state', { timeout: 15000 }, async (t) => {
  const runtime = await openRuntime(await database(t));
  const server = createApi(runtime);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  const base = `http://127.0.0.1:${address.port}/api`;
  try {
    const graph = templateDiagram('starter');
    const save = await fetch(`${base}/workflows/${graph.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workflow: graph, revision: 0 }),
    });
    assert.equal(save.status, 200);
    const launched = await fetch(`${base}/workflows/${graph.id}/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revision: 1, input: 'HTTP ввод', requestId: 'http-test' }),
    });
    assert.equal(launched.status, 201);
    const run = (await launched.json()) as RunState;
    const abort = new AbortController();
    const events = await fetch(`${base}/runs/${run.id}/events`, { signal: abort.signal });
    assert.match(events.headers.get('content-type')!, /text\/event-stream/);
    const reader = events.body!.getReader();
    const frame = new TextDecoder().decode((await reader.read()).value);
    assert.match(frame, /data:/);
    abort.abort();
    assert.equal((await settle(runtime, run)).status, 'completed');
    const invalid = await fetch(`${base}/workflows/${graph.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: '{bad',
    });
    assert.equal(invalid.status, 400);
  } finally {
    server.close();
    server.closeAllConnections();
    await runtime.close();
  }
});
