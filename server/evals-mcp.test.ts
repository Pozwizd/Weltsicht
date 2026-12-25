import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { emptyDiagram, makeLink, makeNode } from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import type { McpServerStatus, RunState, ToolCatalogItem, WorkflowEvalSuite } from '../shared/workflow.js';
import { openRuntime } from './runtime.js';
import { createApi } from './http.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/evals-mcp-${crypto.randomUUID()}.sqlite`);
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
  'MCP HTTP bridge discovers remote tools without leaking secrets and ThinkingNode executes mcp__* calls',
  { timeout: 15000 },
  async (t) => {
    const dbPath = await database(t);
    let sawAuthHeader = false;
    const mcpServer = createServer(async (req, res) => {
      if (req.headers['x-mcp-secret'] === 'secret-token') sawAuthHeader = true;
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        id?: number;
        method: string;
        params?: Record<string, unknown>;
      };
      res.setHeader('mcp-session-id', 'test-session-1');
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
              serverInfo: { name: 'support', version: '1.0.0' },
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
            result: {
              tools: [
                {
                  name: 'lookup_ticket',
                  description: 'Find support ticket SLA by ID',
                  inputSchema: {
                    type: 'object',
                    properties: { ticketId: { type: 'string' } },
                    required: ['ticketId'],
                  },
                },
              ],
            },
          }),
        );
        return;
      }
      if (payload.method === 'tools/call') {
        const args = (payload.params?.['arguments'] as Record<string, unknown> | undefined) ?? {};
        const ticketId = String(args['ticketId'] ?? '');
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: payload.id,
            result: {
              content: [{ type: 'text', text: `Ticket ${ticketId}: VIP SLA 2h` }],
              isError: false,
            },
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => mcpServer.listen(0, '127.0.0.1', r));
    const mcpAddr = mcpServer.address();
    if (!mcpAddr || typeof mcpAddr === 'string') throw new Error('No MCP address');
    // Close the MCP server even if openRuntime fails below; otherwise the open handle keeps the test process alive.
    t.after(() => {
      mcpServer.close();
      mcpServer.closeAllConnections();
    });

    await writeFile(
      `${dbPath}.mcp.json`,
      JSON.stringify({
        servers: {
          support: {
            url: `http://127.0.0.1:${mcpAddr.port}/mcp`,
            headers: { 'x-mcp-secret': 'secret-token' },
          },
        },
      }),
      'utf8',
    );

    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      () =>
        fauxAssistantMessage(
          [fauxToolCall('mcp__support__lookup_ticket', { ticketId: 'T-42' }, { id: 'mcp-1' })],
          { stopReason: 'toolUse' },
        ),
      (transcript) => {
        const toolMsg = transcript.messages.find((msg) => msg.role === 'toolResult');
        const text = toolMsg?.content
          .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
          .map((part) => part.text)
          .join('\n');
        return fauxAssistantMessage(`Статус обращения: ${text ?? 'неизвестно'}`);
      },
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(dbPath, models);
    const apiServer = createApi(runtime);
    await new Promise<void>((r) => apiServer.listen(0, '127.0.0.1', r));
    const apiAddr = apiServer.address();
    if (!apiAddr || typeof apiAddr === 'string') throw new Error('No API address');
    const base = `http://127.0.0.1:${apiAddr.port}/api`;

    try {
      assert.equal(sawAuthHeader, true);
      const mcpRes = await fetch(`${base}/mcp`);
      assert.equal(mcpRes.status, 200);
      const mcpRaw = await mcpRes.text();
      assert.doesNotMatch(mcpRaw, /secret-token|x-mcp-secret/);
      const mcpStatus = JSON.parse(mcpRaw) as McpServerStatus[];
      assert.equal(mcpStatus.length, 1);
      assert.equal(mcpStatus[0].connected, true);
      assert.equal(mcpStatus[0].toolCount, 1);
      assert.deepEqual(mcpStatus[0].tools, ['mcp__support__lookup_ticket']);

      const catalog = (await (await fetch(`${base}/tools`)).json()) as ToolCatalogItem[];
      assert.ok(catalog.some((item) => item.name === 'mcp__support__lookup_ticket' && item.source === 'mcp'));

      const graph = emptyDiagram();
      graph.nodes = [
        makeNode('input', 100, 200),
        makeNode('agent', 420, 200, 'Поддержка'),
        makeNode('output', 740, 200),
      ];
      graph.nodes[1].config.tools = ['mcp__support__lookup_ticket'];
      graph.links = [
        makeLink(graph.nodes[0].id, graph.nodes[1].id),
        makeLink(graph.nodes[1].id, graph.nodes[2].id),
      ];
      await runtime.save(graph, 0);
      const done = await settled(runtime, await runtime.start(graph.id, 1, 'Проверь T-42', 'mcp-call-1'));
      assert.equal(done.status, 'completed', done.error);
      assert.match(done.output, /Ticket T-42: VIP SLA 2h/);
      const agentStep = done.steps.find((item) => item.type === 'agent')!;
      assert.equal(agentStep.toolCalls?.[0].name, 'mcp__support__lookup_ticket');
      assert.equal(agentStep.toolCalls?.[0].status, 'done');
      assert.match(agentStep.toolCalls?.[0].output ?? '', /VIP SLA 2h/);
    } finally {
      apiServer.close();
      apiServer.closeAllConnections();
      await runtime.close();
    }
  },
);

