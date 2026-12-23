import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import type { ChannelView } from '../shared/channel.js';
import { templateDiagram } from '../shared/templates.js';
import { makeLink, makeNode } from '../shared/workflow.js';
import { createChannelManager, type ChannelRunner } from './channels/manager.js';
import { createHubStore } from './channels/store.js';
import { splitTelegramText, type TelegramUpdate } from './channels/telegram.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

const TOKEN = '123456789:AAAAbbbbCCCCddddEEEEffffGGGGhhhh';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of ['', '-wal', '-shm', '.auth', '.knowledge', '.hub', '.hub-wal', '.hub-shm', '.wiki'])
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
  });
  return path;
}

/** Fake Bot API: queued updates are delivered once, sends are recorded. */
function fakeTelegram() {
  const sent: { chat_id: string; text: string }[] = [];
  const offsets: number[] = [];
  let pending: TelegramUpdate[] = [];
  let wake = () => {};
  let nextId = 100;
  const reply = (result: unknown) => new Response(JSON.stringify({ ok: true, result }));
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    assert.ok(url.startsWith(`https://api.telegram.org/bot${TOKEN}/`));
    const method = url.split('/').pop();
    const params = JSON.parse(String(init?.body)) as Record<string, unknown>;
    if (method === 'getMe') return reply({ id: 1, username: 'welt_bot' });
    if (method === 'sendMessage') {
      sent.push(params as { chat_id: string; text: string });
      return reply({});
    }
    if (method === 'getUpdates') {
      offsets.push(Number(params['offset']));
      if (!pending.length)
        await new Promise<void>((done, fail) => {
          wake = done;
          init?.signal?.addEventListener('abort', () => fail(new Error('aborted')), { once: true });
        });
      const batch = pending;
      pending = [];
      return reply(batch);
    }
    return reply(true);
  };
  return {
    fetchImpl,
    sent,
    offsets,
    push(chat: number, text: string) {
      pending.push({ update_id: nextId++, message: { text, chat: { id: chat, first_name: 'Roman' } } });
      wake();
    },
  };
}

async function until(check: () => boolean, label: string) {
  for (let i = 0; i < 600; i++) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 5));
  }
  assert.fail(`Timed out: ${label}`);
}

function fakeRunner(sharedMemory = false) {
  const inputs: { sessionId: string; text: string }[] = [];
  const sessions = new Set<string>();
  const runner: ChannelRunner = {
    describeWorkflow: async (id) =>
      id === 'graph' ? { title: 'Test graph', sharedMemory, blocked: '' } : null,
    createSession: async () => {
      const id = `session-${sessions.size + 1}`;
      sessions.add(id);
      return id;
    },
    hasSession: async (id) => sessions.has(id),
    runTurn: async ({ sessionId, text }) => {
      inputs.push({ sessionId, text });
      return { status: 'completed', output: `reply ${inputs.length}`, error: '' };
    },
  };
  return { runner, inputs, sessions };
}

test('Telegram adapter routes /start, turns, /status and /reset, and keeps per-chat context', async (t) => {
  const store = createHubStore(`${await database(t)}.hub`);
  const telegram = fakeTelegram();
  const { runner, inputs, sessions } = fakeRunner();
  const manager = createChannelManager({ store, runner, fetchImpl: telegram.fetchImpl });
  t.after(async () => {
    await manager.stop();
    store.close();
  });
  const channel = await manager.create({
    name: 'Bot',
    type: 'telegram',
    workflowId: 'graph',
    enabled: true,
    botToken: TOKEN,
    openingMessage: 'Привет! Я компаньон.',
  });
  assert.equal(channel.status, 'stopped');
  assert.equal(channel.config.hasToken, true);
  assert.equal(JSON.stringify(channel).includes(TOKEN), false);
  manager.start();
  assert.equal(manager.get(channel.id).status, 'running');

  const exchange = async (text: string, chat = 7) => {
    const count = telegram.sent.length;
    telegram.push(chat, text);
    await until(() => telegram.sent.length > count, text);
    await manager.idle();
    return telegram.sent.at(-1)!.text;
  };

  assert.equal(await exchange('/start'), 'Привет! Я компаньон.');
  assert.equal(await exchange('Как дела?'), 'reply 1');
  assert.match(inputs[0].text, /Привет! Я компаньон\./);
  assert.match(inputs[0].text, /Как дела\?/);
  assert.equal(await exchange('А ещё?'), 'reply 2');
  assert.match(inputs[1].text, /Пользователь: Как дела\?\nАссистент: reply 1/);
  assert.equal(inputs[1].sessionId, inputs[0].sessionId);
  assert.match(await exchange('/status@welt_bot'), /Test graph[\s\S]*session-/);

  // Another chat gets its own session and sees nothing from the first one.
  await exchange('Я другой', 8);
  assert.notEqual(inputs[2].sessionId, inputs[0].sessionId);
  assert.doesNotMatch(inputs[2].text, /Как дела/);

  assert.equal(await exchange('/reset'), 'Начат новый разговор.');
  await exchange('Заново');
  assert.equal(inputs[3].text, 'Заново');
  assert.notEqual(inputs[3].sessionId, inputs[0].sessionId);
  assert.equal(sessions.size, 3);
  assert.ok(telegram.offsets.at(-1)! > 100, 'getUpdates advances the offset');
  assert.equal(manager.sessions(channel.id).length, 2);
});

