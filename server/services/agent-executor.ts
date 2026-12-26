import type { Message } from '@earendil-works/pi-ai';
import {
  AssistantEntry,
  configure,
  LiveDoc,
  ToolResultEntry,
  UsageDoc,
  type ConversationId,
  type LiveState,
  type Tx,
  type UsageState,
} from '@earendil-works/pi-durable';
import type { CodemodeToolDetails } from '@earendil-works/pi-durable/codemode';
import {
  evaluateCondition,
  interpolate,
  validateJsonOutput,
  type SessionMode,
  type StepUsage,
  type ToolCallTrace,
} from '../../shared/workflow.js';
import { STEP_TEXT_CHARS } from '../../shared/limits.js';
import { RunDoc } from '../docs.js';
import { currentLocale, runWithLocale, tr } from '../locale.js';
import { MemoryBindingsDoc, withMemoryRun, type MemoryBinding } from '../memory-engine.js';
import {
  AgentCompactionDoc,
  GenerationGuardDoc,
  resolveConversationTooling,
  SessionCtxDoc,
  SubworkflowCtxDoc,
} from '../sessions.js';
import { completeNode, failNode, type Handler, type MemoryRuntimeRef } from './node-state.js';
function sumUsageDoc(usageDoc: Readonly<UsageState> | undefined): StepUsage {
  const empty: StepUsage = { input: 0, output: 0, reasoning: 0, totalTokens: 0, costTotal: 0 };
  if (!usageDoc) return empty;
  return Object.values(usageDoc.models ?? {}).reduce<StepUsage>(
    (acc, item) => ({
      input: acc.input + (item.input ?? 0),
      output: acc.output + (item.output ?? 0),
      reasoning: acc.reasoning + (item.reasoning ?? 0),
      totalTokens: acc.totalTokens + (item.totalTokens ?? 0),
      costTotal: Number((acc.costTotal + (item.cost?.total ?? 0)).toFixed(6)),
    }),
    empty,
  );
}

function diffUsage(after: StepUsage, before?: StepUsage): StepUsage {
  if (!before) return after;
  return {
    input: Math.max(0, after.input - before.input),
    output: Math.max(0, after.output - before.output),
    reasoning: Math.max(0, after.reasoning - before.reasoning),
    totalTokens: Math.max(0, after.totalTokens - before.totalTokens),
    costTotal: Number(Math.max(0, after.costTotal - before.costTotal).toFixed(6)),
  };
}

