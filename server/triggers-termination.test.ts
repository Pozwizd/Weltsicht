import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import {
  emptyDiagram,
  isWithinScheduleWindow,
  makeLink,
  makeNode,
  parseDiagram,
  validateWorkflow,
  type PublishedRunResponse,
  type RunState,
} from '../shared/workflow.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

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

function makeCyclicAgentGraph() {
  const graph = emptyDiagram();
  const input = makeNode('input', 0, 0, 'Старт');
  const agent = makeNode('agent', 240, 0, 'Циклический агент');
  agent.config.provider = 'openai';
  agent.config.model = 'gpt-6-sol';
  agent.config.prompt = 'Задача: {{input}}\nПред: {{previous}}';
  const cond = makeNode('condition', 520, 0, 'Готово?');
  cond.config.operator = 'equals';
  cond.config.value = 'NEVER_MATCH';
  cond.config.maxIterations = 10;
  const out = makeNode('output', 800, 0, 'Итог');
  out.config.text = '{{previous}}';
  graph.nodes = [input, agent, cond, out];
  graph.links = [
    makeLink(input.id, agent.id),
    makeLink(agent.id, cond.id),
    makeLink(cond.id, out.id, 'true'),
    { ...makeLink(cond.id, agent.id, 'false'), loop: true, dashed: true, label: 'Повтор' },
  ];
  return graph;
}

test(
  'cyclic agent auto-terminates gracefully on goal_reached, max_tokens and max_loops, or fails on onLimit=failed',
  { timeout: 20000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      () => fauxAssistantMessage('{"done":false,"step":1}'),
      () => fauxAssistantMessage('{"done":true,"answer":"goal achieved"}'),
      () => fauxAssistantMessage('ответ шага по бюджету токенов'),
      () => fauxAssistantMessage('ответ цикла 1'),
      () => fauxAssistantMessage('ответ цикла 2'),
      () => fauxAssistantMessage('ответ с лимитом failed'),
      () => fauxAssistantMessage('второй ответ с лимитом failed'),
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const gGoal = makeCyclicAgentGraph();
      gGoal.stopPolicy = {
        goalOperator: 'json_path',
        goalValue: 'done=true',
        maxLoops: 6,
        onLimit: 'completed',
      };
      assert.deepEqual(validateWorkflow(gGoal), []);
      const sGoal = await runtime.save(gGoal, 0);
      const rGoal = await settle(
        runtime,
        await runtime.start(gGoal.id, sGoal.revision, 'Цикл до цели', crypto.randomUUID()),
      );
      assert.equal(rGoal.status, 'completed');
      assert.equal(rGoal.stopReason?.kind, 'goal_reached');
      assert.match(rGoal.output, /goal achieved/);

      const gTokens = makeCyclicAgentGraph();
      gTokens.stopPolicy = { maxTokens: 1, maxLoops: 5, onLimit: 'completed' };
      const sTokens = await runtime.save(gTokens, 0);
      const rTokens = await settle(
        runtime,
        await runtime.start(gTokens.id, sTokens.revision, 'Бюджет токенов', crypto.randomUUID()),
      );
      assert.equal(rTokens.status, 'completed');
      assert.equal(rTokens.stopReason?.kind, 'max_tokens');
      assert.match(rTokens.output, /бюджету токенов/);

      const gLoopsOk = makeCyclicAgentGraph();
      gLoopsOk.stopPolicy = { maxLoops: 2, onLimit: 'completed' };
      const sLoopsOk = await runtime.save(gLoopsOk, 0);
      const rLoopsOk = await settle(
        runtime,
        await runtime.start(gLoopsOk.id, sLoopsOk.revision, 'Лимит циклов мягко', crypto.randomUUID()),
      );
      assert.equal(rLoopsOk.status, 'completed');
      assert.equal(rLoopsOk.stopReason?.kind, 'max_loops');
      assert.equal(rLoopsOk.output, 'ответ цикла 2');

      const gLoopsFail = makeCyclicAgentGraph();
      gLoopsFail.stopPolicy = { maxLoops: 2, onLimit: 'failed' };
      const sLoopsFail = await runtime.save(gLoopsFail, 0);
      const rLoopsFail = await settle(
        runtime,
        await runtime.start(gLoopsFail.id, sLoopsFail.revision, 'Лимит циклов жёстко', crypto.randomUUID()),
      );
      assert.equal(rLoopsFail.status, 'failed');
      assert.equal(rLoopsFail.stopReason?.kind, 'max_loops');
    } finally {
      await runtime.close();
    }
  },
);

