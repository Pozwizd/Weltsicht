import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { makeLink, makeNode } from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import type { PublishEndpointResult, PublishedEndpoint, PublishedRunResponse } from '../shared/workflow.js';
import { openRuntime, RunDoc } from './runtime.js';
import { createApi } from './http.js';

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

async function listen(runtime: Awaited<ReturnType<typeof openRuntime>>) {
  const server = createApi(runtime);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  return {
    server,
    base: `http://127.0.0.1:${address.port}/api`,
  };
}

test(
  'publishes workflow over HTTP API with SHA-256 hashed Bearer auth, sync/async modes, idempotency, pinned revisions, and reopen persistence',
  { timeout: 15000 },
  async (t) => {
    const dbPath = await database(t);
    const graphV1 = templateDiagram('starter');
    let issuedToken = '';

    const runtime1 = await openRuntime(dbPath);
    const { server: server1, base: base1 } = await listen(runtime1);
    try {
      await runtime1.save(graphV1, 0);

      // Publish v1 with Bearer auth and pinnedRevision = 1
      const pubRes = await fetch(`${base1}/published/starter-v1`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          workflowId: graphV1.id,
          pinnedRevision: 1,
          requireAuth: true,
        }),
      });
      assert.equal(pubRes.status, 200);
      const published = (await pubRes.json()) as PublishEndpointResult;
      assert.ok(published.token?.startsWith('wl_'));
      issuedToken = published.token!;
      assert.equal(published.endpoint.slug, 'starter-v1');
      assert.equal(published.endpoint.workflowId, graphV1.id);
      assert.equal(published.endpoint.pinnedRevision, 1);
      assert.equal(published.endpoint.hasToken, true);

      // GET /api/published never leaks token or tokenHash
      const listRes = await fetch(`${base1}/published`);
      assert.equal(listRes.status, 200);
      const listRaw = await listRes.text();
      assert.equal(listRaw.includes(issuedToken), false);
      assert.equal(listRaw.includes('tokenHash'), false);
      const list = JSON.parse(listRaw) as PublishedEndpoint[];
      assert.equal(list.length, 1);
      assert.equal(list[0].hasToken, true);

      // Unauthorized / wrong Bearer token -> 401
      const noAuthRes = await fetch(`${base1}/published/starter-v1/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: 'Без токена' }),
      });
      assert.equal(noAuthRes.status, 401);

      const badAuthRes = await fetch(`${base1}/published/starter-v1/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer wrong-token',
        },
        body: JSON.stringify({ input: 'Плохой токен' }),
      });
      assert.equal(badAuthRes.status, 401);

      // Sync run + idempotency
      const syncRes = await fetch(`${base1}/published/starter-v1/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${issuedToken}`,
        },
        body: JSON.stringify({ input: 'Тест sync', requestId: 'idem-1' }),
      });
      assert.equal(syncRes.status, 200);
      const syncBody = (await syncRes.json()) as PublishedRunResponse;
      assert.equal(syncBody.slug, 'starter-v1');
      assert.equal(syncBody.revision, 1);
      assert.equal(syncBody.status, 'completed');
      assert.match(syncBody.output, /Тест sync/);
      assert.match(syncBody.output, /Отделяй факты/);
      assert.equal(syncBody.steps.length, 3);

      // Retry with same requestId returns identical runId
      const replayRes = await fetch(`${base1}/published/starter-v1/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${issuedToken}`,
        },
        body: JSON.stringify({ input: 'Тест sync', requestId: 'idem-1' }),
      });
      assert.equal(replayRes.status, 200);
      const replayBody = (await replayRes.json()) as PublishedRunResponse;
      assert.equal(replayBody.runId, syncBody.runId);

      // Same requestId with different input returns 409
      const conflictRes = await fetch(`${base1}/published/starter-v1/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${issuedToken}`,
        },
        body: JSON.stringify({ input: 'Другой ввод', requestId: 'idem-1' }),
      });
      assert.equal(conflictRes.status, 409);

      // Edit workflow to v2 with completely different output template
      const graphV2 = structuredClone(graphV1);
      graphV2.nodes[2].config.text = 'Версия 2: {{input}}';
      await runtime1.save(graphV2, 1);

      // Pinned v1 endpoint still executes v1!
      const pinnedRes = await fetch(`${base1}/published/starter-v1/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${issuedToken}`,
        },
        body: JSON.stringify({ input: 'Проверка пина' }),
      });
      assert.equal(pinnedRes.status, 200);
      const pinnedBody = (await pinnedRes.json()) as PublishedRunResponse;
      assert.equal(pinnedBody.revision, 1);
      assert.match(pinnedBody.output, /Отделяй факты/);
      assert.doesNotMatch(pinnedBody.output, /Версия 2/);

      // Async mode returns 202 and settles in Pi Durable
      const asyncRes = await fetch(`${base1}/published/starter-v1/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${issuedToken}`,
        },
        body: JSON.stringify({ input: 'Асинхронный запуск', async: true }),
      });
      assert.equal(asyncRes.status, 202);
      const asyncBody = (await asyncRes.json()) as PublishedRunResponse;
      assert.ok(asyncBody.runId);
      const ref = await runtime1.getRunRef(asyncBody.runId);
      await runtime1.harness.waitForTask(ref.taskId, BACKGROUND_CONTEXT);
      const settledAsync = await runtime1.harness.snapshot(RunDoc, ref.conversationId, BACKGROUND_CONTEXT);
      assert.equal(settledAsync?.status, 'completed');
      assert.match(settledAsync?.output ?? '', /Асинхронный запуск/);
    } finally {
      server1.close();
      server1.closeAllConnections();
      await runtime1.close();
    }

    // Reopen SQLite database: endpoint and hashed token persist across restart
    const runtime2 = await openRuntime(dbPath);
    const { server: server2, base: base2 } = await listen(runtime2);
    try {
      const afterReopenRes = await fetch(`${base2}/published/starter-v1/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${issuedToken}`,
        },
        body: JSON.stringify({ input: 'После перезапуска' }),
      });
      assert.equal(afterReopenRes.status, 200);
      const afterReopenBody = (await afterReopenRes.json()) as PublishedRunResponse;
      assert.equal(afterReopenBody.status, 'completed');
      assert.match(afterReopenBody.output, /После перезапуска/);

      const listAfterRes = await fetch(`${base2}/published`);
      const listAfter = (await listAfterRes.json()) as PublishedEndpoint[];
      assert.equal(listAfter[0].callCount, 5);

      // Unpublish -> DELETE 200, subsequent call 404
      const delRes = await fetch(`${base2}/published/starter-v1`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);

      const goneRes = await fetch(`${base2}/published/starter-v1/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${issuedToken}`,
        },
        body: JSON.stringify({ input: 'После снятия' }),
      });
      assert.equal(goneRes.status, 404);
    } finally {
      server2.close();
      server2.closeAllConnections();
      await runtime2.close();
    }
  },
);

