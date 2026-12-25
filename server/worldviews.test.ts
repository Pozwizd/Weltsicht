import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import { templateDiagram } from '../shared/templates.js';
import {
  compileWorldviewForAgent,
  compileWorldviewForChat,
  createInMemoryStore,
  type CompletionRequest,
} from '../shared/worldview-runtime.js';
import { WORLDVIEW_TEMPLATE_IDS, worldviewTemplate } from '../shared/worldview-templates.js';
import {
  countSecrets,
  emptyWorldview,
  parseWorldview,
  resolveCompactionPlan,
  sanitizeWorldviewForExport,
  validateWorldview,
  worldviewFromDiagram,
  type Worldview,
} from '../shared/worldview.js';
import { runCli } from './cli.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';
import { loadWorldviewFromFile } from './worldview-loader.js';

async function tempDir(t: TestContext) {
  const dir = resolve(`.weltsicht/tests/worldview-${crypto.randomUUID()}`);
  await mkdir(dir, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined));
  return dir;
}

/** A model double that records every request and answers by purpose. */
function recorder() {
  const requests: CompletionRequest[] = [];
  return {
    requests,
    complete: async (request: CompletionRequest) => {
      requests.push(request);
      return `${request.purpose}-${requests.filter((item) => item.purpose === request.purpose).length}`;
    },
  };
}

function external(env = 'WELTSICHT_MEMORY_HINDSIGHT'): Worldview {
  const view = worldviewTemplate('thinking-companion', 'en');
  view.memory.modules = [
    {
      id: 'remote',
      type: 'experiential',
      label: 'Hindsight',
      backend: 'hindsight',
      content: '',
      slots: ['onCycleBoot', 'onBeforeStep', 'onAfterStep'],
      pushTokens: 300,
      endpointEnvVar: `${env}_URL`,
      apiKeyEnvVar: `${env}_KEY`,
    },
  ];
  return view;
}

test('worldview: templates are valid in RU and EN and survive a round trip', () => {
  for (const id of WORLDVIEW_TEMPLATE_IDS) {
    for (const locale of ['ru', 'en'] as const) {
      const view = worldviewTemplate(id, locale);
      assert.deepEqual(validateWorldview(view, locale), [], `${id}/${locale}`);
      const exported = JSON.stringify(sanitizeWorldviewForExport(view).worldview);
      assert.deepEqual(parseWorldview(exported), view);
      assert.equal(countSecrets(exported), 0);
      if (locale === 'en') assert.doesNotMatch(exported, /[\u0400-\u04FF]/);
    }
  }
});

test('worldview: rejects foreign files, unknown versions and broken graphs', () => {
  assert.throws(() => parseWorldview('{', 'en'), /Invalid JSON/);
  assert.throws(() => parseWorldview({ kind: 'something' }, 'en'), /not a worldview file/);
  assert.throws(() => parseWorldview({ ...emptyWorldview('en'), schemaVersion: 2 }, 'en'), /schema version/);
  assert.throws(
    () => parseWorldview({ ...emptyWorldview('en'), cognitiveGraph: { version: 9 } }, 'en'),
    /cognitive graph/,
  );
  const clamped = parseWorldview({
    ...emptyWorldview('en'),
    compaction: { triggerPercent: 5, keepRecentPercent: 90 },
  });
  assert.equal(clamped.compaction.triggerPercent, 30);
  assert.equal(clamped.compaction.keepRecentPercent, 25);
  assert.ok(validateWorldview(emptyWorldview('en'), 'en').some((issue) => issue.path === 'identity.canon'));
});

test('worldview: export strips secrets and refuses env names outside WELTSICHT_MEMORY_', () => {
  const view = external();
  view.identity.canon = 'Key sk-abcdefghijklmnopqrstuvwx and Bearer abcdefghijklmnopqrstuvwxyz';
  view.memory.modules[0].content = 'postgres://admin:hunter2@db.local/memory';
  const raw = {
    ...view,
    apiKey: 'plain-value',
    memory: {
      ...view.memory,
      modules: [{ ...view.memory.modules[0], apiKeyEnvVar: 'OPENAI_API_KEY', token: 'abc' }],
    },
  };
  assert.equal(countSecrets(raw), 6);
  const parsed = parseWorldview(raw);
  assert.equal(parsed.memory.modules[0].apiKeyEnvVar, undefined);
  const { worldview, redacted } = sanitizeWorldviewForExport(parsed);
  assert.equal(redacted, 3);
  const json = JSON.stringify(worldview);
  assert.doesNotMatch(json, /sk-abc|hunter2|Bearer abc|plain-value|OPENAI_API_KEY/);
  assert.match(json, /\[REDACTED\]@db\.local/);
  assert.equal(worldview.memory.modules[0].endpointEnvVar, 'WELTSICHT_MEMORY_HINDSIGHT_URL');
});