test('shared-memory graphs receive only unseen assistant messages', async (t) => {
  const store = createHubStore(`${await database(t)}.hub`);
  const telegram = fakeTelegram();
  const { runner, inputs } = fakeRunner(true);
  const manager = createChannelManager({ store, runner, fetchImpl: telegram.fetchImpl });
  t.after(async () => {
    await manager.stop();
    store.close();
  });
  const channel = await manager.create({ name: 'Web', type: 'webchat', workflowId: 'graph', enabled: true });
  const key = 'k'.repeat(32);
  const say = async (text: string) => {
    manager.webSend(channel.id, key, text);
    await manager.idle();
  };
  await say('первое');
  await say('второе');
  assert.equal(inputs[1].text, 'второе');
  await manager.sendToChat(channel.id, key, 'Напоминаю о встрече');
  await say('третье');
  assert.match(inputs[2].text, /Напоминаю о встрече/);
  assert.doesNotMatch(inputs[2].text, /первое/);
});

test('allowlist, proactive send, token validation and error reporting', async (t) => {
  const store = createHubStore(`${await database(t)}.hub`);
  const telegram = fakeTelegram();
  const { runner, inputs } = fakeRunner();
  const manager = createChannelManager({ store, runner, fetchImpl: telegram.fetchImpl });
  t.after(async () => {
    await manager.stop();
    store.close();
  });
  const base = { name: 'Bot', type: 'telegram' as const, workflowId: 'graph' };
  await assert.rejects(manager.create({ ...base, botToken: 'nope' }), /токена/);
  await assert.rejects(manager.create({ ...base, workflowId: 'missing', enabled: true, botToken: TOKEN }));
  const channel = await manager.create({ ...base, enabled: true, botToken: TOKEN, allowedChatIds: ['7'] });
  await assert.rejects(manager.create({ ...base, botToken: TOKEN }), /уже используется/);
  manager.start();

  telegram.push(999, 'впусти');
  await until(() => telegram.sent.length === 1, 'denial');
  assert.match(telegram.sent[0].text, /999/);
  assert.equal(inputs.length, 0);
  assert.equal(manager.sessions(channel.id).length, 0);

  await manager.sendToChat(channel.id, '7', 'Доброе утро');
  assert.deepEqual(telegram.sent.at(-1), { chat_id: '7', text: 'Доброе утро' });
  await assert.rejects(manager.sendToChat(channel.id, '999', 'нет'), /разрешённых/);
  assert.deepEqual(await manager.test(channel.id), { ok: true, username: 'welt_bot' });

  // Updating without a token keeps the stored one.
  const updated = await manager.update(channel.id, { name: 'Renamed', botToken: '' });
  assert.equal(updated.name, 'Renamed');
  assert.equal(updated.config.hasToken, true);
  await manager.remove(channel.id);
  assert.equal(manager.list().length, 0);
});

test('network and token errors are reported without crashing and never leak the token', async (t) => {
  const store = createHubStore(`${await database(t)}.hub`);
  let calls = 0;
  const manager = createChannelManager({
    store,
    runner: fakeRunner().runner,
    minBackoffMs: 2,
    fetchImpl: async (input) => {
      calls += 1;
      throw new Error(`connect ECONNREFUSED ${String(input)}`);
    },
  });
  t.after(async () => {
    await manager.stop();
    store.close();
  });
  const channel = await manager.create({
    name: 'Bot',
    type: 'telegram',
    workflowId: 'graph',
    enabled: true,
    botToken: TOKEN,
  });
  manager.start();
  await until(() => calls > 2, 'retries');
  const view = manager.get(channel.id);
  assert.equal(view.status, 'error');
  assert.match(view.lastError, /ECONNREFUSED/);
  assert.equal(view.lastError.includes(TOKEN), false);
  const probe = await manager.test(channel.id);
  assert.equal(probe.ok, false);
  assert.equal(probe.error!.includes(TOKEN), false);
});

