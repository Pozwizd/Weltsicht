import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import type { Message } from '@earendil-works/pi-ai';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import {
  emptyDiagram,
  makeLink,
  makeNode,
  subworkflowToolName,
  validateWorkflow,
  type AgentReadinessReport,
  type RunState,
  type TemplateKind,
} from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import { openRuntime } from './runtime.js';
import { createApi } from './http.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/m9-1-${crypto.randomUUID()}.sqlite`);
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

function lastToolResult(messages: readonly Message[]): { text: string; isError: boolean } {
  const last = [...messages].reverse().find((m) => m.role === 'toolResult');
  if (!last || last.role !== 'toolResult') return { text: '', isError: false };
  const text = last.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
  return { text, isError: Boolean(last.isError) };
}

test('saving and deleting a workflow registers/unregisters workflow__<id> tool (excluding approval seconds=0)', async (t) => {
  const runtime = await openRuntime(await database(t), createModels());
  try {
    const child = emptyDiagram();
    child.id = 'child_helper';
    child.title = 'Дочерний помощник';
    const cIn = makeNode('input', 0, 0);
    const cOut = makeNode('output', 300, 0);
    cOut.config.text = 'OK: {{input}}';
    child.nodes = [cIn, cOut];
    child.links = [makeLink(cIn.id, cOut.id)];
    await runtime.save(child, 0);

    const interactive = emptyDiagram();
    interactive.id = 'interactive_wf';
    interactive.title = 'Интерактивный';
    const iIn = makeNode('input', 0, 0);
    const iApp = makeNode('approval', 250, 0);
    iApp.config.seconds = 0;
    const iYes = makeNode('output', 500, 0);
    const iNo = makeNode('output', 500, 160);
    interactive.nodes = [iIn, iApp, iYes, iNo];
    interactive.links = [
      makeLink(iIn.id, iApp.id),
      makeLink(iApp.id, iYes.id, 'true'),
      makeLink(iApp.id, iNo.id, 'false'),
    ];
    await runtime.save(interactive, 0);

    const catalog = runtime.tools();
    const childTool = catalog.find((item) => item.name === 'workflow__child_helper');
    assert.ok(childTool);
    assert.equal(childTool.source, 'workflow');
    assert.equal(
      catalog.some((item) => item.name === 'workflow__interactive_wf'),
      false,
    );

    await runtime.deleteWorkflow('child_helper');
    assert.equal(
      runtime.tools().some((item) => item.name === 'workflow__child_helper'),
      false,
    );
  } finally {
    await runtime.close();
  }
});

