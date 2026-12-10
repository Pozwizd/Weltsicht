import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import type { OAuthAuth, OAuthCredential, ProviderAuthInteraction } from '@earendil-works/pi-ai';
import { parseDiagram, validateWorkflow } from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import type { ProviderAuthStatus, ProviderModelInfo, ProviderSummary } from '../shared/workflow.js';
import { FileCredentialStore } from './credentials.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

async function tempDb(t: TestContext): Promise<string> {
  await mkdir('.weltsicht/tests', { recursive: true });
  const dir = resolve(`.weltsicht/tests/providers-${crypto.randomUUID()}`);
  t.after(async () => {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  });
  await mkdir(dir, { recursive: true });
  return resolve(dir, 'runtime.sqlite');
}

async function waitFor<T>(read: () => Promise<T>, matches: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = await read();
    if (matches(value)) return value;
    await delay(10);
  }
  throw new Error('Condition did not settle');
}

async function listen(runtime: Awaited<ReturnType<typeof openRuntime>>) {
  const server = createApi(runtime);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  return {
    base: `http://127.0.0.1:${address.port}/api`,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    },
  };
}

test(
  'exposes pi-ai builtinModels catalog through /api/providers and /api/providers/:id/models',
  { timeout: 15000 },
  async (t) => {
    const database = await tempDb(t);
    const runtime = await openRuntime(database);
    const api = await listen(runtime);
    try {
      const providersResponse = await fetch(`${api.base}/providers`);
      assert.equal(providersResponse.status, 200);
      const rawText = await providersResponse.text();
      assert.ok(!rawText.includes('sk-'));
      const providers = JSON.parse(rawText) as ProviderSummary[];
      const ids = new Set(providers.map((item) => item.id));
      for (const expected of ['openai', 'anthropic', 'google', 'github-copilot', 'openrouter']) {
        assert.ok(ids.has(expected), `Expected builtin provider ${expected}`);
      }
      const copilot = providers.find((item) => item.id === 'github-copilot')!;
      assert.equal(copilot.supportsOAuth, true);
      assert.ok(copilot.modelCount > 0);

      const googleModelsResponse = await fetch(`${api.base}/providers/google/models`);
      assert.equal(googleModelsResponse.status, 200);
      const googleModels = (await googleModelsResponse.json()) as ProviderModelInfo[];
      assert.ok(googleModels.length > 0);
      assert.ok(googleModels.every((model) => model.provider === 'google' && model.contextWindow > 0));

      const missing = await fetch(`${api.base}/providers/nonexistent-provider/models`);
      assert.equal(missing.status, 404);
    } finally {
      await api.close();
    }
  },
);

