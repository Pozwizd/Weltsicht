import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import type { Message } from '@earendil-works/pi-ai';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { emptyDiagram, makeLink, makeNode, type RunState } from '../shared/workflow.js';
import { openRuntime } from './runtime.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/m8-1-${crypto.randomUUID()}.sqlite`);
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

function offeredToolNames(messages: readonly Message[]): string[] {
  const names = new Set<string>();
  for (const msg of messages) {
    if (msg.role !== 'system') continue;
    for (const removed of msg.toolsRemoved ?? []) names.delete(removed.name);
    for (const added of msg.toolsAdded ?? []) names.add(added.name);
  }
  return [...names];
}

test(
  'AI node in codemode runs QuickJS script calling multiple tools and records nested traces',
  { timeout: 25000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    let offeredToolsTurn1: string[] = [];
    let codemodeResultText = '';

    faux.setResponses([
      (transcript) => {
        offeredToolsTurn1 = offeredToolNames(transcript.messages);
        return fauxAssistantMessage(
          [
            fauxToolCall('codemode', {
              code: [
                'const listText = await tools.knowledge_list({});',
                "const a = await tools.knowledge_read({ name: 'alpha.md' });",
                "const b = await tools.knowledge_read({ name: 'beta.md' });",
                "return { hasAlpha: listText.includes('alpha.md'), combined: a + '|' + b };",
              ].join('\n'),
            }),
          ],
          { stopReason: 'toolUse' },
        );
      },
      (transcript) => {
        const last = transcript.messages.at(-1);
        codemodeResultText =
          last?.role === 'toolResult'
            ? last.content
                .filter((part) => part.type === 'text')
                .map((part) => part.text)
                .join('\n')
            : '';
        return fauxAssistantMessage(`Итог из Code Mode: ${codemodeResultText}`);
      },
    ]);

    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      await runtime.saveKnowledge('alpha.md', 'ALPHA_DOC');
      await runtime.saveKnowledge('beta.md', 'BETA_DOC');

      const graph = emptyDiagram();
      const input = makeNode('input', 0, 0);
      const agent = makeNode('agent', 240, 0, 'Агент в Code Mode');
      agent.config.provider = 'openai';
      agent.config.model = 'gpt-6-sol';
      agent.config.toolExecutionMode = 'codemode';
      agent.config.tools = ['knowledge_list', 'knowledge_read'];
      agent.config.prompt = '{{input}}';
      const out = makeNode('output', 500, 0);
      graph.nodes = [input, agent, out];
      graph.links = [makeLink(input.id, agent.id), makeLink(agent.id, out.id)];

      const saved = await runtime.save(graph, 0);
      const run = await settle(
        runtime,
        await runtime.start(graph.id, saved.revision, 'Собери два документа', crypto.randomUUID()),
      );

      assert.equal(run.status, 'completed', run.error);
      assert.deepEqual(offeredToolsTurn1, ['codemode']);
      assert.match(codemodeResultText, /ALPHA_DOC\|BETA_DOC/);
      assert.match(run.output, /ALPHA_DOC\|BETA_DOC/);

      const agentStep = run.steps.find((step) => step.nodeId === agent.id);
      assert.ok(agentStep?.toolCalls?.some((call) => call.name === 'codemode'));
      assert.ok(agentStep?.toolCalls?.some((call) => call.name === 'codemode → knowledge_list'));
      assert.ok(agentStep?.toolCalls?.some((call) => call.name === 'codemode → knowledge_read'));
    } finally {
      await runtime.close();
    }
  },
);

