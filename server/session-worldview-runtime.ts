/**
 * Live behaviour of worldview-backed sessions: memory before/after each turn,
 * lifecycle phases (every_turns, session_end, schedule) and sliding compaction.
 */
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { Context } from '@earendil-works/chord/context';
import type { Message } from '@earendil-works/pi-ai';
import type { Models } from '@earendil-works/pi-ai/models';
import {
  AssistantEntry,
  CompactionTask,
  defineExtension,
  GenerationTask,
  hook,
} from '@earendil-works/pi-durable';
import type { ConversationId, Harness } from '@earendil-works/pi-durable';
import { compileSystemPrompt, isPhaseDue } from '../shared/worldview-runtime.js';
import type { Worldview, WorldviewPhaseType } from '../shared/worldview.js';
import type { MemoryBinding, createMemoryEngine } from './memory-engine.js';
import { MemoryBindingsDoc } from './memory-engine.js';
import { SessionDoc, SessionCtxDoc } from './sessions.js';
import { tr } from './locale.js';
import { SessionWorldviewDoc, SLIDING_MARKER, type SessionWorldviewState } from './session-worldview.js';

type MemoryEngine = ReturnType<typeof createMemoryEngine>;

export type WorldviewRuntimeDeps = {
  harness: Harness;
  models: Models;
  /** Conversation ids of all sessions (for schedule phases). */
  conversationIds?: () => Promise<number[]>;
  memory: MemoryEngine;
  now?: () => number;
};