test('worldview: compaction threshold is a percentage of each context window', () => {
  const { compaction } = emptyWorldview('en');
  assert.deepEqual(
    [128_000, 200_000, 1_000_000].map((size) => resolveCompactionPlan(compaction, size).triggerTokens),
    [89_600, 140_000, 700_000],
  );
  assert.equal(resolveCompactionPlan(compaction, 128_000, 89_599).shouldCompact, false);
  assert.equal(resolveCompactionPlan(compaction, 128_000, 89_600).shouldCompact, true);
  assert.equal(resolveCompactionPlan(compaction, 200_000).keepRecentTokens, 40_000);
  assert.throws(() => resolveCompactionPlan(compaction, 10));
});

test('worldview chat: opening message, lifecycle cadence and memory', async () => {
  const view = worldviewTemplate('thinking-companion', 'en');
  view.lifecycle.phases[1].cadence = { kind: 'every_turns', turns: 2 };
  const store = createInMemoryStore();
  const model = recorder();
  const chat = compileWorldviewForChat(view, { store });
  assert.match(chat.systemPrompt, /## SOUL\.md/);
  assert.equal(chat.openingMessage, view.identity.openingMessage);
  const session = chat.createChatSession({ complete: model.complete });
  assert.equal((await session.start()).openingMessage, view.identity.openingMessage);
  assert.deepEqual((await session.send('one')).phases, []);
  const second = await session.send('two');
  assert.deepEqual(
    second.phases.map((phase) => phase.type),
    ['reflection'],
  );
  await session.send('three');
  assert.match(model.requests.at(-1)!.system, /Latest reflection\nreflection-1/);
  assert.deepEqual(
    (await session.end()).phases.map((phase) => phase.type),
    ['consolidation'],
  );
  assert.equal((await store.list(view.memory.scopeId, 'experience', 50)).length, 4);
  assert.deepEqual(
    (await store.list(view.memory.scopeId, 'ledger', 50)).map((item) => item.category),
    ['consolidation', 'session'],
  );
  assert.equal(session.history()[0].content, view.identity.openingMessage);
});

test('worldview chat: compacts past the percentage and flushes memory first', async () => {
  const view = worldviewTemplate('thinking-companion', 'en');
  view.lifecycle.phases.forEach((phase) => (phase.enabled = phase.type === 'dialogue'));
  const store = createInMemoryStore();
  const model = recorder();
  const session = compileWorldviewForChat(view, { store }).createChatSession({
    complete: model.complete,
    contextWindowTokens: 4000,
  });
  const long = 'word '.repeat(1100);
  assert.equal((await session.send(long)).compaction, undefined);
  const turn = await session.send(long);
  assert.equal(turn.compaction?.ok, true);
  assert.equal(turn.compaction?.flushed, true);
  assert.ok(turn.compaction!.afterTokens < turn.compaction!.beforeTokens);
  assert.ok(model.requests.some((request) => request.purpose === 'compaction'));
  assert.match(model.requests.at(-1)!.system, /compaction-1/);
  const flushed = await store.list(view.memory.scopeId, 'experience', 50);
  assert.ok(flushed.some((item) => item.category === 'compaction_flush'));
});

test('worldview memory: broken external endpoints are reported, never swallowed', async (t) => {
  let fail = true;
  const seen: { url?: string; auth?: string }[] = [];
  const backend = createServer((request, response) => {
    seen.push({ url: request.url, auth: request.headers.authorization });
    response.writeHead(fail ? 500 : 200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ memories: ['likes tea'] }));
  });
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  t.after(() => backend.close());
  const env = {
    WELTSICHT_MEMORY_HINDSIGHT_URL: `http://127.0.0.1:${(backend.address() as AddressInfo).port}`,
    WELTSICHT_MEMORY_HINDSIGHT_KEY: 'test-key',
  };
  const missing = await compileWorldviewForChat(external(), { env: {} }).memory.check();
  assert.equal(missing[0].ok, false);
  assert.match(missing[0].error!, /WELTSICHT_MEMORY_HINDSIGHT_URL is not set/);

  const chat = compileWorldviewForChat(external(), { env });
  const turn = await chat.createChatSession({ complete: recorder().complete }).send('hi');
  assert.equal(turn.reply, 'dialogue-1');
  assert.ok(turn.diagnostics.length >= 3);
  assert.ok(turn.diagnostics.every((item) => !item.ok && item.error === 'HTTP 500' && item.latencyMs >= 0));

  fail = false;
  assert.equal((await chat.memory.check())[0].ok, true);
  assert.match((await chat.memoryHooks.onBoot()).context, /likes tea/);
  assert.deepEqual(seen.at(-1), { url: '/recall', auth: 'Bearer test-key' });

  const dsn = await compileWorldviewForChat(external(), {
    env: { WELTSICHT_MEMORY_HINDSIGHT_URL: 'postgres://db/memory' },
  }).memory.check();
  assert.match(dsn[0].error!, /HTTP\(S\) gateway/);
});

