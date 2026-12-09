import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import type { Message } from '@earendil-works/pi-ai';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { emptyDiagram, makeLink, makeNode, type RunState } from '../shared/workflow.js';
import { openRuntime } from './runtime.js';
import { createApi } from './http.js';

async function database(t: TestContext, tag: string) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/m9-2-${tag}-${crypto.randomUUID()}.sqlite`);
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

function lastToolResultText(messages: readonly Message[]): string {
  const last = [...messages].reverse().find((m) => m.role === 'toolResult');
  if (!last || last.role !== 'toolResult') return '';
  return last.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

test(
  'serves Streamable HTTP MCP per-slug & catalog endpoints with Bearer auth and OpenAPI entries',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t, 'rpc'), createModels());
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('No address');
    const base = `http://127.0.0.1:${addr.port}/api`;

    try {
      const wfAuth = emptyDiagram();
      wfAuth.id = 'priv_wf';
      wfAuth.title = 'Приватный агент';
      const pIn = makeNode('input', 0, 0);
      const pOut = makeNode('output', 250, 0);
      pOut.config.text = 'PRIV:{{input}}';
      wfAuth.nodes = [pIn, pOut];
      wfAuth.links = [makeLink(pIn.id, pOut.id)];
      await runtime.save(wfAuth, 0);

      const wfPub = emptyDiagram();
      wfPub.id = 'pub_wf';
      wfPub.title = 'Публичный агент';
      const oIn = makeNode('input', 0, 0);
      const oOut = makeNode('output', 250, 0);
      oOut.config.text = 'PUB:{{input}}';
      wfPub.nodes = [oIn, oOut];
      wfPub.links = [makeLink(oIn.id, oOut.id)];
      await runtime.save(wfPub, 0);

      const privPublished = await runtime.publishWorkflow({
        slug: 'priv-tool',
        workflowId: 'priv_wf',
        requireAuth: true,
        triggerOperator: 'not_contains',
        triggerValue: 'IGNORE',
      });
      const token = privPublished.token!;
      await runtime.publishWorkflow({
        slug: 'pub-tool',
        workflowId: 'pub_wf',
        requireAuth: false,
      });

      // Missing token on single protected slug -> HTTP 401
      const unauthInit = await fetch(`${base}/published/priv-tool/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      assert.equal(unauthInit.status, 401);

      // Valid initialize + notification + tools/list + tools/call
      const authInit = await fetch(`${base}/published/priv-tool/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      assert.equal(authInit.status, 200);
      const initJson = (await authInit.json()) as {
        result: { protocolVersion: string; serverInfo: { name: string } };
      };
      assert.equal(initJson.result.protocolVersion, '2025-03-26');
      assert.equal(initJson.result.serverInfo.name, 'weltsicht-priv-tool');

      const notif = await fetch(`${base}/published/priv-tool/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      });
      assert.equal(notif.status, 202);

      const listRes = await fetch(`${base}/published/priv-tool/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      });
      const listJson = (await listRes.json()) as { result: { tools: { name: string }[] } };
      assert.deepEqual(
        listJson.result.tools.map((item) => item.name),
        ['priv-tool'],
      );

      const callRes = await fetch(`${base}/published/priv-tool/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'priv-tool', arguments: { input: 'hello-mcp' } },
        }),
      });
      assert.equal(callRes.status, 200);
      const callJson = (await callRes.json()) as {
        result: { isError: boolean; content: { type: string; text: string }[] };
      };
      assert.equal(callJson.result.isError, false);
      assert.equal(callJson.result.content[0]?.text, 'PRIV:hello-mcp');

      // Filtered webhook via MCP returns skipped notice cleanly
      const skipRes = await fetch(`${base}/published/priv-tool/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'priv-tool', arguments: { input: 'please IGNORE this' } },
        }),
      });
      const skipJson = (await skipRes.json()) as {
        result: { isError: boolean; content: { text: string }[] };
      };
      assert.equal(skipJson.result.isError, false);
      assert.match(skipJson.result.content[0]?.text ?? '', /отфильтровано/i);

      // Catalog /api/published/mcp shows only pub-tool without auth, and both with priv-tool Bearer token
      const catAnon = (await (
        await fetch(`${base}/published/mcp`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} }),
        })
      ).json()) as { result: { tools: { name: string }[] } };
      assert.deepEqual(
        catAnon.result.tools.map((item) => item.name),
        ['pub-tool'],
      );

      const catAuth = (await (
        await fetch(`${base}/published/mcp`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/list', params: {} }),
        })
      ).json()) as { result: { tools: { name: string }[] } };
      const names = catAuth.result.tools.map((item) => item.name).sort();
      assert.deepEqual(names, ['priv-tool', 'pub-tool']);

      // OpenAPI spec advertises MCP endpoints
      const openapi = (await (await fetch(`${base}/published/openapi.json`)).json()) as {
        paths: Record<string, unknown>;
      };
      assert.ok(openapi.paths['/api/published/mcp']);
      assert.ok(openapi.paths['/api/published/priv-tool/mcp']);
      assert.ok(openapi.paths['/api/published/pub-tool/mcp']);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);

