import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { MemoryConnectionStatus } from '../shared/workflow.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/pgdsn-${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of [
      '',
      '-wal',
      '-shm',
      '.auth',
      '.knowledge',
      '.mcp.json',
      '.memory-connections.json',
      '.wiki',
      '.worldviews.sqlite',
    ]) {
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
    }
  });
  return path;
}

async function serve(dbPath: string) {
  const runtime = await openRuntime(dbPath);
  const server = createApi(runtime);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('No API addr');
  return {
    base: `http://127.0.0.1:${addr.port}/api`,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    },
  };
}

test('saving a postgres:// DSN is rejected with a hint to use an HTTP gateway', async (t) => {
  const dbPath = await database(t);
  const api = await serve(dbPath);
  try {
    for (const [id, backend, url] of [
      ['pg-dsn', 'postgres', 'postgres://user:pass@db.local:5432/memory'],
      ['pgv-dsn', 'pgvector', 'postgresql://db.local:5432/memory'],
    ] as const) {
      const res = await fetch(`${api.base}/memory-connections/${id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ backend, url }),
      });
      assert.equal(res.status, 400, `${url} should be rejected`);
      const body = (await res.json()) as { error?: string };
      assert.match(
        JSON.stringify(body),
        /Прямое подключение к PostgreSQL не поддерживается\. Укажите адрес HTTP-шлюза/,
      );
    }
    const list = (await (await fetch(`${api.base}/memory-connections`)).json()) as MemoryConnectionStatus[];
    assert.equal(list.length, 0);
  } finally {
    await api.close();
  }
});

test('an existing connections file with a postgres:// DSN opens and marks it unconfigured', async (t) => {
  const dbPath = await database(t);
  const dsn = 'postgres://user:pass@db.local:5432/memory';
  await writeFile(
    `${dbPath}.memory-connections.json`,
    JSON.stringify({
      connections: {
        'pg-old': { backend: 'postgres', url: dsn, namespace: 'ledger' },
        'hs-ok': { backend: 'hindsight', url: 'http://127.0.0.1:18080', namespace: 'bank' },
      },
    }),
    'utf8',
  );
  const api = await serve(dbPath);
  try {
    const res = await fetch(`${api.base}/memory-connections`);
    assert.equal(res.status, 200);
    const list = (await res.json()) as MemoryConnectionStatus[];
    const old = list.find((item) => item.id === 'pg-old');
    const ok = list.find((item) => item.id === 'hs-ok');
    assert.ok(old, 'saved DSN connection was dropped');
    assert.equal(old.configured, false);
    assert.equal(old.url, dsn);
    assert.ok(ok);
    assert.equal(ok.configured, true);
  } finally {
    await api.close();
  }
  const stored = JSON.parse(await readFile(`${dbPath}.memory-connections.json`, 'utf8')) as {
    connections: Record<string, { url: string }>;
  };
  assert.equal(stored.connections['pg-old']?.url, dsn);
});