export function startAgent(memoryRef?: MemoryRuntimeRef): Handler<'execute'> {
  return async (task, runtime, ctx) => {
    const { node, values } = task.input;
    const mode: SessionMode = task.input.sessionConversationId
      ? (node.config.sessionMode ?? 'isolated')
      : 'isolated';
    const memoryBindings = task.input.memoryBindings ?? [];
    const memoryEngine = memoryRef?.current;
    let sessionCwd: string | undefined;
    if (task.input.sessionConversationId && (mode === 'shared' || mode === 'forked')) {
      const sCtx = await runtime.snapshot(SessionCtxDoc, task.input.sessionConversationId, ctx);
      if (sCtx?.cwd) sessionCwd = sCtx.cwd;
    }
    const scopeFallback = task.input.workflowId || `node-${node.id}`;
    const bootHeader = memoryEngine
      ? await withMemoryRun(task.input.runId, () =>
          memoryEngine.buildBootHeader(memoryBindings, sessionCwd),
        ).catch(() => '')
      : '';
    const pushContext = memoryEngine
      ? await memoryEngine
          .buildBeforeStepPush(
            memoryBindings,
            scopeFallback,
            interpolate(node.config.prompt, values),
            ctx,
            task.input.runId,
          )
          .catch(() => '')
      : '';
    const memoryStepTools = memoryEngine ? memoryEngine.selectStepTools(memoryBindings) : [];
    await runtime.commit(async (tx) => {
      const tooling = resolveConversationTooling(
        runtime.registry,
        node.config.tools ?? [],
        node.config.toolExecutionMode ?? 'direct',
        runtime.registry.extension('codemode'),
        runtime.registry.extension('tool-search'),
        memoryStepTools,
      );
      const schemaText = node.config.outputSchema?.trim() ?? '';
      const wantsJson = node.config.responseFormat === 'json' || Boolean(schemaText);
      const memoryBlock = [bootHeader, pushContext].filter(Boolean).join('\n\n');
      const nodeLocale = task.input.locale ?? currentLocale();
      const instructions =
        (memoryBlock ? `${memoryBlock}\n\n` : '') +
        node.config.instructions +
        (values.context ? `\n\n${tr('Контекст задачи', nodeLocale)}:\n${values.context}` : '') +
        (wantsJson
          ? `\n\n${tr('ВАЖНО: Верни итоговый ответ СТРОГО в формате валидного JSON без пояснений вне JSON.', nodeLocale)}` +
            (schemaText ? `\n${tr('Схема ответа (JSON Schema)', nodeLocale)}:\n${schemaText}` : '')
          : '');
      let targetId: ConversationId;
      let extraConfig: { cwd?: string } = {};
      let lastEntryIdBefore = 0;

      if (mode === 'shared') {
        targetId = task.input.sessionConversationId!;
        const latestBefore = (await tx.scanEntries({ conversationId: targetId, order: 'descending' }, 1))
          .items[0];
        lastEntryIdBefore = latestBefore ? Number(latestBefore.id) : 0;
      } else if (mode === 'forked') {
        const sourceId = task.input.sessionConversationId!;
        const latest = (await tx.scanEntries({ conversationId: sourceId, order: 'descending' }, 1)).items[0];
        lastEntryIdBefore = latest ? Number(latest.id) : 0;
        if (latest) {
          const forked = await tx.forkConversation(sourceId, latest.id, {
            ownership: { kind: 'task', taskId: task.id },
          });
          targetId = forked.id;
        } else {
          const created = await tx.createConversation({
            ownership: { kind: 'task', taskId: task.id },
          });
          targetId = created.id;
          const srcCtx = await tx.doc(SessionCtxDoc, sourceId);
          const dstCtx = await tx.doc(SessionCtxDoc, targetId);
          dstCtx.sessionId = '';
          dstCtx.cwd = srcCtx.cwd;
          dstCtx.toolPolicy = srcCtx.toolPolicy;
          dstCtx.compactionStrategy = srcCtx.compactionStrategy;
          if (srcCtx.cwd) extraConfig = { cwd: srcCtx.cwd };
        }
      } else {
        const child = await tx.createConversation({ ownership: { kind: 'task', taskId: task.id } });
        targetId = child.id;
      }

      await tx.doc(LiveDoc, targetId);
      const baselineUsage = sumUsageDoc(await tx.doc(UsageDoc, targetId));
      const yieldVal = node.config.yieldCheckValue?.trim() ?? '';
      const guard = await tx.doc(GenerationGuardDoc, targetId);
      Object.assign(guard, {
        active: wantsJson || Boolean(yieldVal),
        responseFormat: node.config.responseFormat ?? 'text',
        outputSchema: schemaText,
        yieldCheckOperator: node.config.yieldCheckOperator ?? 'contains',
        yieldCheckValue: yieldVal,
        maxRepairs: 1,
        ...(nodeLocale ? { locale: nodeLocale } : {}),
      });
      if (mode === 'isolated' || mode === 'forked') {
        const dstSessionCtx = await tx.doc(SessionCtxDoc, targetId);
        dstSessionCtx.locale = nodeLocale;
      }
      const subCtx = await tx.doc(SubworkflowCtxDoc, targetId);
      subCtx.ancestors = [...(task.input.subworkflowContext?.ancestors ?? [])];
      subCtx.depth = task.input.subworkflowContext?.depth ?? 0;
      const memBindingsDoc = await tx.doc(MemoryBindingsDoc, targetId);
      memBindingsDoc.bindings = JSON.parse(JSON.stringify(memoryBindings)) as MemoryBinding[];
      memBindingsDoc.scopeFallback = scopeFallback;
      if (task.input.runId) memBindingsDoc.runId = task.input.runId;
      const compNode = task.input.compactionNode;
      const agentComp = await tx.doc(AgentCompactionDoc, targetId);
      Object.assign(
        agentComp,
        compNode
          ? {
              active: true,
              strategy: compNode.config.compactionStrategy ?? 'default',
              compactionWorkflowId: compNode.config.compactionWorkflowId ?? '',
              promptText: compNode.config.text ?? '',
              flushToMemory: compNode.config.compactionFlushToMemory ?? 'on',
              provider: node.config.provider,
              modelId: node.config.model,
              ...(nodeLocale ? { locale: nodeLocale } : {}),
            }
          : {
              active: false,
              strategy: 'default',
              compactionWorkflowId: '',
              promptText: '',
              flushToMemory: 'off',
              provider: '',
              modelId: '',
              ...(nodeLocale ? { locale: nodeLocale } : {}),
            },
      );

      const maxTurns = (node.config.maxTurns ?? 0) > 0 ? node.config.maxTurns : null;
      await configure(tx, targetId, {
        model: { provider: node.config.provider, modelId: node.config.model },
        thinkingLevel: node.config.thinkingLevel,
        instructions,
        tools: tooling.tools,
        modelTools: tooling.modelTools,
        extensions: tooling.extensions,
        maxTurns,
        ...(compNode
          ? {
              compaction: {
                enabled: true,
                reserveTokens: compNode.config.compactionReserveTokens,
                keepRecentTokens: compNode.config.compactionKeepRecentTokens,
                backgroundTokens: compNode.config.compactionBackgroundTokens,
              },
            }
          : {}),
        ...extraConfig,
      });
      return {
        status: 'running',
        checkpoint: {
          phase: 'agent',
          conversationId: targetId,
          sessionMode: mode,
          baselineUsage,
          lastEntryIdBefore,
        },
      };
    }, ctx);
  };
}
const extractText = (live: Readonly<LiveState> | null | undefined) => {
  const content = live?.generation?.message?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(
      (part): part is { type: 'text'; text: string } =>
        typeof part === 'object' &&
        part !== null &&
        part['type'] === 'text' &&
        typeof part['text'] === 'string',
    )
    .map((part) => part.text)
    .join('\n')
    .slice(0, STEP_TEXT_CHARS);
};
const extractTools = (live: Readonly<LiveState> | null | undefined): ToolCallTrace[] => {
  const traces: ToolCallTrace[] = [];
  if (Array.isArray(live?.tools)) {
    for (const slot of live.tools) {
      traces.push({
        id: slot.callId,
        name: slot.name,
        args: '',
        status: slot.status,
        output: typeof slot.output === 'string' ? slot.output.slice(0, 8000) : '',
        ...(slot.diagnostics?.some((item) => item.severity === 'error') ? { isError: true } : {}),
      });
    }
  }
  if (Array.isArray(live?.nestedTools)) {
    for (const slot of live.nestedTools) {
      traces.push({
        id: slot.callId,
        name: `codemode → ${slot.name}`,
        args: JSON.stringify(slot.arguments ?? {}).slice(0, 2000),
        status: slot.status,
        output: typeof slot.output === 'string' ? slot.output.slice(0, 4000) : (slot.summary?.error ?? ''),
        ...(slot.summary?.isError || slot.diagnostics?.some((item) => item.severity === 'error')
          ? { isError: true }
          : {}),
        ...(slot.summary?.durationMs !== undefined ? { durationMs: slot.summary.durationMs } : {}),
      });
    }
  }
  return traces;
};

