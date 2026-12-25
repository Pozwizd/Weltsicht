import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { emptyDiagram, makeLink, makeMemoryLink, makeNode, type RunState } from '../shared/workflow.js';
import { compileWorldviewForChat } from '../shared/worldview-runtime.js';
import { worldviewTemplate } from '../shared/worldview-templates.js';
import type { Worldview } from '../shared/worldview.js';
import { openRuntime } from './runtime.js';
import { createMemoryGateway } from '../examples/memory-gateway.mjs';

async function testDb(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/gateway-${crypto.randomUUID()}.sqlite`);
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

function externalWorldview(type: 'rag' | 'experiential'): Worldview {
  const view = worldviewTemplate('thinking-companion', 'en');
  view.memory.modules = [
    {
      id: 'remote',
      type,
      label: type === 'rag' ? 'RAG' : 'Hindsight',
      backend: type === 'rag' ? 'qdrant' : 'hindsight',
      content: '',
      slots: ['onCycleBoot', 'onBeforeStep', 'onAfterStep'],
      pushTokens: 300,
      endpointEnvVar: 'WELTSICHT_MEMORY_GATEWAY_URL',
      apiKeyEnvVar: 'WELTSICHT_MEMORY_GATEWAY_KEY',
    },
  ];
  return view;
}

test('one reference gateway serves graph memory and worldview memory', { timeout: 30000 }, async (t) => {
  const gateway = createMemoryGateway({ token: 'gateway-token' });
  const base = await gateway.listen(0);
  t.after(() => gateway.close());

  const env = {
    WELTSICHT_MEMORY_GATEWAY_URL: base,
    WELTSICHT_MEMORY_GATEWAY_KEY: 'gateway-token',
  };
  const experience = compileWorldviewForChat(externalWorldview('experiential'), { env });
  const retained = await experience.memory.retain(['onAfterStep'], 'likes tea', 'experience');
  assert.ok(
    retained.every((item) => item.ok),
    JSON.stringify(retained),
  );
  const recalled = await experience.memory.recall('onCycleBoot', 'tea');
  assert.match(recalled.context, /likes tea/);
  assert.ok(recalled.diagnostics.every((item) => item.ok));

  const rag = compileWorldviewForChat(externalWorldview('rag'), { env });
  const ragRecall = await rag.memory.recall('onCycleBoot', 'tea');
  assert.ok(
    ragRecall.diagnostics.every((item) => item.ok),
    JSON.stringify(ragRecall.diagnostics),
  );
  assert.ok((await rag.memory.check()).every((item) => item.ok));

  const paths = gateway.requests.map((item: { path: string }) => item.path);
  assert.ok(paths.includes('/retain'));
  assert.ok(paths.includes('/recall'));
  assert.ok(paths.includes('/search'), 'rag worldview module must call /search');
  const retainBody = gateway.requests.find((item: { path: string }) => item.path === '/retain')!.body;
  assert.equal(retainBody['bankId'], retainBody['namespace']);
  assert.equal(retainBody['content'], retainBody['fact']);
  assert.equal(gateway.requests[0].auth, 'Bearer gateway-token');

  const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
  faux.setResponses([
    () =>
      fauxAssistantMessage([fauxToolCall('hindsight_retain', { fact: 'graph fact about tea' })], {
        stopReason: 'toolUse',
      }),
    () => fauxAssistantMessage([fauxToolCall('rag_search', { query: 'tea' })], { stopReason: 'toolUse' }),
    () =>
      fauxAssistantMessage([fauxToolCall('hindsight_recall', { query: 'tea' })], { stopReason: 'toolUse' }),
    () => fauxAssistantMessage('Готово'),
  ]);
  const models = createModels();
  models.setProvider(faux.provider);
  const runtime = await openRuntime(await testDb(t), models);
  t.after(() => runtime.close());
  await runtime.saveMemoryConnection('gw', {
    backend: 'hindsight',
    url: base,
    namespace: 'bank',
    secret: 'gateway-token',
  });
  await runtime.saveMemoryConnection('gw-rag', {
    backend: 'qdrant',
    url: base,
    namespace: 'bank',
    secret: 'gateway-token',
  });
  await runtime.saveMemoryConnection('gw-state', {
    backend: 'postgres',
    url: base,
    namespace: 'state',
    secret: 'gateway-token',
  });

  const wf = emptyDiagram();
  const nIn = makeNode('input', 80, 240);
  const exp = makeNode('memory_experiential', 80, 60, 'Hindsight');
  exp.config.memoryBackend = 'hindsight';
  exp.config.memoryConnectionId = 'gw';
  const ragNode = makeNode('memory_rag', 280, 60, 'RAG');
  ragNode.config.memoryBackend = 'qdrant';
  ragNode.config.memoryConnectionId = 'gw-rag';
  const state = makeNode('memory_state', 480, 60, 'State');
  state.config.memoryBackend = 'postgres';
  state.config.memoryConnectionId = 'gw-state';
  const ag = makeNode('agent', 360, 240);
  ag.config.provider = 'openai';
  ag.config.model = 'gpt-6-sol';
  const out = makeNode('output', 640, 240);
  wf.nodes = [nIn, exp, ragNode, state, ag, out];
  wf.links = [
    makeLink(nIn.id, ag.id),
    makeLink(ag.id, out.id),
    makeMemoryLink(exp.id, ag.id, 'memory_experiential', ['stepTools', 'onAfterStep']),
    makeMemoryLink(ragNode.id, ag.id, 'memory_rag', ['stepTools']),
    makeMemoryLink(state.id, ag.id, 'memory_state', ['onAfterStep']),
  ];
  const saved = await runtime.save(wf, 0);
  const finished = await settle(
    runtime,
    await runtime.start(wf.id, saved.revision, 'Запомни чай', 'gateway-1'),
  );
  assert.equal(finished.status, 'completed', finished.error);
  const graphPaths = gateway.requests.map((item: { path: string }) => item.path);
  assert.ok(graphPaths.includes('/search'));
  assert.ok(graphPaths.includes('/recall'));
  assert.ok(graphPaths.includes('/retain'));
  const deadline = Date.now() + 5000;
  while (
    !gateway.requests.some((item: { path: string }) => item.path === '/events') &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(
    gateway.requests.some((item: { path: string }) => item.path === '/events'),
    'state memory must send /events',
  );
  const graphRetain = gateway.requests.find(
    (item: { path: string; body: Record<string, unknown> }) =>
      item.path === '/retain' && item.body['fact'] === 'graph fact about tea',
  );
  assert.ok(graphRetain, 'graph retain did not reach the gateway');
  assert.equal(graphRetain.body['bankId'], graphRetain.body['namespace']);
  assert.equal(graphRetain.body['content'], graphRetain.body['fact']);
  const toolText = finished.steps
    .flatMap((step) => step.toolCalls ?? [])
    .map((call) => call.output)
    .join('\n');
  assert.match(toolText, /tea/);

  gateway.setFailing(true);
  faux.setResponses([
    () =>
      fauxAssistantMessage([fauxToolCall('hindsight_retain', { fact: 'will fail' })], {
        stopReason: 'toolUse',
      }),
    () => fauxAssistantMessage('Готово'),
  ]);
  const failed = await settle(
    runtime,
    await runtime.start(wf.id, saved.revision, 'Сбой памяти', 'gateway-2'),
  );
  assert.ok(
    (failed.memoryDiagnostics ?? []).some((item) => item.error.includes('503')),
    JSON.stringify(failed.memoryDiagnostics ?? []),
  );
  assert.doesNotMatch(JSON.stringify(failed.memoryDiagnostics ?? []), /gateway-token/);
});
