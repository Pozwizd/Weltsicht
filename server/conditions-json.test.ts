import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import {
  emptyDiagram,
  evaluateCondition,
  extractJsonCandidate,
  makeLink,
  makeNode,
  parseDiagram,
  validateJsonOutput,
  validateWorkflow,
  type RunState,
} from '../shared/workflow.js';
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

test('evaluateCondition handles all operators, json_path, fenced markdown and prototype safety', () => {
  assert.equal(evaluateCondition('contains', 'Alpha Beta', 'beta'), true);
  assert.equal(evaluateCondition('not_contains', 'Alpha Beta', 'gamma'), true);
  assert.equal(evaluateCondition('not_contains', 'Alpha Beta', 'ALPHA'), false);
  assert.equal(evaluateCondition('equals', 'Done', 'done'), true);
  assert.equal(evaluateCondition('not_equals', 'pending', 'done'), true);
  assert.equal(evaluateCondition('regex', 'Task #42 ready', '#\\d+\\s+ready'), true);
  assert.equal(evaluateCondition('regex', 'Task ready', '#\\d+'), false);
  assert.equal(evaluateCondition('regex', 'bad', '['), false);

  assert.equal(evaluateCondition('json_path', '{"status":"done","done":true}', 'status=done'), true);
  assert.equal(evaluateCondition('json_path', '{"status":"done","done":true}', 'done=true'), true);
  assert.equal(
    evaluateCondition('json_path', '```json\n{"meta":{"state":"Ready","count":3}}\n```', 'meta.state=Ready'),
    true,
  );
  assert.equal(evaluateCondition('json_path', '{"meta":{"count":3}}', 'meta.count=3'), true);
  assert.equal(evaluateCondition('json_path', '{"meta":{"count":3}}', 'meta.count'), true);
  assert.equal(evaluateCondition('json_path', '{"status":"pending"}', 'status=done'), false);
  assert.equal(evaluateCondition('json_path', '{"status":"done"}', '__proto__.polluted=1'), false);
  assert.equal(evaluateCondition('json_path', '{"constructor":"evil"}', 'constructor=evil'), false);
  assert.equal(extractJsonCandidate('```json\n{"ok":true}\n```'), '{"ok":true}');
});

test('validateWorkflow validates regex syntax, JSON outputSchema and maxIterations up to 50', () => {
  const graph = emptyDiagram();
  const input = makeNode('input', 0, 0);
  const agent = makeNode('agent', 240, 0);
  agent.config.responseFormat = 'json';
  agent.config.outputSchema =
    '{"type":"object","required":["done","answer"],"properties":{"done":{"type":"boolean"},"answer":{"type":"string"}}}';
  const cond = makeNode('condition', 500, 0);
  cond.config.operator = 'regex';
  cond.config.value = 'ok|done';
  cond.config.maxIterations = 25;
  const out = makeNode('output', 760, 0);
  graph.nodes = [input, agent, cond, out];
  graph.links = [
    makeLink(input.id, agent.id),
    makeLink(agent.id, cond.id),
    makeLink(cond.id, out.id, 'true'),
    { ...makeLink(cond.id, agent.id, 'false'), loop: true, dashed: true, label: 'Повтор' },
  ];

  assert.deepEqual(validateWorkflow(graph), []);
  const roundtrip = parseDiagram(JSON.parse(JSON.stringify(graph)));
  assert.equal(roundtrip.nodes[2].config.maxIterations, 25);

  const badRegex = structuredClone(graph);
  badRegex.nodes[2].config.value = '[unclosed';
  assert.ok(validateWorkflow(badRegex).some((issue) => issue.message.includes('регулярное выражение')));

  const badSchema = structuredClone(graph);
  badSchema.nodes[1].config.outputSchema = 'not-json';
  assert.ok(validateWorkflow(badSchema).some((issue) => issue.message.includes('JSON Schema')));

  assert.equal(validateJsonOutput('{"done":true,"answer":"ok"}', agent.config.outputSchema).ok, true);
  assert.equal(validateJsonOutput('{"done":"yes"}', agent.config.outputSchema).ok, false);
});

test(
  'AI node validates fenced JSON, triggers single self-repair on invalid JSON, and completes json_path loop',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    const prompts: string[] = [];
    faux.setResponses([
      (transcript) => {
        prompts.push(JSON.stringify(transcript));
        return fauxAssistantMessage('```json\n{"done":false,"answer":"step 1"}\n```');
      },
      (transcript) => {
        prompts.push(JSON.stringify(transcript));
        return fauxAssistantMessage('Здесь нет JSON, извините');
      },
      (transcript) => {
        prompts.push(JSON.stringify(transcript));
        return fauxAssistantMessage('{"done":true,"answer":"final ok"}');
      },
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const graph = emptyDiagram();
      const input = makeNode('input', 0, 0);
      const agent = makeNode('agent', 240, 0);
      agent.label = 'Решатель';
      agent.config.provider = 'openai';
      agent.config.model = 'gpt-6-sol';
      agent.config.prompt = 'Задача: {{input}}\nПредыдущий шаг: {{previous}}';
      agent.config.responseFormat = 'json';
      agent.config.outputSchema =
        '{"type":"object","required":["done","answer"],"properties":{"done":{"type":"boolean"},"answer":{"type":"string"}}}';
      const cond = makeNode('condition', 520, 0);
      cond.config.operator = 'json_path';
      cond.config.value = 'done=true';
      cond.config.maxIterations = 5;
      const doneOut = makeNode('output', 800, 0);
      graph.nodes = [input, agent, cond, doneOut];
      graph.links = [
        makeLink(input.id, agent.id),
        makeLink(agent.id, cond.id),
        makeLink(cond.id, doneOut.id, 'true'),
        { ...makeLink(cond.id, agent.id, 'false'), loop: true, dashed: true, label: 'Повтор' },
      ];

      const saved = await runtime.save(graph, 0);
      const run = await settle(
        runtime,
        await runtime.start(graph.id, saved.revision, 'Сделай задачу', crypto.randomUUID()),
      );
      assert.equal(run.status, 'completed');
      assert.equal(faux.state.callCount, 3);
      assert.match(prompts[0], /JSON/i);
      assert.match(prompts[2], /JSON-формат|JSON/i);
      assert.deepEqual(JSON.parse(run.output), { done: true, answer: 'final ok' });
    } finally {
      await runtime.close();
    }
  },
);
