import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxProvider, fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
import {
  connectionIssue,
  emptyDiagram,
  layoutDiagram,
  makeLink,
  makeNode,
  parseDiagram,
  validateWorkflow,
} from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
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
    for (const suffix of ['', '-wal', '-shm', '.auth', '.knowledge', '.mcp.json']) {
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
    if (run.status === 'waiting' && run.pending && !run.pending.answer) return run;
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

test(
  'executes independent branches in parallel and cancels siblings fail-fast on branch failure',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    try {
      const parallel = emptyDiagram();
      parallel.nodes = [
        makeNode('input', 0, 0),
        makeNode('wait', 200, 0, 'Ветвь 1'),
        makeNode('wait', 200, 120, 'Ветвь 2'),
        makeNode('wait', 200, 240, 'Ветвь 3'),
        makeNode('collect', 500, 120),
        makeNode('output', 800, 120),
      ];
      for (const index of [1, 2, 3]) parallel.nodes[index].config.seconds = 0.35;
      parallel.links = [
        makeLink(parallel.nodes[0].id, parallel.nodes[1].id),
        makeLink(parallel.nodes[0].id, parallel.nodes[2].id),
        makeLink(parallel.nodes[0].id, parallel.nodes[3].id),
        makeLink(parallel.nodes[1].id, parallel.nodes[4].id, 'default', 'items'),
        makeLink(parallel.nodes[2].id, parallel.nodes[4].id, 'default', 'items'),
        makeLink(parallel.nodes[3].id, parallel.nodes[4].id, 'default', 'items'),
        makeLink(parallel.nodes[4].id, parallel.nodes[5].id),
      ];
      await runtime.save(parallel, 0);
      const startedAt = Date.now();
      const started = await runtime.start(parallel.id, 1, 'Параллельный тест', 'parallel-waits');
      let allWaiting = false;
      for (let i = 0; i < 100; i++) {
        const snapshot = await runtime.run(started.id);
        if (snapshot.steps.filter((step) => step.type === 'wait' && step.status === 'waiting').length === 3) {
          allWaiting = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.ok(allWaiting, 'all three wait branches should enter waiting simultaneously');
      const finished = await settled(runtime, started);
      assert.equal(finished.status, 'completed', finished.error);
      assert.equal(finished.steps.find((step) => step.type === 'collect')?.inputs?.length, 3);
      assert.ok(Date.now() - startedAt < 950);
    } finally {
      await runtime.close();
    }

    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([() => fauxAssistantMessage('')]);
    const models = createModels();
    models.setProvider(faux.provider);
    const failRuntime = await openRuntime(await database(t), models);
    try {
      const failing = emptyDiagram();
      failing.nodes = [
        makeNode('input', 0, 0),
        makeNode('wait', 200, 0, 'Долгое ожидание'),
        makeNode('agent', 200, 150, 'Пустой ответ'),
        makeNode('collect', 500, 80),
        makeNode('output', 800, 80),
      ];
      failing.nodes[1].config.seconds = 60;
      failing.links = [
        makeLink(failing.nodes[0].id, failing.nodes[1].id),
        makeLink(failing.nodes[0].id, failing.nodes[2].id),
        makeLink(failing.nodes[1].id, failing.nodes[3].id, 'default', 'items'),
        makeLink(failing.nodes[2].id, failing.nodes[3].id, 'default', 'items'),
        makeLink(failing.nodes[3].id, failing.nodes[4].id),
      ];
      await failRuntime.save(failing, 0);
      const startedAt = Date.now();
      const failed = await settled(
        failRuntime,
        await failRuntime.start(failing.id, 1, 'Сбой одной ветви', 'parallel-failfast'),
      );
      assert.equal(failed.status, 'failed');
      assert.match(failed.error, /без текстового ответа/);
      assert.equal(failed.steps.find((step) => step.type === 'wait')?.status, 'aborted');
      assert.equal(failed.steps.find((step) => step.type === 'agent')?.status, 'failed');
      assert.ok(Date.now() - startedAt < 3000);
    } finally {
      await failRuntime.close();
    }
  },
);

test(
  'streams partial AI node output to RunDoc while generation is running',
  { timeout: 15000 },
  async (t) => {
    const longAnswer = Array.from({ length: 40 }, (_, i) => `фрагмент-${i + 1}`).join(' ');
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 40 });
    faux.setResponses([() => fauxAssistantMessage(longAnswer)]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const graph = emptyDiagram();
      graph.nodes = [
        makeNode('input', 0, 0),
        makeNode('agent', 300, 0, 'Аналитик'),
        makeNode('output', 600, 0),
      ];
      graph.links = [
        makeLink(graph.nodes[0].id, graph.nodes[1].id),
        makeLink(graph.nodes[1].id, graph.nodes[2].id),
      ];
      await runtime.save(graph, 0);
      const started = await runtime.start(graph.id, 1, 'Стриминг ответа', 'stream-test');
      const watch = await runtime.watch(started.id);
      const partials: string[] = [];
      watch.start(async (call) => {
        if (call.kind !== 'value' || call.retired) return;
        const agentStep = call.value.steps.find((step) => step.type === 'agent');
        if (agentStep?.status === 'running' && agentStep.output) partials.push(agentStep.output);
      });
      try {
        const run = await settled(runtime, started);
        assert.equal(run.status, 'completed', run.error);
        assert.equal(run.output, longAnswer);
        assert.ok(partials.length > 0, 'expected at least one intermediate partial output');
        assert.ok(
          partials.some((text) => text.length < longAnswer.length),
          'expected streamed partial text before final answer',
        );
      } finally {
        await watch.stop();
      }
    } finally {
      await runtime.close();
    }
  },
);

