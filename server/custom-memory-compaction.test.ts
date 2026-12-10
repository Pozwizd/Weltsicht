import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import type { Message } from '@earendil-works/pi-ai';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { layoutDiagram } from '../shared/layout.js';
import {
  collectLoopBodyNodes,
  connectionIssue,
  emptyDiagram,
  extractAgentRequirements,
  instantiateCustomCompactionNode,
  instantiateCustomMemoryNode,
  makeCompactionLink,
  makeLink,
  makeMemoryLink,
  makeNode,
  parseCustomCompactionType,
  parseCustomMemoryType,
  parseDiagram,
  validateWorkflow,
  type RunState,
} from '../shared/workflow.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

async function testDb(t: TestContext, tag: string) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/m11-${tag}-${crypto.randomUUID()}.sqlite`);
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

function offeredToolNames(messages: readonly Message[]): string[] {
  const names = new Set<string>();
  for (const msg of messages) {
    if (msg.role !== 'system') continue;
    for (const removed of msg.toolsRemoved ?? []) names.delete(removed.name);
    for (const added of msg.toolsAdded ?? []) names.add(added.name);
  }
  return [...names];
}

function systemText(messages: readonly Message[]): string {
  return messages
    .filter((m) => m.role === 'system')
    .map((m) => {
      const content =
        typeof m.content === 'string'
          ? m.content
          : Array.isArray(m.content)
            ? m.content.map((p) => p.text).join('\n')
            : '';
      const sections = m.sections
        ? Object.values(m.sections)
            .filter((v): v is string => typeof v === 'string')
            .join('\n')
        : '';
      return [content, sections].filter(Boolean).join('\n');
    })
    .join('\n');
}

function baseAgentDiagram() {
  const wf = emptyDiagram();
  const nIn = makeNode('input', 80, 240);
  const nAg = makeNode('agent', 380, 240, 'Агент');
  const nOut = makeNode('output', 680, 240);
  wf.nodes = [nIn, nAg, nOut];
  wf.links = [makeLink(nIn.id, nAg.id), makeLink(nAg.id, nOut.id)];
  return { wf, nIn, nAg, nOut };
}

test('compaction port accepts a single compaction_* node and rejects duplicates or wrong ports', () => {
  const { wf, nAg, nOut } = baseAgentDiagram();
  const sliding = makeNode('compaction_sliding', 120, 60);
  const llm = makeNode('compaction_llm', 360, 60);
  wf.nodes.push(sliding, llm);

  // Wrong target node/port
  assert.match(
    connectionIssue(wf, makeLink(sliding.id, nOut.id)) ?? '',
    /Модуль сжатия подключается только к входу «Сжатие»/,
  );
  assert.match(
    connectionIssue(wf, makeLink(sliding.id, nAg.id)) ?? '',
    /Модуль сжатия подключается только к входу «Сжатие»/,
  );
  assert.match(
    connectionIssue(wf, { ...makeCompactionLink(sliding.id, nAg.id), targetPort: 'memory' }) ?? '',
    /К порту «Память» подключаются только модули памяти/,
  );
  assert.match(
    connectionIssue(wf, makeCompactionLink(nAg.id, nOut.id)) ?? '',
    /К порту «Сжатие» подключаются только модули сжатия/,
  );

  // Valid single compaction connection
  const link1 = makeCompactionLink(sliding.id, nAg.id);
  assert.equal(connectionIssue(wf, link1), null);
  wf.links.push(link1);

  // Rejects second compaction module on same AI-узел
  const link2 = makeCompactionLink(llm.id, nAg.id);
  assert.match(connectionIssue(wf, link2) ?? '', /только один модуль сжатия/);
});

test('custom memory and compaction type specs validate, instantiate, roundtrip and extract requirements', () => {
  const memSpec = parseCustomMemoryType({
    id: 'mem_zep_hook',
    name: 'Zep Webhook Memory',
    description: 'Внешняя память через webhook',
    color: 'blue',
    backend: 'http_webhook',
    connectionId: 'zep-prod',
    sourcePath: 'users/main',
    defaultSlots: ['onBeforeStep', 'stepTools', 'onCycleComplete'],
    pushTokens: 450,
    rawLedger: 'on',
    streamScope: 'user_profile',
    templateText: 'Помни предпочтения пользователя.',
  });
  assert.equal(memSpec.backend, 'http_webhook');

  const compSpec = parseCustomCompactionType({
    id: 'comp_strict',
    name: 'Жёсткое сжатие фактов',
    description: 'Сохраняет только ключевые факты и сбрасывает в память',
    color: 'rose',
    strategy: 'custom_prompt',
    reserveTokens: 12000,
    keepRecentTokens: 8000,
    backgroundTokens: 60000,
    flushToMemory: 'on',
    compactionWorkflowId: '',
    promptText: 'Оставь только проверенные факты и открытые задачи.',
  });
  assert.equal(compSpec.strategy, 'custom_prompt');
  assert.equal(compSpec.reserveTokens, 12000);

  assert.throws(() => parseCustomMemoryType({ name: '', backend: 'http_webhook' }), /название/i);
  assert.throws(
    () => parseCustomMemoryType({ name: 'Bad', backend: 'http_webhook', sourcePath: '../secret' }),
    /путь/i,
  );
  assert.throws(() => parseCustomCompactionType({ name: 'Bad', reserveTokens: 100 }), /reserveTokens/);

  const { wf, nAg } = baseAgentDiagram();
  const state = makeNode('memory_state', 80, 60);
  const customMem = instantiateCustomMemoryNode(memSpec, 260, 60);
  const customComp = instantiateCustomCompactionNode(compSpec, 460, 60);
  wf.nodes.push(state, customMem, customComp);
  wf.links.push(
    makeMemoryLink(state.id, nAg.id, 'memory_state', ['onBeforeStep', 'onAfterStep']),
    makeMemoryLink(customMem.id, nAg.id, 'memory_custom', memSpec.defaultSlots, memSpec.backend),
    makeCompactionLink(customComp.id, nAg.id, customComp.label),
  );

  const parsed = parseDiagram(JSON.parse(JSON.stringify(wf)));
  assert.equal(validateWorkflow(parsed).length, 0);
  const restoredMem = parsed.nodes.find((n) => n.id === customMem.id)!;
  const restoredComp = parsed.nodes.find((n) => n.id === customComp.id)!;
  assert.equal(restoredMem.config.customTypeId, 'mem_zep_hook');
  assert.equal(restoredMem.config.memoryBackend, 'http_webhook');
  assert.equal(restoredComp.config.customTypeId, 'comp_strict');
  assert.equal(restoredComp.config.compactionReserveTokens, 12000);
  assert.equal(restoredComp.config.compactionBackgroundTokens, 60000);

  const reqs = extractAgentRequirements(parsed);
  assert.equal(reqs.memoryConnections.length, 1);
  assert.equal(reqs.memoryConnections[0].id, 'zep-prod');
  assert.equal(reqs.memoryConnections[0].backend, 'http_webhook');

  // Loop body ignores attachment ports, and layoutDiagram places compaction node before target
  assert.equal(collectLoopBodyNodes(parsed).size, 0);
  const laid = layoutDiagram(parsed);
  const laidComp = laid.nodes.find((n) => n.id === customComp.id)!;
  const laidAgent = laid.nodes.find((n) => n.id === nAg.id)!;
  assert.ok(laidComp.x < laidAgent.x);
});

test('SQLite and HTTP /api/custom-types persist custom memory and compaction types across reopen', async (t) => {
  const db = await testDb(t, 'persist');
  const runtime1 = await openRuntime(db, createModels());
  const server = createApi(runtime1);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  const createMemRes = await fetch(`${baseUrl}/api/custom-types/memory`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: 'mem_http_team',
      name: 'Team Webhook Memory',
      description: 'Внешняя командная память',
      color: 'blue',
      backend: 'http_webhook',
      connectionId: 'team-hook',
      sourcePath: 'team/core',
      defaultSlots: ['onBeforeStep', 'stepTools', 'onCycleComplete'],
      pushTokens: 350,
      rawLedger: 'on',
      streamScope: 'dialogue',
      templateText: 'Помни командные соглашения.',
    }),
  });
  assert.equal(createMemRes.status, 201);

  const createCompRes = await fetch(`${baseUrl}/api/custom-types/compaction`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: 'comp_team_brief',
      name: 'Бриф команды',
      description: 'Краткая сводка с флешем',
      color: 'rose',
      strategy: 'custom_prompt',
      reserveTokens: 12000,
      keepRecentTokens: 6000,
      backgroundTokens: 0,
      flushToMemory: 'on',
      compactionWorkflowId: '',
      promptText: 'Сведи историю к принятым решениям.',
    }),
  });
  assert.equal(createCompRes.status, 201);

  server.closeAllConnections();
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  await runtime1.close();

  const runtime2 = await openRuntime(db, createModels());
  t.after(() => runtime2.close());
  const loaded = await runtime2.customTypes();
  assert.equal(loaded.memoryTypes.length, 1);
  assert.equal(loaded.memoryTypes[0].id, 'mem_http_team');
  assert.equal(loaded.compactionTypes.length, 1);
  assert.equal(loaded.compactionTypes[0].id, 'comp_team_brief');

  await runtime2.deleteCustomMemoryType('mem_http_team');
  await runtime2.deleteCustomCompactionType('comp_team_brief');
  const afterDelete = await runtime2.customTypes();
  assert.equal(afterDelete.memoryTypes.length, 0);
  assert.equal(afterDelete.compactionTypes.length, 0);
});

test('memory_custom http_webhook executes onBeforeStep recall, pull tools, and onCycleComplete retain', async (t) => {
  const db = await testDb(t, 'webhook');
  const webhookRequests: { path: string; body: Record<string, unknown> }[] = [];
  const hookServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
    const path = req.url ?? '';
    webhookRequests.push({ path, body });
    res.setHeader('content-type', 'application/json');
    if (path.endsWith('/recall')) {
      res.end(JSON.stringify({ summary: 'WEBHOOK_MEMORY: предпочитай TypeScript strict.' }));
      return;
    }
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolveListen) => hookServer.listen(0, '127.0.0.1', resolveListen));
  t.after(() => {
    hookServer.closeAllConnections();
    hookServer.close();
  });
  const hookPort = (hookServer.address() as { port: number }).port;

  let offeredTools: string[] = [];
  let seenSystem = '';
  const faux = fauxProvider({
    provider: 'openai',
    models: [{ id: 'gpt-6-sol' }],
    tokensPerSecond: 100000,
  });
  faux.setResponses([
    (ctx) => {
      offeredTools = offeredToolNames(ctx.messages);
      seenSystem = systemText(ctx.messages);
      return fauxAssistantMessage(
        [
          fauxToolCall('custom_memory_store', {
            fact: 'Команда выбрала PostgreSQL',
            category: 'arch',
          }),
        ],
        { stopReason: 'toolUse' },
      );
    },
    () => fauxAssistantMessage('WEBHOOK_RUN_DONE'),
  ]);

  const models = createModels();
  models.setProvider(faux.provider);
  const runtime = await openRuntime(db, models);
  t.after(() => runtime.close());
  await runtime.saveMemoryConnection('team-hook', {
    backend: 'http_webhook',
    url: `http://127.0.0.1:${hookPort}`,
    namespace: 'team/core',
  });

  const memSpec = parseCustomMemoryType({
    id: 'mem_http_team',
    name: 'Team Webhook',
    backend: 'http_webhook',
    connectionId: 'team-hook',
    sourcePath: 'team/core',
    defaultSlots: ['onBeforeStep', 'stepTools', 'onCycleComplete'],
    pushTokens: 350,
    rawLedger: 'on',
    streamScope: 'dialogue',
  });
  const wf = emptyDiagram();
  const nIn = makeNode('input', 80, 240);
  const nMem = instantiateCustomMemoryNode(memSpec, 80, 60);
  const nAg = makeNode('agent', 360, 240);
  const nOut = makeNode('output', 640, 240);
  wf.nodes = [nIn, nMem, nAg, nOut];
  wf.links = [
    makeLink(nIn.id, nAg.id),
    makeLink(nAg.id, nOut.id),
    makeMemoryLink(nMem.id, nAg.id, 'memory_custom', memSpec.defaultSlots, memSpec.backend),
  ];

  const saved = await runtime.save(wf, 0);
  const started = await runtime.start(wf.id, saved.revision, 'Спланируй БД', 'req-webhook');
  const finished = await settle(runtime, started);
  assert.equal(finished.status, 'completed');
  assert.equal(finished.output, 'WEBHOOK_RUN_DONE');

  assert.ok(offeredTools.includes('custom_memory_query'));
  assert.ok(offeredTools.includes('custom_memory_store'));
  assert.match(seenSystem, /WEBHOOK_MEMORY: предпочитай TypeScript strict/);

  const recalls = webhookRequests.filter((r) => r.path.endsWith('/recall'));
  const retains = webhookRequests.filter((r) => r.path.endsWith('/retain'));
  assert.ok(recalls.length >= 1);
  assert.ok(
    retains.some((r) => r.body['category'] === 'arch' && String(r.body['fact']).includes('PostgreSQL')),
  );
  assert.ok(retains.some((r) => r.body['category'] === 'cycle_complete'));
});

