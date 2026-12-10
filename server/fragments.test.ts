import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { ConversationId, TaskId } from '@earendil-works/pi-durable';
import { extractFragment, instantiateFragment } from '../shared/fragments.js';
import { emptyDiagram, makeLink, makeNode } from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import type { RunState } from '../shared/workflow.js';
import { openRuntime, RunDoc, ThinkingGraph } from './runtime.js';
import { createApi } from './http.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/fragment-${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of ['', '-wal', '-shm', '.auth', '.knowledge', '.mcp.json']) {
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
    }
  });
  return path;
}
async function settle(runtime: Awaited<ReturnType<typeof openRuntime>>, run: RunState) {
  await runtime.harness.waitForTask((await runtime.getRunRef(run.id)).taskId, BACKGROUND_CONTEXT);
  return runtime.run(run.id);
}

test('fragments preserve internal edges and every crossing boundary, with independent copy IDs', () => {
  const graph = templateDiagram('perspectives');
  const fragment = extractFragment(graph, [graph.nodes[1].id, graph.nodes[3].id], 'Оценка и сбор');
  assert.equal(fragment.nodes.length, 2);
  assert.equal(fragment.links.length, 1);
  assert.equal(
    fragment.inputs.length,
    2,
    'collector input remains exposed when one of its branches is external',
  );
  assert.equal(fragment.outputs.length, 1);
  const first = instantiateFragment(fragment, 100, 200);
  const second = instantiateFragment(fragment, 800, 200);
  assert.ok(first.nodes.every((node) => !second.nodes.some((other) => other.id === node.id)));
  assert.equal(first.links[0].targetPort, 'items');
  assert.ok(first.nodes.some((node) => node.id === first.links[0].from));
  assert.ok(first.nodes.some((node) => node.id === first.links[0].to));
  first.nodes[0].config.text = 'Независимая копия';
  assert.notEqual(second.nodes[0].config.text, first.nodes[0].config.text);
  assert.throws(() => extractFragment(graph, ['missing'], 'Ошибка'));
  assert.throws(() => extractFragment(graph, [graph.nodes[0].id, graph.nodes[0].id], 'Повтор'));
});