test(
  'rejects publishing graphs with unlimited-timeout approval nodes and slug collisions across workflows',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    const { server, base } = await listen(runtime);
    try {
      const g1 = templateDiagram('starter');
      await runtime.save(g1, 0);

      const approvalGraph = templateDiagram('starter');
      approvalGraph.id = `approval-${crypto.randomUUID()}`;
      const approval = makeNode('approval', 440, 240);
      approval.config.seconds = 0;
      approvalGraph.nodes[1] = approval;
      approvalGraph.links = [
        makeLink(approvalGraph.nodes[0].id, approval.id),
        makeLink(approval.id, approvalGraph.nodes[2].id, 'default', 'true'),
        makeLink(approval.id, approvalGraph.nodes[2].id, 'default', 'false'),
      ];
      await runtime.save(approvalGraph, 0);

      const rejectApproval = await fetch(`${base}/published/approval-unsafe`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflowId: approvalGraph.id }),
      });
      assert.equal(rejectApproval.status, 422);

      // Publish g1 on shared-slug, then attempt another valid workflow on same slug -> 409
      const ok = await fetch(`${base}/published/shared-slug`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflowId: g1.id, requireAuth: false }),
      });
      assert.equal(ok.status, 200);

      const g2 = templateDiagram('starter');
      g2.id = `other-${crypto.randomUUID()}`;
      await runtime.save(g2, 0);

      const collision = await fetch(`${base}/published/shared-slug`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflowId: g2.id, requireAuth: false }),
      });
      assert.equal(collision.status, 409);

      // No auth required when requireAuth: false
      const openRun = await fetch(`${base}/published/shared-slug/run`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: 'Открытый вызов' }),
      });
      assert.equal(openRun.status, 200);
      const openBody = (await openRun.json()) as PublishedRunResponse;
      assert.match(openBody.output, /Открытый вызов/);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);