test('visual compaction module triggers automatic CompactionTask with custom_prompt and flushes memory', async (t) => {
  const db = await testDb(t, 'compaction');
  const webhookRetains: Record<string, unknown>[] = [];
  const hookServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
    if ((req.url ?? '').endsWith('/retain')) webhookRetains.push(body);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ summary: '' }));
  });
  await new Promise<void>((resolveListen) => hookServer.listen(0, '127.0.0.1', resolveListen));
  t.after(() => {
    hookServer.closeAllConnections();
    hookServer.close();
  });
  const hookPort = (hookServer.address() as { port: number }).port;

  const customCompPrompt = 'MY_CUSTOM_COMPACT_DIRECTIVE: оставь ключевые решения.';
  let compactionCalled = false;
  let turnNumber = 0;
  const longPadding = 'Подробности анализа архитектуры и метрик производительности системы. '.repeat(35);
  const faux = fauxProvider({
    provider: 'openai',
    models: [{ id: 'gpt-6-sol', contextWindow: 4000, maxTokens: 1000 }],
    tokensPerSecond: 100000,
  });
  const responder = (ctx: { messages: readonly Message[] }) => {
    const sys = systemText(ctx.messages);
    if (sys.includes('MY_CUSTOM_COMPACT_DIRECTIVE')) {
      compactionCalled = true;
      return fauxAssistantMessage('COMPACTED_BY_CUSTOM_PROMPT: ключевые решения сохранены.');
    }
    turnNumber++;
    return fauxAssistantMessage(`TURN_${turnNumber}: ${longPadding}`);
  };
  faux.setResponses([responder, responder, responder, responder, responder]);

  const models = createModels();
  models.setProvider(faux.provider);
  const runtime = await openRuntime(db, models);
  t.after(() => runtime.close());
  await runtime.saveMemoryConnection('compact-hook', {
    backend: 'http_webhook',
    url: `http://127.0.0.1:${hookPort}`,
    namespace: 'compact-flush',
  });

  const memSpec = parseCustomMemoryType({
    id: 'mem_flush_target',
    name: 'Flush Webhook Target',
    backend: 'http_webhook',
    connectionId: 'compact-hook',
    sourcePath: 'compact-flush',
    defaultSlots: ['onBeforeStep', 'stepTools'],
    pushTokens: 0,
    rawLedger: 'on',
    streamScope: 'dialogue',
  });
  const compSpec = parseCustomCompactionType({
    id: 'comp_custom_small',
    name: 'Свой компрессор',
    color: 'rose',
    strategy: 'custom_prompt',
    reserveTokens: 3100,
    keepRecentTokens: 500,
    backgroundTokens: 0,
    flushToMemory: 'on',
    compactionWorkflowId: '',
    promptText: customCompPrompt,
  });

  const wf = emptyDiagram();
  const nIn = makeNode('input', 80, 240);
  const nMem = instantiateCustomMemoryNode(memSpec, 80, 60);
  const nComp = instantiateCustomCompactionNode(compSpec, 360, 60);
  const nAg = makeNode('agent', 360, 240);
  nAg.config.sessionMode = 'shared';
  const nOut = makeNode('output', 640, 240);
  wf.nodes = [nIn, nMem, nComp, nAg, nOut];
  wf.links = [
    makeLink(nIn.id, nAg.id),
    makeLink(nAg.id, nOut.id),
    makeMemoryLink(nMem.id, nAg.id, 'memory_custom', memSpec.defaultSlots, memSpec.backend),
    makeCompactionLink(nComp.id, nAg.id, compSpec.name),
  ];

  await runtime.save(wf, 0);
  const session = await runtime.sessions.create({
    title: 'Долгая сессия со сжатием',
    workflowId: wf.id,
  });

  const r1 = await runtime.startSessionTurn(session.id, { input: 'Первый ход задачи' });
  assert.equal((await settle(runtime, r1)).status, 'completed');

  const r2 = await runtime.startSessionTurn(session.id, { input: 'Второй длинный ход: ' + longPadding });
  assert.equal((await settle(runtime, r2)).status, 'completed');

  const r3 = await runtime.startSessionTurn(session.id, { input: 'Третий ход — пора сжимать' });
  const fin3 = await settle(runtime, r3);
  assert.equal(fin3.status, 'completed');

  assert.equal(compactionCalled, true, 'Expected CompactionTask to invoke custom_prompt model call');
  assert.ok(
    webhookRetains.some((r) => r['category'] === 'pre_compaction'),
    'Expected flushPreCompaction to send pre_compaction payload before summarizing',
  );
  const ctxView = await runtime.sessions.context(session.id);
  assert.ok(
    ctxView.entries.some((e) => e.role === 'compaction' && e.text.includes('COMPACTED_BY_CUSTOM_PROMPT')),
    'Expected persisted compaction entry in session history',
  );
});
