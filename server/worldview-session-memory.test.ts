import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import type { SessionContextView, SessionState } from '../shared/session.js';
import { worldviewTemplate } from '../shared/worldview-templates.js';
import type { Worldview } from '../shared/worldview.js';
import { FileCredentialStore } from './credentials.js';
import { openRuntime } from './runtime.js';

async function waitFor<T>(read: () => Promise<T>, matches: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 600; i++) {
    const value = await read();
    if (matches(value)) return value;
    await delay(20);
  }
  throw new Error('Timed out waiting for condition');
}

async function open(database: string, faux: ReturnType<typeof fauxProvider>) {
  const store = await FileCredentialStore.open(database + '.auth');
  const models = createModels({ credentials: store });
  models.setProvider(faux.provider);
  return openRuntime(database, models);
}

type WvState = {
  turnCount: number;
  lastRunAt: Record<string, number>;
  phaseRuns: { type: string; ok: boolean; output: string }[];
  reflections: string[];
  ended: boolean;
};

test('worldview session memory and phases survive a server restart', { timeout: 60000 }, async (t) => {
  await mkdir('.weltsicht/tests', { recursive: true });
  const root = resolve('.weltsicht/tests/wv-restart-' + crypto.randomUUID());
  await mkdir(root, { recursive: true });
  t.after(() => rm(root, { recursive: true, force: true }).catch(() => undefined));
  const database = resolve(root, 'runtime.sqlite');

  const seen: string[] = [];
  const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
  const record = (reply: string) => (transcript: { messages: { role: string; content: unknown }[] }) => {
    seen.push(JSON.stringify(transcript.messages));
    return fauxAssistantMessage(reply);
  };
  faux.setResponses([
    record('Ответ один: запомнил синий цвет.'),
    record('reflection-output'),
    record('Ответ два.'),
    record('reflection-output-2'),
    record('consolidation-output'),
    record('proactive-output'),
    record('Ответ три после перезапуска.'),
    record('reflection-output-3'),
  ]);

  const template = worldviewTemplate('thinking-companion', 'ru');
  const worldview: Worldview = {
    ...template,
    lifecycle: {
      phases: template.lifecycle.phases.map((phase) =>
        phase.type === 'reflection'
          ? { ...phase, enabled: true, cadence: { kind: 'every_turns', turns: 1 } }
          : phase.type === 'proactive'
            ? { ...phase, enabled: true, cadence: { kind: 'schedule', intervalMinutes: 1 } }
            : phase,
      ),
    },
  };

  let runtime = await open(database, faux);
  const saved = runtime.worldviews.create({ worldview });
  const session = await runtime.sessions.create({ worldviewId: saved.worldview.metadata.id });
  await runtime.sessions.submitMessage(session.id, { content: 'Мой любимый цвет синий' });
  let state = await waitFor(
    () => runtime.worldviewSessionState(session.id) as Promise<WvState | null>,
    (value) =>
      Boolean(value && value.turnCount >= 1 && value.phaseRuns.some((run) => run.type === 'reflection')),
  );
  assert.equal(state!.turnCount, 1);
  assert.equal(state!.phaseRuns.find((run) => run.type === 'reflection')!.output, 'reflection-output');

  await runtime.sessions.submitMessage(session.id, { content: 'А ещё зелёный' });
  state = await waitFor(
    () => runtime.worldviewSessionState(session.id) as Promise<WvState | null>,
    (value) => Boolean(value && value.turnCount >= 2),
  );
  // Memory written after the first turn is pushed before the second turn.
  assert.ok(
    seen[2]?.includes('синий') && seen[2]?.includes('Мой любимый цвет'),
    'push memory reaches the second request',
  );
  // Reflection from the previous turn is injected too.
  assert.ok(seen[2]?.includes('reflection-output'));

  runtime.advanceWorldviewClock(61_000);
  await runtime.tickSchedules();
  state = (await runtime.worldviewSessionState(session.id)) as WvState;
  assert.ok(state.phaseRuns.some((run) => run.type === 'proactive' && run.output === 'consolidation-output'));
  const ended = await runtime.endWorldviewSession(session.id);
  assert.ok(ended.phases.includes('consolidation'));
  const before = (await runtime.worldviewSessionState(session.id)) as WvState;
  await runtime.close();

  runtime = await open(database, faux);
  const restored = (await runtime.worldviewSessionState(session.id)) as WvState;
  assert.equal(restored.turnCount, before.turnCount);
  assert.deepEqual(restored.lastRunAt, before.lastRunAt);
  assert.equal(restored.phaseRuns.length, before.phaseRuns.length);
  assert.equal(restored.ended, true);

  const context = (await runtime.sessions.context(session.id)) as SessionContextView;
  assert.ok(context.entries.some((entry) => entry.text.includes('consolidation-output')));

  await runtime.sessions.submitMessage(session.id, { content: 'Продолжим' });
  await waitFor(
    () => runtime.worldviewSessionState(session.id) as Promise<WvState | null>,
    (value) => Boolean(value && value.turnCount >= 3),
  );
  const third = seen.at(-2) ?? seen.at(-1) ?? '';
  assert.ok(third.includes('синий'), 'memory survives restart: ' + third.slice(0, 500));
  await runtime.close();
});

for (const locale of ['ru', 'en'] as const)
  test(
    `worldview sliding compaction drops old history without a model summary (${locale})`,
    { timeout: 60000 },
    async (t) => {
      await mkdir('.weltsicht/tests', { recursive: true });
      const root = resolve('.weltsicht/tests/wv-sliding-' + crypto.randomUUID());
      await mkdir(root, { recursive: true });
      t.after(() => rm(root, { recursive: true, force: true }).catch(() => undefined));
      const database = resolve(root, 'runtime.sqlite');
      const faux = fauxProvider({
        provider: 'openai',
        models: [{ id: 'gpt-6-sol' }],
        tokensPerSecond: 100000,
      });
      const runtime = await open(database, faux);
      try {
        const template = worldviewTemplate('thinking-companion', locale);
        const saved = runtime.worldviews.create({
          worldview: { ...template, compaction: { ...template.compaction, strategy: 'sliding' } },
        });
        const session = (await runtime.sessions.create({
          worldviewId: saved.worldview.metadata.id,
        })) as SessionState;
        const state = await runtime.worldviewSessionState(session.id);
        assert.equal(state?.compactionStrategy, 'sliding');
        faux.setResponses(
          Array.from({ length: 12 }, () =>
            fauxAssistantMessage('Ответ модели. ' + 'подробности '.repeat(40)),
          ),
        );
        for (let i = 0; i < 6; i++) {
          await runtime.sessions.submitMessage(session.id, {
            content: 'Сообщение ' + i + ' ' + 'текст '.repeat(60),
          });
          await waitFor(
            async () =>
              (await runtime.sessions.context(session.id)).entries.filter((e) => e.role === 'assistant')
                .length,
            (count) => count >= i + 2,
          );
        }
        const compacted = await runtime.sessions.compact(session.id, {});
        const compactionEntries = compacted.context.entries.filter((entry) => entry.role === 'compaction');
        assert.ok(compactionEntries.length >= 1, 'compaction happened');
        assert.ok(
          compactionEntries.some((entry) =>
            entry.text.includes(locale === 'en' ? 'without a summary' : 'без сводки'),
          ),
          'sliding leaves the marker',
        );
        assert.ok(
          !compactionEntries.some((entry) => entry.text.includes('Ответ модели')),
          'no model summary',
        );
      } finally {
        await runtime.close();
      }
    },
  );