test(
  'isWithinScheduleWindow enforces hours & days and schedule auto-stops on output match, maxRuns, and failures',
  { timeout: 15000 },
  async (t) => {
    const mondayMorning = new Date(2026, 3, 6, 8, 30, 0).getTime(); // Mon 08:30 local
    const mondayWork = new Date(2026, 3, 6, 10, 30, 0).getTime(); // Mon 10:30 local
    const tuesdayWork = new Date(2026, 3, 7, 10, 30, 0).getTime(); // Tue 10:30 local
    const overnightEarly = new Date(2026, 3, 6, 23, 0, 0).getTime();
    const overnightLate = new Date(2026, 3, 6, 4, 0, 0).getTime();
    const overnightMidday = new Date(2026, 3, 6, 14, 0, 0).getTime();

    assert.equal(
      isWithinScheduleWindow({ activeDays: [1, 3], windowStartHour: 9, windowEndHour: 18 }, mondayMorning),
      false,
    );
    assert.equal(
      isWithinScheduleWindow({ activeDays: [1, 3], windowStartHour: 9, windowEndHour: 18 }, tuesdayWork),
      false,
    );
    assert.equal(
      isWithinScheduleWindow({ activeDays: [1, 3], windowStartHour: 9, windowEndHour: 18 }, mondayWork),
      true,
    );
    assert.equal(isWithinScheduleWindow({ windowStartHour: 22, windowEndHour: 6 }, overnightEarly), true);
    assert.equal(isWithinScheduleWindow({ windowStartHour: 22, windowEndHour: 6 }, overnightLate), true);
    assert.equal(isWithinScheduleWindow({ windowStartHour: 22, windowEndHour: 6 }, overnightMidday), false);

    const runtime = await openRuntime(await database(t), undefined, { scheduleTickMs: 0 });
    try {
      const wf = emptyDiagram();
      const input = makeNode('input', 0, 0);
      const out = makeNode('output', 260, 0);
      out.config.text = 'Результат: {{input}}';
      wf.nodes = [input, out];
      wf.links = [makeLink(input.id, out.id)];
      await runtime.save(wf, 0);

      const schedGoal = await runtime.saveSchedule({
        workflowId: wf.id,
        input: 'FINAL_SIGNAL',
        intervalMinutes: 5,
        stopOutputOperator: 'contains',
        stopWhenOutputMatches: 'FINAL_SIGNAL',
      });
      const resGoal = await runtime.triggerSchedule(schedGoal.id);
      assert.equal(resGoal.schedule.enabled, false);
      assert.equal(resGoal.schedule.stoppedReason, 'goal_reached');

      const mondayStart = mondayWork + 60 * 60_000;
      const schedWin = await runtime.saveSchedule({
        workflowId: wf.id,
        input: 'ok',
        intervalMinutes: 1,
        windowStartHour: new Date(mondayStart).getHours(),
        windowEndHour: (new Date(mondayStart).getHours() + 2) % 24,
        maxRuns: 1,
      });
      const outside = await runtime.tickSchedules(schedWin.nextRunAt + 24 * 60 * 60 * 1000);
      // Either inside or outside depending on wall clock; verify deterministic future timestamp in window:
      const futureInWindow = new Date(Date.now() + 20 * 60_000);
      futureInWindow.setHours(new Date(mondayStart).getHours(), 5, 0, 0);
      if (futureInWindow.getTime() < schedWin.nextRunAt) {
        futureInWindow.setDate(futureInWindow.getDate() + 1);
      }
      const futureOutWindow = new Date(futureInWindow.getTime());
      futureOutWindow.setHours((new Date(mondayStart).getHours() + 4) % 24, 5, 0, 0);
      assert.equal(typeof outside, 'number');
      const countOut = await runtime.tickSchedules(futureOutWindow.getTime());
      assert.equal(countOut, 0);
      const countIn = await runtime.tickSchedules(futureInWindow.getTime() + 10_000);
      assert.equal(countIn, 1);

      const after = (await runtime.listSchedules(wf.id)).find((s) => s.id === schedWin.id)!;
      assert.equal(after.enabled, false);
      assert.equal(after.stoppedReason, 'max_runs');
      assert.equal(after.runCount, 1);

      const failWf = emptyDiagram();
      const fIn = makeNode('input', 0, 0);
      const fAgent = makeNode('agent', 240, 0);
      fAgent.config.provider = 'anthropic';
      fAgent.config.model = 'missing-model';
      const fOut = makeNode('output', 500, 0);
      failWf.nodes = [fIn, fAgent, fOut];
      failWf.links = [makeLink(fIn.id, fAgent.id), makeLink(fAgent.id, fOut.id)];
      await runtime.save(failWf, 0);
      const schedFail = await runtime.saveSchedule({
        workflowId: failWf.id,
        input: 'fail test',
        intervalMinutes: 1,
        stopOnConsecutiveFailures: 2,
      });
      await assert.rejects(runtime.triggerSchedule(schedFail.id));
      await assert.rejects(runtime.triggerSchedule(schedFail.id));
      const failedAfter = (await runtime.listSchedules(failWf.id)).find((s) => s.id === schedFail.id)!;
      assert.equal(failedAfter.enabled, false);
      assert.equal(failedAfter.stoppedReason, 'consecutive_failures');
      assert.equal(failedAfter.consecutiveFailures, 2);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'published webhook trigger filters incoming JSON payloads by json_path and formats inputTemplate',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('No port');
    const base = `http://127.0.0.1:${addr.port}/api`;
    try {
      const wf = emptyDiagram();
      const input = makeNode('input', 0, 0);
      const out = makeNode('output', 260, 0);
      out.config.text = '{{input}}';
      wf.nodes = [input, out];
      wf.links = [makeLink(input.id, out.id)];
      await runtime.save(wf, 0);

      const pub = await runtime.publishWorkflow({
        slug: 'deploy-hook',
        workflowId: wf.id,
        requireAuth: false,
        triggerOperator: 'json_path',
        triggerValue: 'event=deploy',
        inputTemplate: 'Deploy payload: {{payload}}',
      });
      const parsedBack = parseDiagram(JSON.parse(JSON.stringify(wf)));
      assert.equal(parsedBack.nodes.length, 2);
      assert.equal(pub.endpoint.triggerOperator, 'json_path');
      assert.equal(pub.endpoint.triggerValue, 'event=deploy');

      const skipRes = await fetch(`${base}/published/deploy-hook/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payload: { event: 'ping' } }),
      });
      assert.equal(skipRes.status, 200);
      const skippedBody = (await skipRes.json()) as PublishedRunResponse;
      assert.equal(skippedBody.skipped, true);
      assert.equal(skippedBody.runId, '');

      const hitRes = await fetch(`${base}/published/deploy-hook/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payload: { event: 'deploy', env: 'prod' } }),
      });
      assert.equal(hitRes.status, 200);
      const hitBody = (await hitRes.json()) as PublishedRunResponse;
      assert.equal(hitBody.skipped, undefined);
      assert.equal(hitBody.status, 'completed');
      assert.equal(hitBody.output, 'Deploy payload: {"event":"deploy","env":"prod"}');

      const endpoints = await runtime.listPublished();
      assert.equal(endpoints.find((e) => e.slug === 'deploy-hook')?.callCount, 1);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);