test(
  'fragment library survives SQLite reopen and rejects malformed selections',
  { timeout: 15000 },
  async (t) => {
    const path = await database(t);
    let runtime = await openRuntime(path);
    try {
      const graph = templateDiagram('perspectives');
      const saved = await runtime.saveFragment(graph, [graph.nodes[1].id, graph.nodes[3].id], 'Проверка');
      await runtime.close();
      runtime = await openRuntime(path);
      const restored = await runtime.fragments();
      assert.equal(restored.length, 1);
      assert.equal(restored[0].id, saved.id);
      assert.equal(restored[0].inputs.length, 2);
      await assert.rejects(runtime.saveFragment(graph, [], 'Пустой'));
      await runtime.deleteFragment(saved.id);
      assert.equal((await runtime.fragments()).length, 0);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'API validates ports, preserves replay request identity and exposes fragment operations',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No port');
    const url = `http://127.0.0.1:${address.port}/api`;
    const post = (path: string, body: unknown) =>
      fetch(url + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    try {
      const graph = templateDiagram('perspectives');
      await runtime.save(graph, 0);
      const parent = await settle(runtime, await runtime.start(graph.id, 1, 'Исходная задача', 'parent-api'));
      const request = { nodeId: graph.nodes.at(-1)!.id, revision: 1, requestId: 'replay-api' };
      const one = await post(`/runs/${parent.id}/replay`, request);
      assert.equal(one.status, 201);
      const replay = (await one.json()) as RunState;
      const duplicate = await post(`/runs/${parent.id}/replay`, request);
      assert.equal(((await duplicate.json()) as RunState).id, replay.id);
      assert.equal(
        (await post(`/runs/${parent.id}/replay`, { ...request, nodeId: graph.nodes[1].id })).status,
        409,
      );
      const fragment = await post('/fragments', { graph, nodeIds: [graph.nodes[1].id], title: 'Аргумент' });
      assert.equal(fragment.status, 201);
      assert.equal((await post('/fragments', { graph, nodeIds: ['missing'], title: 'Нет' })).status, 400);
      const wrong = structuredClone(graph);
      wrong.links[0].targetPort = 'missing';
      await runtime.save(wrong, 1);
      assert.equal(
        (
          await post(`/workflows/${graph.id}/runs`, {
            revision: 2,
            requestId: 'invalid-port',
            input: 'Не выполнять',
          })
        ).status,
        422,
      );
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);

test('legacy Pi tasks retain their original executor after reopening', { timeout: 15000 }, async (t) => {
  const path = await database(t);
  let runtime = await openRuntime(path);
  let conversationId!: ConversationId;
  let taskId!: TaskId;
  try {
    const graph = emptyDiagram();
    graph.nodes = [makeNode('input', 0, 0), makeNode('wait', 300, 0), makeNode('output', 600, 0)];
    graph.nodes[1].config.seconds = 0.4;
    graph.links = [
      makeLink(graph.nodes[0].id, graph.nodes[1].id),
      makeLink(graph.nodes[1].id, graph.nodes[2].id),
    ];
    const legacy = JSON.parse(JSON.stringify(graph));
    legacy.version = 2;
    for (const node of legacy.nodes) delete node.schemaVersion;
    for (const link of legacy.links) delete link.targetPort;
    await runtime.harness.commit(async (tx) => {
      const conversation = await tx.createConversation({ ownership: { kind: 'ownerless' } });
      conversationId = conversation.id;
      taskId = await tx.createTask(
        ThinkingGraph,
        { graph: legacy, input: 'Старое выполнение' },
        { ownership: { kind: 'conversation' }, conversationId },
      );
      const run = await tx.doc(RunDoc, conversationId);
      Object.assign(run, {
        id: 'legacy',
        workflowId: graph.id,
        title: graph.title,
        input: 'Старое выполнение',
        revision: 1,
        taskId: String(taskId),
        startedAt: Date.now(),
      });
    }, BACKGROUND_CONTEXT);
    runtime.harness.resume();
    for (let i = 0; i < 200; i++) {
      const run = await runtime.harness.snapshot(RunDoc, conversationId, BACKGROUND_CONTEXT);
      if (run?.steps.some((step) => step.status === 'waiting')) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    await runtime.close();
    runtime = await openRuntime(path);
    await runtime.harness.waitForTask(taskId, BACKGROUND_CONTEXT);
    const run = await runtime.harness.snapshot(RunDoc, conversationId, BACKGROUND_CONTEXT);
    assert.equal(run?.status, 'completed');
    assert.equal(run?.output, 'Старое выполнение');
    assert.equal(run?.steps.length, 3);
  } finally {
    await runtime.close();
  }
});

test(
  'oversized results mark the failing step and support a corrected replay',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    try {
      const graph = templateDiagram('starter');
      graph.nodes[2].config.text = '{{previous}}';
      graph.nodes[1] = {
        ...makeNode('transform', 300, 0),
        config: { ...makeNode('transform', 0, 0).config, text: '{{previous}}'.repeat(10) },
      };
      graph.links = [
        makeLink(graph.nodes[0].id, graph.nodes[1].id),
        makeLink(graph.nodes[1].id, graph.nodes[2].id),
      ];
      await runtime.save(graph, 0);
      const result = await settle(runtime, await runtime.start(graph.id, 1, 'x'.repeat(15000), 'too-large'));
      assert.equal(result.status, 'failed');
      assert.match(result.error, /100 000/);
      assert.equal(result.output, '');
      assert.equal(result.steps.find((step) => step.type === 'transform')?.status, 'failed');
      graph.nodes[1].config.text = 'Исправлено';
      await runtime.save(graph, 1);
      const replay = await settle(
        runtime,
        await runtime.start(graph.id, 2, result.input, 'fixed-size', {
          runId: result.id,
          nodeId: graph.nodes[1].id,
        }),
      );
      assert.equal(replay.status, 'completed');
      assert.equal(replay.output, 'Исправлено');
      assert.equal(replay.steps.filter((step) => step.reusedFrom).length, 1);
    } finally {
      await runtime.close();
    }
  },
);