function textOf(message: Message): string {
  if (typeof message.content === 'string') return message.content;
  return message.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

export function assistantDraft(text: string, provider: string, model: string, now: number) {
  return {
    kind: AssistantEntry.kind,
    model: [
      {
        role: 'assistant' as const,
        content: [{ type: 'text' as const, text }],
        api: 'weltsicht-worldview',
        provider,
        model,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop' as const,
        timestamp: now,
      },
    ],
  };
}

export function createWorldviewSessionRuntime(deps: WorldviewRuntimeDeps) {
  let clockOffset = 0;
  const now = () => (deps.now ?? Date.now)() + clockOffset;
  const ctx = BACKGROUND_CONTEXT;

  const load = async (conversationId: ConversationId | number, context: Context = ctx) => {
    const doc = await deps.harness.snapshot(SessionWorldviewDoc, conversationId as ConversationId, context);
    return doc?.snapshot && doc.worldviewId ? (doc as SessionWorldviewState) : undefined;
  };

  const bindingsOf = async (conversationId: number, context: Context = ctx) => {
    const doc = await deps.harness.snapshot(MemoryBindingsDoc, conversationId as ConversationId, context);
    return { bindings: (doc?.bindings ?? []) as MemoryBinding[], scope: doc?.scopeFallback ?? '' };
  };

  const sessionOf = async (conversationId: number, context: Context = ctx) => {
    const sctx = await deps.harness.snapshot(SessionCtxDoc, conversationId as ConversationId, context);
    return sctx?.sessionId ? deps.harness.snapshot(SessionDoc, sctx.sessionId, context) : undefined;
  };

  const transcript = async (conversationId: number) => {
    const conversation = await deps.harness.conversation(conversationId as ConversationId, ctx);
    if (!conversation) return [] as { role: string; text: string }[];
    const view = await conversation.context(ctx);
    return view.messages
      .filter((message) => message.role === 'user' || message.role === 'assistant')
      .map((message) => ({ role: message.role, text: textOf(message) }));
  };

  const complete = async (
    conversationId: number,
    locale: Worldview['metadata']['locale'],
    system: string,
    user: string,
  ): Promise<string> => {
    const session = await sessionOf(conversationId);
    const model = session ? deps.models.getModel(session.provider, session.model) : undefined;
    if (!model) throw new Error(tr('Модель сессии недоступна.', locale));
    const response = await deps.models.completeSimple(model, {
      messages: [
        { role: 'system', content: system, timestamp: now() },
        { role: 'user', content: [{ type: 'text', text: user }], timestamp: now() },
      ],
    });
    const text = response.content
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
      .join('\n')
      .trim();
    if (response.stopReason !== 'stop' || !text)
      throw new Error(response.errorMessage || tr('Пустой ответ модели.', locale));
    return text;
  };

  const retain = async (conversationId: number, slots: string[], text: string, label: string) => {
    const { bindings, scope } = await bindingsOf(conversationId);
    const selected = bindings
      .filter((binding) => binding.slots.some((slot) => slots.includes(slot)))
      .map((binding) => ({ node: binding.node, slots: ['onAfterStep' as const] }));
    if (!selected.length) return;
    await deps.memory.runAfterStep(
      selected,
      {
        at: now(),
        workflowId: scope,
        runId: 'worldview-' + conversationId,
        nodeId: 'worldview',
        nodeLabel: label,
        summary: text,
      },
      ctx,
    );
  };

  const runPhase = async (conversationId: number, type: WorldviewPhaseType) => {
    const state = await load(conversationId);
    if (!state?.snapshot) return;
    const worldview = state.snapshot;
    const phase = worldview.lifecycle.phases.find((item) => item.type === type);
    if (!phase) return;
    const history = await transcript(conversationId);
    const material =
      history
        .slice(-20)
        .map((item) => item.role + ': ' + item.text)
        .join('\n\n') || tr('Истории пока нет.', worldview.metadata.locale);
    let ok = true;
    let output = '';
    let error: string | undefined;
    try {
      output = await complete(
        conversationId,
        worldview.metadata.locale,
        compileSystemPrompt(worldview, state.mode) + '\n\n## ' + type + '\n' + phase.prompt,
        [material, ...state.reflections.map((item) => 'reflection: ' + item)].join('\n\n'),
      );
    } catch (err) {
      ok = false;
      error = err instanceof Error ? err.message : String(err);
    }
    const at = now();
    await deps.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionWorldviewDoc, conversationId as ConversationId);
      doc.phaseRuns ??= [];
      doc.phaseRuns.push({ type, at, ok, output: output.slice(0, 4000), ...(error ? { error } : {}) });
      if (doc.phaseRuns.length > 50) doc.phaseRuns = doc.phaseRuns.slice(-50);
      if (!ok) return;
      doc.lastRunAt = { ...(doc.lastRunAt ?? {}), [type]: at };
      if (type === 'reflection') {
        doc.reflections ??= [];
        doc.reflections.push(output);
        if (doc.reflections.length > 20) doc.reflections = doc.reflections.slice(-20);
      }
    }, ctx);
    if (!ok) return;
    if (type === 'reflection') await retain(conversationId, ['onAfterStep'], output, 'reflection');
    if (type === 'consolidation')
      await retain(conversationId, ['onCycleComplete', 'onAfterStep'], output, 'consolidation');
    if (type === 'proactive') {
      const session = await sessionOf(conversationId);
      const conversation = await deps.harness.conversation(conversationId as ConversationId, ctx);
      if (conversation && session)
        await conversation.commit(async (tx) => {
          await tx.appendEntry(
            conversationId as ConversationId,
            assistantDraft(output, session.provider, session.model, at) as never,
          );
        }, ctx);
    }
  };

  const runDue = async (conversationId: number, event: 'turn' | 'session_end' | 'tick') => {
    const state = await load(conversationId);
    if (!state?.snapshot) return [] as WorldviewPhaseType[];
    const ran: WorldviewPhaseType[] = [];
    for (const phase of state.snapshot.lifecycle.phases) {
      if (phase.type === 'dialogue') continue;
      const due = isPhaseDue(phase, {
        event,
        turnCount: state.turnCount,
        now: now(),
        lastRunAt: state.lastRunAt?.[phase.type] ?? state.startedAt,
      });
      if (!due) continue;
      await runPhase(conversationId, phase.type);
      ran.push(phase.type);
    }
    return ran;
  };

  const afterTurn = async (conversationId: number) => {
    const state = await load(conversationId);
    if (!state) return;
    const history = await transcript(conversationId);
    const lastAssistant = [...history].reverse().find((item) => item.role === 'assistant');
    const lastUser = [...history].reverse().find((item) => item.role === 'user');
    await deps.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionWorldviewDoc, conversationId as ConversationId);
      doc.turnCount = (doc.turnCount ?? 0) + 1;
      doc.ended = false;
    }, ctx);
    await retain(
      conversationId,
      ['onAfterStep'],
      'User: ' + (lastUser?.text ?? '') + '\nAssistant: ' + (lastAssistant?.text ?? ''),
      'turn',
    ).catch(() => undefined);
    await runDue(conversationId, 'turn');
  };

  const endSession = async (sessionId: string) => {
    const session = await deps.harness.snapshot(SessionDoc, sessionId, ctx);
    if (!session?.conversationId) return { phases: [] as WorldviewPhaseType[] };
    const state = await load(session.conversationId);
    if (!state) return { phases: [] as WorldviewPhaseType[] };
    const phases = state.turnCount ? await runDue(session.conversationId, 'session_end') : [];
    if (state.turnCount) {
      const history = await transcript(session.conversationId);
      await retain(
        session.conversationId,
        ['onCycleComplete'],
        history
          .slice(-6)
          .map((item) => item.role + ': ' + item.text)
          .join('\n\n'),
        'session',
      ).catch(() => undefined);
    }
    await deps.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionWorldviewDoc, session.conversationId as ConversationId);
      doc.ended = true;
    }, ctx);
    return { phases };
  };

  /** Runs schedule phases of every worldview session whose interval has passed. */
  const tickSchedules = async (ids?: readonly number[]) => {
    const conversationIds = ids ?? (await deps.conversationIds?.()) ?? [];
    let ran = 0;
    for (const conversationId of conversationIds) {
      const state = await load(conversationId);
      if (!state || state.ended) continue;
      ran += (await runDue(conversationId, 'tick').catch(() => [])).length;
    }
    return ran;
  };

  const beforeRequest = async (
    request: { readonly messages: readonly Message[] },
    api: { conversationId: ConversationId },
    context: Context,
  ) => {
    const state = await load(Number(api.conversationId), context);
    if (!state?.snapshot) return undefined;
    const { bindings, scope } = await bindingsOf(Number(api.conversationId), context);
    const lastUser = [...request.messages].reverse().find((message) => message.role === 'user');
    const query = lastUser ? textOf(lastUser) : '';
    const session = await sessionOf(Number(api.conversationId), context);
    const boot = bindings.length
      ? await deps.memory.buildBootHeader(bindings, session?.cwd || undefined).catch(() => '')
      : '';
    const push = bindings.length
      ? await deps.memory.buildBeforeStepPush(bindings, scope, query, context).catch(() => '')
      : '';
    const reflection = state.reflections?.at(-1);
    const block = [
      boot,
      push,
      reflection ? tr('## Рефлексия\n', state.snapshot.metadata.locale) + reflection : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    if (!block) return undefined;
    const messages = [...request.messages];
    let index = 0;
    while (index < messages.length && messages[index].role === 'system') index++;
    messages.splice(index, 0, { role: 'system', content: block, timestamp: now() } as Message);
    return { messages };
  };

  const afterRun = async (_run: unknown, api: { conversationId: ConversationId }) => {
    const conversationId = Number(api.conversationId);
    if (!(await load(conversationId))) return undefined;
    await afterTurn(conversationId).catch(() => undefined);
    return undefined;
  };

  const beforeCompact = async (
    _compaction: unknown,
    api: { conversationId: ConversationId },
    context: Context,
  ) => {
    const state = await load(Number(api.conversationId), context);
    if (state?.snapshot?.compaction.strategy !== 'sliding') return undefined;
    // sliding = drop old history without a summary (same meaning as the portable runtime).
    return { kind: 'summary' as const, summary: tr(SLIDING_MARKER, state.snapshot.metadata.locale) };
  };

  const extension = defineExtension({
    name: 'weltsicht-worldview-sessions-inner',
    hooks: [hook(GenerationTask, { beforeRequest, afterRun }), hook(CompactionTask, { beforeCompact })],
  });

  return {
    extension,
    beforeRequest,
    afterRun,
    beforeCompact,
    endSession,
    runDue,
    load,
    tickSchedules,
    /** Test hook: shifts the phase clock forward. */
    advanceClock: (ms: number) => {
      clockOffset += ms;
    },
  };
}

export type WorldviewSessionRuntime = ReturnType<typeof createWorldviewSessionRuntime>;

/** Installed before the harness opens; delegates to the runtime created afterwards. */
export function createWorldviewSessionExtension(ref: { current?: WorldviewSessionRuntime }) {
  return defineExtension({
    name: 'weltsicht-worldview-sessions',
    hooks: [
      hook(GenerationTask, {
        beforeRequest: (request, api, context) => ref.current?.beforeRequest(request, api, context),
        afterRun: (run, api) => ref.current?.afterRun(run, api),
      }),
      hook(CompactionTask, {
        beforeCompact: (compaction, api, context) => ref.current?.beforeCompact(compaction, api, context),
      }),
    ],
  });
}
