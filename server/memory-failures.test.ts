import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { emptyDiagram, makeLink, makeMemoryLink, makeNode, type RunState } from '../shared/workflow.js';
import { openRuntime } from './runtime.js';

async function testDb(t: TestContext, tag: string) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/memfail-${tag}-${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of [
      '',
      '-wal',
      '-shm',
      '.auth',
      '.knowledge',
      '.mcp.json',
      '.memory-connections.json',
      '.wiki',
    ]) {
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

test('memory tools report an error instead of success when the external memory answers HTTP 503', async (t) => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    calls.push(String(input instanceof Request ? input.url : input));
    return new Response(JSON.stringify({ error: 'unavailable' }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  };

  const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
  faux.setResponses([
    () =>
      fauxAssistantMessage([fauxToolCall('hindsight_retain', { fact: 'Пользователь любит краткость' })], {
        stopReason: 'toolUse',
      }),
    () =>
      fauxAssistantMessage([fauxToolCall('custom_memory_store', { fact: 'Команда выбрала SQLite' })], {
        stopReason: 'toolUse',
      }),
    () => fauxAssistantMessage('Готово'),
  ]);
  const models = createModels();
  models.setProvider(faux.provider);

  const db = await testDb(t, 'tools');
  const runtime = await openRuntime(db, models, { fetchImpl });
  t.after(() => runtime.close());
  await runtime.saveMemoryConnection('hs-down', {
    backend: 'hindsight',
    url: 'http://127.0.0.1:18081',
    namespace: 'bank',
  });
  await runtime.saveMemoryConnection('hook-down', {
    backend: 'http_webhook',
    url: 'http://127.0.0.1:18082',
    namespace: 'team',
  });

  const wf = emptyDiagram();
  const nIn = makeNode('input', 80, 240);
  const state = makeNode('memory_state', 520, 60, 'State & Ledger');
  const exp = makeNode('memory_experiential', 80, 60, 'Hindsight');
  exp.config.memoryBackend = 'hindsight';
  exp.config.memoryConnectionId = 'hs-down';
  const hook = makeNode('memory_custom', 300, 60, 'Webhook');
  hook.config.memoryBackend = 'http_webhook';
  hook.config.memoryConnectionId = 'hook-down';
  const ag = makeNode('agent', 360, 240);
  ag.config.provider = 'openai';
  ag.config.model = 'gpt-6-sol';
  const out = makeNode('output', 640, 240);
  wf.nodes = [nIn, state, exp, hook, ag, out];
  wf.links = [
    makeLink(nIn.id, ag.id),
    makeLink(ag.id, out.id),
    makeMemoryLink(state.id, ag.id, 'memory_state', ['onAfterStep']),
    makeMemoryLink(exp.id, ag.id, 'memory_experiential', ['stepTools']),
    makeMemoryLink(hook.id, ag.id, 'memory_custom', ['stepTools'], 'http_webhook'),
  ];
  const saved = await runtime.save(wf, 0);
  const finished = await settle(runtime, await runtime.start(wf.id, saved.revision, 'Запомни', 'memfail-1'));
  assert.equal(finished.status, 'completed', finished.error);

  const toolCalls = finished.steps.flatMap((step) => step.toolCalls ?? []);
  const retain = toolCalls.find((call) => call.name === 'hindsight_retain');
  const store = toolCalls.find((call) => call.name === 'custom_memory_store');
  assert.ok(retain, 'hindsight_retain was not called');
  assert.ok(store, 'custom_memory_store was not called');
  assert.ok(
    calls.some((url) => url.endsWith('/retain')),
    'external memory was not contacted',
  );
  assert.equal(retain.isError, true, `hindsight_retain output: ${retain.output}`);
  assert.equal(store.isError, true, `custom_memory_store output: ${store.output}`);
  assert.doesNotMatch(retain.output, /сохранён/i);
  assert.doesNotMatch(store.output, /сохранён/i);
});
