import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { emptyDiagram, makeLink, makeNode } from '../shared/workflow.js';
import type { KnowledgeDocSummary, RunState, ToolCatalogItem } from '../shared/workflow.js';
import { ApiError, openRuntime } from './runtime.js';
import { createApi } from './http.js';
import { createBuiltinTools, createKnowledgeStore, validatePublicHttpsUrl } from './tools.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/tools-${crypto.randomUUID()}.sqlite`);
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

test(
  'knowledge store CRUD rejects path traversal and serves HTTP /api/tools and /api/knowledge',
  { timeout: 15000 },
  async (t) => {
    const dbPath = await database(t);
    const runtime = await openRuntime(dbPath);
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    const base = `http://127.0.0.1:${address.port}/api`;
    try {
      const toolsRes = await fetch(`${base}/tools`);
      assert.equal(toolsRes.status, 200);
      const catalog = (await toolsRes.json()) as ToolCatalogItem[];
      assert.deepEqual(
        catalog
          .filter((item) => item.source === 'builtin')
          .map((item) => item.name)
          .sort(),
        ['knowledge_list', 'knowledge_read', 'web_fetch'],
      );
      const codingNames = catalog.filter((item) => item.source === 'coding').map((item) => item.name);
      for (const expected of ['bash', 'edit', 'read', 'write']) {
        assert.ok(codingNames.includes(expected), `Expected coding tool ${expected}`);
      }

      for (const badName of ['../secret.txt', '.env', 'malware.exe', 'dir/file.md']) {
        await assert.rejects(
          runtime.saveKnowledge(badName, 'secret'),
          (error) => error instanceof ApiError && error.status === 400,
        );
      }

      const createdRes = await fetch(`${base}/knowledge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'policy.md', content: 'Правило возврата: 14 дней.' }),
      });
      assert.equal(createdRes.status, 201);
      const created = (await createdRes.json()) as KnowledgeDocSummary;
      assert.equal(created.name, 'policy.md');

      const listRes = await fetch(`${base}/knowledge`);
      const docs = (await listRes.json()) as KnowledgeDocSummary[];
      assert.equal(docs.length, 1);
      assert.equal(docs[0].name, 'policy.md');

      const delRes = await fetch(`${base}/knowledge/policy.md`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);
      assert.deepEqual(await runtime.listKnowledge(), []);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);

test(
  'ThinkingNode executes enabled knowledge_read tool and persists RunStep.toolCalls',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    let sawToolOutput = false;
    faux.setResponses([
      () =>
        fauxAssistantMessage([fauxToolCall('knowledge_read', { name: 'policy.md' }, { id: 'call-kb-1' })], {
          stopReason: 'toolUse',
        }),
      (transcript) => {
        const toolMsg = transcript.messages.find((msg) => msg.role === 'toolResult');
        const text = toolMsg?.content
          .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
          .map((part) => part.text)
          .join('\n');
        sawToolOutput = Boolean(text?.includes('Возврат возможен в течение 14 дней'));
        return fauxAssistantMessage(`Итог по базе знаний: ${text ?? 'пусто'}`);
      },
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      await runtime.saveKnowledge('policy.md', 'Возврат возможен в течение 14 дней с чеком.');
      const graph = emptyDiagram();
      graph.nodes = [
        makeNode('input', 100, 200),
        makeNode('agent', 420, 200, 'Юрист'),
        makeNode('output', 740, 200),
      ];
      graph.nodes[1].config.tools = ['knowledge_read'];
      graph.links = [
        makeLink(graph.nodes[0].id, graph.nodes[1].id),
        makeLink(graph.nodes[1].id, graph.nodes[2].id),
      ];
      await runtime.save(graph, 0);
      const done = await settled(runtime, await runtime.start(graph.id, 1, 'Срок возврата?', 'tool-trace-1'));
      assert.equal(done.status, 'completed', done.error);
      assert.equal(sawToolOutput, true);
      assert.match(done.output, /14 дней/);
      const step = done.steps.find((item) => item.type === 'agent')!;
      assert.equal(step.toolCalls?.length, 1);
      assert.equal(step.toolCalls?.[0].name, 'knowledge_read');
      assert.equal(step.toolCalls?.[0].status, 'done');
      assert.equal(step.toolCalls?.[0].isError, false);
      assert.match(step.toolCalls?.[0].args ?? '', /policy\.md/);
      assert.match(step.toolCalls?.[0].output ?? '', /14 дней/);
    } finally {
      await runtime.close();
    }
  },
);

test('web_fetch blocks SSRF targets and fetches public HTTPS pages safely', { timeout: 15000 }, async (t) => {
  const dbPath = await database(t);
  for (const unsafeUrl of [
    'http://example.com/plain',
    'https://localhost/secret',
    'https://127.0.0.1/admin',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/local',
    'https://[::ffff:127.0.0.1]/mapped',
  ]) {
    await assert.rejects(validatePublicHttpsUrl(unsafeUrl));
  }

  await assert.rejects(
    validatePublicHttpsUrl('https://internal-alias.example/data', async () => [
      { address: '10.0.0.5', family: 4 },
    ]),
  );

  const store = createKnowledgeStore(`${dbPath}.knowledge`);
  const tools = createBuiltinTools(store, {
    lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: async () => new Response('Public spec v2', { status: 200 }),
  });
  const webFetch = tools.find((item) => item.name === 'web_fetch')!;
  const okResult = await webFetch.execute(
    { url: 'https://example.com/spec.txt' },
    {} as never,
    BACKGROUND_CONTEXT,
  );
  assert.equal(okResult.isError ?? false, false);
  assert.match(
    okResult.output
      ?.filter((p): p is { type: 'text'; text: string } => p.type === 'text')
      .map((p) => p.text)
      .join('') ?? '',
    /Public spec v2/,
  );

  const blockedResult = await webFetch.execute(
    { url: 'https://169.254.169.254/latest/meta-data' },
    {} as never,
    BACKGROUND_CONTEXT,
  );
  assert.equal(blockedResult.isError, true);
});