test(
  'EvalSuiteDoc persists cases across reopen, evaluates batches, and rejects interactive approval',
  { timeout: 15000 },
  async (t) => {
    const dbPath = await database(t);
    const graph = templateDiagram('starter');
    const approvalGraph = emptyDiagram();
    approvalGraph.nodes = [
      makeNode('input', 100, 200),
      makeNode('approval', 420, 200),
      makeNode('output', 740, 200),
    ];
    approvalGraph.links = [
      makeLink(approvalGraph.nodes[0].id, approvalGraph.nodes[1].id),
      makeLink(approvalGraph.nodes[1].id, approvalGraph.nodes[2].id, 'true'),
    ];

    let runtime = await openRuntime(dbPath);
    try {
      await runtime.save(graph, 0);
      await runtime.save(approvalGraph, 0);
      await runtime.saveEvals(graph.id, [
        { id: 'c1', label: 'Непустой ответ', input: 'запрос альфа', assertion: 'not_empty', expected: '' },
        {
          id: 'c2',
          label: 'Содержит альфа',
          input: 'тест альфа',
          assertion: 'contains',
          expected: 'альфа',
        },
        {
          id: 'c3',
          label: 'Отсутствующий маркер',
          input: 'тест бета',
          assertion: 'contains',
          expected: 'несуществующее_слово',
        },
      ]);
      await runtime.saveEvals(approvalGraph.id, [
        { id: 'a1', label: 'Блок', input: 'проверь', assertion: 'not_empty', expected: '' },
      ]);
    } finally {
      await runtime.close();
    }

    runtime = await openRuntime(dbPath);
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('No API address');
    const base = `http://127.0.0.1:${addr.port}/api`;
    try {
      const loadedRes = await fetch(`${base}/workflows/${graph.id}/evals`);
      assert.equal(loadedRes.status, 200);
      const loaded = (await loadedRes.json()) as WorkflowEvalSuite;
      assert.equal(loaded.cases.length, 3);

      const batchRes = await fetch(`${base}/workflows/${graph.id}/evals/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revision: 1 }),
      });
      assert.equal(batchRes.status, 200);
      const suite = (await batchRes.json()) as WorkflowEvalSuite;
      assert.equal(suite.batches.length, 1);
      assert.equal(suite.batches[0].passedCount, 2);
      assert.equal(suite.batches[0].totalCount, 3);
      assert.equal(suite.batches[0].results[0].passed, true);
      assert.equal(suite.batches[0].results[1].passed, true);
      assert.equal(suite.batches[0].results[2].passed, false);
      for (const item of suite.batches[0].results) {
        const runRes = await fetch(`${base}/runs/${item.runId}`);
        assert.equal(runRes.status, 200);
      }

      const blockedRes = await fetch(`${base}/workflows/${approvalGraph.id}/evals/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revision: 1 }),
      });
      assert.equal(blockedRes.status, 422);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);

test(
  'creates, updates, persists, and deletes MCP servers via PUT/DELETE /api/mcp/:name without exposing secrets',
  { timeout: 15000 },
  async (t) => {
    const dbPath = await database(t);
    const mcpServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        id?: number;
        method: string;
      };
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
              serverInfo: { name: 'demo', version: '1' },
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
            result: {
              tools: [
                {
                  name: 'ping',
                  description: 'Ping demo server',
                  inputSchema: { type: 'object', properties: {} },
                },
              ],
            },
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

    const runtime1 = await openRuntime(dbPath);
    const api1 = createApi(runtime1);
    await new Promise<void>((r) => api1.listen(0, '127.0.0.1', r));
    const addr1 = api1.address();
    if (!addr1 || typeof addr1 === 'string') throw new Error('No API addr');
    const base1 = `http://127.0.0.1:${addr1.port}/api`;

    try {
      const badRes = await fetch(`${base1}/mcp/bad`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: 'http://example.com/mcp' }),
      });
      assert.equal(badRes.status, 400);

      const putRes = await fetch(`${base1}/mcp/demo`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          url: `http://127.0.0.1:${mcpAddr.port}/mcp`,
          headers: { 'x-demo-secret': 'super-secret-value' },
        }),
      });
      assert.equal(putRes.status, 200);
      const putRaw = await putRes.text();
      assert.doesNotMatch(putRaw, /super-secret-value|x-demo-secret/);
      const list1 = JSON.parse(putRaw) as McpServerStatus[];
      assert.equal(list1.length, 1);
      assert.equal(list1[0].name, 'demo');
      assert.equal(list1[0].connected, true);
      assert.equal(list1[0].hasHeaders, true);
      assert.equal(list1[0].toolCount, 1);
      assert.deepEqual(list1[0].tools, ['mcp__demo__ping']);
    } finally {
      api1.close();
      api1.closeAllConnections();
      await runtime1.close();
    }

    const runtime2 = await openRuntime(dbPath);
    const api2 = createApi(runtime2);
    await new Promise<void>((r) => api2.listen(0, '127.0.0.1', r));
    const addr2 = api2.address();
    if (!addr2 || typeof addr2 === 'string') throw new Error('No API addr');
    const base2 = `http://127.0.0.1:${addr2.port}/api`;
    try {
      const getRes = await fetch(`${base2}/mcp`);
      assert.equal(getRes.status, 200);
      const getList = (await getRes.json()) as McpServerStatus[];
      assert.equal(getList.length, 1);
      assert.equal(getList[0].connected, true);

      const delRes = await fetch(`${base2}/mcp/demo`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);
      const afterDel = (await delRes.json()) as McpServerStatus[];
      assert.equal(afterDel.length, 0);

      const tools = (await (await fetch(`${base2}/tools`)).json()) as ToolCatalogItem[];
      assert.equal(
        tools.some((item) => item.name === 'mcp__demo__ping'),
        false,
      );
    } finally {
      api2.close();
      api2.closeAllConnections();
      await runtime2.close();
    }
  },
);