test(
  'parent AI node invokes child subworkflow via direct call and inside QuickJS codemode',
  { timeout: 25000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    let seenDirectResult = '';
    let seenCodemodeResult = '';

    faux.setResponses([
      () =>
        fauxAssistantMessage([fauxToolCall('workflow__child_echo', { input: 'данные-1' })], {
          stopReason: 'toolUse',
        }),
      (transcript) => {
        seenDirectResult = lastToolResult(transcript.messages).text;
        return fauxAssistantMessage(`Direct answer: ${seenDirectResult}`);
      },
      () =>
        fauxAssistantMessage(
          [
            fauxToolCall('codemode', {
              code: `const res = await tools.workflow__child_echo({ input: 'данные-2' }); return { childOutput: res };`,
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      (transcript) => {
        seenCodemodeResult = lastToolResult(transcript.messages).text;
        return fauxAssistantMessage(`Codemode answer: ${seenCodemodeResult}`);
      },
    ]);

    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const child = emptyDiagram();
      child.id = 'child_echo';
      child.title = 'Эхо-воркер';
      const cIn = makeNode('input', 0, 0);
      const cOut = makeNode('output', 250, 0);
      cOut.config.text = 'SUB_OK:{{input}}';
      child.nodes = [cIn, cOut];
      child.links = [makeLink(cIn.id, cOut.id)];
      await runtime.save(child, 0);

      // 1. Direct mode
      const parentDirect = emptyDiagram();
      parentDirect.id = 'parent_direct';
      const dIn = makeNode('input', 0, 0);
      const dAgent = makeNode('agent', 250, 0, 'Оркестратор Direct');
      dAgent.config.provider = 'openai';
      dAgent.config.model = 'gpt-6-sol';
      dAgent.config.tools = [subworkflowToolName('child_echo')];
      dAgent.config.prompt = '{{input}}';
      const dOut = makeNode('output', 520, 0);
      parentDirect.nodes = [dIn, dAgent, dOut];
      parentDirect.links = [makeLink(dIn.id, dAgent.id), makeLink(dAgent.id, dOut.id)];
      const savedDirect = await runtime.save(parentDirect, 0);
      const runDirect = await settle(
        runtime,
        await runtime.start(parentDirect.id, savedDirect.revision, 'Run direct', crypto.randomUUID()),
      );
      assert.equal(runDirect.status, 'completed', runDirect.error);
      assert.equal(seenDirectResult, 'SUB_OK:данные-1');
      assert.match(runDirect.output, /SUB_OK:данные-1/);

      // 2. Code Mode
      const parentCode = emptyDiagram();
      parentCode.id = 'parent_code';
      const kIn = makeNode('input', 0, 0);
      const kAgent = makeNode('agent', 250, 0, 'Оркестратор Code Mode');
      kAgent.config.provider = 'openai';
      kAgent.config.model = 'gpt-6-sol';
      kAgent.config.toolExecutionMode = 'codemode';
      kAgent.config.tools = [subworkflowToolName('child_echo')];
      kAgent.config.prompt = '{{input}}';
      const kOut = makeNode('output', 520, 0);
      parentCode.nodes = [kIn, kAgent, kOut];
      parentCode.links = [makeLink(kIn.id, kAgent.id), makeLink(kAgent.id, kOut.id)];
      const savedCode = await runtime.save(parentCode, 0);
      const runCode = await settle(
        runtime,
        await runtime.start(parentCode.id, savedCode.revision, 'Run codemode', crypto.randomUUID()),
      );
      assert.equal(runCode.status, 'completed', runCode.error);
      assert.match(seenCodemodeResult, /SUB_OK:данные-2/);
      const step = runCode.steps.find((s) => s.nodeId === kAgent.id);
      assert.ok(step?.toolCalls?.some((call) => call.name === 'codemode → workflow__child_echo'));
    } finally {
      await runtime.close();
    }
  },
);

test(
  'blocks self-recursion, indirect cycles and nesting beyond depth 3 with clean error tool results',
  { timeout: 30000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    const capturedErrors: Array<{ text: string; isError: boolean }> = [];

    const mkSingleAgent = (wfId: string, toolName: string) => {
      const wf = emptyDiagram();
      wf.id = wfId;
      wf.title = wfId;
      const nIn = makeNode('input', 0, 0);
      const nAg = makeNode('agent', 220, 0, wfId);
      nAg.config.provider = 'openai';
      nAg.config.model = 'gpt-6-sol';
      nAg.config.tools = [toolName];
      nAg.config.prompt = '{{input}}';
      const nOut = makeNode('output', 440, 0);
      wf.nodes = [nIn, nAg, nOut];
      wf.links = [makeLink(nIn.id, nAg.id), makeLink(nAg.id, nOut.id)];
      return wf;
    };

    faux.setResponses([
      // 1. Self recursion: cycle_self calls workflow__cycle_self
      () =>
        fauxAssistantMessage([fauxToolCall('workflow__cycle_self', { input: 'loop' })], {
          stopReason: 'toolUse',
        }),
      (transcript) => {
        const res = lastToolResult(transcript.messages);
        capturedErrors.push(res);
        return fauxAssistantMessage(`Self blocked: ${res.text}`);
      },
      // 2. Indirect cycle: cycle_a -> cycle_b -> cycle_a
      () =>
        fauxAssistantMessage([fauxToolCall('workflow__cycle_b', { input: 'step1' })], {
          stopReason: 'toolUse',
        }),
      () =>
        fauxAssistantMessage([fauxToolCall('workflow__cycle_a', { input: 'step2' })], {
          stopReason: 'toolUse',
        }),
      (transcript) => {
        const res = lastToolResult(transcript.messages);
        capturedErrors.push(res);
        return fauxAssistantMessage(`Cycle blocked: ${res.text}`);
      },
      (transcript) => fauxAssistantMessage(`A done: ${lastToolResult(transcript.messages).text}`),
      // 3. Depth chain: d0 -> d1 -> d2 -> d3 -> d4 (rejected at depth 3)
      () => fauxAssistantMessage([fauxToolCall('workflow__d1', { input: '1' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall('workflow__d2', { input: '2' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall('workflow__d3', { input: '3' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage([fauxToolCall('workflow__d4', { input: '4' })], { stopReason: 'toolUse' }),
      (transcript) => {
        const res = lastToolResult(transcript.messages);
        capturedErrors.push(res);
        return fauxAssistantMessage(`D3 caught: ${res.text}`);
      },
      (transcript) => fauxAssistantMessage(`D2 <- ${lastToolResult(transcript.messages).text}`),
      (transcript) => fauxAssistantMessage(`D1 <- ${lastToolResult(transcript.messages).text}`),
      (transcript) => fauxAssistantMessage(`D0 <- ${lastToolResult(transcript.messages).text}`),
    ]);

    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const selfWf = mkSingleAgent('cycle_self', 'workflow__cycle_self');
      const savedSelf = await runtime.save(selfWf, 0);
      const runSelf = await settle(
        runtime,
        await runtime.start(selfWf.id, savedSelf.revision, 'test self', crypto.randomUUID()),
      );
      assert.equal(runSelf.status, 'completed', runSelf.error);
      assert.equal(capturedErrors[0]?.isError, true);
      assert.match(capturedErrors[0]?.text ?? '', /рекурсивн/i);

      const wfB = mkSingleAgent('cycle_b', 'workflow__cycle_a');
      const wfA = mkSingleAgent('cycle_a', 'workflow__cycle_b');
      await runtime.save(wfB, 0);
      const savedA = await runtime.save(wfA, 0);
      const runCycle = await settle(
        runtime,
        await runtime.start(wfA.id, savedA.revision, 'test cycle', crypto.randomUUID()),
      );
      assert.equal(runCycle.status, 'completed', runCycle.error);
      assert.equal(capturedErrors[1]?.isError, true);
      assert.match(capturedErrors[1]?.text ?? '', /cycle_a → cycle_b → cycle_a/);

      await runtime.save(mkSingleAgent('d4', 'knowledge_list'), 0);
      await runtime.save(mkSingleAgent('d3', 'workflow__d4'), 0);
      await runtime.save(mkSingleAgent('d2', 'workflow__d3'), 0);
      await runtime.save(mkSingleAgent('d1', 'workflow__d2'), 0);
      const savedD0 = await runtime.save(mkSingleAgent('d0', 'workflow__d1'), 0);
      const runDepth = await settle(
        runtime,
        await runtime.start('d0', savedD0.revision, 'test depth', crypto.randomUUID()),
      );
      assert.equal(runDepth.status, 'completed', runDepth.error);
      assert.equal(capturedErrors[2]?.isError, true);
      assert.match(capturedErrors[2]?.text ?? '', /максимальная глубина.*3/i);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'preflightWorkflow transitively aggregates child subworkflow providers, MCP servers and missing subworkflows',
  { timeout: 15000 },
  async (t) => {
    const dbPath = await database(t);
    const mcpServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method: string };
      if (payload.method === 'notifications/initialized') {
        res.writeHead(202).end();
        return;
      }
      if (payload.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: payload.id,
            result: {
              protocolVersion: '2025-03-26',
              capabilities: {},
              serverInfo: { name: 'crm', version: '1' },
            },
          }),
        );
        return;
      }
      if (payload.method === 'tools/list') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: payload.id,
            result: { tools: [{ name: 'lookup', description: 'Lookup', inputSchema: { type: 'object' } }] },
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => mcpServer.listen(0, '127.0.0.1', r));
    const mcpAddr = mcpServer.address();
    if (!mcpAddr || typeof mcpAddr === 'string') throw new Error('No MCP addr');
    t.after(() => {
      mcpServer.close();
      mcpServer.closeAllConnections();
    });

    const runtime = await openRuntime(dbPath);
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const apiAddr = server.address();
    if (!apiAddr || typeof apiAddr === 'string') throw new Error('No API addr');
    const base = `http://127.0.0.1:${apiAddr.port}/api`;

    try {
      const child = emptyDiagram();
      child.id = 'child_crm';
      const cIn = makeNode('input', 0, 0);
      const cAg = makeNode('agent', 240, 0, 'CRM Worker');
      cAg.config.provider = 'anthropic';
      cAg.config.model = 'claude-sonnet-4-5';
      cAg.config.tools = ['mcp__crm__lookup'];
      const cOut = makeNode('output', 500, 0);
      child.nodes = [cIn, cAg, cOut];
      child.links = [makeLink(cIn.id, cAg.id), makeLink(cAg.id, cOut.id)];

      const parent = emptyDiagram();
      parent.id = 'parent_orch';
      const pIn = makeNode('input', 0, 0);
      const pAg = makeNode('agent', 240, 0, 'Parent Orchestrator');
      pAg.config.provider = 'openai';
      pAg.config.model = 'gpt-6-sol';
      pAg.config.tools = ['workflow__child_crm'];
      const pOut = makeNode('output', 500, 0);
      parent.nodes = [pIn, pAg, pOut];
      parent.links = [makeLink(pIn.id, pAg.id), makeLink(pAg.id, pOut.id)];

      await runtime.save(parent, 0);
      await runtime.providerAuth.setApiKey('openai', 'sk-openai-test');

      // Before child_crm is saved: preflight reports missing subworkflow
      const preBefore = (await (
        await fetch(`${base}/workflows/parent_orch/preflight`)
      ).json()) as AgentReadinessReport;
      assert.equal(preBefore.ready, false);
      assert.ok(preBefore.missing.some((m) => m.kind === 'subworkflow' && m.targetId === 'child_crm'));

      // After child_crm is saved: preflight transitively discovers anthropic + mcp crm
      await runtime.save(child, 0);
      const preTransitive = (await (
        await fetch(`${base}/workflows/parent_orch/preflight`)
      ).json()) as AgentReadinessReport;
      assert.equal(preTransitive.ready, false);
      assert.ok(preTransitive.requirements.providers.includes('openai'));
      assert.ok(preTransitive.requirements.providers.includes('anthropic'));
      assert.ok(preTransitive.requirements.mcpServers.includes('crm'));
      assert.ok(preTransitive.missing.some((m) => m.kind === 'provider' && m.targetId === 'anthropic'));
      assert.ok(preTransitive.missing.some((m) => m.kind === 'mcp' && m.targetId === 'crm'));

      // Connect anthropic & crm -> parent preflight becomes 100% ready
      await runtime.providerAuth.setApiKey('anthropic', 'sk-ant-test');
      await runtime.saveMcpServer('crm', { url: `http://127.0.0.1:${mcpAddr.port}/mcp` });
      const preReady = (await (
        await fetch(`${base}/workflows/parent_orch/preflight`)
      ).json()) as AgentReadinessReport;
      assert.equal(preReady.ready, true);
      assert.deepEqual(preReady.missing, []);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);

test('all 9 built-in workflow templates validate with zero issues', () => {
  const kinds: TemplateKind[] = [
    'verify_fix',
    'webhook_triage',
    'scheduled_monitor',
    'codemode_research',
    'perspectives',
    'compaction',
    'research',
    'decision',
    'starter',
  ];
  for (const kind of kinds) {
    const wf = templateDiagram(kind);
    const issues = validateWorkflow(wf);
    assert.deepEqual(issues, [], `Template ${kind} has validation issues`);
  }
});