test(
  'human review edits draft text, tracks editedByHuman, and enforces idempotency for output',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    try {
      const graph = approvalGraph();
      graph.nodes[2].config.text = 'Итог: {{previous}}';
      await runtime.save(graph, 0);
      const started = await runtime.start(graph.id, 1, 'Черновик от AI', 'human-edit');
      const paused = await waiting(runtime, started.id);
      assert.equal(paused.pending?.draft, 'Черновик от AI');
      await runtime.answer(started.id, paused.pending!.id, 'true', 'Принято', 'Исправленный человеком текст');
      await runtime.answer(started.id, paused.pending!.id, 'true', 'Принято', 'Исправленный человеком текст');
      const done = await settled(runtime, started);
      assert.equal(done.status, 'completed', done.error);
      assert.equal(done.output, 'Итог: Исправленный человеком текст\n\nКомментарий: Принято');
      const approvalStep = done.steps.find((s) => s.type === 'approval');
      assert.equal(approvalStep?.editedByHuman, true);
      assert.equal(done.decisions?.[0].edited, true);
      await runtime.answer(started.id, paused.pending!.id, 'true', 'Принято', 'Исправленный человеком текст');
      await assert.rejects(
        runtime.answer(started.id, paused.pending!.id, 'true', 'Принято', 'Другой текст'),
        (error) => error instanceof ApiError && error.status === 409,
      );
    } finally {
      await runtime.close();
    }
  },
);

