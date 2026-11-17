import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxProvider, fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
import {
  emptyDiagram,
  makeLink,
  makeNode,
  parseDiagram,
  templateDiagram,
  validateWorkflow,
} from '../shared/workflow.js';
import type { Diagram, RunState } from '../shared/workflow.js';
import { openRuntime, ApiError } from './runtime.js';

test(
  'replay includes outputs reused from independent branches in the final result',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    try {
      const graph = emptyDiagram();
      graph.nodes = [
        makeNode('input', 0, 0),
        makeNode('transform', 0, 0),
        makeNode('transform', 0, 0),
        makeNode('output', 0, 0),
        makeNode('output', 0, 0),
      ];
      graph.nodes[1].config.text = 'Первая ветвь';
      graph.nodes[2].config.text = 'Вторая ветвь';
      graph.links = [
        makeLink(graph.nodes[0].id, graph.nodes[1].id),
        makeLink(graph.nodes[0].id, graph.nodes[2].id),
        makeLink(graph.nodes[1].id, graph.nodes[3].id),
        makeLink(graph.nodes[2].id, graph.nodes[4].id),
      ];
      await runtime.save(graph, 0);
      const parent = await settled(runtime, await runtime.start(graph.id, 1, 'Задача', 'two-outputs'));
      graph.nodes[1].config.text = 'Исправленная ветвь';
      await runtime.save(graph, 1);
      const next = await settled(
        runtime,
        await runtime.start(graph.id, 2, 'Задача', 'two-outputs-replay', {
          runId: parent.id,
          nodeId: graph.nodes[1].id,
        }),
      );
      assert.equal(next.status, 'completed', next.error);
      assert.equal(next.output, 'Исправленная ветвь\n\nВторая ветвь');
      assert.equal(next.steps.filter((step) => step.reusedFrom).length, 3);
    } finally {
      await runtime.close();
    }
  },
);

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/graph-${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of ['', '-wal', '-shm', '.auth']) {
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
    }
  });
  return path;
}
async function settled(runtime: Awaited<ReturnType<typeof openRuntime>>, run: RunState) {
  const ref = await runtime.getRunRef(run.id);
  await runtime.harness.waitForTask(ref.taskId, BACKGROUND_CONTEXT);
  return runtime.run(run.id);
}
async function waiting(runtime: Awaited<ReturnType<typeof openRuntime>>, id: string) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const run = await runtime.run(id);
    if (run.status === 'waiting' && run.pending) return run;
    if (run.status === 'failed') throw new Error(run.error);
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('No human request');
}
function approvalGraph(): Diagram {
  const graph = emptyDiagram();
  graph.nodes = [
    makeNode('input', 0, 0),
    makeNode('approval', 300, 0),
    makeNode('output', 600, 0, 'Принято'),
    makeNode('output', 600, 200, 'Отклонено'),
  ];
  graph.links = [
    makeLink(graph.nodes[0].id, graph.nodes[1].id),
    makeLink(graph.nodes[1].id, graph.nodes[2].id, 'true'),
    makeLink(graph.nodes[1].id, graph.nodes[3].id, 'false'),
  ];
  return graph;
}

test('version 2 graphs migrate explicitly; unknown versions and incompatible port contracts are rejected', () => {
  const legacy = JSON.parse(JSON.stringify(templateDiagram('starter')));
  legacy.version = 2;
  for (const node of legacy.nodes) delete node.schemaVersion;
  for (const link of legacy.links) delete link.targetPort;
  const migrated = parseDiagram(legacy);
  assert.equal(migrated.version, 3);
  assert.deepEqual(validateWorkflow(migrated), []);
  assert.equal(migrated.links[0].targetPort, 'input');
  assert.throws(() => parseDiagram({ ...migrated, version: 99 }));
  const broken = structuredClone(migrated);
  broken.nodes[0].schemaVersion = 99 as 1;
  assert.throws(() => parseDiagram(broken));
  broken.nodes[0].schemaVersion = 1;
  broken.links[0].targetPort = 'not-a-port';
  assert.ok(validateWorkflow(broken).some((issue) => issue.message.includes('несуществующий')));
  const many = templateDiagram('perspectives');
  many.nodes[3] = { ...many.nodes[3], type: 'agent', config: makeNode('agent', 0, 0).config };
  for (const link of many.links.filter((link) => link.to === many.nodes[3].id)) link.targetPort = 'input';
  assert.ok(validateWorkflow(many).some((issue) => issue.message.includes('Сбор результатов')));
});