test(
  'generalized /api/auth/:provider handles device_code OAuth, rejects non-HTTPS URLs, and rejects non-OAuth providers',
  { timeout: 15000 },
  async (t) => {
    const database = await tempDb(t);
    const store = await FileCredentialStore.open(`${database}.auth`);
    const models = createModels({ credentials: store });

    const credential = (): OAuthCredential => ({
      type: 'oauth',
      access: 'copilot-access-secret',
      refresh: 'copilot-refresh-secret',
      expires: Date.now() + 3600000,
    });

    const copilotFaux = fauxProvider({ provider: 'github-copilot', models: [{ id: 'gpt-4.1' }] });
    const copilotOAuth: OAuthAuth = {
      name: 'GitHub Copilot',
      isSubscription: true,
      login: async (interaction: ProviderAuthInteraction) => {
        interaction.notify({
          type: 'device_code',
          userCode: 'ABCD-1234',
          verificationUri: 'https://github.com/login/device',
        });
        const code = await interaction.prompt({
          type: 'text',
          message: 'Confirm device login',
          signal: interaction.signal,
        });
        assert.equal(code, 'done');
        return credential();
      },
      refresh: async () => credential(),
      toAuth: async (cred) => ({ apiKey: cred.access }),
    };
    models.setProvider({ ...copilotFaux.provider, auth: { oauth: copilotOAuth } });

    const insecureFaux = fauxProvider({ provider: 'insecure-oauth', models: [{ id: 'm1' }] });
    models.setProvider({
      ...insecureFaux.provider,
      auth: {
        oauth: {
          name: 'Insecure OAuth',
          login: async (interaction) => {
            interaction.notify({ type: 'auth_url', url: 'http://insecure.example/auth' });
            return credential();
          },
          refresh: async () => credential(),
          toAuth: async (cred) => ({ apiKey: cred.access }),
        },
      },
    });

    const keyOnlyFaux = fauxProvider({ provider: 'api-only', models: [{ id: 'm1' }] });
    models.setProvider({
      ...keyOnlyFaux.provider,
      auth: { apiKey: { name: 'API key', resolve: async () => undefined } },
    });

    const runtime = await openRuntime(database, models);
    const api = await listen(runtime);
    const post = (path: string, body: unknown) =>
      fetch(`${api.base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    try {
      const noOAuth = await post('/auth/api-only/login', {});
      assert.equal(noOAuth.status, 400);

      const start = await post('/auth/github-copilot/login', {});
      assert.equal(start.status, 202);

      const waiting = await waitFor(
        async () => (await (await fetch(`${api.base}/auth/github-copilot`)).json()) as ProviderAuthStatus,
        (status) => Boolean(status.login?.prompt) && status.login?.userCode === 'ABCD-1234',
      );
      assert.equal(waiting.login?.url, 'https://github.com/login/device');
      assert.equal(waiting.login?.userCode, 'ABCD-1234');

      const answered = await post('/auth/github-copilot/answer', {
        id: waiting.login!.id,
        promptId: waiting.login!.prompt!.id,
        value: 'done',
      });
      assert.equal(answered.status, 200);

      const connected = await waitFor(
        async () => (await (await fetch(`${api.base}/auth/github-copilot`)).json()) as ProviderAuthStatus,
        (status) => status.connected && status.login?.status === 'completed',
      );
      assert.equal(connected.method, 'oauth');
      assert.equal(connected.subscription, true);
      assert.ok(!JSON.stringify(connected).includes('copilot-access-secret'));
      assert.ok(!JSON.stringify(connected).includes('copilot-refresh-secret'));

      const providers = (await (await fetch(`${api.base}/providers`)).json()) as ProviderSummary[];
      assert.equal(providers.find((p) => p.id === 'github-copilot')?.configured, true);

      const logout = await post('/auth/github-copilot/logout', {});
      assert.equal(logout.status, 200);
      const afterLogout = (await logout.json()) as ProviderAuthStatus;
      assert.equal(afterLogout.connected, false);
      assert.equal(afterLogout.method, 'none');

      const badUrlStart = await post('/auth/insecure-oauth/login', {});
      assert.equal(badUrlStart.status, 202);
      const badUrlFailed = await waitFor(
        async () => (await (await fetch(`${api.base}/auth/insecure-oauth`)).json()) as ProviderAuthStatus,
        (status) => status.login?.status === 'failed',
      );
      assert.equal(badUrlFailed.connected, false);
    } finally {
      await api.close();
    }
  },
);

test('parseDiagram and validateWorkflow accept third-party providers and reject invalid provider IDs', () => {
  for (const provider of ['google', 'openrouter', 'github-copilot']) {
    const graph = templateDiagram('research');
    for (const node of graph.nodes) {
      if (node.type === 'agent') {
        node.config.provider = provider;
        node.config.model = 'model-1';
      }
    }
    const parsed = parseDiagram(graph);
    assert.equal(parsed.nodes[1].config.provider, provider);
    assert.deepEqual(validateWorkflow(parsed), []);
  }

  const malformed = templateDiagram('research');
  const badAgent = malformed.nodes.find((node) => node.type === 'agent')!;
  badAgent.config.provider = 'BAD PROVIDER';
  assert.throws(() => parseDiagram(malformed), /провайдер/i);
  assert.ok(validateWorkflow(malformed).some((issue) => issue.nodeId === badAgent.id));
});

test(
  'stores per-provider API key in FileCredentialStore across runtime reopen without leaking secrets',
  { timeout: 15000 },
  async (t) => {
    const database = await tempDb(t);
    const runtime1 = await openRuntime(database);
    const api1 = await listen(runtime1);
    const secret = 'sk-ant-test-secret-do-not-leak-12345';

    try {
      const emptyKey = await fetch(`${api1.base}/auth/anthropic/api-key`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ apiKey: '   \n  ' }),
      });
      assert.equal(emptyKey.status, 400);

      const unknownProvider = await fetch(`${api1.base}/auth/nonexistent-provider/api-key`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ apiKey: secret }),
      });
      assert.equal(unknownProvider.status, 404);

      const saveRes = await fetch(`${api1.base}/auth/anthropic/api-key`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ apiKey: `  ${secret}  ` }),
      });
      assert.equal(saveRes.status, 200);
      const saveText = await saveRes.text();
      assert.ok(!saveText.includes(secret), 'API key must never be returned in HTTP responses');
      const savedStatus = JSON.parse(saveText) as ProviderAuthStatus;
      assert.equal(savedStatus.connected, true);
      assert.equal(savedStatus.method, 'api_key');
      assert.equal(savedStatus.storedCredential, 'api_key');
    } finally {
      await api1.close();
    }

    const runtime2 = await openRuntime(database);
    const api2 = await listen(runtime2);
    try {
      const statusText = await (await fetch(`${api2.base}/auth/anthropic`)).text();
      assert.ok(!statusText.includes(secret));
      const reopened = JSON.parse(statusText) as ProviderAuthStatus;
      assert.equal(reopened.connected, true);
      assert.equal(reopened.method, 'api_key');
      assert.equal(reopened.storedCredential, 'api_key');

      const providers = (await (await fetch(`${api2.base}/providers`)).json()) as ProviderSummary[];
      const anthropic = providers.find((p) => p.id === 'anthropic')!;
      assert.equal(anthropic.configured, true);
      assert.equal(anthropic.method, 'api_key');
      assert.equal(anthropic.storedCredential, 'api_key');

      const logoutRes = await fetch(`${api2.base}/auth/anthropic/logout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(logoutRes.status, 200);
      const afterLogout = (await logoutRes.json()) as ProviderAuthStatus;
      assert.equal(afterLogout.storedCredential, null);
    } finally {
      await api2.close();
    }
  },
);
