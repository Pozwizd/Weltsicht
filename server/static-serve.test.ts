import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { openRuntime } from './runtime.js';
import { createApi } from './http.js';

async function tempEnv(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const baseDir = resolve(`.weltsicht/tests/static-${crypto.randomUUID()}`);
  const dbPath = join(baseDir, 'runtime.sqlite');
  const staticDir = join(baseDir, 'browser');
  await mkdir(staticDir, { recursive: true });
  await writeFile(join(baseDir, 'secret.txt'), 'TOP_SECRET_OUTSIDE_ROOT', 'utf8');
  await writeFile(join(staticDir, 'index.html'), '<!doctype html><title>Weltsicht</title>', 'utf8');
  await writeFile(join(staticDir, 'main-ABCDEF12.js'), 'console.log("weltsicht");', 'utf8');
  await writeFile(join(staticDir, 'styles-12345678.css'), 'body{color:#fff}', 'utf8');
  t.after(async () => {
    await rm(baseDir, { recursive: true, force: true }).catch(() => undefined);
  });
  return { dbPath, staticDir };
}

function rawHttpGet(port: number, rawPath: string): Promise<{ status: number; body: string }> {
  return new Promise((resolveReq, rejectReq) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () =>
        resolveReq({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
      );
    });
    req.on('error', rejectReq);
    req.end();
  });
}

test(
  'serves built SPA assets with cache/security headers, SPA fallback, and traversal protection alongside /api',
  { timeout: 15000 },
  async (t) => {
    const { dbPath, staticDir } = await tempEnv(t);
    const runtime = await openRuntime(dbPath);
    const server = createApi(runtime, { staticDir });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No server address');
    const base = `http://127.0.0.1:${address.port}`;

    try {
      // GET /
      const rootRes = await fetch(`${base}/`);
      assert.equal(rootRes.status, 200);
      assert.match(rootRes.headers.get('content-type') ?? '', /^text\/html/);
      assert.equal(rootRes.headers.get('cache-control'), 'no-store');
      assert.equal(rootRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(rootRes.headers.get('x-frame-options'), 'DENY');
      assert.equal(rootRes.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(await rootRes.text(), '<!doctype html><title>Weltsicht</title>');

      // HEAD /
      const headRes = await fetch(`${base}/`, { method: 'HEAD' });
      assert.equal(headRes.status, 200);
      assert.match(headRes.headers.get('content-type') ?? '', /^text\/html/);
      assert.equal(await headRes.text(), '');

      // Hashed bundle asset -> immutable cache
      const jsRes = await fetch(`${base}/main-ABCDEF12.js`);
      assert.equal(jsRes.status, 200);
      assert.match(jsRes.headers.get('content-type') ?? '', /javascript/);
      assert.match(jsRes.headers.get('cache-control') ?? '', /immutable/);
      assert.equal(await jsRes.text(), 'console.log("weltsicht");');

      const cssRes = await fetch(`${base}/styles-12345678.css`);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get('content-type') ?? '', /^text\/css/);
      assert.match(cssRes.headers.get('cache-control') ?? '', /immutable/);

      // SPA route without extension falls back to index.html
      const spaRes = await fetch(`${base}/workspace/graph-1`);
      assert.equal(spaRes.status, 200);
      assert.match(spaRes.headers.get('content-type') ?? '', /^text\/html/);
      assert.equal(await spaRes.text(), '<!doctype html><title>Weltsicht</title>');

      // Missing asset with file extension -> 404
      const missingAsset = await fetch(`${base}/missing-chunk.js`);
      assert.equal(missingAsset.status, 404);

      // Traversal attempts -> 403/404 and never leak outside file
      const encodedTraversal = await fetch(`${base}/%2e%2e/secret.txt`);
      assert.ok(encodedTraversal.status === 403 || encodedTraversal.status === 404);
      assert.equal((await encodedTraversal.text()).includes('TOP_SECRET_OUTSIDE_ROOT'), false);

      const rawTraversal = await rawHttpGet(address.port, '/../secret.txt');
      assert.ok(rawTraversal.status === 403 || rawTraversal.status === 404);
      assert.equal(rawTraversal.body.includes('TOP_SECRET_OUTSIDE_ROOT'), false);

      // Non-GET/HEAD on static path -> 405
      const postRoot = await fetch(`${base}/`, { method: 'POST' });
      assert.equal(postRoot.status, 405);

      // API continues serving on /api/*
      const healthRes = await fetch(`${base}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { runtime: string };
      assert.equal(health.runtime, 'pi-durable');
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);
