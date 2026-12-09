import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildHarnessBundle, parseHarnessBundle } from '../shared/pi-export.js';
import { emptyDiagram, extractAgentRequirements, makeLink, makeNode } from '../shared/workflow.js';
import type { AgentReadinessReport } from '../shared/workflow.js';
import { openRuntime } from './runtime.js';
import { createApi } from './http.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/preflight-${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of ['', '-wal', '-shm', '.auth', '.knowledge', '.mcp.json']) {
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
    }
  });
  return path;
}

test(
  'extracts agent requirements into HarnessBundle and updates GET /api/workflows/:id/preflight after onboarding provider & MCP',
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
            result: {
              tools: [
                {
                  name: 'lookup',
                  description: 'CRM customer lookup',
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

    const graph = emptyDiagram();
    graph.title = 'CRM Агент';
    const nIn = makeNode('input', 100, 200);
    const nAgent = makeNode('agent', 400, 200, 'CRM Аналитик');
    nAgent.config.provider = 'anthropic';
    nAgent.config.model = 'claude-sonnet-4-5';
    nAgent.config.tools = ['mcp__crm__lookup', 'knowledge_read', 'read'];
    const nOut = makeNode('output', 700, 200);
    graph.nodes = [nIn, nAgent, nOut];
    graph.links = [makeLink(nIn.id, nAgent.id), makeLink(nAgent.id, nOut.id)];

    // Pure extraction & HarnessBundle manifest check
    const reqs = extractAgentRequirements(graph);
    assert.deepEqual(reqs.providers, ['anthropic']);
    assert.deepEqual(reqs.mcpServers, ['crm']);
    assert.equal(reqs.knowledgeToolsUsed, true);
    assert.equal(reqs.codingToolsUsed, true);
    assert.deepEqual(reqs.compactionWorkflowIds, []);

    const bundle = buildHarnessBundle({ workflow: graph });
    assert.deepEqual(bundle.requirements, reqs);
    const parsedBundle = parseHarnessBundle(JSON.parse(JSON.stringify(bundle)));
    assert.deepEqual(parsedBundle.requirements, reqs);

    const runtime = await openRuntime(dbPath);
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const apiAddr = server.address();
    if (!apiAddr || typeof apiAddr === 'string') throw new Error('No API addr');
    const base = `http://127.0.0.1:${apiAddr.port}/api`;

    try {
      await runtime.save(graph, 0);

      // Initially neither anthropic nor crm MCP is configured
      const pre1Res = await fetch(`${base}/workflows/${graph.id}/preflight`);
      assert.equal(pre1Res.status, 200);
      const pre1 = (await pre1Res.json()) as AgentReadinessReport;
      assert.equal(pre1.ready, false);
      assert.equal(pre1.missing.length, 2);
      assert.ok(pre1.missing.some((m) => m.kind === 'provider' && m.targetId === 'anthropic'));
      assert.ok(pre1.missing.some((m) => m.kind === 'mcp' && m.targetId === 'crm'));

      // Configure provider API key & connect CRM MCP server
      await runtime.providerAuth.setApiKey('anthropic', 'sk-ant-test-preflight-secret');
      await runtime.saveMcpServer('crm', { url: `http://127.0.0.1:${mcpAddr.port}/mcp` });

      const pre2Res = await fetch(`${base}/workflows/${graph.id}/preflight`);
      assert.equal(pre2Res.status, 200);
      const pre2 = (await pre2Res.json()) as AgentReadinessReport;
      assert.equal(pre2.ready, true);
      assert.deepEqual(pre2.missing, []);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);
