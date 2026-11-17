import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import type {
  OAuthAuth,
  OAuthCredential,
  ProviderAuthInteraction,
  LoginOptions,
} from '@earendil-works/pi-ai';
import { FileCredentialStore } from './credentials.js';
import { OpenAIAuth } from './openai-auth.js';
import { openRuntime } from './runtime.js';
import { createApi } from './http.js';

const token = (expires = Date.now() + 3600000): OAuthCredential => ({
  type: 'oauth',
  access: 'test-access-secret',
  refresh: 'test-refresh-secret',
  expires,
  clientId: 'test-client',
  scopes: ['chatgpt.tokens.use.direct'],
});
async function directory(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/auth-${crypto.randomUUID()}`);
  t.after(async () => {
    await rm(path, { recursive: true, force: true }).catch(() => undefined);
  });
  return path;
}
function setup(store: FileCredentialStore, login?: OAuthAuth['login'], refresh?: OAuthAuth['refresh']) {
  const models = createModels({ credentials: store });
  const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }] });
  const oauth: OAuthAuth = {
    name: 'Test ChatGPT',
    isSubscription: true,
    login: login ?? (async () => token()),
    refresh: refresh ?? (async () => token()),
    toAuth: async (credential) => ({ apiKey: credential.access }),
  };
  models.setProvider({ ...faux.provider, auth: { oauth } });
  return models;
}
async function waitFor<T>(read: () => Promise<T>, matches: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = await read();
    if (matches(value)) return value;
    await delay(10);
  }
  throw new Error('Auth state did not settle');
}
async function manualLogin(interaction: ProviderAuthInteraction, options?: LoginOptions) {
  assert.equal(options?.agentName, 'Weltsicht');
  assert.match(options?.getDeviceId?.() ?? '', /^[a-f0-9-]{36}$/);
  interaction.notify({
    type: 'auth_url',
    url: 'https://auth.openai.com/api/accounts/authorize?state=test-state',
  });
  const value = await interaction.prompt({
    type: 'manual_code',
    message: 'Callback URL',
    signal: interaction.signal,
  });
  assert.equal(value, 'http://127.0.0.1:1455/auth/callback?code=test-code&state=test-state');
  return token();
}

test(
  'OAuth login stores credentials, restores after restart, and exposes only non-secret status',
  { timeout: 15000 },
  async (t) => {
    const path = await directory(t);
    const store = await FileCredentialStore.open(path);
    const models = setup(store, manualLogin);
    const auth = new OpenAIAuth(models, store, await store.deviceId());
    try {
      assert.equal((await auth.status()).method, 'none');
      const attempt = auth.begin();
      assert.equal(auth.begin().id, attempt.id);
      const waiting = await waitFor(
        () => auth.status(),
        (s) => Boolean(s.login?.prompt),
      );
      assert.throws(() => auth.answer(attempt.id, 'old-prompt', 'x'), /завершён/);
      auth.answer(
        attempt.id,
        waiting.login!.prompt!.id,
        'http://127.0.0.1:1455/auth/callback?code=test-code&state=test-state',
      );
      const connected = await waitFor(
        () => auth.status(),
        (s) => s.login?.status === 'completed',
      );
      assert.equal(connected.subscription, true);
      assert.equal(connected.method, 'chatgpt');
      assert.equal(connected.login?.url, '');
      assert.equal(connected.login?.prompt, null);
      assert.ok(!JSON.stringify(connected).includes('test-access-secret'));
      assert.ok(!JSON.stringify(await store.list()).includes('test-refresh-secret'));
      const reopened = await FileCredentialStore.open(path);
      assert.equal(await reopened.deviceId(), await store.deviceId());
      const restored = new OpenAIAuth(setup(reopened), reopened, await reopened.deviceId());
      assert.equal((await restored.status()).method, 'chatgpt');
      await restored.logout();
      assert.equal((await restored.status()).method, 'none');
      assert.equal(await reopened.read('openai'), undefined);
    } finally {
      await auth.close();
    }
  },
);

test(
  'concurrent SDK refreshes across store instances rotate tokens exactly once',
  { timeout: 15000 },
  async (t) => {
    const path = await directory(t);
    const a = await FileCredentialStore.open(path);
    const b = await FileCredentialStore.open(path);
    await a.modify('openai', async () => token(Date.now() - 10000));
    let refreshes = 0;
    const refresh: OAuthAuth['refresh'] = async () => {
      refreshes++;
      await delay(30);
      return { ...token(), access: 'rotated-access', refresh: 'rotated-refresh' };
    };
    const left = setup(a, undefined, refresh);
    const right = setup(b, undefined, refresh);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => (i % 2 ? left : right).getAuth('openai')),
    );
    assert.equal(refreshes, 1);
    assert.ok(results.every((r) => r?.auth.apiKey === 'rotated-access'));
    const stored = await b.read('openai');
    assert.equal(stored?.type === 'oauth' && stored.refresh, 'rotated-refresh');
  },
);

test('cancel and timeout release pending prompts without saving a session', { timeout: 15000 }, async (t) => {
  const store = await FileCredentialStore.open(await directory(t));
  const login: OAuthAuth['login'] = async (interaction) => {
    interaction.notify({ type: 'auth_url', url: 'https://auth.openai.com/api/accounts/authorize' });
    await interaction.prompt({ type: 'manual_code', message: 'Wait', signal: interaction.signal });
    return token();
  };
  const auth = new OpenAIAuth(setup(store, login), store, await store.deviceId());
  auth.begin();
  await waitFor(
    () => auth.status(),
    (s) => Boolean(s.login?.prompt),
  );
  await auth.cancel();
  assert.equal((await auth.status()).login?.status, 'cancelled');
  assert.equal(await store.read('openai'), undefined);
  const expiring = new OpenAIAuth(setup(store, login), store, await store.deviceId(), 30);
  expiring.begin();
  await waitFor(
    () => expiring.status(),
    (s) => s.login?.status === 'cancelled',
  );
  await expiring.close();
});

test(
  'errors are redacted and missing plan permission never enables subscription requests',
  { timeout: 15000 },
  async (t) => {
    const store = await FileCredentialStore.open(await directory(t));
    const failing = new OpenAIAuth(
      setup(store, async () => {
        throw new Error('response: test-access-secret test-refresh-secret');
      }),
      store,
      await store.deviceId(),
    );
    failing.begin();
    const failed = await waitFor(
      () => failing.status(),
      (s) => s.login?.status === 'failed',
    );
    assert.ok(!JSON.stringify(failed).includes('test-access-secret'));
    assert.equal(failed.connected, false);
    const denied = new OpenAIAuth(
      setup(store, async () => ({ ...token(), scopes: ['openid'] })),
      store,
      await store.deviceId(),
    );
    denied.begin();
    const refused = await waitFor(
      () => denied.status(),
      (s) => s.login?.status === 'failed',
    );
    assert.equal(refused.subscription, false);
    assert.equal(refused.connected, false);
    await store.modify('openai', async () => token(Date.now() - 1000));
    const broken = setup(store, undefined, async () => {
      throw new Error('Refresh revoked');
    });
    await assert.rejects(broken.getAuth('openai'));
    assert.equal((await store.read('openai'))?.type, 'oauth');
    await denied.logout();
    await failing.close();
  },
);

test(
  'HTTP auth endpoints change runtime readiness without returning tokens and reject foreign origins',
  { timeout: 15000 },
  async (t) => {
    const database = resolve(await directory(t), 'runtime.sqlite');
    const store = await FileCredentialStore.open(`${database}.auth`);
    const runtime = await openRuntime(database, setup(store, manualLogin));
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    const base = `http://127.0.0.1:${address.port}/api`;
    const post = (path: string, value: unknown) =>
      fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(value),
      });
    try {
      const blocked = await fetch(`${base}/auth/openai/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://foreign.example' },
        body: '{}',
      });
      assert.equal(blocked.status, 403);
      const start = await post('/auth/openai/login', {});
      assert.equal(start.status, 202);
      const waiting = await waitFor(
        async () => (await fetch(`${base}/auth/openai`)).json(),
        (s) => Boolean(s.login?.prompt),
      );
      const answer = await post('/auth/openai/answer', {
        id: waiting.login.id,
        promptId: waiting.login.prompt.id,
        value: 'http://127.0.0.1:1455/auth/callback?code=test-code&state=test-state',
      });
      assert.equal(answer.status, 200);
      await waitFor(
        () => runtime.auth.status(),
        (s) => s.method === 'chatgpt',
      );
      const health = await (await fetch(`${base}/health`)).text();
      assert.ok(health.includes('chatgpt'));
      assert.ok(!health.includes('test-access-secret'));
      assert.ok(!health.includes('test-refresh-secret'));
      assert.equal((await post('/auth/openai/logout', {})).status, 200);
      assert.equal((await runtime.health()).providers.find((p) => p.id === 'openai')?.configured, false);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);
