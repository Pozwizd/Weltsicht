import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import type { SessionBranchComparison, SessionContextView, SessionState } from '../shared/session.js';
import { FileCredentialStore } from './credentials.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

async function tempEnv(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const root = resolve(`.weltsicht/tests/sessions-${crypto.randomUUID()}`);
  const cwd = resolve(root, 'workspace');
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  });
  return { root, cwd, database: resolve(root, 'runtime.sqlite') };
}

async function waitFor<T>(read: () => Promise<T>, matches: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 300; i++) {
    const value = await read();
    if (matches(value)) return value;
    await delay(15);
  }
  throw new Error('Timed out waiting for condition');
}

async function createTestModels(database: string, provider: ReturnType<typeof fauxProvider>['provider']) {
  const store = await FileCredentialStore.open(`${database}.auth`);
  const models = createModels({ credentials: store });
  models.setProvider(provider);
  return models;
}

async function startApi(runtime: Awaited<ReturnType<typeof openRuntime>>) {
  const server = createApi(runtime);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No server address');
  const base = `http://127.0.0.1:${address.port}/api`;
  const post = (path: string, body: unknown = {}) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return {
    base,
    post,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    },
  };
}

test(
  'coding tools respect cwd sandbox and beforeTool pauses mutating tools for approval',
  { timeout: 25000 },
  async (t) => {
    const { root, cwd, database } = await tempEnv(t);
    await writeFile(resolve(cwd, 'hello.txt'), 'привет из cwd', 'utf8');
    await writeFile(resolve(root, 'outside.txt'), 'секрет снаружи', 'utf8');

    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    let readInsideOutput = '';
    let readOutsideError = '';

    faux.setResponses([
      () =>
        fauxAssistantMessage([fauxToolCall('read', { path: 'hello.txt' }, { id: 'call-read-in' })], {
          stopReason: 'toolUse',
        }),
      (transcript) => {
        const last = transcript.messages.at(-1);
        if (last?.role === 'toolResult') {
          readInsideOutput = last.content
            .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
            .map((part) => part.text)
            .join('\n');
        }
        return fauxAssistantMessage(
          [fauxToolCall('read', { path: '../outside.txt' }, { id: 'call-read-out' })],
          {
            stopReason: 'toolUse',
          },
        );
      },
      (transcript) => {
        const last = transcript.messages.at(-1);
        if (last?.role === 'toolResult') {
          readOutsideError = last.content
            .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
            .map((part) => part.text)
            .join('\n');
        }
        return fauxAssistantMessage('Чтение проверено.');
      },
      () =>
        fauxAssistantMessage(
          [fauxToolCall('write', { path: 'created.txt', content: 'denied-body' }, { id: 'call-write-deny' })],
          { stopReason: 'toolUse' },
        ),
      () => fauxAssistantMessage('Запись была отклонена.'),
      () =>
        fauxAssistantMessage(
          [
            fauxToolCall(
              'write',
              { path: 'created.txt', content: 'allowed-body' },
              { id: 'call-write-allow' },
            ),
          ],
          { stopReason: 'toolUse' },
        ),
      () => fauxAssistantMessage('Файл создан после разрешения.'),
      () =>
        fauxAssistantMessage(
          [fauxToolCall('write', { path: 'second.txt', content: 'auto-body' }, { id: 'call-write-auto' })],
          { stopReason: 'toolUse' },
        ),
      () => fauxAssistantMessage('Второй файл создан без паузы.'),
    ]);

    const models = await createTestModels(database, faux.provider);
    const runtime = await openRuntime(database, models);
    const api = await startApi(runtime);

    try {
      const createdRes = await api.post('/sessions', {
        title: 'Coding sandbox',
        cwd,
        provider: 'openai',
        model: 'gpt-6-sol',
        tools: ['read', 'write', 'edit', 'bash'],
        toolPolicy: 'confirm',
      });
      assert.equal(createdRes.status, 201);
      const session = (await createdRes.json()) as SessionState;

      // Turn 1: read inside passes immediately, read outside blocked by beforeTool.
      const msg1 = await api.post(`/sessions/${session.id}/messages`, { content: 'Прочитай файлы' });
      assert.equal(msg1.status, 202);
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${session.id}/context`)).json()) as SessionContextView,
        (ctx) =>
          ctx.entries.some((entry) => entry.role === 'assistant' && entry.text.includes('Чтение проверено')),
      );
      assert.ok(readInsideOutput.includes('привет из cwd'));
      assert.match(readOutsideError, /рабочего каталога/);

      // Turn 2: write pauses on beforeTool, then denied.
      await api.post(`/sessions/${session.id}/messages`, { content: 'Запиши первый файл' });
      const awaitingDeny = await waitFor(
        async () => (await (await fetch(`${api.base}/sessions/${session.id}`)).json()) as SessionState,
        (s) => s.pendingTool?.toolName === 'write',
      );
      const denyRes = await api.post(`/sessions/${session.id}/tool-decision`, {
        approvalId: awaitingDeny.pendingTool!.id,
        decision: 'deny',
        reason: 'Не создавай этот файл',
      });
      assert.equal(denyRes.status, 200);
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${session.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Запись была отклонена')),
      );
      await assert.rejects(readFile(resolve(cwd, 'created.txt'), 'utf8'));

      // Turn 3: write pauses, then allowed for entire session.
      await api.post(`/sessions/${session.id}/messages`, { content: 'Запиши с разрешением на сессию' });
      const awaitingAllow = await waitFor(
        async () => (await (await fetch(`${api.base}/sessions/${session.id}`)).json()) as SessionState,
        (s) => s.pendingTool?.toolName === 'write',
      );
      const allowRes = await api.post(`/sessions/${session.id}/tool-decision`, {
        approvalId: awaitingAllow.pendingTool!.id,
        decision: 'allow_session',
      });
      assert.equal(allowRes.status, 200);
      const updatedSession = (await allowRes.json()) as SessionState;
      assert.equal(updatedSession.toolPolicy, 'auto');
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${session.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Файл создан после разрешения')),
      );
      assert.equal(await readFile(resolve(cwd, 'created.txt'), 'utf8'), 'allowed-body');

      // Turn 4: subsequent write executes automatically without pendingTool.
      await api.post(`/sessions/${session.id}/messages`, { content: 'Запиши второй файл' });
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${session.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Второй файл создан без паузы')),
      );
      assert.equal(await readFile(resolve(cwd, 'second.txt'), 'utf8'), 'auto-body');
      assert.equal(
        ((await (await fetch(`${api.base}/sessions/${session.id}`)).json()) as SessionState).pendingTool,
        null,
      );
    } finally {
      await api.close();
    }
  },
);

test(
  'sessions survive SQLite reopen, support Context X-Ray edits, and reset with handoff',
  { timeout: 25000 },
  async (t) => {
    const { cwd, database } = await tempEnv(t);
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    let seenMessagesText = '';
    faux.setResponses([
      () => fauxAssistantMessage('Первый ответ модели'),
      () => fauxAssistantMessage('Второй ответ модели'),
      (transcript) => {
        seenMessagesText = transcript.messages
          .map((m) =>
            typeof m.content === 'string'
              ? m.content
              : m.content
                  .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
                  .map((p) => p.text)
                  .join(' '),
          )
          .join('\n');
        return fauxAssistantMessage('Третий ответ после редактирования');
      },
    ]);

    const models1 = await createTestModels(database, faux.provider);
    const runtime1 = await openRuntime(database, models1);
    const api1 = await startApi(runtime1);
    let sessionId = '';
    try {
      const created = await api1.post('/sessions', {
        title: 'Долгая сессия',
        cwd,
        provider: 'openai',
        model: 'gpt-6-sol',
      });
      assert.equal(created.status, 201);
      sessionId = ((await created.json()) as SessionState).id;

      await api1.post(`/sessions/${sessionId}/messages`, { content: 'Первая важная реплика' });
      await waitFor(
        async () =>
          (await (await fetch(`${api1.base}/sessions/${sessionId}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Первый ответ модели')),
      );
      await api1.post(`/sessions/${sessionId}/messages`, { content: 'Вторая реплика для замены' });
      await waitFor(
        async () =>
          (await (await fetch(`${api1.base}/sessions/${sessionId}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Второй ответ модели')),
      );
    } finally {
      await api1.close();
    }

    // Reopen SQLite and verify persistence + Context X-Ray edits + reset.
    const models2 = await createTestModels(database, faux.provider);
    const runtime2 = await openRuntime(database, models2);
    const api2 = await startApi(runtime2);
    try {
      const restored = (await (await fetch(`${api2.base}/sessions/${sessionId}`)).json()) as SessionState;
      assert.equal(restored.title, 'Долгая сессия');

      const beforeEdit = (await (
        await fetch(`${api2.base}/sessions/${sessionId}/context`)
      ).json()) as SessionContextView;
      const firstUser = beforeEdit.entries.find((e) => e.role === 'user' && e.text.includes('Первая'))!;
      const secondUser = beforeEdit.entries.find((e) => e.role === 'user' && e.text.includes('Вторая'))!;
      assert.ok(firstUser && secondUser);
      assert.ok(beforeEdit.contextWindow > 0);
      assert.ok(beforeEdit.estimatedTokens > 0);

      const omitRes = await api2.post(`/sessions/${sessionId}/context/edit`, {
        target: firstUser.id,
        action: 'omit',
      });
      assert.equal(omitRes.status, 200);
      const afterOmit = (await omitRes.json()) as SessionContextView;
      const omittedEntry = afterOmit.entries.find((e) => e.id === firstUser.id)!;
      assert.equal(omittedEntry.inContext, false);
      assert.equal(omittedEntry.edited, true);

      const replaceRes = await api2.post(`/sessions/${sessionId}/context/edit`, {
        target: secondUser.id,
        action: 'replace',
        text: 'Очищенная формулировка второго запроса',
      });
      assert.equal(replaceRes.status, 200);
      const afterReplace = (await replaceRes.json()) as SessionContextView;
      assert.equal(
        afterReplace.entries.find((e) => e.id === secondUser.id)?.text,
        'Очищенная формулировка второго запроса',
      );

      await api2.post(`/sessions/${sessionId}/messages`, { content: 'Третий шаг' });
      await waitFor(
        async () =>
          (await (await fetch(`${api2.base}/sessions/${sessionId}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Третий ответ')),
      );
      assert.ok(!seenMessagesText.includes('Первая важная реплика'));
      assert.ok(seenMessagesText.includes('Очищенная формулировка второго запроса'));

      const resetRes = await api2.post(`/sessions/${sessionId}/reset`, {
        handoff: 'Стартуем чистую ветку с итогом этапа 1',
      });
      assert.equal(resetRes.status, 200);
      const afterReset = (await (
        await fetch(`${api2.base}/sessions/${sessionId}/context`)
      ).json()) as SessionContextView;
      const activeTexts = afterReset.entries.filter((e) => e.inContext).map((e) => e.text);
      assert.ok(activeTexts.some((t) => t.includes('Стартуем чистую ветку с итогом этапа 1')));
      assert.ok(!activeTexts.some((t) => t.includes('Третий ответ')));
    } finally {
      await api2.close();
    }
  },
);

test(
  'forks isolate branches at EntryId and beforeCompact executes prune_tools and structured_memory strategies',
  { timeout: 25000 },
  async (t) => {
    const { cwd, database } = await tempEnv(t);
    const largeDoc = 'X'.repeat(450);
    await writeFile(resolve(cwd, 'big.md'), largeDoc, 'utf8');

    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      () =>
        fauxAssistantMessage([fauxToolCall('read', { path: 'big.md' }, { id: 'call-big-read' })], {
          stopReason: 'toolUse',
        }),
      () => fauxAssistantMessage('Анализ большого документа завершён.'),
      () => fauxAssistantMessage('Второе сообщение перед сжатием для накопления истории.'),
    ]);

    const models = await createTestModels(database, faux.provider);
    const runtime = await openRuntime(database, models, {
      compaction: { keepRecentTokens: 1, reserveTokens: 1000, backgroundTokens: 0 },
    });
    const api = await startApi(runtime);

    try {
      const created = await api.post('/sessions', {
        title: 'Compaction Lab',
        cwd,
        provider: 'openai',
        model: 'gpt-6-sol',
        tools: ['read'],
        toolPolicy: 'confirm',
      });
      assert.equal(created.status, 201);
      const rootSession = (await created.json()) as SessionState;

      await api.post(`/sessions/${rootSession.id}/messages`, { content: 'Изучи big.md и сделай вывод' });
      const afterTurn1 = await waitFor(
        async () =>
          (await (
            await fetch(`${api.base}/sessions/${rootSession.id}/context`)
          ).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Анализ большого документа')),
      );
      const turn1Assistant = afterTurn1.entries.find((e) => e.text.includes('Анализ большого документа'))!;

      await api.post(`/sessions/${rootSession.id}/messages`, { content: 'Уточни следующий шаг по плану' });
      const afterTurn2 = await waitFor(
        async () =>
          (await (
            await fetch(`${api.base}/sessions/${rootSession.id}/context`)
          ).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Второе сообщение перед сжатием')),
      );
      const turn2Assistant = afterTurn2.entries.find((e) =>
        e.text.includes('Второе сообщение перед сжатием'),
      )!;
      assert.ok(afterTurn2.touchedFiles.read.includes('big.md'));

      // Fork 1: from turn1 (prefix isolation check)
      const prefixForkRes = await api.post(`/sessions/${rootSession.id}/fork`, {
        at: turn1Assistant.id,
        title: 'Форк с хода 1',
      });
      assert.equal(prefixForkRes.status, 201);
      const prefixFork = (await prefixForkRes.json()) as SessionState;
      assert.equal(prefixFork.parentSessionId, rootSession.id);
      assert.equal(prefixFork.forkedAtEntryId, turn1Assistant.id);
      const prefixCtx = (await (
        await fetch(`${api.base}/sessions/${prefixFork.id}/context`)
      ).json()) as SessionContextView;
      assert.ok(prefixCtx.entries.some((e) => e.text.includes('Анализ большого документа')));
      assert.ok(!prefixCtx.entries.some((e) => e.text.includes('Второе сообщение перед сжатием')));

      // Fork 2: from turn2 -> compact with prune_tools via native CompactionTask + beforeCompact
      const forkPruneRes = await api.post(`/sessions/${rootSession.id}/fork`, {
        at: turn2Assistant.id,
        title: 'Форк prune_tools',
        compactionStrategy: 'prune_tools',
      });
      assert.equal(forkPruneRes.status, 201);
      const forkPrune = (await forkPruneRes.json()) as SessionState;
      const compactPruneRes = await api.post(`/sessions/${forkPrune.id}/compact`, {
        strategy: 'prune_tools',
      });
      assert.equal(compactPruneRes.status, 200);
      const compactPrune = (await compactPruneRes.json()) as {
        compacted: boolean;
        strategy: string;
        context: SessionContextView;
      };
      assert.equal(compactPrune.compacted, true);
      assert.equal(compactPrune.strategy, 'prune_tools');
      const pruneSummary = compactPrune.context.entries.find((e) => e.role === 'compaction');
      assert.ok(pruneSummary, 'Expected compaction entry for prune_tools');
      assert.match(pruneSummary.text, /\[Сжатие: prune_tools\]/);
      assert.match(pruneSummary.text, /\[tool output pruned:/);
      assert.ok(pruneSummary.text.includes('big.md'));

      // Fork 3: from turn2 -> compact with structured_memory
      const forkStructRes = await api.post(`/sessions/${rootSession.id}/fork`, {
        at: turn2Assistant.id,
        title: 'Форк structured_memory',
        compactionStrategy: 'structured_memory',
      });
      assert.equal(forkStructRes.status, 201);
      const forkStruct = (await forkStructRes.json()) as SessionState;
      const compactStructRes = await api.post(`/sessions/${forkStruct.id}/compact`, {
        strategy: 'structured_memory',
        instructions: 'Сохрани путь к big.md',
      });
      assert.equal(compactStructRes.status, 200);
      const compactStruct = (await compactStructRes.json()) as {
        compacted: boolean;
        strategy: string;
        context: SessionContextView;
      };
      assert.equal(compactStruct.compacted, true);
      const structSummary = compactStruct.context.entries.find((e) => e.role === 'compaction');
      assert.ok(structSummary, 'Expected compaction entry for structured_memory');
      assert.ok(structSummary.text.includes('## Цели и ограничения'));
      assert.ok(structSummary.text.includes('## Прочитанные и изменённые файлы'));
      assert.ok(structSummary.text.includes('big.md'));
      assert.ok(structSummary.text.includes('Сохрани путь к big.md'));

      // Parent root session was not compacted by child forks
      const rootCtxNow = (await (
        await fetch(`${api.base}/sessions/${rootSession.id}/context`)
      ).json()) as SessionContextView;
      assert.ok(!rootCtxNow.entries.some((e) => e.role === 'compaction'));
    } finally {
      await api.close();
    }
  },
);

test(
  'enforces granular toolRules (deny precedence, glob/command patterns, read confirm) and builds visual diff/command previews',
  { timeout: 25000 },
  async (t) => {
    const { cwd, database } = await tempEnv(t);
    await mkdir(resolve(cwd, 'docs'), { recursive: true });
    await mkdir(resolve(cwd, 'secrets'), { recursive: true });
    await mkdir(resolve(cwd, 'src'), { recursive: true });
    await writeFile(resolve(cwd, 'secrets/token.txt'), 'TOP_SECRET_VALUE', 'utf8');
    await writeFile(resolve(cwd, 'src/app.ts'), 'const version = 1;\n', 'utf8');

    const shellTool = process.platform === 'win32' ? 'powershell' : 'bash';
    const callTool = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
      fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: 'toolUse' });
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      () => callTool('write', { path: 'docs/guide.md', content: '# Guide\n' }),
      () => fauxAssistantMessage('Запись в docs/ разрешена правилом allow.'),
      () => callTool('read', { path: 'secrets/token.txt' }),
      (transcript) => {
        const last = transcript.messages.at(-1);
        const text =
          last?.role === 'toolResult'
            ? last.content
                .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
                .map((p) => p.text)
                .join(' ')
            : '';
        return fauxAssistantMessage(`Чтение секрета: ${text}`);
      },
      () => callTool('write', { path: 'src/app.ts', content: 'const version = 2;\n' }),
      () => fauxAssistantMessage('Перезаписан src/app.ts'),
      () =>
        callTool('edit', {
          path: 'src/app.ts',
          edits: [{ oldText: 'const version = 2;', newText: 'const version = 3;' }],
        }),
      () => fauxAssistantMessage('Отредактирован src/app.ts'),
      () => callTool(shellTool, { command: 'echo preview-ok' }),
      () => fauxAssistantMessage('Команда просмотрена'),
      () => callTool('write', { path: '.env', content: 'LEAK=1' }),
      () => callTool(shellTool, { command: 'rm -rf /tmp/x' }),
      (transcript) => {
        const results = transcript.messages
          .filter((m) => m.role === 'toolResult')
          .map((m) =>
            m.content
              .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
              .map((p) => p.text)
              .join(' '),
          )
          .slice(-2)
          .join(' | ');
        return fauxAssistantMessage(`Блокировки: ${results}`);
      },
    ]);

    const models = await createTestModels(database, faux.provider);
    const runtime = await openRuntime(database, models);
    const api = await startApi(runtime);

    try {
      const rules = [
        { id: 'r-docs-allow', tool: 'write', pattern: 'docs/**', effect: 'allow' as const },
        { id: 'r-secret-confirm', tool: 'read', pattern: 'secrets/**', effect: 'confirm' as const },
        { id: 'r-env-deny', tool: 'write', pattern: '.env', effect: 'deny' as const },
        { id: 'r-rm-deny', tool: shellTool, pattern: 'rm -rf', effect: 'deny' as const },
      ];
      const created = await api.post('/sessions', {
        title: 'Policy Rules Session',
        cwd,
        provider: 'openai',
        model: 'gpt-6-sol',
        tools: ['read', 'write', 'edit', shellTool],
        toolPolicy: 'confirm',
        toolRules: rules,
      });
      assert.equal(created.status, 201);
      const session = (await created.json()) as SessionState;
      assert.equal(session.toolRules?.length, 4);

      // 1. allow rule skips pause even when toolPolicy='confirm'
      await api.post(`/sessions/${session.id}/messages`, { content: 'Запиши docs/guide.md' });
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${session.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((e) => e.text.includes('разрешена правилом allow')),
      );
      assert.equal(await readFile(resolve(cwd, 'docs/guide.md'), 'utf8'), '# Guide\n');

      // 2. confirm rule pauses 'read' on secrets/**
      await api.post(`/sessions/${session.id}/messages`, { content: 'Прочитай секрет' });
      const pendingRead = await waitFor(
        async () => (await (await fetch(`${api.base}/sessions/${session.id}`)).json()) as SessionState,
        (s) => s.pendingTool?.toolName === 'read',
      );
      await api.post(`/sessions/${session.id}/tool-decision`, {
        approvalId: pendingRead.pendingTool!.id,
        decision: 'deny',
        reason: 'Секрет нельзя читать',
      });
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${session.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((e) => e.text.includes('Секрет нельзя читать')),
      );

      // 3. write to existing file populates visual diff preview
      await api.post(`/sessions/${session.id}/messages`, { content: 'Обнови src/app.ts' });
      const pendingWrite = await waitFor(
        async () => (await (await fetch(`${api.base}/sessions/${session.id}`)).json()) as SessionState,
        (s) => s.pendingTool?.toolName === 'write',
      );
      assert.deepEqual(pendingWrite.pendingTool?.preview, {
        kind: 'diff',
        path: 'src/app.ts',
        hunks: [{ oldText: 'const version = 1;\n', newText: 'const version = 2;\n' }],
      });
      await api.post(`/sessions/${session.id}/tool-decision`, {
        approvalId: pendingWrite.pendingTool!.id,
        decision: 'allow',
      });
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${session.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((e) => e.text.includes('Перезаписан src/app.ts')),
      );

      // 4. edit populates diff preview hunks
      await api.post(`/sessions/${session.id}/messages`, { content: 'Правка src/app.ts' });
      const pendingEdit = await waitFor(
        async () => (await (await fetch(`${api.base}/sessions/${session.id}`)).json()) as SessionState,
        (s) => s.pendingTool?.toolName === 'edit',
      );
      assert.deepEqual(pendingEdit.pendingTool?.preview, {
        kind: 'diff',
        path: 'src/app.ts',
        hunks: [{ oldText: 'const version = 2;', newText: 'const version = 3;' }],
      });
      await api.post(`/sessions/${session.id}/tool-decision`, {
        approvalId: pendingEdit.pendingTool!.id,
        decision: 'allow',
      });
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${session.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((e) => e.text.includes('Отредактирован src/app.ts')),
      );

      // 5. shell command populates command preview
      await api.post(`/sessions/${session.id}/messages`, { content: 'Запусти команду' });
      const pendingShell = await waitFor(
        async () => (await (await fetch(`${api.base}/sessions/${session.id}`)).json()) as SessionState,
        (s) => s.pendingTool?.toolName === shellTool,
      );
      assert.deepEqual(pendingShell.pendingTool?.preview, {
        kind: 'command',
        shell: shellTool,
        command: 'echo preview-ok',
        cwd,
      });
      await api.post(`/sessions/${session.id}/tool-decision`, {
        approvalId: pendingShell.pendingTool!.id,
        decision: 'deny',
        reason: 'Остановлено после просмотра',
      });
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${session.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((e) => e.text.includes('Команда просмотрена')),
      );

      // 6. Switch toolPolicy='auto', verify deny rules still block .env and rm -rf without pausing
      const patchRes = await fetch(`${api.base}/sessions/${session.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ toolPolicy: 'auto' }),
      });
      assert.equal(patchRes.status, 200);

      await api.post(`/sessions/${session.id}/messages`, { content: 'Проверь deny в auto режиме' });
      const afterDenyCtx = await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${session.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((e) => e.text.includes('Блокировки:')),
      );
      const denyText = afterDenyCtx.entries.at(-1)!.text;
      assert.match(denyText, /запрещён правилом политики/i);
      await assert.rejects(readFile(resolve(cwd, '.env'), 'utf8'));

      // 7. Fork inherits toolRules
      const lastEntry = afterDenyCtx.entries.at(-1)!;
      const forkRes = await api.post(`/sessions/${session.id}/fork`, { at: lastEntry.id });
      assert.equal(forkRes.status, 201);
      const forked = (await forkRes.json()) as SessionState;
      assert.equal(forked.toolRules?.length, 4);
    } finally {
      await api.close();
    }
  },
);

test(
  'compares two forked session branches (shared prefix, diverged entries, touched files diff, UsageDoc totals) and preserves toolCallId',
  { timeout: 25000 },
  async (t) => {
    const { cwd, database } = await tempEnv(t);
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      () =>
        fauxAssistantMessage([fauxToolCall('write', { path: 'shared.txt', content: 'common' })], {
          stopReason: 'toolUse',
        }),
      () => fauxAssistantMessage('Общий шаг выполнен'),
      () =>
        fauxAssistantMessage([fauxToolCall('write', { path: 'only-a.txt', content: 'branch-a' })], {
          stopReason: 'toolUse',
        }),
      () => fauxAssistantMessage('Ветка A завершена'),
      () =>
        fauxAssistantMessage([fauxToolCall('write', { path: 'only-b.txt', content: 'branch-b' })], {
          stopReason: 'toolUse',
        }),
      () => fauxAssistantMessage('Ветка B завершена'),
    ]);

    const models = await createTestModels(database, faux.provider);
    const runtime = await openRuntime(database, models);
    const api = await startApi(runtime);

    try {
      const createRes = await api.post('/sessions', {
        title: 'Ветка A',
        cwd,
        tools: ['write'],
        toolPolicy: 'auto',
      });
      assert.equal(createRes.status, 201);
      const sessionA = (await createRes.json()) as SessionState;

      await api.post(`/sessions/${sessionA.id}/messages`, { content: 'Создай общий файл' });
      const ctxShared = await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${sessionA.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Общий шаг выполнен')),
      );
      const forkTarget = ctxShared.entries.find((entry) => entry.text.includes('Общий шаг выполнен'))!;

      const forkRes = await api.post(`/sessions/${sessionA.id}/fork`, {
        at: forkTarget.id,
        title: 'Ветка B',
      });
      assert.equal(forkRes.status, 201);
      const sessionB = (await forkRes.json()) as SessionState;

      await api.post(`/sessions/${sessionA.id}/messages`, { content: 'Запиши only-a.txt' });
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${sessionA.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Ветка A завершена')),
      );

      await api.post(`/sessions/${sessionB.id}/messages`, { content: 'Запиши only-b.txt' });
      await waitFor(
        async () =>
          (await (await fetch(`${api.base}/sessions/${sessionB.id}/context`)).json()) as SessionContextView,
        (ctx) => ctx.entries.some((entry) => entry.text.includes('Ветка B завершена')),
      );

      const badSameRes = await fetch(
        `${api.base}/sessions/${sessionA.id}/compare?other=${encodeURIComponent(sessionA.id)}`,
      );
      assert.equal(badSameRes.status, 400);

      const missingOtherRes = await fetch(`${api.base}/sessions/${sessionA.id}/compare`);
      assert.equal(missingOtherRes.status, 400);

      const cmpRes = await fetch(
        `${api.base}/sessions/${sessionA.id}/compare?other=${encodeURIComponent(sessionB.id)}`,
      );
      assert.equal(cmpRes.status, 200);
      const cmp = (await cmpRes.json()) as SessionBranchComparison;

      assert.ok(cmp.sharedPrefixCount > 0);
      assert.ok(cmp.divergedLeft.length > 0);
      assert.ok(cmp.divergedRight.length > 0);
      assert.ok(cmp.filesDiff.modifiedBoth.includes('shared.txt'));
      assert.ok(cmp.filesDiff.modifiedOnlyLeft.includes('only-a.txt'));
      assert.ok(cmp.filesDiff.modifiedOnlyRight.includes('only-b.txt'));
      assert.ok(cmp.left.toolCallCount >= 2);
      assert.ok(cmp.right.toolCallCount >= 2);
      assert.ok(cmp.left.usage.totalTokens > 0);
      assert.ok(cmp.right.usage.totalTokens > 0);
      assert.ok(cmp.divergedLeft.some((entry) => entry.role === 'toolResult' && Boolean(entry.toolCallId)));
      assert.ok(cmp.divergedRight.some((entry) => entry.role === 'toolResult' && Boolean(entry.toolCallId)));
    } finally {
      await api.close();
    }
  },
);

test(
  'beforeTool durable signal gate survives SQLite close/reopen and resumes tool execution with edited arguments',
  { timeout: 15000 },
  async (t) => {
    const { cwd, database } = await tempEnv(t);
    const faux1 = fauxProvider({
      provider: 'openai',
      models: [{ id: 'gpt-6-sol' }],
      tokensPerSecond: 100000,
    });
    faux1.setResponses([
      () =>
        fauxAssistantMessage([fauxToolCall('write', { path: 'note.txt', content: 'draft' })], {
          stopReason: 'toolUse',
        }),
    ]);
    const runtime1 = await openRuntime(database, await createTestModels(database, faux1.provider));
    let sessionId = '';
    let approvalId = '';
    let taskId = 0;
    try {
      const session = await runtime1.sessions.create({
        title: 'Переживёт рестарт',
        cwd,
        tools: ['write'],
        toolPolicy: 'confirm',
      });
      sessionId = session.id;
      await runtime1.sessions.submitMessage(sessionId, { content: 'Запиши note.txt' });
      const parked = await waitFor(
        () => runtime1.sessions.get(sessionId),
        (s) => s.pendingTool?.toolName === 'write',
      );
      approvalId = parked.pendingTool!.id;
      taskId = parked.pendingTool!.taskId!;
      assert.ok(taskId > 0);
    } finally {
      await runtime1.close();
    }

    const faux2 = fauxProvider({
      provider: 'openai',
      models: [{ id: 'gpt-6-sol' }],
      tokensPerSecond: 100000,
    });
    faux2.setResponses([() => fauxAssistantMessage('Готово после рестарта')]);
    const runtime2 = await openRuntime(database, await createTestModels(database, faux2.provider));
    try {
      const restored = await runtime2.sessions.get(sessionId);
      assert.equal(restored.pendingTool?.id, approvalId);
      assert.equal(restored.pendingTool?.taskId, taskId);

      await runtime2.sessions.decideTool(sessionId, {
        approvalId,
        decision: 'allow',
        args: { path: 'note.txt', content: 'edited-after-reopen' },
      });
      await runtime2.harness.waitForIdle(BACKGROUND_CONTEXT);

      assert.equal(await readFile(resolve(cwd, 'note.txt'), 'utf8'), 'edited-after-reopen');
      const ctx = await runtime2.sessions.context(sessionId);
      assert.ok(ctx.entries.some((entry) => entry.text.includes('Готово после рестарта')));
      assert.equal((await runtime2.sessions.get(sessionId)).pendingTool, null);
    } finally {
      await runtime2.close();
    }
  },
);