test(
  'supports authenticated async polling (GET /runs/:runId), live SSE stream (/stream), and OpenAPI 3.1 schema without secret leaks',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await database(t));
    const { server, base } = await listen(runtime);
    try {
      const g1 = templateDiagram('starter');
      await runtime.save(g1, 0);

      const g2 = templateDiagram('starter');
      g2.id = `other-${crypto.randomUUID()}`;
      await runtime.save(g2, 0);

      const pubRes = await fetch(`${base}/published/stream-api`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflowId: g1.id, requireAuth: true }),
      });
      assert.equal(pubRes.status, 200);
      const { token } = (await pubRes.json()) as PublishEndpointResult;
      assert.ok(token);

      // Publish second unauthenticated endpoint for OpenAPI & cross-workflow polling tests
      const pub2Res = await fetch(`${base}/published/other-api`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflowId: g2.id, requireAuth: false }),
      });
      assert.equal(pub2Res.status, 200);

      // Launch async run on g1, poll via GET /api/published/stream-api/runs/:runId
      const asyncRes = await fetch(`${base}/published/stream-api/run`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ input: 'Опрос статуса', async: true }),
      });
      assert.equal(asyncRes.status, 202);
      const asyncBody = (await asyncRes.json()) as PublishedRunResponse;

      // Without auth -> 401
      const unauthPoll = await fetch(`${base}/published/stream-api/runs/${asyncBody.runId}`);
      assert.equal(unauthPoll.status, 401);

      // Wrong endpoint slug for run belonging to g1 -> 404
      const crossPoll = await fetch(`${base}/published/other-api/runs/${asyncBody.runId}`);
      assert.equal(crossPoll.status, 404);

      const ref = await runtime.getRunRef(asyncBody.runId);
      await runtime.harness.waitForTask(ref.taskId, BACKGROUND_CONTEXT);

      const pollRes = await fetch(`${base}/published/stream-api/runs/${asyncBody.runId}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(pollRes.status, 200);
      const polled = (await pollRes.json()) as PublishedRunResponse;
      assert.equal(polled.status, 'completed');
      assert.match(polled.output, /Опрос статуса/);

      // SSE stream unauthorized -> 401
      const unauthStream = await fetch(`${base}/published/stream-api/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: 'Нет токена' }),
      });
      assert.equal(unauthStream.status, 401);

      // SSE stream authorized -> 200 text/event-stream ending on terminal status
      const streamRes = await fetch(`${base}/published/stream-api/stream`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ input: 'Потоковый вывод' }),
      });
      assert.equal(streamRes.status, 200);
      assert.match(streamRes.headers.get('content-type') ?? '', /^text\/event-stream/);
      const sseText = await streamRes.text();
      const frames = sseText
        .split(/\r?\n\r?\n/)
        .map((block) =>
          block
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim())
            .join('\n'),
        )
        .filter(Boolean)
        .map((json) => JSON.parse(json) as PublishedRunResponse);
      assert.ok(frames.length >= 1);
      const lastFrame = frames.at(-1)!;
      assert.equal(lastFrame.status, 'completed');
      assert.match(lastFrame.output, /Потоковый вывод/);

      // OpenAPI 3.1 schema without secret leaks
      const openapiRes = await fetch(`${base}/published/openapi.json`);
      assert.equal(openapiRes.status, 200);
      const openapiRaw = await openapiRes.text();
      assert.equal(openapiRaw.includes(token!), false);
      assert.equal(openapiRaw.includes('tokenHash'), false);
      const spec = JSON.parse(openapiRaw) as {
        openapi: string;
        components: { securitySchemes?: Record<string, unknown> };
        paths: Record<string, Record<string, { security?: unknown[] }>>;
      };
      assert.equal(spec.openapi, '3.1.0');
      assert.ok(spec.components.securitySchemes?.['bearerAuth']);
      assert.deepEqual(spec.paths['/api/published/stream-api/run']?.['post']?.security, [{ bearerAuth: [] }]);
      assert.ok(spec.paths['/api/published/stream-api/stream']?.['post']);
      assert.ok(spec.paths['/api/published/stream-api/runs/{runId}']?.['get']);
      assert.deepEqual(spec.paths['/api/published/other-api/run']?.['post']?.security, []);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);