test('worldview agent: graph carries the identity and the lifecycle runs', async () => {
  const view = worldviewFromDiagram(templateDiagram('archetype_companion', 'en'), 'en');
  assert.ok(view.cognitiveGraph);
  assert.ok(view.identity.canon.length > 0);
  assert.ok(view.memory.modules.length > 0);
  assert.deepEqual(
    validateWorldview(view, 'en').filter((issue) => issue.level === 'error'),
    [],
  );
  view.identity.openingMessage = 'Ready.';
  const agent = compileWorldviewForAgent(view, { env: {} });
  assert.equal(agent.openingMessage, 'Ready.');
  assert.match(agent.systemPrompt, /## Agent mode/);
  assert.match(
    agent.cognitiveGraph!.nodes.find((node) => node.type === 'agent')!.config.instructions,
    /SOUL/,
  );
  assert.equal(agent.policy.toolPolicy, 'confirm');

  const starter = worldviewTemplate('memory-researcher', 'en');
  const bundle = compileWorldviewForAgent(starter);
  assert.deepEqual(
    bundle.tools.map((tool) => tool.name),
    ['memory_recall', 'memory_retain'],
  );
  await bundle.tools[1].execute({ content: 'water boils at 100C' });
  assert.match((await bundle.tools[0].execute({ query: 'water' })).context!, /boils/);
  const result = await bundle.lifecycleRunner.run('task', { complete: recorder().complete });
  assert.equal(result.reply, 'dialogue-1');
  assert.equal(result.openingMessage, starter.identity.openingMessage);
  assert.deepEqual(
    result.phases.map((phase) => [phase.type, phase.ok]),
    [['consolidation', true]],
  );
});

test('worldview HTTP: CRUD, export/import, compile preview, memory check, simulate', async (t) => {
  const dir = await tempDir(t);
  const runtime = await openRuntime(resolve(dir, 'runtime.sqlite'));
  const server = createApi(runtime);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    await runtime.close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/worldviews`;
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-weltsicht-locale': 'en' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, data: (await response.json()) as any };
  };

  const list = await call('');
  assert.equal(list.data.templates.length, 3);
  assert.equal(list.data.templates[0].name, 'Thinking Companion');
  const created = await call('', 'POST', { templateId: 'thinking-companion' });
  assert.equal(created.status, 201);
  const view = created.data.worldview as Worldview;
  const id = view.metadata.id;

  view.identity.openingMessage = 'Hello from HTTP';
  view.identity.canon += '\nsk-abcdefghijklmnopqrstuvwx';
  const updated = await call(`/${id}`, 'PUT', { worldview: view });
  assert.equal(updated.data.redacted, 1);
  assert.doesNotMatch(updated.data.worldview.identity.canon, /sk-abc/);

  const exported = await call(`/${id}/export`);
  assert.match(exported.data.fileName, /^thinking-companion\.weltsicht\.json$/);
  const preview = await call('/import-preview', 'POST', { content: exported.data.content });
  assert.equal(preview.data.exists, true);
  const copy = await call('/import', 'POST', { content: exported.data.content });
  assert.notEqual(copy.data.worldview.metadata.id, id);
  assert.notEqual(copy.data.worldview.memory.scopeId, view.memory.scopeId);
  const replaced = await call('/import', 'POST', { content: exported.data.content, strategy: 'replace' });
  assert.equal(replaced.data.worldview.metadata.id, id);
  assert.equal((await call('/import', 'POST', { content: '{"kind":"x"}' })).status, 400);

  for (const mode of ['chat', 'agent']) {
    const compiled = await call(`/${id}/compile`, 'POST', { mode, contextWindowTokens: 200_000 });
    assert.equal(compiled.data.openingMessage, 'Hello from HTTP');
    assert.equal(compiled.data.compaction.triggerTokens, 140_000);
    assert.match(compiled.data.snippets.code, new RegExp(`mode: '${mode}'`));
  }
  assert.equal((await call(`/${id}/compile`, 'POST', { mode: 'x' })).status, 400);
  assert.equal((await call(`/${id}/check-memory`, 'POST', {})).data.ok, true);
  const broken = await call(`/${id}/check-memory`, 'POST', { worldview: external('WELTSICHT_MEMORY_NOPE') });
  assert.equal(broken.data.ok, false);
  assert.match(broken.data.modules[0].error, /is not set/);
  const sim = await call(`/${id}/simulate`, 'POST', { usedTokens: 100_000, turns: 6 });
  assert.equal(sim.data.compaction.shouldCompact, true);
  assert.deepEqual(sim.data.turns[5].phases, ['reflection']);
  assert.deepEqual(sim.data.sessionEnd, ['consolidation']);

  const fromGraph = await call('', 'POST', { graph: templateDiagram('starter', 'en') });
  assert.equal(fromGraph.status, 201);
  assert.ok(fromGraph.data.worldview.cognitiveGraph.nodes.length > 0);
  assert.equal((await call(`/${id}`, 'DELETE')).status, 200);
  assert.equal((await call(`/${id}`)).status, 404);
});

test('worldview CLI and loader: a saved file works without the UI', async (t) => {
  const dir = await tempDir(t);
  const view = worldviewTemplate('thinking-companion', 'en');
  view.lifecycle.phases.forEach((phase) => (phase.enabled = phase.type === 'dialogue'));
  const file = resolve(dir, 'me.weltsicht.json');
  await writeFile(file, JSON.stringify(view));

  const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
  const models = createModels();
  models.setProvider(faux.provider);
  const run = async (...args: string[]) => {
    let out = '';
    let err = '';
    const code = await runCli(args, {
      models,
      cwd: dir,
      stdout: (chunk) => (out += chunk),
      stderr: (chunk) => (err += chunk),
    });
    return { code, out, err };
  };

  assert.equal((await run('worldview', 'validate', file)).code, 0);
  assert.equal((await run('validate', file)).code, 0);
  assert.match((await run('worldview', 'inspect', file)).out, /Thinking Companion/);
  const compiled = JSON.parse(
    (await run('worldview', 'compile', file, '--mode', 'agent', '--context-window', '200000', '--json')).out,
  );
  assert.equal(compiled.compaction.triggerTokens, 140_000);
  assert.equal(compiled.openingMessage, view.identity.openingMessage);
  assert.equal((await run('worldview', 'check-memory', file)).code, 0);

  faux.setResponses([fauxAssistantMessage('chat answer')]);
  const chat = await run('worldview', 'chat', file, '--input', 'hello');
  assert.equal(chat.code, 0, chat.err);
  assert.equal(chat.out.trim(), 'chat answer');

  faux.setResponses([fauxAssistantMessage('plain agent answer')]);
  const agent = await run('run', file, '--input', 'do it');
  assert.equal(agent.out.trim(), 'plain agent answer', agent.err);

  // With a cognitive graph the agent runs the graph itself, with the identity in front.
  const withGraph = worldviewFromDiagram(templateDiagram('research', 'en'), 'en');
  withGraph.identity.canon = 'CANON-MARKER';
  const graphFile = resolve(dir, 'graph.weltsicht.json');
  await writeFile(graphFile, JSON.stringify(withGraph));
  let prompt = '';
  faux.setResponses(
    Array.from({ length: 6 }, () => (context: unknown) => {
      prompt ||= JSON.stringify(context);
      return fauxAssistantMessage('graph answer');
    }),
  );
  const graphRun = await run('worldview', 'agent', graphFile, '--input', 'task', '--json');
  assert.equal(graphRun.code, 0, graphRun.err);
  assert.equal(JSON.parse(graphRun.out).turns[0].reply, 'graph answer');
  assert.match(prompt, /CANON-MARKER/);

  const bundle = await loadWorldviewFromFile(file, {
    mode: 'chat',
    memoryFile: resolve(dir, 'memory.sqlite'),
  });
  const session = bundle.createChatSession({ complete: recorder().complete });
  await session.send('remember me');
  bundle.close();
  const reopened = await loadWorldviewFromFile(file, {
    mode: 'chat',
    memoryFile: resolve(dir, 'memory.sqlite'),
  });
  assert.match((await reopened.memoryHooks.onBeforeTurn('again')).context, /remember me/);
  reopened.close();

  await writeFile(file, JSON.stringify({ ...view, apiKey: 'leak' }));
  assert.match((await run('worldview', 'validate', file)).err, /secret value/);
  await writeFile(file, '{"kind":"nope"}');
  assert.equal((await run('worldview', 'validate', file)).code, 2);
});
