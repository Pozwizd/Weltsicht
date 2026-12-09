import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import { emptyDiagram, makeLink, makeNode, type WorkflowEvalSuite } from '../shared/workflow.js';
import { createApi } from './http.js';
import { ApiError, openRuntime } from './runtime.js';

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

test(
  'saveEvals and runEvals validate and execute regex, json_path, json_schema and maxTokens budget',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({
      provider: 'openai',
      models: [{ id: 'gpt-6-sol' }, { id: 'gpt-6-fast' }],
      tokensPerSecond: 100000,
    });
    faux.setResponses([
      () => fauxAssistantMessage('{"status":"done","answer":"ok #42"}'),
      () => fauxAssistantMessage('{"status":"done","answer":"ok #42"}'),
      () => fauxAssistantMessage('{"status":"pending"}'),
      () => fauxAssistantMessage('{"status":"done","answer":"budget exceeded"}'),
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const wf = emptyDiagram();
      const input = makeNode('input', 0, 0);
      const agent = makeNode('agent', 240, 0);
      agent.config.provider = 'openai';
      agent.config.model = 'gpt-6-sol';
      const out = makeNode('output', 500, 0);
      out.config.text = '{{previous}}';
      wf.nodes = [input, agent, out];
      wf.links = [makeLink(input.id, agent.id), makeLink(agent.id, out.id)];
      const saved = await runtime.save(wf, 0);

      await assert.rejects(
        runtime.saveEvals(wf.id, [{ label: 'bad regex', input: 'x', assertion: 'regex', expected: '[' }]),
        (err) => err instanceof ApiError && err.status === 400,
      );
      await assert.rejects(
        runtime.saveEvals(wf.id, [
          { label: 'bad schema', input: 'x', assertion: 'json_schema', expected: '[]' },
        ]),
        (err) => err instanceof ApiError && err.status === 400,
      );

      await runtime.saveEvals(wf.id, [
        { label: 'Regex', input: 'case 1', assertion: 'regex', expected: '#\\d+' },
        { label: 'JSON Path', input: 'case 2', assertion: 'json_path', expected: 'status=done' },
        {
          label: 'JSON Schema fail',
          input: 'case 3',
          assertion: 'json_schema',
          expected: '{"type":"object","required":["status","answer"]}',
        },
        {
          label: 'Token budget fail',
          input: 'case 4',
          assertion: 'contains',
          expected: 'done',
          maxTokens: 1,
        },
      ]);

      const suite = await runtime.runEvals(wf.id, saved.revision);
      const latest = suite.batches[0];
      assert.equal(latest.totalCount, 4);
      assert.equal(latest.passedCount, 2);
      assert.equal(latest.results[0].passed, true);
      assert.equal(latest.results[1].passed, true);
      assert.equal(latest.results[2].passed, false);
      assert.match(latest.results[2].reason ?? '', /answer/);
      assert.equal(latest.results[3].passed, false);
      assert.match(latest.results[3].reason ?? '', /бюджет токенов/i);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'runEvals supports llm_judge, historical revisions and modelOverride A/B batches without mutating saved workflow',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({
      provider: 'openai',
      models: [{ id: 'gpt-6-sol' }, { id: 'gpt-6-fast' }],
      tokensPerSecond: 100000,
    });
    const usedModels: string[] = [];
    let callIdx = 0;
    const answers = [
      fauxAssistantMessage('Неполный ответ'),
      fauxAssistantMessage('{"pass":false,"reason":"Нет выводов"}'),
      fauxAssistantMessage('Полный анализ и чёткие выводы'),
      fauxAssistantMessage('```json\n{"pass":true,"reason":"Точный ответ"}\n```'),
      fauxAssistantMessage('Ответ v1'),
      fauxAssistantMessage('{"pass":true,"reason":"Ок на v1"}'),
    ];
    faux.setResponses(
      answers.map((msg) => (ctx) => {
        const idx = callIdx++;
        if (ctx && typeof ctx === 'object' && 'systemPrompt' in ctx) {
          usedModels.push(String((ctx as { model?: string }).model ?? idx));
        }
        return msg;
      }),
    );

    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('No port');
    const base = `http://127.0.0.1:${addr.port}/api`;
    try {
      const wf = emptyDiagram();
      wf.title = 'Judge v1';
      const input = makeNode('input', 0, 0);
      const agent = makeNode('agent', 240, 0);
      agent.config.provider = 'openai';
      agent.config.model = 'gpt-6-sol';
      const out = makeNode('output', 500, 0);
      wf.nodes = [input, agent, out];
      wf.links = [makeLink(input.id, agent.id), makeLink(agent.id, out.id)];

      const s1 = await runtime.save(wf, 0);
      assert.equal(s1.revision, 1);

      wf.title = 'Judge v2';
      wf.nodes[1].config.instructions = 'Дай развёрнутые выводы';
      const s2 = await runtime.save(wf, 1);
      assert.equal(s2.revision, 2);

      await runtime.saveEvals(wf.id, [
        {
          label: 'Качество выводов',
          input: 'Проведи анализ',
          assertion: 'llm_judge',
          expected: 'Ответ должен содержать чёткие выводы',
        },
      ]);

      const batch1Suite = await runtime.runEvals(wf.id, 1);
      assert.equal(batch1Suite.batches[0].revision, 1);
      assert.equal(batch1Suite.batches[0].results[0].passed, false);
      assert.equal(batch1Suite.batches[0].results[0].judgeVerdict, 'Нет выводов');

      const httpRes = await fetch(`${base}/workflows/${wf.id}/evals/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revision: 2, modelOverride: { provider: 'openai', model: 'gpt-6-fast' } }),
      });
      assert.equal(httpRes.status, 200);
      const batch2Suite = (await httpRes.json()) as WorkflowEvalSuite;
      assert.equal(batch2Suite.batches.length, 2);
      assert.equal(batch2Suite.batches[0].revision, 2);
      assert.equal(batch2Suite.batches[0].modelOverride?.model, 'gpt-6-fast');
      assert.equal(batch2Suite.batches[0].results[0].passed, true);
      assert.equal(batch2Suite.batches[0].results[0].judgeVerdict, 'Точный ответ');

      const batch3Suite = await runtime.runEvals(wf.id, 1);
      assert.equal(batch3Suite.batches.length, 3);
      assert.equal(batch3Suite.batches[0].results[0].passed, true);

      const savedList = await runtime.list();
      assert.equal(savedList[0].workflow.nodes[1].config.model, 'gpt-6-sol');
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);