test(
  'a collector supplies both independent results to a single synthesis conversation',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    const prompts: string[] = [];
    faux.setResponses([
      (transcript) => {
        prompts.push(JSON.stringify(transcript));
        return fauxAssistantMessage('Общий вывод');
      },
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const graph = templateDiagram('perspectives');
      const synthesis = makeNode('agent', 1000, 0, 'Синтез');
      graph.nodes.splice(4, 0, synthesis);
      graph.links.at(-1)!.to = synthesis.id;
      graph.links.push(makeLink(synthesis.id, graph.nodes.at(-1)!.id));
      await runtime.save(graph, 0);
      const run = await settled(runtime, await runtime.start(graph.id, 1, 'Проверить идею', 'collect'));
      assert.equal(run.status, 'completed', run.error);
      assert.equal(run.output, 'Общий вывод');
      assert.equal(faux.state.callCount, 1);
      assert.match(prompts[0], /Возможности и желаемый результат/);
      assert.match(prompts[0], /Риски и предположения/);
      const collect = run.steps.find((step) => step.type === 'collect')!;
      assert.equal(collect.inputs?.length, 2);
      assert.equal(collect.artifact?.kind, 'bundle');
      assert.equal(collect.artifact?.items.length, 2);
      assert.equal(run.steps.filter((step) => step.nodeId === synthesis.id).length, 1);
      assert.equal(run.graph?.version, 3);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'nested inactive branches resolve without blocking a downstream collector',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    try {
      const graph = emptyDiagram();
      graph.nodes = [
        makeNode('input', 0, 0),
        makeNode('condition', 0, 0),
        makeNode('transform', 0, 0, 'Да'),
        makeNode('transform', 0, 0, 'Нет'),
        makeNode('collect', 0, 0),
        makeNode('output', 0, 0),
      ];
      graph.nodes[1].config.value = '?';
      graph.nodes[2].config.text = 'Выбрана первая ветвь';
      graph.nodes[3].config.text = 'Выбрана вторая ветвь';
      graph.links = [
        makeLink(graph.nodes[0].id, graph.nodes[1].id),
        makeLink(graph.nodes[1].id, graph.nodes[2].id, 'true'),
        makeLink(graph.nodes[1].id, graph.nodes[3].id, 'false'),
        makeLink(graph.nodes[2].id, graph.nodes[4].id, 'default', 'items'),
        makeLink(graph.nodes[3].id, graph.nodes[4].id, 'default', 'items'),
        makeLink(graph.nodes[4].id, graph.nodes[5].id),
      ];
      await runtime.save(graph, 0);
      for (const [input, expected] of [
        ['Вопрос?', 'первая'],
        ['Утверждение', 'вторая'],
      ]) {
        const run = await settled(runtime, await runtime.start(graph.id, 1, input, crypto.randomUUID()));
        assert.equal(run.status, 'completed', run.error);
        assert.match(run.output, new RegExp(expected));
        assert.equal(run.steps.filter((step) => step.status === 'skipped').length, 1);
        assert.equal(run.steps.find((step) => step.type === 'collect')?.inputs?.length, 1);
      }
    } finally {
      await runtime.close();
    }
  },
);

test(
  'collector state survives reopening while one upstream branch is sleeping',
  { timeout: 15000 },
  async (t) => {
    const path = await database(t);
    let runtime = await openRuntime(path);
    const graph = templateDiagram('perspectives');
    const delay = makeNode('wait', 500, 500);
    delay.config.seconds = 0.4;
    graph.nodes.push(delay);
    graph.links.find((link) => link.from === graph.nodes[2].id)!.to = delay.id;
    graph.links.find((link) => link.from === graph.nodes[2].id)!.targetPort = 'input';
    graph.links.push(makeLink(delay.id, graph.nodes[3].id, 'default', 'items'));
    try {
      await runtime.save(graph, 0);
      const started = await runtime.start(graph.id, 1, 'Сохранённый ввод', 'restart-collect');
      for (
        let i = 0;
        i < 200 &&
        !(await runtime.run(started.id)).steps.some(
          (step) => step.type === 'wait' && step.status === 'waiting',
        );
        i++
      )
        await new Promise((r) => setTimeout(r, 10));
      assert.ok(
        (await runtime.run(started.id)).steps.some(
          (step) => step.type === 'wait' && step.status === 'waiting',
        ),
      );
      await runtime.close();
      runtime = await openRuntime(path);
      const run = await settled(runtime, started);
      assert.equal(run.status, 'completed', run.error);
      assert.equal(run.steps.find((step) => step.type === 'collect')?.inputs?.length, 2);
      assert.equal(run.steps.filter((step) => step.type === 'transform').length, 2);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'human requests survive restart and accept an idempotent answer exactly once',
  { timeout: 15000 },
  async (t) => {
    const path = await database(t);
    let runtime = await openRuntime(path);
    try {
      const graph = approvalGraph();
      await runtime.save(graph, 0);
      const started = await runtime.start(graph.id, 1, 'Проверить вывод', 'approval');
      const paused = await waiting(runtime, started.id);
      assert.match(paused.pending!.prompt, /Проверить вывод/);
      await runtime.close();
      runtime = await openRuntime(path);
      const restored = await waiting(runtime, started.id);
      assert.equal(restored.pending!.id, paused.pending!.id);
      await Promise.all([
        runtime.answer(started.id, paused.pending!.id, 'true', 'Согласовано'),
        runtime.answer(started.id, paused.pending!.id, 'true', 'Согласовано'),
      ]);
      const run = await settled(runtime, started);
      assert.equal(run.status, 'completed', run.error);
      assert.match(run.output, /Согласовано/);
      assert.equal(run.decisions?.length, 1);
      assert.equal(
        run.steps.filter((step) => step.label === 'Принято' && step.status === 'completed').length,
        1,
      );
      assert.equal(run.steps.find((step) => step.label === 'Отклонено')?.status, 'skipped');
      await runtime.answer(started.id, paused.pending!.id, 'true', 'Согласовано');
      await assert.rejects(
        runtime.answer(started.id, paused.pending!.id, 'false', 'Нет'),
        (error) => error instanceof ApiError && error.status === 409,
      );
    } finally {
      await runtime.close();
    }
  },
);

test(
  'human timeout follows the No branch and a waiting run can be aborted',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    try {
      const graph = approvalGraph();
      graph.nodes[1].config.seconds = 0.1;
      await runtime.save(graph, 0);
      const run = await settled(runtime, await runtime.start(graph.id, 1, 'Истечёт', 'timeout'));
      assert.equal(run.status, 'completed', run.error);
      assert.equal(run.decisions?.[0].answer, 'false');
      assert.match(run.output, /Срок ответа истёк/);
      graph.nodes[1].config.seconds = 0;
      await runtime.save(graph, 1);
      const next = await waiting(runtime, (await runtime.start(graph.id, 2, 'Отменить', 'abort-human')).id);
      await runtime.stop(next.id);
      assert.equal((await runtime.run(next.id)).status, 'aborted');
      await assert.rejects(runtime.answer(next.id, next.pending!.id, 'true', ''), ApiError);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'replay reuses immutable upstream results, invalidates edited dependencies, and preserves parent runs',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    try {
      const graph = templateDiagram('perspectives');
      await runtime.save(graph, 0);
      const original = await settled(runtime, await runtime.start(graph.id, 1, 'Одна задача', 'parent'));
      const outputId = graph.nodes.at(-1)!.id;
      graph.nodes.at(-1)!.config.text = 'Новая формулировка:\n{{previous}}';
      await runtime.save(graph, 1);
      const replay = await settled(
        runtime,
        await runtime.start(graph.id, 2, original.input, 'replay', { runId: original.id, nodeId: outputId }),
      );
      assert.equal(replay.status, 'completed', replay.error);
      assert.equal(replay.parentRunId, original.id);
      assert.equal(replay.steps.filter((step) => step.reusedFrom).length, 4);
      assert.match(replay.output, /Новая формулировка/);
      assert.deepEqual(await runtime.run(original.id), original);
      graph.nodes[1].config.text = 'Изменённый аргумент';
      await runtime.save(graph, 2);
      const changed = await settled(
        runtime,
        await runtime.start(graph.id, 3, original.input, 'edited', { runId: original.id, nodeId: outputId }),
      );
      assert.equal(changed.steps.filter((step) => step.reusedFrom).length, 2);
      assert.match(changed.output, /Изменённый аргумент/);
    } finally {
      await runtime.close();
    }
  },
);