test(
  'passes thinkingLevel to provider and aggregates token usage excluding reused steps on replay',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    const reasonings: Array<string | undefined> = [];
    faux.setResponses([
      (_transcript, options) => {
        reasonings.push(options?.reasoning);
        return fauxAssistantMessage('Первый детальный ответ модели');
      },
      (_transcript, options) => {
        reasonings.push(options?.reasoning);
        return fauxAssistantMessage('Второй детальный ответ после правки');
      },
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const graph = emptyDiagram();
      graph.nodes = [
        makeNode('input', 0, 0),
        makeNode('agent', 300, 0, 'Аналитик'),
        makeNode('output', 600, 0),
      ];
      graph.nodes[1].config.thinkingLevel = 'high';
      graph.links = [
        makeLink(graph.nodes[0].id, graph.nodes[1].id),
        makeLink(graph.nodes[1].id, graph.nodes[2].id),
      ];
      await runtime.save(graph, 0);
      const first = await settled(runtime, await runtime.start(graph.id, 1, 'Сложная задача', 'usage-1'));
      assert.equal(first.status, 'completed', first.error);
      assert.equal(reasonings[0], 'high');
      const agentStep = first.steps.find((s) => s.type === 'agent')!;
      assert.ok((agentStep.usage?.totalTokens ?? 0) > 0);
      assert.equal(first.usage?.totalTokens, agentStep.usage?.totalTokens);

      graph.nodes[2].config.text = 'Обёрнуто: {{previous}}';
      await runtime.save(graph, 1);
      const replay = await settled(
        runtime,
        await runtime.start(graph.id, 2, first.input, 'usage-replay', {
          runId: first.id,
          nodeId: graph.nodes[2].id,
        }),
      );
      assert.equal(replay.status, 'completed', replay.error);
      assert.equal(faux.state.callCount, 1);
      assert.equal(replay.usage, undefined);

      graph.nodes[1].config.instructions = 'Обновлённая инструкция';
      await runtime.save(graph, 2);
      const second = await settled(
        runtime,
        await runtime.start(graph.id, 3, first.input, 'usage-2', {
          runId: first.id,
          nodeId: graph.nodes[1].id,
        }),
      );
      assert.equal(second.status, 'completed', second.error);
      assert.equal(faux.state.callCount, 2);
      assert.equal(reasonings[1], 'high');
      assert.ok((second.usage?.totalTokens ?? 0) > 0);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'executes bounded Verify-Fix loop across iterations and exits cleanly when condition passes',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    const seenPrompts: string[] = [];
    let attempt = 0;
    faux.setResponses([
      (transcript) => {
        attempt += 1;
        const userText = transcript.messages
          .filter((m) => m.role === 'user')
          .map((m) => (typeof m.content === 'string' ? m.content : ''))
          .join('\n');
        seenPrompts.push(userText);
        return fauxAssistantMessage('FAIL: нужно добавить проверку краевого случая');
      },
      (transcript) => {
        attempt += 1;
        const userText = transcript.messages
          .filter((m) => m.role === 'user')
          .map((m) => (typeof m.content === 'string' ? m.content : ''))
          .join('\n');
        seenPrompts.push(userText);
        return fauxAssistantMessage('PASS: все проверки пройдены');
      },
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const graph = emptyDiagram();
      const input = makeNode('input', 80, 240);
      const worker = makeNode('agent', 360, 240, 'Исполнитель');
      worker.config.instructions = 'Решай задачу и учитывай замечания.';
      worker.config.prompt = 'Задача: {{input}}\nВход: {{previous}}';
      const cond = makeNode('condition', 640, 240, 'Проверка');
      cond.config.source = 'previous';
      cond.config.operator = 'contains';
      cond.config.value = 'PASS';
      cond.config.maxIterations = 3;
      const out = makeNode('output', 920, 140, 'Итог');
      out.config.text = 'Готово: {{previous}}';
      graph.nodes = [input, worker, cond, out];
      graph.links = [
        makeLink(input.id, worker.id),
        makeLink(worker.id, cond.id),
        makeLink(cond.id, out.id, 'true'),
        { ...makeLink(cond.id, worker.id, 'false'), loop: true, dashed: true, label: 'Повтор' },
      ];
      assert.deepEqual(validateWorkflow(graph), []);
      await runtime.save(graph, 0);

      const run = await settled(runtime, await runtime.start(graph.id, 1, 'Написать валидатор', 'loop-pass'));
      assert.equal(run.status, 'completed', run.error);
      assert.equal(attempt, 2);
      const agentSteps = run.steps.filter((step) => step.nodeId === worker.id);
      assert.equal(agentSteps.length, 2);
      assert.deepEqual(
        agentSteps.map((s) => s.iteration),
        [1, 2],
      );
      assert.match(seenPrompts[1], /FAIL: нужно добавить проверку краевого случая/);
      assert.match(run.output, /PASS: все проверки пройдены/);
      const sumAgentTokens = agentSteps.reduce((acc, s) => acc + (s.usage?.totalTokens ?? 0), 0);
      assert.ok(sumAgentTokens > 0);
      assert.equal(run.usage?.totalTokens, sumAgentTokens);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'enforces maxIterations cap, supports approval loop back-edge, validates loop rules, and lays out loop graphs cleanly',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      () => fauxAssistantMessage('FAIL: ошибка 1'),
      () => fauxAssistantMessage('FAIL: ошибка 2'),
      () => fauxAssistantMessage('FAIL: не должно вызываться'),
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const capGraph = emptyDiagram();
      const input = makeNode('input', 80, 240);
      const worker = makeNode('agent', 360, 240, 'Исполнитель');
      const cond = makeNode('condition', 640, 240, 'Проверка');
      cond.config.source = 'previous';
      cond.config.operator = 'contains';
      cond.config.value = 'PASS';
      cond.config.maxIterations = 2;
      const out = makeNode('output', 920, 140);
      capGraph.nodes = [input, worker, cond, out];
      capGraph.links = [
        makeLink(input.id, worker.id),
        makeLink(worker.id, cond.id),
        makeLink(cond.id, out.id, 'true'),
        { ...makeLink(cond.id, worker.id, 'false'), loop: true, dashed: true },
      ];
      await runtime.save(capGraph, 0);
      const capped = await settled(runtime, await runtime.start(capGraph.id, 1, 'Сделай фикс', 'loop-cap'));
      assert.equal(capped.status, 'failed');
      assert.match(capped.error, /Достигнут лимит итераций цикла \(2\)/);
      const workerSteps = capped.steps.filter((s) => s.nodeId === worker.id);
      assert.equal(workerSteps.length, 2);

      // Approval loop back-edge
      const apprGraph = emptyDiagram();
      const aInput = makeNode('input', 80, 240);
      const aTransform = makeNode('transform', 360, 240, 'Правка');
      aTransform.config.text = 'Черновик: {{previous}}';
      const aApproval = makeNode('approval', 640, 240, 'Ревью');
      aApproval.config.text = 'Проверка:\n{{previous}}';
      aApproval.config.seconds = 0;
      aApproval.config.maxIterations = 2;
      const aOut = makeNode('output', 920, 140);
      aOut.config.text = 'Финал: {{previous}}';
      apprGraph.nodes = [aInput, aTransform, aApproval, aOut];
      apprGraph.links = [
        makeLink(aInput.id, aTransform.id),
        makeLink(aTransform.id, aApproval.id),
        makeLink(aApproval.id, aOut.id, 'true'),
        { ...makeLink(aApproval.id, aTransform.id, 'false'), loop: true, dashed: true },
      ];
      await runtime.save(apprGraph, 0);
      const started = await runtime.start(apprGraph.id, 1, 'Старт', 'approval-loop');
      const pause1 = await waiting(runtime, started.id);
      await runtime.answer(started.id, pause1.pending!.id, 'false', 'Нужно исправить детали');
      const pause2 = await waiting(runtime, started.id);
      assert.notEqual(pause2.pending!.id, pause1.pending!.id);
      assert.match(pause2.pending!.prompt, /Нужно исправить детали/);
      await runtime.answer(started.id, pause2.pending!.id, 'true', 'Принято');
      const completed = await settled(runtime, started);
      assert.equal(completed.status, 'completed', completed.error);
      assert.equal(completed.steps.filter((s) => s.nodeId === aTransform.id).length, 2);

      // Validation rules & layoutDiagram on verify_fix
      const verifyTemplate = templateDiagram('verify_fix');
      const roundTripped = parseDiagram(JSON.parse(JSON.stringify(verifyTemplate)));
      assert.equal(roundTripped.links.filter((l) => l.loop).length, 1);
      assert.deepEqual(validateWorkflow(roundTripped), []);

      const laidOut = layoutDiagram(roundTripped);
      for (const link of laidOut.links.filter((l) => !l.loop)) {
        const from = laidOut.nodes.find((n) => n.id === link.from)!;
        const to = laidOut.nodes.find((n) => n.id === link.to)!;
        assert.ok(from.x < to.x, `expected ${from.label} left of ${to.label}`);
      }

      const invalidCycle = emptyDiagram();
      const cIn = makeNode('input', 0, 0);
      const cA1 = makeNode('agent', 200, 0, 'A1');
      const cA2 = makeNode('agent', 400, 0, 'A2');
      const cOut = makeNode('output', 600, 0);
      invalidCycle.nodes = [cIn, cA1, cA2, cOut];
      invalidCycle.links = [makeLink(cIn.id, cA1.id), makeLink(cA1.id, cA2.id), makeLink(cA2.id, cOut.id)];
      assert.ok(
        connectionIssue(invalidCycle, { ...makeLink(cA2.id, cA1.id), loop: true }),
        'must reject loop edge from non-branch node',
      );
      assert.ok(
        connectionIssue(invalidCycle, makeLink(cA2.id, cA1.id)),
        'must reject cycle without branch loop',
      );

      // Reject double loop edge from same branch node
      const doubleLoopGraph = structuredClone(capGraph);
      assert.ok(
        connectionIssue(doubleLoopGraph, { ...makeLink(cond.id, worker.id, 'true'), loop: true }),
        'must reject second loop edge on same branch node',
      );
      assert.equal(
        connectionIssue(capGraph, capGraph.links.find((l) => l.loop)!),
        null,
        'valid loop back-edge should have no issue',
      );
    } finally {
      await runtime.close();
    }
  },
);