async function collectTools(tx: Tx, childId: ConversationId, baselineEntryId: number) {
  const recent = await tx.scanEntries({ conversationId: childId, order: 'descending' }, 200);
  const stepEntries = recent.items.filter((item) => Number(item.id) > baselineEntryId).reverse();
  const toolCalls: ToolCallTrace[] = [];
  const callIndex = new Map<string, ToolCallTrace>();
  for (const item of stepEntries) {
    if (AssistantEntry.is(item)) {
      const assistantMsg = item.model?.[0];
      if (assistantMsg?.role === 'assistant') {
        for (const part of assistantMsg.content) {
          if (part.type === 'toolCall') {
            const trace: ToolCallTrace = {
              id: part.id,
              name: part.name,
              args: JSON.stringify(part.arguments ?? {}).slice(0, 4000),
              status: 'done',
              output: '',
            };
            toolCalls.push(trace);
            callIndex.set(part.id, trace);
          }
        }
      }
    } else if (ToolResultEntry.is(item)) {
      const resultMsg = item.model?.[0];
      if (resultMsg?.role === 'toolResult') {
        const text = resultMsg.content
          .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
          .map((part) => part.text)
          .join('\n')
          .slice(0, 8000);
        const target = callIndex.get(resultMsg.toolCallId);
        if (target) {
          target.output = text;
          target.isError = resultMsg.isError;
          if (resultMsg.durationMs !== undefined) target.durationMs = resultMsg.durationMs;
        } else {
          toolCalls.push({
            id: resultMsg.toolCallId,
            name: resultMsg.toolName,
            args: '',
            status: 'done',
            output: text,
            isError: resultMsg.isError,
            ...(resultMsg.durationMs !== undefined ? { durationMs: resultMsg.durationMs } : {}),
          });
        }
        if (resultMsg.toolName === 'codemode') {
          const details = (resultMsg as { details?: unknown }).details as
            | Partial<CodemodeToolDetails>
            | undefined;
          if (Array.isArray(details?.calls)) {
            for (const nested of details.calls) {
              toolCalls.push({
                id: `${resultMsg.toolCallId}/c${nested.id}`,
                name: `codemode → ${nested.name}`,
                args: nested.args,
                status: 'done',
                output: nested.error ?? '',
                isError: nested.status === 'error',
                ...(nested.durationMs !== undefined ? { durationMs: nested.durationMs } : {}),
              });
            }
          }
        }
      }
    }
  }
  return toolCalls;
}
export function finishAgent(memoryRef?: MemoryRuntimeRef): Handler<'agent'> {
  return async (task, runtime, ctx) =>
    runWithLocale(task.input.locale, async () => {
      const childId = task.state.checkpoint.conversationId;
      const child = await runtime.conversation(childId, ctx);
      if (!child) throw new Error(tr('Не найдена сохранённая сессия AI-узла.'));
      const liveWatch = await runtime.watchDoc(LiveDoc, childId, ctx);
      let stopped = false;
      let lastSignature = '';
      let pendingCommit: Promise<void> = Promise.resolve();
      const pushLive = (partial: string, tools: ToolCallTrace[]) => {
        const signature = `${partial}\0${JSON.stringify(tools)}`;
        if ((!partial && !tools.length) || signature === lastSignature || stopped || runtime.signal.aborted)
          return;
        lastSignature = signature;
        pendingCommit = pendingCommit
          .then(async () => {
            if (stopped || runtime.signal.aborted) return;
            await runtime.commit(async (tx) => {
              const run = await tx.doc(RunDoc, runtime.conversationId);
              const step = run.steps.find((s) => s.id === String(task.id));
              if (step && step.status === 'running') {
                if (partial) step.output = partial;
                if (tools.length) step.toolCalls = tools;
              }
              return undefined;
            }, ctx);
          })
          .catch(() => undefined);
      };
      liveWatch?.start(async (call) => {
        if (call.kind === 'value' && !call.retired) {
          pushLive(extractText(call.value), extractTools(call.value));
        }
      });
      const currentSettled = await (async () => {
        try {
          const submission = await child.submit(
            {
              type: 'input',
              content: interpolate(task.input.node.config.prompt, task.input.values),
              requestId: `node-${task.id}`,
            },
            ctx,
          );
          return await submission.wait(ctx);
        } finally {
          stopped = true;
          await liveWatch?.stop();
          await pendingCommit;
        }
      })();
      const schemaText = task.input.node.config.outputSchema?.trim() ?? '';
      const wantsJson = task.input.node.config.responseFormat === 'json' || Boolean(schemaText);
      const yieldVal = task.input.node.config.yieldCheckValue?.trim() ?? '';
      const yieldOp = task.input.node.config.yieldCheckOperator ?? 'contains';
      const extractAssistantEntryText = (
        entry: { readonly model?: readonly Message[] } | undefined,
      ): string => {
        const message = entry?.model?.[0];
        return message?.role === 'assistant'
          ? message.content
              .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
              .map((part) => part.text)
              .join('\n')
          : '';
      };
      let completedAgentOutput = '';
      await runtime.commit(async (tx) => {
        if (task.state.checkpoint.sessionMode === 'shared') {
          const guard = await tx.doc(GenerationGuardDoc, childId);
          guard.active = false;
          const subCtx = await tx.doc(SubworkflowCtxDoc, childId);
          subCtx.ancestors = [];
          subCtx.depth = 0;
        }
        if (
          currentSettled.status !== 'done' ||
          currentSettled.type !== 'input' ||
          currentSettled.answer === undefined
        ) {
          if (currentSettled.status === 'unanswered' && currentSettled.reason === 'turn_limit') {
            const limitLabel = currentSettled.detail || `${task.input.node.config.maxTurns} turns`;
            return failNode(
              tx,
              runtime.conversationId,
              task.id,
              tr(`Превышен лимит раундов инструментов AI-узла (maxTurns: ${limitLabel}).`),
            );
          }
          const reason =
            currentSettled.status === 'unanswered'
              ? currentSettled.detail || currentSettled.reason
              : tr('Нет ответа модели');
          return failNode(tx, runtime.conversationId, task.id, String(reason));
        }
        const finalAnswerId = currentSettled.answer;
        let output = extractAssistantEntryText(await tx.entry(AssistantEntry, finalAnswerId));
        if (!output)
          return failNode(
            tx,
            runtime.conversationId,
            task.id,
            tr('Модель завершила шаг без текстового ответа.'),
          );
        if (wantsJson) {
          const checked = validateJsonOutput(output, schemaText);
          if (!checked.ok) {
            return failNode(
              tx,
              runtime.conversationId,
              task.id,
              tr(`Ответ AI-узла нарушает JSON-контракт: ${checked.error}`),
            );
          }
          output = checked.normalized;
        }
        if (yieldVal && !evaluateCondition(yieldOp, output, yieldVal)) {
          return failNode(
            tx,
            runtime.conversationId,
            task.id,
            tr(`Ответ AI-узла не прошёл проверку onYield (${yieldOp}: ${yieldVal}).`),
          );
        }
        const usage = diffUsage(
          sumUsageDoc(await tx.doc(UsageDoc, childId)),
          task.state.checkpoint.baselineUsage,
        );
        const toolCalls = await collectTools(tx, childId, task.state.checkpoint.lastEntryIdBefore ?? 0);
        completedAgentOutput = output;
        return completeNode(tx, runtime.conversationId, task.id, {
          output,
          context: task.input.values.context,
          branch: 'default',
          entryId: Number(finalAnswerId),
          ...(usage.totalTokens > 0 || usage.costTotal > 0 ? { usage } : {}),
          ...(toolCalls.length ? { toolCalls } : {}),
        });
      }, ctx);
      if (completedAgentOutput && task.input.memoryBindings?.length && memoryRef?.current) {
        await memoryRef.current
          .runAfterStep(
            task.input.memoryBindings,
            {
              at: Date.now(),
              workflowId: task.input.workflowId ?? '',
              runId: String(task.id),
              nodeId: task.input.node.id,
              nodeLabel: task.input.node.label,
              summary: completedAgentOutput,
            },
            ctx,
            task.input.runId,
          )
          .catch(() => undefined);
      }
    });
}