test('long replies are split within the Telegram limit', () => {
  const text = 'слово '.repeat(2000);
  const chunks = splitTelegramText(text);
  assert.ok(chunks.length > 2);
  assert.ok(chunks.every((chunk) => chunk.length <= 4096));
  assert.equal(chunks.join(''), text);
});

test(
  'web chat HTTP API runs a real graph session, persists it and serves the page',
  { timeout: 20000 },
  async (t) => {
    const path = await database(t);
    const provider = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }] });
    provider.setResponses([fauxAssistantMessage('Первый ответ'), fauxAssistantMessage('Второй ответ')]);
    const models = createModels();
    models.setProvider(provider.provider);

    const graph = templateDiagram('starter');
    const input = makeNode('input', 0, 0);
    const agent = makeNode('agent', 300, 0);
    agent.config.sessionMode = 'shared';
    const output = makeNode('output', 600, 0);
    graph.nodes = [input, agent, output];
    graph.links = [makeLink(input.id, agent.id), makeLink(agent.id, output.id)];

    let runtime = await openRuntime(path, models);
    const serve = async () => {
      const server = createApi(runtime);
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No address');
      return { server, origin: `http://127.0.0.1:${address.port}` };
    };
    let { server, origin } = await serve();
    const stop = async () => {
      server.closeAllConnections();
      server.close();
      await runtime.close();
    };
    t.after(stop);
    const post = (url: string, body: unknown) =>
      fetch(origin + url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    await runtime.save(graph, 0);
    const created = await post('/api/channels', {
      name: '<b>Chat</b>',
      type: 'webchat',
      workflowId: graph.id,
      enabled: true,
      openingMessage: 'Здравствуйте',
    });
    assert.equal(created.status, 201);
    const channel = (await created.json()) as ChannelView;

    const page = await fetch(`${origin}/chat/${channel.id}?lang=en`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy')!, /frame-ancestors \*/);
    const html = await page.text();
    assert.ok(html.includes('lang="en"'));
    assert.equal(html.includes('<b>Chat</b>'), false);
    assert.equal((await fetch(`${origin}/chat/widget.js`)).status, 200);

    const key = 's'.repeat(32);
    const chatUrl = `/api/public/chat/${channel.id}`;
    const started = (await (await post(`${chatUrl}/start`, { session: key })).json()) as {
      messages: { text: string }[];
    };
    assert.deepEqual(
      started.messages.map((item) => item.text),
      ['Здравствуйте'],
    );
    assert.equal((await post(`${chatUrl}/start`, { session: 'short' })).status, 400);

    const send = async (text: string) => {
      assert.equal((await post(`${chatUrl}/messages`, { session: key, text })).status, 202);
      await runtime.channels.idle();
    };
    await send('Раз');
    await send('Два');
    const history = async () =>
      (
        (await (await fetch(`${origin}${chatUrl}/messages?session=${key}`)).json()) as {
          messages: { role: string; text: string }[];
        }
      ).messages.map((item) => item.text);
    assert.deepEqual(await history(), ['Здравствуйте', 'Раз', 'Первый ответ', 'Два', 'Второй ответ']);
    const chats = runtime.channels.sessions(channel.id);
    assert.equal(chats.length, 1);
    assert.equal((await runtime.sessions.get(chats[0].sessionId)).workflowId, graph.id);

    const sent = await post(`/api/channels/${channel.id}/send`, { chatId: key, text: 'Напоминание' });
    assert.equal(sent.status, 200);

    await stop();
    runtime = await openRuntime(path, models);
    ({ server, origin } = await serve());
    assert.equal((await history()).at(-1), 'Напоминание');
    assert.equal(runtime.channels.sessions(channel.id)[0].sessionId, chats[0].sessionId);

    const disabled = await fetch(`${origin}/api/channels/${channel.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(disabled.status, 200);
    assert.equal((await fetch(`${origin}/chat/${channel.id}`)).status, 404);
  },
);
