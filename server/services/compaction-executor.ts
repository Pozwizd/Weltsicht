import {
  CompactionEntry,
  CompactionTask,
  type CompactionInput,
  type EntryId,
} from '@earendil-works/pi-durable';
import { interpolate, parseDiagram, validateWorkflow, type Diagram } from '../../shared/workflow.js';
import { RunDoc, WorkflowDoc, WorkspaceDoc, type RunRef } from '../docs.js';
import { runWithLocale, tr } from '../locale.js';
import { buildCompactionSummary, formatCompressorInput, SessionCtxDoc, SessionDoc } from '../sessions.js';
import { completeNode, failNode, type GraphEngineTask, type Handler } from './node-state.js';
export const startCompaction: Handler<'execute'> = async (task, runtime, ctx) => {
  const { node, values } = task.input;
  const sessionConvId = task.input.sessionConversationId;
  if (!sessionConvId) {
    await runtime.commit(
      (tx) =>
        completeNode(tx, runtime.conversationId, task.id, {
          output: values.previous,
          context: values.context,
          branch: 'default',
        }),
      ctx,
    );
    return;
  }
  const strategy = node.config.compactionStrategy ?? 'default';
  const configuredWorkflowId = node.config.compactionWorkflowId?.trim() ?? '';
  const instructions = interpolate(node.config.text, values).trim();
  await runtime.commit(async (tx) => {
    const ctxDoc = await tx.doc(SessionCtxDoc, sessionConvId);
    const sessionDoc = task.input.sessionId
      ? await tx.doc(SessionDoc, task.input.sessionId, task.input.sessionId)
      : undefined;
    const activeSession = sessionDoc?.conversationId ? sessionDoc : undefined;
    const compactionWorkflowId =
      strategy === 'workflow'
        ? configuredWorkflowId || activeSession?.compactionWorkflowId || ctxDoc.compactionWorkflowId || ''
        : (ctxDoc.compactionWorkflowId ?? '');
    if (strategy === 'workflow' && !compactionWorkflowId) {
      return failNode(
        tx,
        runtime.conversationId,
        task.id,
        tr('Для стратегии «Граф-компрессор» укажите ID сохранённого графа.'),
      );
    }
    ctxDoc.compactionStrategy = strategy;
    ctxDoc.compactionWorkflowId = compactionWorkflowId;
    if (activeSession) {
      activeSession.compactionStrategy = strategy;
      if (strategy === 'workflow') activeSession.compactionWorkflowId = compactionWorkflowId;
    }
    const compactionInput: CompactionInput = {
      reason: 'manual',
      ...(instructions ? { instructions } : {}),
    };
    const childTaskId = await tx.createTask(CompactionTask, compactionInput, {
      ownership: { kind: 'conversation' },
      conversationId: sessionConvId,
    });
    return {
      status: 'waiting',
      on: [childTaskId],
      policy: 'allSettled',
      checkpoint: {
        phase: 'compact',
        childTaskId,
        sessionConversationId: sessionConvId,
        strategy,
        compactionWorkflowId,
        instructions,
      },
    };
  }, ctx);
};
export function finishCompaction(getGraphTask: () => GraphEngineTask): Handler<'compact'> {
  return async (task, runtime, ctx) =>
    runWithLocale(task.input.locale, async () => {
      const { childTaskId, sessionConversationId, strategy, compactionWorkflowId, instructions } =
        task.state.checkpoint;
      const [outcome] = await runtime.outcomes([childTaskId], ctx);
      if (outcome.status !== 'completed') {
        const message =
          outcome.status === 'aborted'
            ? tr('Сжатие остановлено.')
            : 'error' in outcome
              ? tr(outcome.error?.message ?? 'Ошибка сжатия контекста.')
              : tr('Сжатие остановлено.');
        await runtime.commit(async (tx) => {
          if (outcome.status === 'aborted') {
            const run = await tx.doc(RunDoc, runtime.conversationId);
            const step = run.steps.find((s) => s.id === String(task.id));
            if (step && step.status !== 'completed') {
              step.status = 'aborted';
              step.error = '';
              step.finishedAt = Date.now();
            }
            return { status: 'terminal', outcome: { status: 'aborted' } };
          }
          return failNode(tx, runtime.conversationId, task.id, message);
        }, ctx);
        return;
      }

      const result = outcome.result;
      if (result.submissionId) {
        const convHandle = await runtime.conversation(sessionConversationId, ctx);
        await convHandle?.waitForIdle(ctx);
      }

      const active =
        !result.entryId && !result.submissionId
          ? await runtime.context(sessionConversationId, ctx)
          : undefined;

      if (
        !result.entryId &&
        !result.submissionId &&
        active &&
        active.entries.length >= 2 &&
        strategy === 'workflow'
      ) {
        const saved = await runtime.snapshot(WorkflowDoc, compactionWorkflowId, ctx);
        if (!saved?.revision) {
          await runtime.commit(
            (tx) =>
              failNode(
                tx,
                runtime.conversationId,
                task.id,
                tr('Граф-компрессор не найден. Сохраните его в библиотеке.'),
              ),
            ctx,
          );
          return;
        }
        let graph: Diagram;
        try {
          graph = parseDiagram(saved.workflow);
        } catch (error) {
          await runtime.commit(
            (tx) =>
              failNode(
                tx,
                runtime.conversationId,
                task.id,
                tr(error instanceof Error ? error.message : 'Некорректный граф-компрессор.'),
              ),
            ctx,
          );
          return;
        }
        const issues = validateWorkflow(graph);
        if (issues.length) {
          await runtime.commit(
            (tx) => failNode(tx, runtime.conversationId, task.id, issues.map((i) => i.message).join('\n')),
            ctx,
          );
          return;
        }
        if (graph.nodes.some((n) => n.type === 'approval')) {
          await runtime.commit(
            (tx) =>
              failNode(
                tx,
                runtime.conversationId,
                task.id,
                tr('Граф-компрессор не может содержать узлы подтверждения человеком.'),
              ),
            ctx,
          );
          return;
        }
        const compressorInput = formatCompressorInput(active.messages, instructions);
        await runtime.commit(async (tx) => {
          const state = await tx.doc(WorkspaceDoc);
          state.workflowIndex ??= [];
          if (!state.workflowIndex.some((w) => w.id === compactionWorkflowId)) {
            return failNode(
              tx,
              runtime.conversationId,
              task.id,
              tr('Граф-компрессор не найден. Сохраните его в библиотеке.'),
            );
          }
          const conv = await tx.createConversation({ ownership: { kind: 'ownerless' } });
          const graphTaskId = await tx.createTask(
            getGraphTask(),
            { graph, input: compressorInput, reused: [], locale: task.input.locale },
            { ownership: { kind: 'conversation' }, conversationId: conv.id },
          );
          const runId = crypto.randomUUID();
          const ref: RunRef = {
            id: runId,
            workflowId: compactionWorkflowId,
            conversationId: conv.id,
            taskId: graphTaskId,
            requestId: `compact-node-${task.id}`,
            revision: saved.revision,
            input: compressorInput,
          };
          const run = await tx.doc(RunDoc, conv.id);
          Object.assign(run, {
            id: ref.id,
            workflowId: compactionWorkflowId,
            title: saved.workflow.title,
            revision: saved.revision,
            input: compressorInput,
            startedAt: Date.now(),
            taskId: String(graphTaskId),
            graph,
            steps: [],
            decisions: [],
            pending: null,
          });
          state.runs.push(ref);
          return {
            status: 'waiting',
            on: [graphTaskId],
            policy: 'allSettled',
            checkpoint: {
              phase: 'compactWorkflow',
              graphTaskId,
              graphConversationId: conv.id,
              sessionConversationId,
              strategy,
              compactionWorkflowId,
            },
          };
        }, ctx);
        return;
      }

      await runtime.commit(async (tx) => {
        let entryId = result.entryId ? Number(result.entryId) : undefined;
        if (!entryId && result.submissionId) {
          const latestCompaction = (
            await tx.scanEntries({ conversationId: sessionConversationId, order: 'descending' }, 10)
          ).items.find((entry) => CompactionEntry.is(entry));
          if (latestCompaction) entryId = Number(latestCompaction.id);
        }
        if (!entryId && active && active.entries.length >= 2) {
          const summary = buildCompactionSummary(strategy, active.messages, instructions);
          const lastKept = [...active.entries]
            .reverse()
            .find((entry) => entry.model?.[0]?.role === 'user' || entry.model?.[0]?.role === 'assistant');
          const head: EntryId | 'self' =
            lastKept && lastKept.id !== active.entries[0].id ? lastKept.id : 'self';
          const appended = await tx.appendEntry(sessionConversationId, {
            kind: 'weltsicht.compaction',
            head,
            model: [{ role: 'user', content: [{ type: 'text', text: summary }], timestamp: Date.now() }],
            data: { reason: 'manual', strategy },
          });
          entryId = Number(appended.id);
        }
        return completeNode(tx, runtime.conversationId, task.id, {
          output: task.input.values.previous,
          context: task.input.values.context,
          branch: 'default',
          ...(entryId ? { entryId } : {}),
        });
      }, ctx);
    });
}
export const finishWorkflow: Handler<'compactWorkflow'> = async (task, runtime, ctx) =>
  runWithLocale(task.input.locale, async () => {
    const { graphTaskId, graphConversationId, sessionConversationId, strategy, compactionWorkflowId } =
      task.state.checkpoint;
    const [outcome] = await runtime.outcomes([graphTaskId], ctx);
    const finalRun = await runtime.snapshot(RunDoc, graphConversationId, ctx);
    if (outcome.status !== 'completed' || finalRun?.status !== 'completed' || !finalRun.output.trim()) {
      const message =
        outcome.status === 'aborted'
          ? tr('Граф-компрессор остановлен.')
          : tr(finalRun?.error || 'Граф-компрессор завершился без текстового резюме.');
      await runtime.commit((tx) => failNode(tx, runtime.conversationId, task.id, message), ctx);
      return;
    }
    const summary = finalRun.output.trim();
    const active = await runtime.context(sessionConversationId, ctx);
    await runtime.commit(async (tx) => {
      const lastKept = [...active.entries]
        .reverse()
        .find((entry) => entry.model?.[0]?.role === 'user' || entry.model?.[0]?.role === 'assistant');
      const head: EntryId | 'self' =
        active.entries.length && lastKept && lastKept.id !== active.entries[0].id ? lastKept.id : 'self';
      const appended = await tx.appendEntry(sessionConversationId, {
        kind: 'weltsicht.compaction',
        head,
        model: [{ role: 'user', content: [{ type: 'text', text: summary }], timestamp: Date.now() }],
        data: { reason: 'manual', strategy, workflowId: compactionWorkflowId },
      });
      return completeNode(tx, runtime.conversationId, task.id, {
        output: task.input.values.previous,
        context: task.input.values.context,
        branch: 'default',
        entryId: Number(appended.id),
      });
    }, ctx);
  });
