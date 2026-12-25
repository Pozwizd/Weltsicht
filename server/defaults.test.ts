import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { DEFAULT_MODEL, getDefaultModel } from '../shared/defaults.js';
import { defaultConfig } from '../shared/workflow.js';
import { openRuntime } from './runtime.js';
import { createApi } from './http.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/defaults-${crypto.randomUUID()}.sqlite`);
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
    ]) {
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
    }
  });
  return path;
}

function withEnv(t: TestContext, values: Record<string, string | undefined>) {
  const previous: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test('DEFAULT_MODEL is the built-in openai/gpt-6-sol pair', () => {
  assert.deepEqual({ ...DEFAULT_MODEL }, { provider: 'openai', model: 'gpt-6-sol' });
});

test('/api/health reports the built-in default model and new sessions use it', async (t) => {
  withEnv(t, { WELTSICHT_DEFAULT_PROVIDER: undefined, WELTSICHT_DEFAULT_MODEL: undefined });
  const runtime = await openRuntime(await database(t));
  t.after(() => runtime.close());
  const server = createApi(runtime);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No server address');
  const health = (await (await fetch(`http://127.0.0.1:${address.port}/api/health`)).json()) as {
    defaultModel?: { provider: string; model: string };
  };
  assert.deepEqual(health.defaultModel, { provider: 'openai', model: 'gpt-6-sol' });
  const session = await runtime.sessions.create({});
  assert.equal(session.provider, 'openai');
  assert.equal(session.model, 'gpt-6-sol');
});

test('WELTSICHT_DEFAULT_PROVIDER and WELTSICHT_DEFAULT_MODEL override the default model', async (t) => {
  withEnv(t, { WELTSICHT_DEFAULT_PROVIDER: 'anthropic', WELTSICHT_DEFAULT_MODEL: 'claude-test-model' });
  const runtime = await openRuntime(await database(t));
  t.after(() => runtime.close());
  const health = await runtime.health();
  assert.deepEqual(health.defaultModel, { provider: 'anthropic', model: 'claude-test-model' });
  assert.deepEqual(getDefaultModel(), { provider: 'anthropic', model: 'claude-test-model' });
  assert.equal(defaultConfig().provider, 'anthropic');
  assert.equal(defaultConfig().model, 'claude-test-model');
  const session = await runtime.sessions.create({});
  assert.equal(session.provider, 'anthropic');
  assert.equal(session.model, 'claude-test-model');
});

test('draft generation returns 422 «Выберите модель» when the provider catalog is empty', async (t) => {
  withEnv(t, { WELTSICHT_DEFAULT_PROVIDER: undefined, WELTSICHT_DEFAULT_MODEL: undefined });
  // No registered provider: the catalog is empty.
  const models = createModels();
  const runtime = await openRuntime(await database(t), models);
  t.after(() => runtime.close());
  const server = createApi(runtime);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No server address');
  const response = await fetch(`http://127.0.0.1:${address.port}/api/workflows/draft`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'Собери граф' }),
  });
  assert.equal(response.status, 422);
  const body = (await response.json()) as { error?: string };
  assert.match(body.error ?? '', /Выберите модель/);
});