test(
  'second Weltsicht runtime connects to first runtime published MCP endpoint via mcp-bridge and calls it',
  { timeout: 25000 },
  async (t) => {
    const faux1 = fauxProvider({
      provider: 'openai',
      models: [{ id: 'gpt-6-sol' }],
      tokensPerSecond: 100000,
    });
    faux1.setResponses([() => fauxAssistantMessage('REMOTE_RESULT:отчёт-готов')]);
    const models1 = createModels();
    models1.setProvider(faux1.provider);

    const runtime1 = await openRuntime(await database(t, 'srv'), models1);
    const server1 = createApi(runtime1);
    await new Promise<void>((r) => server1.listen(0, '127.0.0.1', r));
    const addr1 = server1.address();
    if (!addr1 || typeof addr1 === 'string') throw new Error('No addr1');

    const faux2 = fauxProvider({
      provider: 'openai',
      models: [{ id: 'gpt-6-sol' }],
      tokensPerSecond: 100000,
    });
    let capturedRemoteOutput = '';
    faux2.setResponses([
      () =>
        fauxAssistantMessage([fauxToolCall('mcp__remote__analyst-v1', { input: 'Собери сводку' })], {
          stopReason: 'toolUse',
        }),
      (transcript) => {
        capturedRemoteOutput = lastToolResultText(transcript.messages);
        return fauxAssistantMessage(`Итог локального клиента: ${capturedRemoteOutput}`);
      },
    ]);
    const models2 = createModels();
    models2.setProvider(faux2.provider);
    const runtime2 = await openRuntime(await database(t, 'cli'), models2);

    try {
      const remoteWf = emptyDiagram();
      remoteWf.id = 'analyst_wf';
      remoteWf.title = 'Удалённый аналитик';
      const rIn = makeNode('input', 0, 0);
      const rAg = makeNode('agent', 240, 0, 'Аналитик');
      rAg.config.provider = 'openai';
      rAg.config.model = 'gpt-6-sol';
      rAg.config.prompt = '{{input}}';
      const rOut = makeNode('output', 480, 0);
      remoteWf.nodes = [rIn, rAg, rOut];
      remoteWf.links = [makeLink(rIn.id, rAg.id), makeLink(rAg.id, rOut.id)];
      await runtime1.save(remoteWf, 0);

      const pub = await runtime1.publishWorkflow({
        slug: 'analyst-v1',
        workflowId: 'analyst_wf',
        requireAuth: true,
      });

      const statuses = await runtime2.saveMcpServer('remote', {
        url: `http://127.0.0.1:${addr1.port}/api/published/analyst-v1/mcp`,
        headers: { Authorization: `Bearer ${pub.token!}` },
      });
      const remoteStatus = statuses.find((item) => item.name === 'remote');
      assert.equal(remoteStatus?.connected, true, remoteStatus?.error);
      assert.deepEqual(remoteStatus?.tools, ['mcp__remote__analyst-v1']);

      const localWf = emptyDiagram();
      localWf.id = 'client_wf';
      const lIn = makeNode('input', 0, 0);
      const lAg = makeNode('agent', 240, 0, 'Клиент MCP');
      lAg.config.provider = 'openai';
      lAg.config.model = 'gpt-6-sol';
      lAg.config.tools = ['mcp__remote__analyst-v1'];
      lAg.config.prompt = '{{input}}';
      const lOut = makeNode('output', 480, 0);
      localWf.nodes = [lIn, lAg, lOut];
      localWf.links = [makeLink(lIn.id, lAg.id), makeLink(lAg.id, lOut.id)];
      const savedLocal = await runtime2.save(localWf, 0);

      const run = await settle(
        runtime2,
        await runtime2.start(localWf.id, savedLocal.revision, 'Вызови удалённый граф', crypto.randomUUID()),
      );
      assert.equal(run.status, 'completed', run.error);
      assert.equal(capturedRemoteOutput, 'REMOTE_RESULT:отчёт-готов');
      assert.match(run.output, /REMOTE_RESULT:отчёт-готов/);
    } finally {
      await runtime2.close();
      server1.close();
      server1.closeAllConnections();
      await runtime1.close();
    }
  },
);
