import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { makeLink, makeNode } from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import type { RunState, WorkflowSchedule } from '../shared/workflow.js';
import { openRuntime } from './runtime.js';
import { createApi } from './http.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/schedules-${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of ['', '-wal', '-shm', '.auth', '.knowledge', '.mcp.json']) {
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
    }
  });
  return path;
}

async function listen(runtime: Awaited<ReturnType<typeof openRuntime>>) {
  const server = createApi(runtime);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  return { server, base: `http://127.0.0.1:${address.port}/api` };
}

test(
  'persists ScheduleDoc across SQLite reopen, triggers due intervals safely, supports pause/manual run, and cascades workflow delete',
  { timeout: 15000 },
  async (t) => {
    const dbPath = await database(t);
    const starter = templateDiagram('starter');
    const approvalGraph = templateDiagram('starter');
    approvalGraph.id = `sched-approval-${crypto.randomUUID()}`;
    const approval = makeNode('approval', 440, 240);
    approval.config.seconds = 0;
    approvalGraph.nodes[1] = approval;
    approvalGraph.links = [
      makeLink(approvalGraph.nodes[0].id, approval.id),
      makeLink(approval.id, approvalGraph.nodes[2].id, 'default', 'true'),
      makeLink(approval.id, approvalGraph.nodes[2].id, 'default', 'false'),
    ];

    let scheduleId = '';

    const runtime1 = await openRuntime(dbPath, undefined, { scheduleTickMs: 0 });
    const { server: server1, base: base1 } = await listen(runtime1);
    try {
      await runtime1.save(starter, 0);
      await runtime1.save(approvalGraph, 0);

      // Unlimited approval timeout rejected (422)
      const badApproval = await fetch(`${base1}/schedules`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflowId: approvalGraph.id, input: 'Запуск', intervalMinutes: 5 }),
      });
      assert.equal(badApproval.status, 422);

      // Invalid interval rejected (400)
      const badInterval = await fetch(`${base1}/schedules`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflowId: starter.id, input: 'Запуск', intervalMinutes: 0 }),
      });
      assert.equal(badInterval.status, 400);

      // Create valid schedule
      const createRes = await fetch(`${base1}/schedules`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflowId: starter.id, input: 'Регулярная задача', intervalMinutes: 15 }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as WorkflowSchedule;
      scheduleId = created.id;
      assert.equal(created.workflowId, starter.id);
      assert.equal(created.intervalMinutes, 15);
      assert.equal(created.enabled, true);
      assert.equal(created.runCount, 0);

      // Trigger manually via HTTP
      const runNowRes = await fetch(`${base1}/schedules/${scheduleId}/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(runNowRes.status, 200);
      const triggered = (await runNowRes.json()) as { schedule: WorkflowSchedule; run: RunState };
      assert.equal(triggered.schedule.runCount, 1);
      assert.equal(triggered.schedule.lastStatus, 'completed');
      assert.ok(triggered.schedule.lastRunId);
      assert.match(triggered.run.output, /Регулярная задача/);

      // Automatic due tick advances runCount & nextRunAt
      const ranDue = await runtime1.tickSchedules(triggered.schedule.nextRunAt + 1000);
      assert.equal(ranDue, 1);
      const afterTick = (await runtime1.listSchedules(starter.id))[0];
      assert.equal(afterTick.runCount, 2);

      // Pause via PUT and verify tick skips it
      const pauseRes = await fetch(`${base1}/schedules/${scheduleId}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          workflowId: starter.id,
          input: 'Регулярная задача',
          intervalMinutes: 15,
          enabled: false,
        }),
      });
      assert.equal(pauseRes.status, 200);
      const paused = (await pauseRes.json()) as WorkflowSchedule;
      assert.equal(paused.enabled, false);
      const skippedTick = await runtime1.tickSchedules(paused.nextRunAt + 60_000);
      assert.equal(skippedTick, 0);
    } finally {
      server1.close();
      server1.closeAllConnections();
      await runtime1.close();
    }

    // Reopen SQLite: schedule persists, delete endpoint removes it (404 on repeat)
    const runtime2 = await openRuntime(dbPath, undefined, { scheduleTickMs: 0 });
    const { server: server2, base: base2 } = await listen(runtime2);
    try {
      const listRes = await fetch(`${base2}/schedules?workflowId=${encodeURIComponent(starter.id)}`);
      assert.equal(listRes.status, 200);
      const list = (await listRes.json()) as WorkflowSchedule[];
      assert.equal(list.length, 1);
      assert.equal(list[0].id, scheduleId);
      assert.equal(list[0].runCount, 2);
      assert.equal(list[0].enabled, false);

      // Also test cascade delete when removing workflow
      const cascadeSched = await runtime2.saveSchedule({
        workflowId: starter.id,
        input: 'Каскадное удаление',
        intervalMinutes: 30,
      });
      const delSchedRes = await fetch(`${base2}/schedules/${scheduleId}`, { method: 'DELETE' });
      assert.equal(delSchedRes.status, 200);
      const delMissing = await fetch(`${base2}/schedules/${scheduleId}`, { method: 'DELETE' });
      assert.equal(delMissing.status, 404);

      await runtime2.deleteWorkflow(starter.id);
      const afterCascade = await runtime2.listSchedules();
      assert.equal(
        afterCascade.some((item) => item.id === cascadeSched.id),
        false,
      );
    } finally {
      server2.close();
      server2.closeAllConnections();
      await runtime2.close();
    }
  },
);