test(
  'AI node in tool_search mode keeps MCP tools deferred until tool_search loads them dynamically',
  { timeout: 25000 },
  async (t) => {
    const calledRemoteTools: string[] = [];
    const mcpServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const rpc = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        id?: number;
        method: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
      };
      if (rpc.method === 'notifications/initialized') {
        res.writeHead(204).end();
        return;
      }
      if (rpc.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              protocolVersion: '2025-03-26',
              capabilities: {},
              serverInfo: { name: 'orders', version: '1.0' },
            },
          }),
        );
        return;
      }
      if (rpc.method === 'tools/list') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              tools: [
                {
                  name: 'search_orders',
                  description: 'Find customer orders by email',
                  inputSchema: { type: 'object', properties: { email: { type: 'string' } } },
                },
                {
                  name: 'refund_order',
                  description: 'Issue refund for a customer orderId',
                  inputSchema: {
                    type: 'object',
                    properties: { orderId: { type: 'string' } },
                    required: ['orderId'],
                  },
                },
                {
                  name: 'ping_health',
                  description: 'Check service health status',
                  inputSchema: { type: 'object', properties: {} },
                },
              ],
            },
          }),
        );
        return;
      }
      if (rpc.method === 'tools/call') {
        const toolName = rpc.params?.name ?? '';
        calledRemoteTools.push(toolName);
        const orderId = String(rpc.params?.arguments?.['orderId'] ?? '');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: { content: [{ type: 'text', text: `Refunded order ${orderId}` }] },
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });

    await new Promise<void>((resolveListen) => mcpServer.listen(0, '127.0.0.1', resolveListen));
    t.after(() => new Promise<void>((resolveClose) => mcpServer.close(() => resolveClose())));
    const address = mcpServer.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port for mock MCP');
    const mcpUrl = `http://127.0.0.1:${address.port}/mcp`;

    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    let offeredTurn1: string[] = [];
    let offeredTurn2: string[] = [];

    faux.setResponses([
      (transcript) => {
        offeredTurn1 = offeredToolNames(transcript.messages);
        return fauxAssistantMessage([fauxToolCall('tool_search', { query: 'refund order' })], {
          stopReason: 'toolUse',
        });
      },
      (transcript) => {
        offeredTurn2 = offeredToolNames(transcript.messages);
        return fauxAssistantMessage([fauxToolCall('mcp__orders__refund_order', { orderId: 'ORD-7' })], {
          stopReason: 'toolUse',
        });
      },
      (transcript) => {
        const last = transcript.messages.at(-1);
        const text =
          last?.role === 'toolResult'
            ? last.content
                .filter((part) => part.type === 'text')
                .map((part) => part.text)
                .join('\n')
            : '';
        return fauxAssistantMessage(`Готово: ${text}`);
      },
    ]);

    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    try {
      const statuses = await runtime.saveMcpServer('orders', { url: mcpUrl });
      assert.equal(statuses[0]?.connected, true);
      assert.equal(statuses[0]?.toolCount, 3);

      const graph = emptyDiagram();
      const input = makeNode('input', 0, 0);
      const agent = makeNode('agent', 240, 0, 'Оператор возвратов');
      agent.config.provider = 'openai';
      agent.config.model = 'gpt-6-sol';
      agent.config.toolExecutionMode = 'tool_search';
      agent.config.tools = [];
      agent.config.prompt = '{{input}}';
      const out = makeNode('output', 500, 0);
      graph.nodes = [input, agent, out];
      graph.links = [makeLink(input.id, agent.id), makeLink(agent.id, out.id)];

      const saved = await runtime.save(graph, 0);
      const run = await settle(
        runtime,
        await runtime.start(graph.id, saved.revision, 'Верни заказ ORD-7', crypto.randomUUID()),
      );

      assert.equal(run.status, 'completed', run.error);
      assert.deepEqual(offeredTurn1, ['tool_search']);
      assert.ok(offeredTurn2.includes('tool_search'));
      assert.ok(offeredTurn2.includes('mcp__orders__refund_order'));
      assert.deepEqual(calledRemoteTools, ['refund_order']);
      assert.match(run.output, /Refunded order ORD-7/);
    } finally {
      await runtime.close();
    }
  },
);
