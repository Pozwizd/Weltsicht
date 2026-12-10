import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import {
  diffWorkflows,
  emptyDiagram,
  makeLink,
  makeNode,
  parseDiagram,
  validateWorkflow,
} from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import type { RunState, SavedWorkflow, WorkflowRevisionSnapshot } from '../shared/workflow.js';
import { ApiError, openRuntime, WorkflowDoc, WorkspaceDoc } from './runtime.js';
import { createApi } from './http.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of ['', '-wal', '-shm', '.auth', '.knowledge', '.mcp.json']) {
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

test(
  'migrates legacy WorkspaceDoc.workflows into WorkflowDoc family on reopen',
  { timeout: 15000 },
  async (t) => {
    const path = await database(t);
    let runtime = await openRuntime(path);
    const legacyGraph = templateDiagram('starter');
    try {
      await runtime.harness.commit(async (tx) => {
        const workspace = await tx.doc(WorkspaceDoc);
        workspace.workflows.push({ workflow: legacyGraph, revision: 2, updatedAt: 123456 });
      }, BACKGROUND_CONTEXT);
    } finally {
      await runtime.close();
    }
    runtime = await openRuntime(path);
    try {
      const workflows = await runtime.list();
      assert.equal(workflows.length, 1);
      assert.equal(workflows[0].workflow.id, legacyGraph.id);
      assert.equal(workflows[0].revision, 2);
      const workspace = await runtime.harness.snapshot(WorkspaceDoc, BACKGROUND_CONTEXT);
      assert.equal(workspace?.workflows.length, 0);
      assert.equal(workspace?.workflowIndex?.length, 1);
      const doc = await runtime.harness.snapshot(WorkflowDoc, legacyGraph.id, BACKGROUND_CONTEXT);
      assert.equal(doc?.workflow.title, legacyGraph.title);
      const run = await settle(runtime, await runtime.start(legacyGraph.id, 2, 'После миграции', 'migrated'));
      assert.equal(run.status, 'completed');
    } finally {
      await runtime.close();
    }
  },
);

test(
  'DELETE /api/workflows/:id retires idle workflows, allows re-saving, and rejects active runs with 409',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    const base = `http://127.0.0.1:${address.port}/api`;
    try {
      const graph = emptyDiagram();
      graph.nodes = [makeNode('input', 0, 0), makeNode('wait', 300, 0), makeNode('output', 600, 0)];
      graph.nodes[1].config.seconds = 60;
      graph.links = [
        makeLink(graph.nodes[0].id, graph.nodes[1].id),
        makeLink(graph.nodes[1].id, graph.nodes[2].id),
      ];
      await runtime.save(graph, 0);
      const started = await runtime.start(graph.id, 1, 'Активное ожидание', 'active-delete');
      for (let i = 0; i < 100; i++) {
        if ((await runtime.run(started.id)).steps.some((s) => s.status === 'waiting')) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      const blocked = await fetch(`${base}/workflows/${graph.id}`, { method: 'DELETE' });
      assert.equal(blocked.status, 409);
      const stopped = await fetch(`${base}/runs/${started.id}/stop`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      });
      assert.equal(stopped.status, 200);
      await settle(runtime, started);
      const deleted = await fetch(`${base}/workflows/${graph.id}`, { method: 'DELETE' });
      assert.equal(deleted.status, 200);
      assert.equal((await runtime.list()).length, 0);
      const missing = await fetch(`${base}/workflows/${graph.id}`, { method: 'DELETE' });
      assert.equal(missing.status, 200);
      const resaved = await runtime.save(graph, 0);
      assert.equal(resaved.revision, 1);
      assert.equal((await runtime.list()).length, 1);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);

test(
  'stores workflow revision history across SQLite reopen, computes structural diffs, and restores older revisions cleanly',
  { timeout: 15000 },
  async (t) => {
    const dbPath = await database(t);
    const graph = templateDiagram('starter');
    const runtime1 = await openRuntime(dbPath);
    try {
      const s1 = await runtime1.save(graph, 0);
      assert.equal(s1.revision, 1);

      const v2Graph = structuredClone(graph);
      v2Graph.title = 'Граф версии 2';
      const extra = makeNode('context', 440, 420, 'Доп. контекст');
      v2Graph.nodes.push(extra);
      v2Graph.links.push(makeLink(v2Graph.nodes[0].id, extra.id));
      const s2 = await runtime1.save(v2Graph, 1);
      assert.equal(s2.revision, 2);

      const v3Graph = structuredClone(v2Graph);
      v3Graph.nodes[1].config.text = 'Обновлённый контекст v3';
      const s3 = await runtime1.save(v3Graph, 2);
      assert.equal(s3.revision, 3);

      const diff = diffWorkflows(s1.workflow, s2.workflow);
      assert.equal(diff.titleChanged, true);
      assert.equal(diff.addedNodes.length, 1);
      assert.equal(diff.addedNodes[0].label, 'Доп. контекст');
      assert.equal(diff.addedLinks, 1);
    } finally {
      await runtime1.close();
    }

    const runtime2 = await openRuntime(dbPath);
    const server = createApi(runtime2);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    const base = `http://127.0.0.1:${address.port}/api`;
    try {
      const listRes = await fetch(`${base}/workflows/${graph.id}/revisions`);
      assert.equal(listRes.status, 200);
      const revisions = (await listRes.json()) as WorkflowRevisionSnapshot[];
      assert.deepEqual(
        revisions.map((r) => r.revision),
        [3, 2, 1],
      );
      assert.equal(revisions[2].nodeCount, 3);
      assert.equal(revisions[1].nodeCount, 4);

      const staleRes = await fetch(`${base}/workflows/${graph.id}/revisions/1/restore`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedRevision: 2 }),
      });
      assert.equal(staleRes.status, 409);

      const missingRes = await fetch(`${base}/workflows/${graph.id}/revisions/99/restore`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedRevision: 3 }),
      });
      assert.equal(missingRes.status, 404);

      const restoreRes = await fetch(`${base}/workflows/${graph.id}/revisions/1/restore`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedRevision: 3 }),
      });
      assert.equal(restoreRes.status, 200);
      const restored = (await restoreRes.json()) as SavedWorkflow;
      assert.equal(restored.revision, 4);
      assert.equal(restored.workflow.nodes.length, 3);
      assert.equal(restored.workflow.title, 'Первый граф');

      const afterRes = await fetch(`${base}/workflows/${graph.id}/revisions`);
      assert.equal(afterRes.status, 200);
      const afterRevisions = (await afterRes.json()) as WorkflowRevisionSnapshot[];
      assert.deepEqual(
        afterRevisions.map((r) => r.revision),
        [4, 3, 2, 1],
      );
      assert.equal(afterRevisions[0].restoredFrom, 1);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime2.close();
    }
  },
);
