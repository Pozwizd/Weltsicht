import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { Context } from '@earendil-works/chord/context';
import type { Message, TextContent } from '@earendil-works/pi-ai';
import type { Models } from '@earendil-works/pi-ai/models';
import {
  AssistantEntry,
  CompactionEntry,
  CompactionTask,
  configure,
  ConversationBusy,
  DEFAULT_COMPACTION_POLICY,
  defineDoc,
  defineDocFamily,
  defineExtension,
  defineSignal,
  GenerationTask,
  hook,
  LiveDoc,
  ResetEntry,
  SystemEntry,
  ToolResultEntry,
  ToolTask,
  UsageDoc,
  UserEntry,
} from '@earendil-works/pi-durable';
import { map, obj, oneOf, opt, str, unknown } from '@earendil-works/pi-schema';
import type {
  CompactionPolicy,
  CompactionSettings,
  ContextEdit,
  Conversation,
  ConversationId,
  ConversationView,
  EntryDraft,
  EntryId,
  EntryRecord,
  Extension,
  Harness,
  JsonObject,
  LiveState,
  Registry,
  RegistrySnapshot,
  SessionDocToken,
  TaskId,
  ToolRegistration,
  UsageState,
  WatchEnd,
} from '@earendil-works/pi-durable';
import { createCodingTools, createPowerShellTool } from '@earendil-works/pi-durable/tools';
import type {
  CompactionStrategy,
  PendingToolApproval,
  SessionActiveTool,
  SessionBranchComparison,
  SessionBranchMetrics,
  SessionContextView,
  SessionEntryView,
  SessionEventSnapshot,
  SessionJson,
  SessionState,
  ToolApprovalPreview,
  ToolPolicy,
  ToolPolicyRule,
  ToolRuleEffect,
} from '../shared/session.js';
import { evaluateToolPolicy } from '../shared/tool-policy.js';
import {
  evaluateCondition,
  isValidProviderId,
  TOOL_EXECUTION_MODES,
  validateJsonOutput,
} from '../shared/workflow.js';
import type {
  ConditionOperator,
  Locale,
  NodeConfig,
  StepUsage,
  ToolExecutionModeChoice,
} from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { currentLocale, runWithLocale, tr } from './locale.js';
import { getDefaultModel } from '../shared/defaults.js';
import { type MemoryBinding, MemoryBindingsDoc } from './memory-engine.js';
import { INSTRUCTIONS_CHARS, MODEL_ID_CHARS, TITLE_CHARS } from '../shared/limits.js';
import { SessionWorldviewDoc, SLIDING_MARKER, worldviewSessionSettings } from './session-worldview.js';
import { worldviewMemoryBindings } from '../shared/worldview-bindings.js';
import type { Worldview, WorldviewMode } from '../shared/worldview.js';

const CODING_TOOLS = new Set(['read', 'write', 'edit', 'bash', 'powershell']);
const MUTATING_TOOLS = new Set(['write', 'edit', 'bash', 'powershell']);
const PATH_TOOLS = new Set(['read', 'write', 'edit']);

export type SessionCtxState = {
  sessionId: string;
  cwd: string;
  toolPolicy: ToolPolicy;
  toolRules: ToolPolicyRule[];
  compactionStrategy: CompactionStrategy;
  compactionWorkflowId: string;
  locale?: Locale;
};

export type GenerationGuardState = {
  active: boolean;
  responseFormat: 'text' | 'json';
  outputSchema: string;
  yieldCheckOperator: ConditionOperator;
  yieldCheckValue: string;
  maxRepairs: number;
  locale?: Locale;
};

export type AgentCompactionDocState = {
  active: boolean;
  strategy: CompactionStrategy;
  compactionWorkflowId: string;
  promptText: string;
  flushToMemory: 'on' | 'off';
  provider: string;
  modelId: string;
  locale?: Locale;
};

export const AgentCompactionDoc = defineDoc<AgentCompactionDocState>({
  kind: 'weltsicht.agent-compaction',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({
    active: false,
    strategy: 'default',
    compactionWorkflowId: '',
    promptText: '',
    flushToMemory: 'off',
    provider: '',
    modelId: '',
  }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});

export const MAX_SUBWORKFLOW_DEPTH = 3;

export type SubworkflowContextState = {
  ancestors: string[];
  depth: number;
};

export const SubworkflowCtxDoc = defineDoc<SubworkflowContextState>({
  kind: 'weltsicht.subworkflow-ctx',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'current',
  initial: () => ({ ancestors: [], depth: 0 }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});

export const YIELD_REPAIR_PREFIX = '[Проверка ответа Weltsicht]';
export const YIELD_REPAIR_PREFIX_EN = '[Weltsicht Output Check]';

export const GenerationGuardDoc = defineDoc<GenerationGuardState>({
  kind: 'weltsicht.generation-guard',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'current',
  initial: () => ({
    active: false,
    responseFormat: 'text',
    outputSchema: '',
    yieldCheckOperator: 'contains',
    yieldCheckValue: '',
    maxRepairs: 1,
  }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});

export function evaluateGenerationGuard(
  text: string,
  guard: GenerationGuardState,
  locale: Locale = guard.locale ?? currentLocale(),
): string | null {
  if (!text.trim()) {
    return tr('Модель завершила шаг без текстового ответа.', locale);
  }
  const schemaText = guard.outputSchema?.trim() ?? '';
  if (guard.responseFormat === 'json' || Boolean(schemaText)) {
    const check = validateJsonOutput(text, schemaText, locale);
    if (!check.ok) {
      return tr(
        `Ответ нарушает требуемый JSON-формат (${check.error}). Верни ТОЛЬКО исправленный валидный JSON без комментариев.`,
        locale,
      );
    }
  }
  const yieldValue = guard.yieldCheckValue?.trim() ?? '';
  if (yieldValue) {
    const ok = evaluateCondition(guard.yieldCheckOperator ?? 'contains', text, yieldValue);
    if (!ok) {
      return tr(
        `Ответ не прошёл проверку условия (${guard.yieldCheckOperator}: ${yieldValue}). Исправь ответ с учётом этого требования.`,
        locale,
      );
    }
  }
  return null;
}

export const SessionDoc = defineDocFamily<SessionState, string>({
  kind: 'weltsicht.session',
  version: 1,
  scope: 'session',
  family: true,
  initial: (id) => ({
    id,
    conversationId: 0,
    title: tr('Новая сессия'),
    workflowId: '',
    cwd: '',
    provider: getDefaultModel().provider,
    model: getDefaultModel().model,
    thinkingLevel: 'off',
    instructions: '',
    tools: [],
    toolExecutionMode: 'direct',
    maxTurns: 0,
    toolPolicy: 'confirm',
    toolRules: [],
    compactionStrategy: 'default',
    compactionWorkflowId: '',
    runIds: [],
    pendingTool: null,
    createdAt: 0,
    updatedAt: 0,
  }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 20,
});

export const SessionCtxDoc = defineDoc<SessionCtxState>({
  kind: 'weltsicht.session-ctx',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'current',
  initial: () => ({
    sessionId: '',
    cwd: '',
    toolPolicy: 'confirm',
    toolRules: [],
    compactionStrategy: 'default',
    compactionWorkflowId: '',
  }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});

export type ToolDecisionPayload = {
  decision: 'allow' | 'allow_session' | 'deny';
  args?: Record<string, SessionJson>;
  reason?: string;
};

export const ToolApprovalSignal = defineSignal({
  name: 'weltsicht.tool-approval',
  version: 1,
  schema: obj({
    decision: oneOf(['allow', 'allow_session', 'deny'] as const),
    args: opt(map(unknown())),
    reason: opt(str()),
  }),
});

function isRelativeEscape(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

export async function assertInsideCwd(cwd: string, rawPath: string): Promise<string | null> {
  if (!cwd.trim() || typeof rawPath !== 'string' || !rawPath.trim()) return null;
  const root = await realpath(resolve(cwd)).catch(() => null);
  if (!root) return null;
  const candidate = resolve(root, rawPath);
  if (isRelativeEscape(root, candidate)) return null;

  let probe = candidate;
  while (true) {
    const resolvedProbe = await realpath(probe).catch(() => null);
    if (resolvedProbe) {
      if (isRelativeEscape(root, resolvedProbe)) return null;
      break;
    }
    const parent = dirname(probe);
    if (parent === probe) return null;
    probe = parent;
  }
  return candidate;
}

function messageText(message: Message): string {
  if (message.role === 'system') {
    if (typeof message.content === 'string') return message.content;
    return message.content.map((part) => part.text).join('\n');
  }
  if (message.role === 'user') {
    if (typeof message.content === 'string') return message.content;
    return message.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('\n');
  }
  if (message.role === 'assistant') {
    const parts: string[] = [];
    for (const part of message.content) {
      if (part.type === 'text' && part.text) parts.push(part.text);
      else if (part.type === 'toolCall') parts.push(`[tool_call: ${part.name}]`);
    }
    return parts.join('\n');
  }
  return message.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

function collectFilesFromMessages(messages: readonly Message[]): { read: string[]; modified: string[] } {
  const read = new Set<string>();
  const modified = new Set<string>();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const part of message.content) {
      if (part.type !== 'toolCall') continue;
      const target = part.arguments['path'];
      if (typeof target !== 'string' || !target.trim()) continue;
      if (part.name === 'read') read.add(target.trim());
      if (part.name === 'write' || part.name === 'edit') modified.add(target.trim());
    }
  }
  return { read: [...read], modified: [...modified] };
}

export function buildCompactionSummary(
  strategy: CompactionStrategy,
  messages: readonly Message[],
  instructions?: string,
  locale: Locale = currentLocale(),
): string {
  const files = collectFilesFromMessages(messages);
  const filesBlock = [
    files.read.length ? `${tr('Прочитаны', locale)}: ${files.read.join(', ')}` : '',
    files.modified.length ? `${tr('Изменены', locale)}: ${files.modified.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  if (strategy === 'prune_tools') {
    const lines: string[] = [tr('[Сжатие: prune_tools]', locale)];
    for (const msg of messages) {
      if (msg.role === 'system') continue;
      const text = messageText(msg).trim();
      if (!text) continue;
      if (msg.role === 'toolResult') {
        lines.push(
          text.length > 200
            ? `toolResult(${msg.toolName}): [tool output pruned: ${text.length} chars]`
            : `toolResult(${msg.toolName}): ${text}`,
        );
      } else {
        lines.push(`${msg.role}: ${text.slice(0, 800)}`);
      }
    }
    if (filesBlock) lines.push(filesBlock);
    if (instructions?.trim()) lines.push(`${tr('Указания', locale)}: ${instructions.trim()}`);
    return lines.join('\n');
  }

  if (strategy === 'structured_memory') {
    const goals: string[] = [];
    const results: string[] = [];
    for (const msg of messages) {
      if (msg.role === 'user') {
        const text = messageText(msg).trim();
        if (text) goals.push(`- ${text.slice(0, 600)}`);
      } else if (msg.role === 'assistant') {
        const text = msg.content
          .filter((part): part is TextContent => part.type === 'text' && Boolean(part.text.trim()))
          .map((part) => part.text.trim())
          .join(' ')
          .trim();
        if (text) results.push(`- ${text.slice(0, 600)}`);
      } else if (msg.role === 'toolResult' && msg.isError) {
        const err = messageText(msg).trim();
        if (err) results.push(`- ${tr('Ошибка', locale)} ${msg.toolName}: ${err.slice(0, 300)}`);
      }
    }
    const sections = [
      tr('## Цели и ограничения', locale),
      goals.slice(-6).join('\n') || tr('- Нет явных пользовательских целей.', locale),
      tr('## Прочитанные и изменённые файлы', locale),
      filesBlock || tr('- Файлы не затрагивались.', locale),
      tr('## Ключевые результаты', locale),
      results.slice(-8).join('\n') || tr('- Промежуточных итогов нет.', locale),
    ];
    if (instructions?.trim()) sections.push(tr('## Дополнительные указания', locale), instructions.trim());
    return sections.join('\n\n');
  }

  const lines: string[] = [tr('[Сводка сессии]', locale)];
  for (const msg of messages) {
    if (msg.role === 'system') continue;
    const text = messageText(msg).trim();
    if (text) lines.push(`${msg.role}: ${text.slice(0, 500)}`);
  }
  if (filesBlock) lines.push(filesBlock);
  if (instructions?.trim()) lines.push(`${tr('Указания', locale)}: ${instructions.trim()}`);
  return lines.join('\n');
}

export type CompactionWorkflowRunner = (
  workflowId: string,
  messages: readonly Message[],
  instructions: string | undefined,
  context: Context,
) => Promise<string>;

export function formatCompressorInput(
  messages: readonly Message[],
  instructions?: string,
  locale: Locale = currentLocale(),
): string {
  const parts: string[] = [];
  if (instructions?.trim()) parts.push(`${tr('[Фокус сжатия]', locale)}: ${instructions.trim()}`);
  for (const msg of messages) {
    if (msg.role === 'system') continue;
    const text = messageText(msg).trim();
    if (!text) continue;
    if (msg.role === 'user') parts.push(`[User]: ${text.slice(0, 2000)}`);
    else if (msg.role === 'assistant') parts.push(`[Assistant]: ${text.slice(0, 2000)}`);
    else if (msg.role === 'toolResult') {
      const clipped = text.length > 2000 ? `${text.slice(0, 2000)}\n[... truncated]` : text;
      parts.push(`[Tool result (${msg.toolName})]: ${clipped}`);
    }
  }
  const combined = parts.join('\n\n') || tr('[Пустой срез истории]', locale);
  return combined.length > 19000 ? combined.slice(0, 19000) : combined;
}

export function createCodingExtension() {
  const coding = createCodingTools();
  const extraTools: ToolRegistration[] =
    process.platform === 'win32' ? [createPowerShellTool() as unknown as ToolRegistration] : [];
  return defineExtension({
    name: 'weltsicht-coding',
    tools: [...(coding.tools ?? []), ...extraTools],
  });
}

const MAX_PREVIEW_CHARS = 8000;

async function buildToolApprovalPreview(
  toolName: string,
  args: Record<string, unknown>,
  cwd: string,
  resolvedPath?: string,
  relPath?: string,
): Promise<ToolApprovalPreview | undefined> {
  if (toolName === 'bash' || toolName === 'powershell') {
    const command = typeof args['command'] === 'string' ? args['command'] : '';
    if (!command) return undefined;
    return {
      kind: 'command',
      shell: toolName,
      command: command.slice(0, MAX_PREVIEW_CHARS),
      cwd,
    };
  }
  if (toolName === 'write' && resolvedPath) {
    let oldText = '';
    let isNewFile = false;
    try {
      const existing = await readFile(resolvedPath, 'utf8');
      oldText = existing.slice(0, MAX_PREVIEW_CHARS);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') isNewFile = true;
    }
    const newText = typeof args['content'] === 'string' ? args['content'].slice(0, MAX_PREVIEW_CHARS) : '';
    return {
      kind: 'diff',
      path: relPath || String(args['path'] ?? ''),
      ...(isNewFile ? { isNewFile: true } : {}),
      hunks: [{ oldText, newText }],
    };
  }
  if (toolName === 'edit') {
    const hunks: { oldText: string; newText: string }[] = [];
    if (Array.isArray(args['edits'])) {
      for (const item of args['edits'].slice(0, 10)) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Record<string, unknown>;
        hunks.push({
          oldText: typeof entry['oldText'] === 'string' ? entry['oldText'].slice(0, MAX_PREVIEW_CHARS) : '',
          newText: typeof entry['newText'] === 'string' ? entry['newText'].slice(0, MAX_PREVIEW_CHARS) : '',
        });
      }
    } else if (typeof args['oldText'] === 'string' || typeof args['newText'] === 'string') {
      hunks.push({
        oldText: typeof args['oldText'] === 'string' ? args['oldText'].slice(0, MAX_PREVIEW_CHARS) : '',
        newText: typeof args['newText'] === 'string' ? args['newText'].slice(0, MAX_PREVIEW_CHARS) : '',
      });
    }
    if (!hunks.length) return undefined;
    return {
      kind: 'diff',
      path: relPath || String(args['path'] ?? ''),
      hunks,
    };
  }
  return undefined;
}

export function createHarnessHooksExtension(
  harnessRef: { current?: Harness },
  compactionRunnerRef?: { current?: CompactionWorkflowRunner },
  preCompactFlushRef?: {
    current?: (
      bindings: readonly MemoryBinding[],
      scopeFallback: string,
      summaryText: string,
      context: Context,
    ) => Promise<void>;
  },
) {
  return defineExtension({
    name: 'weltsicht-harness-hooks',
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          if (!CODING_TOOLS.has(call.name)) return undefined;
          const ctxDoc = await api.snapshot(SessionCtxDoc, api.conversationId, context);
          const sessionDoc = ctxDoc?.sessionId
            ? await api.snapshot(SessionDoc, ctxDoc.sessionId, context)
            : undefined;
          return runWithLocale(sessionDoc?.locale ?? ctxDoc?.locale, async () => {
            if (!ctxDoc?.cwd) return { block: tr('Рабочий каталог (cwd) сессии не задан.') };

            let resolvedPath: string | undefined;
            let target = '';
            if (PATH_TOOLS.has(call.name)) {
              const rawPath = call.arguments['path'];
              const checked = typeof rawPath === 'string' ? await assertInsideCwd(ctxDoc.cwd, rawPath) : null;
              if (!checked) {
                return { block: tr(`Путь выходит за пределы рабочего каталога сессии (${ctxDoc.cwd}).`) };
              }
              resolvedPath = checked;
              const root = await realpath(resolve(ctxDoc.cwd)).catch(() => resolve(ctxDoc.cwd));
              target = relative(root, resolvedPath).replace(/\\/g, '/');
            } else if (call.name === 'bash' || call.name === 'powershell') {
              target = typeof call.arguments['command'] === 'string' ? call.arguments['command'] : '';
            }

            const signalKey = `approval:${call.id}`;
            const settled = await api.readSignal(ToolApprovalSignal, signalKey, context);
            if (settled?.kind === 'value') {
              const payload = settled.value;
              if (payload.decision === 'deny') {
                return { block: payload.reason?.trim() || tr('Вызов инструмента отклонён пользователем.') };
              }
              if (payload.args) {
                if (PATH_TOOLS.has(call.name)) {
                  const editedPath = payload.args['path'];
                  if (typeof editedPath !== 'string' || !(await assertInsideCwd(ctxDoc.cwd, editedPath))) {
                    return {
                      block: tr(`Изменённый путь выходит за пределы рабочего каталога (${ctxDoc.cwd}).`),
                    };
                  }
                }
                return { arguments: payload.args as JsonObject };
              }
              return undefined;
            }

            const ownSession = sessionDoc && sessionDoc.conversationId === Number(api.conversationId);
            const policy: ToolPolicy = ownSession ? sessionDoc.toolPolicy : ctxDoc.toolPolicy;
            const rules: ToolPolicyRule[] = ownSession
              ? (sessionDoc.toolRules ?? [])
              : (ctxDoc.toolRules ?? []);

            const evaluation = evaluateToolPolicy({
              toolName: call.name,
              target,
              defaultPolicy: policy,
              rules,
            });
            if (evaluation.effect === 'deny') {
              const patternNote = evaluation.matchedRule?.pattern
                ? ` (${evaluation.matchedRule.pattern})`
                : '';
              return { block: tr(`Вызов ${call.name} запрещён правилом политики${patternNote}.`) };
            }
            if (evaluation.effect === 'allow') return undefined;

            const harness = harnessRef.current;
            if (!harness || !ctxDoc.sessionId || !ownSession) {
              return { block: tr('Ожидает подтверждения пользователя (активная сессия недоступна).') };
            }

            const preview = await buildToolApprovalPreview(
              call.name,
              call.arguments,
              ctxDoc.cwd,
              resolvedPath,
              target,
            );
            const existingPending =
              sessionDoc.pendingTool?.callId === call.id &&
              sessionDoc.pendingTool?.taskId === Number(api.taskId)
                ? sessionDoc.pendingTool
                : undefined;
            const approvalId = existingPending?.id ?? crypto.randomUUID();
            const pending: PendingToolApproval = {
              id: approvalId,
              callId: call.id,
              taskId: Number(api.taskId),
              toolName: call.name,
              args: JSON.parse(JSON.stringify(call.arguments)) as Record<string, SessionJson>,
              ...(preview ? { preview } : {}),
              createdAt: existingPending?.createdAt ?? api.now(),
            };
            await harness.commit(async (tx) => {
              const doc = await tx.doc(SessionDoc, ctxDoc.sessionId, ctxDoc.sessionId);
              doc.pendingTool = pending;
              doc.updatedAt = Date.now();
            }, context);

            return {
              sleep: {
                signals: [ToolApprovalSignal.key(signalKey)],
              },
            };
          });
        },
      }),
      hook(CompactionTask, {
        beforeCompact: async (compaction, api, context) => {
          const agentComp = await api.snapshot(AgentCompactionDoc, api.conversationId, context);
          const ctxDoc = await api.snapshot(SessionCtxDoc, api.conversationId, context);
          const sessionDoc = ctxDoc?.sessionId
            ? await api.snapshot(SessionDoc, ctxDoc.sessionId, context)
            : undefined;
          const activeLocale = agentComp?.locale ?? sessionDoc?.locale ?? ctxDoc?.locale;
          return runWithLocale(activeLocale, async () => {
            const ownSession = sessionDoc && sessionDoc.conversationId === Number(api.conversationId);
            const strategy = agentComp?.active
              ? agentComp.strategy
              : ownSession
                ? sessionDoc.compactionStrategy
                : (ctxDoc?.compactionStrategy ?? 'default');
            const flushToMemory = agentComp?.active ? agentComp.flushToMemory : 'off';
            if (flushToMemory === 'on' && preCompactFlushRef?.current) {
              const memDoc = await api.snapshot(MemoryBindingsDoc, api.conversationId, context);
              if (memDoc?.bindings?.length) {
                const flushSummary = buildCompactionSummary(
                  'structured_memory',
                  compaction.messages,
                  agentComp?.promptText || compaction.instructions,
                );
                await preCompactFlushRef
                  .current(memDoc.bindings, memDoc.scopeFallback || '', flushSummary, context)
                  .catch(() => undefined);
              }
            }
            if (strategy === 'default') return undefined;
            if (strategy === 'workflow') {
              const compactionWorkflowId = agentComp?.active
                ? agentComp.compactionWorkflowId
                : ownSession
                  ? (sessionDoc.compactionWorkflowId ?? '')
                  : (ctxDoc?.compactionWorkflowId ?? '');
              if (!compactionWorkflowId)
                throw new Error(tr('Не выбран граф-компрессор для сжатия контекста.'));
              const runner = compactionRunnerRef?.current;
              if (!runner) throw new Error(tr('Исполнитель графа-компрессора недоступен.'));
              const summary = await runner(
                compactionWorkflowId,
                compaction.messages,
                agentComp?.active && agentComp.promptText ? agentComp.promptText : compaction.instructions,
                context,
              );
              return { kind: 'summary', summary };
            }
            if (strategy === 'custom_prompt') {
              const customPrompt =
                (agentComp?.active ? agentComp.promptText : '') ||
                compaction.instructions ||
                tr('Сожми историю диалога, сохранив ключевые факты, решения и открытые задачи.');
              const prov = (agentComp?.active ? agentComp.provider : '') || sessionDoc?.provider || '';
              const modId = (agentComp?.active ? agentComp.modelId : '') || sessionDoc?.model || '';
              const model = prov && modId ? api.models.getModel(prov, modId) : undefined;
              if (model) {
                try {
                  const now = api.now();
                  const response = await api.models.completeSimple(
                    model,
                    {
                      messages: [
                        { role: 'system', content: customPrompt, timestamp: now },
                        {
                          role: 'user',
                          content: [
                            {
                              type: 'text',
                              text: formatCompressorInput(compaction.messages, compaction.instructions),
                            },
                          ],
                          timestamp: now,
                        },
                      ],
                    },
                    {
                      cacheRetention: 'none',
                      maxTokens: 2048,
                      signal: context.abortSignal,
                    },
                  );
                  const summaryText =
                    response.stopReason === 'stop'
                      ? response.content
                          .filter((part): part is TextContent => part.type === 'text')
                          .map((part) => part.text)
                          .join('\n')
                          .trim()
                      : '';
                  if (summaryText) return { kind: 'summary', summary: summaryText };
                } catch {
                  // Fall back to deterministic summary below if model call fails during compaction
                }
              }
              return {
                kind: 'summary',
                summary: buildCompactionSummary('structured_memory', compaction.messages, customPrompt),
              };
            }
            return {
              kind: 'summary',
              summary: buildCompactionSummary(
                strategy,
                compaction.messages,
                (agentComp?.active && agentComp.promptText) || compaction.instructions,
              ),
            };
          });
        },
      }),
      hook(GenerationTask, {
        onYield: async (answer, api, context) => {
          const guard = await api.snapshot(GenerationGuardDoc, api.conversationId, context);
          if (!guard?.active) return undefined;
          const ctxDoc = await api.snapshot(SessionCtxDoc, api.conversationId, context);
          const sessionDoc = ctxDoc?.sessionId
            ? await api.snapshot(SessionDoc, ctxDoc.sessionId, context)
            : undefined;
          const effectiveLocale = guard.locale ?? sessionDoc?.locale ?? ctxDoc?.locale ?? currentLocale();
          return runWithLocale(effectiveLocale, async () => {
            const text = answer.content
              .filter((part): part is TextContent => part.type === 'text' && typeof part.text === 'string')
              .map((part) => part.text)
              .join('\n');
            const problem = evaluateGenerationGuard(text, guard, effectiveLocale);
            if (!problem) return undefined;
            const live = await api.snapshot(LiveDoc, api.conversationId, context);
            const page = await api.entries(
              {
                ...(live?.run?.first !== undefined ? { minEntryId: live.run.first } : {}),
                order: 'descending',
              },
              40,
              undefined,
              context,
            );
            const repairs = page.items.filter(
              (entry) =>
                UserEntry.is(entry) &&
                entry.model?.[0] &&
                (messageText(entry.model[0]).startsWith(YIELD_REPAIR_PREFIX) ||
                  messageText(entry.model[0]).startsWith(YIELD_REPAIR_PREFIX_EN)),
            ).length;
            if (repairs >= (guard.maxRepairs || 1)) return undefined;
            const prefix = effectiveLocale === 'en' ? YIELD_REPAIR_PREFIX_EN : YIELD_REPAIR_PREFIX;
            return {
              kind: 'continue',
              continue: `${prefix} ${problem}`,
            };
          });
        },
      }),
    ],
  });
}

function estimateTokens(text: string): number {
  return text ? Math.max(1, Math.ceil(text.length / 4)) : 0;
}

function entryToView(entry: EntryRecord, inContext: boolean, edited: boolean): SessionEntryView {
  const id = Number(entry.id);
  if (CompactionEntry.is(entry) || entry.kind === 'weltsicht.compaction') {
    const msg = entry.model?.[0];
    const text = msg ? messageText(msg) : '';
    return {
      id,
      kind: entry.kind,
      role: 'compaction',
      text,
      estimatedTokens: estimateTokens(text),
      inContext,
      edited,
    };
  }
  if (ResetEntry.is(entry)) {
    const msg = entry.model?.[0];
    const text = msg ? messageText(msg) : '';
    return {
      id,
      kind: entry.kind,
      role: 'reset',
      text,
      estimatedTokens: estimateTokens(text),
      inContext,
      edited,
    };
  }
  if (SystemEntry.is(entry)) {
    const msg = entry.model?.[0];
    const text = msg ? messageText(msg) : '';
    return {
      id,
      kind: entry.kind,
      role: 'system',
      text,
      estimatedTokens: estimateTokens(text),
      inContext,
      edited,
    };
  }
  if (UserEntry.is(entry) || entry.model?.[0]?.role === 'user') {
    const msg = entry.model?.[0];
    const text = msg ? messageText(msg) : '';
    return {
      id,
      kind: entry.kind,
      role: 'user',
      text,
      estimatedTokens: estimateTokens(text),
      inContext,
      edited,
    };
  }
  if (AssistantEntry.is(entry) || entry.model?.[0]?.role === 'assistant') {
    const msg = entry.model?.[0];
    if (msg?.role === 'assistant') {
      const text = msg.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');
      const toolCalls = msg.content
        .filter((part) => part.type === 'toolCall')
        .map((part) => ({ id: part.id, name: part.name, args: JSON.stringify(part.arguments ?? {}) }));
      return {
        id,
        kind: entry.kind,
        role: 'assistant',
        text,
        ...(toolCalls.length ? { toolCalls } : {}),
        estimatedTokens: estimateTokens(text + toolCalls.map((call) => call.name + call.args).join('')),
        inContext,
        edited,
      };
    }
  }
  if (ToolResultEntry.is(entry) || entry.model?.[0]?.role === 'toolResult') {
    const msg = entry.model?.[0];
    const text = msg ? messageText(msg) : '';
    const toolName = msg?.role === 'toolResult' ? msg.toolName : undefined;
    const toolCallId = msg?.role === 'toolResult' ? msg.toolCallId : undefined;
    const isError = msg?.role === 'toolResult' && msg.isError ? true : undefined;
    return {
      id,
      kind: entry.kind,
      role: 'toolResult',
      text,
      ...(toolName ? { toolName } : {}),
      ...(toolCallId ? { toolCallId } : {}),
      ...(isError ? { isError } : {}),
      estimatedTokens: estimateTokens(text),
      inContext,
      edited,
    };
  }
  return {
    id,
    kind: entry.kind,
    role: 'other',
    text: '',
    estimatedTokens: 0,
    inContext,
    edited,
  };
}

function sumConversationUsage(usageDoc: UsageState | undefined): StepUsage {
  const totals: StepUsage = { input: 0, output: 0, reasoning: 0, totalTokens: 0, costTotal: 0 };
  if (!usageDoc) return totals;
  for (const bucket of [usageDoc.models, usageDoc.tools]) {
    for (const item of Object.values(bucket ?? {})) {
      totals.input += item.input ?? 0;
      totals.output += item.output ?? 0;
      totals.reasoning += item.reasoning ?? 0;
      totals.totalTokens += item.totalTokens ?? 0;
      totals.costTotal = Number((totals.costTotal + (item.cost?.total ?? 0)).toFixed(6));
    }
  }
  return totals;
}

function resolveCompactionPolicy(
  settings: CompactionSettings | undefined,
  provider: string,
  modelId: string,
): CompactionPolicy {
  const override = settings?.modelOverrides?.[`${provider}/${modelId}`];
  return {
    enabled: override?.enabled ?? settings?.enabled ?? DEFAULT_COMPACTION_POLICY.enabled,
    reserveTokens:
      override?.reserveTokens ?? settings?.reserveTokens ?? DEFAULT_COMPACTION_POLICY.reserveTokens,
    keepRecentTokens:
      override?.keepRecentTokens ?? settings?.keepRecentTokens ?? DEFAULT_COMPACTION_POLICY.keepRecentTokens,
    backgroundTokens:
      override?.backgroundTokens ?? settings?.backgroundTokens ?? DEFAULT_COMPACTION_POLICY.backgroundTokens,
  };
}

function snapshotFromView(session: SessionState, view: ConversationView | undefined): SessionEventSnapshot {
  const live = view?.docs['pi.live'] as LiveState | undefined;
  const usageDoc = view?.docs['pi.usage'] as UsageState | undefined;
  const partialMessage = live?.generation?.message;
  const streamingText =
    partialMessage?.role === 'assistant'
      ? partialMessage.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('\n')
      : '';
  const activeTools: SessionActiveTool[] = [
    ...(live?.tools ?? []).map((slot) => ({
      id: slot.callId,
      name: slot.name,
      status: slot.status,
      output: slot.output ?? '',
    })),
    ...(live?.nestedTools ?? []).map((slot) => ({
      id: slot.callId,
      name: `codemode → ${slot.name}`,
      status: slot.status,
      output: slot.output ?? slot.summary?.error ?? '',
      ...(slot.summary?.isError ? { isError: true } : {}),
    })),
  ];
  const editedTargets = new Set<number>();
  for (const entry of view?.entries ?? []) {
    for (const edit of entry.edits ?? []) editedTargets.add(Number(edit.target));
  }
  const entries = (view?.entries ?? []).map((entry) =>
    entryToView(entry, true, editedTargets.has(Number(entry.id))),
  );
  const IGNORED_FAILURE_REASONS = new Set(['aborted', 'reset', 'nothing_to_answer']);
  const RECOVERABLE_FAILURE_REASONS = new Set(['turn_limit', 'interrupted', 'model_error', 'restart_limit']);
  const rawFailure =
    !live?.run && live?.runFailure && !IGNORED_FAILURE_REASONS.has(live.runFailure.reason)
      ? live.runFailure
      : undefined;
  return {
    session: structuredClone(session),
    busy: Boolean(live?.run),
    ...(live?.run ? { turns: live.run.turns } : {}),
    runFailure: rawFailure
      ? {
          reason: rawFailure.reason,
          ...(rawFailure.detail ? { detail: rawFailure.detail } : {}),
          recoverable: RECOVERABLE_FAILURE_REASONS.has(rawFailure.reason),
        }
      : null,
    streamingText,
    activeTools,
    usage: sumConversationUsage(usageDoc),
    entries,
    compactionRunning: Boolean(live?.compactions?.length),
  };
}

export function resolveConversationTooling(
  registrySnapshot: RegistrySnapshot,
  selectedNames: readonly string[],
  mode: ToolExecutionModeChoice,
  codemodeExt?: Extension,
  toolSearchExt?: Extension,
  extraTools: readonly ToolRegistration[] = [],
): {
  tools: ToolRegistration[];
  modelTools: ToolRegistration[] | null;
  extensions: { remove: Extension[] };
} {
  const domainEntries = registrySnapshot
    .tools()
    .filter(
      (entry) =>
        entry.extension.name !== 'codemode' &&
        entry.extension.name !== 'tool-search' &&
        !entry.tool.name.startsWith('pi.codemode.'),
    );
  const selectedSet = new Set(selectedNames);
  const baseSelectedTools = domainEntries
    .filter((entry) => selectedSet.has(entry.tool.name))
    .map((entry) => entry.tool);
  const seenToolNames = new Set(baseSelectedTools.map((t) => t.name));
  const selectedTools = [...baseSelectedTools];
  for (const extra of extraTools) {
    if (!seenToolNames.has(extra.name)) {
      seenToolNames.add(extra.name);
      selectedTools.push(extra);
    }
  }
  const mcpTools = domainEntries
    .filter((entry) => entry.extension.name.startsWith('weltsicht-mcp'))
    .map((entry) => entry.tool);
  const codemodeTool = codemodeExt?.tools?.find((t) => t.name === 'codemode');
  const toolSearchTool = toolSearchExt?.tools?.find((t) => t.name === 'tool_search');

  if (mode === 'codemode') {
    const callablePool = selectedTools.length > 0 ? selectedTools : mcpTools;
    return {
      tools: codemodeTool ? [...callablePool, codemodeTool] : callablePool,
      modelTools: codemodeTool ? [codemodeTool] : [],
      extensions: { remove: toolSearchExt ? [toolSearchExt] : [] },
    };
  }
  if (mode === 'tool_search') {
    const hasSelectedDeferred = selectedTools.some((t) => t.deferred === true);
    const searchPool = hasSelectedDeferred
      ? selectedTools
      : [...selectedTools, ...mcpTools.filter((t) => !selectedTools.some((s) => s.name === t.name))];
    return {
      tools: toolSearchTool ? [...searchPool, toolSearchTool] : searchPool,
      modelTools: null,
      extensions: { remove: codemodeExt ? [codemodeExt] : [] },
    };
  }
  return {
    tools: selectedTools,
    modelTools: selectedTools,
    extensions: {
      remove: [codemodeExt, toolSearchExt].filter((ext): ext is Extension => Boolean(ext)),
    },
  };
}

export function createSessionManager<TWorkspace extends JsonObject & { sessionIndex?: string[] }>(deps: {
  harness: Harness;
  models: Models;
  registry: Registry;
  workspaceDoc: SessionDocToken<TWorkspace>;
  runCompactionWorkflow: CompactionWorkflowRunner;
  compactionSettings?: CompactionSettings;
  codemodeExtension?: Extension;
  toolSearchExtension?: Extension;
  context?: Context;
  /** Loads a saved worldview for sessions created with worldviewId. */
  loadWorldview?: (id: string) => Worldview;
  /** Stored memory connections, so worldview modules can resolve env variable names. */
  listMemoryConnections?: () => { id: string }[];
}) {
  const ctx = deps.context ?? BACKGROUND_CONTEXT;

  const validateCwd = async (rawCwd: unknown): Promise<string> => {
    if (rawCwd === undefined || rawCwd === '') return '';
    if (typeof rawCwd !== 'string') throw new ApiError(400, 'Некорректный путь рабочего каталога (cwd).');
    const trimmed = rawCwd.trim();
    if (!trimmed) return '';
    const resolved = resolve(trimmed);
    const info = await stat(resolved).catch(() => null);
    if (!info || !info.isDirectory())
      throw new ApiError(400, `Рабочий каталог (cwd) не существует или не является папкой: ${trimmed}`);
    return resolved;
  };

  const validateTools = (rawTools: unknown): string[] => {
    if (rawTools === undefined) return [];
    if (!Array.isArray(rawTools) || rawTools.length > 200)
      throw new ApiError(400, 'Некорректный список инструментов сессии.');
    const seen = new Set<string>();
    for (const entry of rawTools) {
      if (typeof entry !== 'string' || !/^[a-zA-Z0-9_.:-]{1,120}$/.test(entry))
        throw new ApiError(400, 'Некорректное имя инструмента.');
      seen.add(entry);
    }
    return [...seen];
  };

  const validatePolicy = (value: unknown, fallback: ToolPolicy): ToolPolicy => {
    if (value === undefined) return fallback;
    if (value === 'confirm' || value === 'auto') return value;
    throw new ApiError(400, 'Некорректная политика инструментов (ожидалось confirm или auto).');
  };

  const validateToolRules = (raw: unknown, fallback: ToolPolicyRule[] = []): ToolPolicyRule[] => {
    if (raw === undefined) return fallback;
    if (!Array.isArray(raw) || raw.length > 50)
      throw new ApiError(400, 'Список правил инструментов должен содержать до 50 записей.');
    const rules: ToolPolicyRule[] = [];
    const seenIds = new Set<string>();
    for (const item of raw) {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        throw new ApiError(400, 'Некорректное правило политики инструментов.');
      const entry = item as Record<string, unknown>;
      const tool = typeof entry['tool'] === 'string' ? entry['tool'].trim() : '';
      if (tool !== '*' && !/^[a-zA-Z0-9_.:-]{1,120}$/.test(tool))
        throw new ApiError(400, 'Некорректное имя инструмента в правиле.');
      const effect = entry['effect'];
      if (effect !== 'allow' && effect !== 'confirm' && effect !== 'deny')
        throw new ApiError(400, 'Действие правила должно быть allow, confirm или deny.');
      let pattern = '';
      if (entry['pattern'] !== undefined) {
        if (typeof entry['pattern'] !== 'string' || entry['pattern'].length > 300)
          throw new ApiError(400, 'Некорректный паттерн правила (до 300 символов).');
        pattern = entry['pattern'].trim();
      }
      let id = typeof entry['id'] === 'string' ? entry['id'].trim() : '';
      if (!id) id = crypto.randomUUID();
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id) || seenIds.has(id))
        throw new ApiError(400, 'Некорректный или дублирующийся идентификатор правила.');
      seenIds.add(id);
      rules.push({
        id,
        tool,
        ...(pattern ? { pattern } : {}),
        effect: effect as ToolRuleEffect,
      });
    }
    return rules;
  };

  const validateStrategy = (value: unknown, fallback: CompactionStrategy): CompactionStrategy => {
    if (value === undefined) return fallback;
    if (
      value === 'default' ||
      value === 'prune_tools' ||
      value === 'structured_memory' ||
      value === 'workflow'
    )
      return value;
    throw new ApiError(400, 'Некорректная стратегия сжатия.');
  };

  const validateOptionalWorkflowId = (value: unknown, fallback = ''): string => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string') throw new ApiError(400, 'Некорректный идентификатор графа-компрессора.');
    const trimmed = value.trim();
    if (trimmed && !/^[a-zA-Z0-9_-]{1,100}$/.test(trimmed))
      throw new ApiError(400, 'Некорректный идентификатор графа-компрессора.');
    return trimmed;
  };

  const validateThinking = (
    value: unknown,
    fallback: NodeConfig['thinkingLevel'],
  ): NodeConfig['thinkingLevel'] => {
    if (value === undefined) return fallback;
    if (value === 'off' || value === 'low' || value === 'medium' || value === 'high') return value;
    throw new ApiError(400, 'Некорректная глубина рассуждений.');
  };

  const validateExecutionMode = (
    value: unknown,
    fallback: ToolExecutionModeChoice,
  ): ToolExecutionModeChoice => {
    if (value === undefined) return fallback;
    if (typeof value === 'string' && TOOL_EXECUTION_MODES.includes(value as ToolExecutionModeChoice)) {
      return value as ToolExecutionModeChoice;
    }
    throw new ApiError(400, 'Некорректный режим инструментов сессии.');
  };

  const validateMaxTurns = (value: unknown, fallback: number): number => {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 50) {
      throw new ApiError(400, 'Лимит раундов инструментов (maxTurns) должен быть от 0 до 50.');
    }
    return value;
  };

  const get = async (id: string): Promise<SessionState> => {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new ApiError(400, 'Некорректный идентификатор сессии.');
    const doc = await deps.harness.snapshot(SessionDoc, id, ctx);
    if (!doc || !doc.conversationId) throw new ApiError(404, 'Сессия не найдена.');
    return structuredClone(doc) as SessionState;
  };

  const requireConversation = async (session: SessionState): Promise<Conversation> => {
    const conversation = await deps.harness.conversation(session.conversationId as ConversationId, ctx);
    if (!conversation) throw new ApiError(404, 'Связанная беседа сессии не найдена.');
    return conversation;
  };

  const list = async (): Promise<SessionState[]> => {
    const workspace = await deps.harness.snapshot(deps.workspaceDoc, ctx);
    const ids = workspace?.sessionIndex ?? [];
    const docs = await Promise.all(ids.map((id) => deps.harness.snapshot(SessionDoc, id, ctx)));
    return docs
      .flatMap((doc) => (doc && doc.conversationId ? [structuredClone(doc) as SessionState] : []))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  };

  const create = async (input: Record<string, unknown>): Promise<SessionState> => {
    const worldviewId = typeof input['worldviewId'] === 'string' ? input['worldviewId'].trim() : '';
    let worldview: Worldview | undefined;
    let worldviewMode: WorldviewMode = 'chat';
    if (worldviewId) {
      if (!deps.loadWorldview) throw new ApiError(400, 'Взгляды на мир недоступны.');
      worldview = deps.loadWorldview(worldviewId);
      const rawMode = input['worldviewMode'] ?? input['mode'];
      if (rawMode !== undefined && rawMode !== 'chat' && rawMode !== 'agent')
        throw new ApiError(400, 'Режим взгляда на мир должен быть chat или agent.');
      worldviewMode = rawMode === 'agent' ? 'agent' : 'chat';
    }
    const title =
      typeof input['title'] === 'string' && input['title'].trim()
        ? input['title'].trim().slice(0, TITLE_CHARS)
        : worldview
          ? worldview.metadata.name.slice(0, TITLE_CHARS)
          : tr('Новая сессия');
    const workflowId =
      typeof input['workflowId'] === 'string' && /^[a-zA-Z0-9_-]{0,100}$/.test(input['workflowId'])
        ? input['workflowId']
        : '';
    const cwd = await validateCwd(input['cwd']);
    const provider =
      typeof input['provider'] === 'string' && input['provider'].trim()
        ? input['provider'].trim()
        : (worldview &&
            (
              worldview.targets[worldviewMode].model ??
              worldview.targets[worldviewMode === 'chat' ? 'agent' : 'chat'].model
            )?.provider) ||
          getDefaultModel().provider;
    if (!isValidProviderId(provider)) throw new ApiError(400, 'Некорректный провайдер.');
    const model =
      typeof input['model'] === 'string' && input['model'].trim()
        ? input['model'].trim().slice(0, MODEL_ID_CHARS)
        : (worldview &&
            (
              worldview.targets[worldviewMode].model ??
              worldview.targets[worldviewMode === 'chat' ? 'agent' : 'chat'].model
            )?.model) ||
          getDefaultModel().model;
    const wvSettings = worldview
      ? worldviewSessionSettings(
          worldview,
          worldviewMode,
          deps.models.getModel(provider, model)?.contextWindow ?? 128_000,
        )
      : undefined;
    const thinkingLevel = validateThinking(input['thinkingLevel'], 'off');
    // Worldview canon may be up to 200 000 chars: it bypasses the 20 000 char limit of ordinary sessions.
    const instructions = wvSettings
      ? wvSettings.instructions
      : typeof input['instructions'] === 'string'
        ? input['instructions'].slice(0, INSTRUCTIONS_CHARS)
        : '';
    const tools = validateTools(input['tools']);
    const toolExecutionMode = validateExecutionMode(input['toolExecutionMode'], 'direct');
    const maxTurns = validateMaxTurns(input['maxTurns'], wvSettings?.maxTurns ?? 0);
    const toolPolicy = validatePolicy(input['toolPolicy'], wvSettings?.toolPolicy ?? 'confirm');
    const toolRules = validateToolRules(input['toolRules'], wvSettings?.toolRules ?? []);
    const compactionStrategy = validateStrategy(
      input['compactionStrategy'],
      wvSettings?.compactionStrategy ?? 'default',
    );
    const compactionWorkflowId = validateOptionalWorkflowId(input['compactionWorkflowId'], '');

    const id = crypto.randomUUID();
    const now = Date.now();
    const tooling = resolveConversationTooling(
      deps.registry.snapshot(),
      tools,
      toolExecutionMode,
      deps.codemodeExtension,
      deps.toolSearchExtension,
    );
    await deps.harness.commit(async (tx) => {
      const conversation = await tx.createConversation({ ownership: { kind: 'ownerless' } });
      await configure(tx, conversation.id, {
        model: { provider, modelId: model },
        thinkingLevel,
        instructions,
        tools: tooling.tools,
        modelTools: tooling.modelTools,
        extensions: tooling.extensions,
        maxTurns: maxTurns > 0 ? maxTurns : null,
        ...(cwd ? { cwd } : {}),
        ...(wvSettings ? { compaction: wvSettings.compaction } : {}),
      });
      const ctxDoc = await tx.doc(SessionCtxDoc, conversation.id);
      ctxDoc.sessionId = id;
      ctxDoc.cwd = cwd;
      ctxDoc.toolPolicy = toolPolicy;
      ctxDoc.toolRules = toolRules;
      ctxDoc.compactionStrategy = compactionStrategy;
      ctxDoc.compactionWorkflowId = compactionWorkflowId;
      ctxDoc.locale = currentLocale();
      const doc = await tx.doc(SessionDoc, id, id);
      Object.assign(doc, {
        id,
        conversationId: Number(conversation.id),
        title,
        workflowId,
        cwd,
        provider,
        model,
        thinkingLevel,
        instructions,
        tools,
        toolExecutionMode,
        maxTurns,
        toolPolicy,
        toolRules,
        compactionStrategy,
        compactionWorkflowId,
        runIds: [],
        pendingTool: null,
        locale: currentLocale(),
        createdAt: now,
        updatedAt: now,
      });
      if (worldview && wvSettings) {
        Object.assign(doc, { worldviewId: worldview.metadata.id, worldviewName: worldview.metadata.name });
        const wvDoc = await tx.doc(SessionWorldviewDoc, conversation.id);
        Object.assign(wvDoc, {
          worldviewId: worldview.metadata.id,
          name: worldview.metadata.name,
          mode: worldviewMode,
          snapshot: JSON.parse(JSON.stringify(worldview)),
          turnCount: 0,
          startedAt: now,
          lastRunAt: {},
          reflections: [],
          ended: false,
          phaseRuns: [],
        });
        const memDoc = await tx.doc(MemoryBindingsDoc, conversation.id);
        memDoc.bindings = JSON.parse(
          JSON.stringify(worldviewMemoryBindings(worldview, deps.listMemoryConnections?.() ?? [])),
        );
        memDoc.scopeFallback = worldview.memory.scopeId;
        if (wvSettings.openingMessage) {
          await tx.appendEntry(conversation.id, {
            kind: AssistantEntry.kind,
            model: [
              {
                role: 'assistant',
                content: [{ type: 'text', text: wvSettings.openingMessage }],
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
                stopReason: 'stop',
                timestamp: now,
              },
            ],
          });
        }
      }
      const workspace = await tx.doc(deps.workspaceDoc);
      workspace.sessionIndex ??= [];
      workspace.sessionIndex.push(id);
    }, ctx);

    return get(id);
  };

  const update = async (id: string, patch: Record<string, unknown>): Promise<SessionState> => {
    const current = await get(id);
    const title =
      patch['title'] !== undefined
        ? typeof patch['title'] === 'string' && patch['title'].trim()
          ? patch['title'].trim().slice(0, TITLE_CHARS)
          : current.title
        : current.title;
    const workflowId =
      patch['workflowId'] !== undefined
        ? typeof patch['workflowId'] === 'string' && /^[a-zA-Z0-9_-]{0,100}$/.test(patch['workflowId'])
          ? patch['workflowId']
          : current.workflowId
        : current.workflowId;
    const cwd = patch['cwd'] !== undefined ? await validateCwd(patch['cwd']) : current.cwd;
    const provider =
      patch['provider'] !== undefined
        ? typeof patch['provider'] === 'string' && isValidProviderId(patch['provider'].trim())
          ? patch['provider'].trim()
          : (() => {
              throw new ApiError(400, 'Некорректный провайдер.');
            })()
        : current.provider;
    const model =
      patch['model'] !== undefined
        ? typeof patch['model'] === 'string' && patch['model'].trim()
          ? patch['model'].trim().slice(0, MODEL_ID_CHARS)
          : (() => {
              throw new ApiError(400, 'Укажите модель.');
            })()
        : current.model;
    const thinkingLevel = validateThinking(patch['thinkingLevel'], current.thinkingLevel);
    const instructions =
      patch['instructions'] !== undefined
        ? typeof patch['instructions'] === 'string'
          ? patch['instructions'].slice(0, current.worldviewId ? 200_000 + 20_000 : INSTRUCTIONS_CHARS)
          : current.instructions
        : current.instructions;
    const tools = patch['tools'] !== undefined ? validateTools(patch['tools']) : current.tools;
    const prevMode = current.toolExecutionMode ?? 'direct';
    const toolExecutionMode = validateExecutionMode(patch['toolExecutionMode'], prevMode);
    const maxTurns = validateMaxTurns(patch['maxTurns'], current.maxTurns ?? 0);
    const toolPolicy = validatePolicy(patch['toolPolicy'], current.toolPolicy);
    const toolRules = validateToolRules(patch['toolRules'], current.toolRules ?? []);
    const compactionStrategy = validateStrategy(patch['compactionStrategy'], current.compactionStrategy);
    const compactionWorkflowId = validateOptionalWorkflowId(
      patch['compactionWorkflowId'],
      current.compactionWorkflowId ?? '',
    );

    await deps.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionDoc, id, id);
      Object.assign(doc, {
        title,
        workflowId,
        cwd,
        provider,
        model,
        thinkingLevel,
        instructions,
        tools,
        toolExecutionMode,
        maxTurns,
        toolPolicy,
        toolRules,
        compactionStrategy,
        compactionWorkflowId,
        updatedAt: Date.now(),
      });
      const ctxDoc = await tx.doc(SessionCtxDoc, current.conversationId as ConversationId);
      ctxDoc.sessionId = id;
      ctxDoc.cwd = cwd;
      ctxDoc.toolPolicy = toolPolicy;
      ctxDoc.toolRules = toolRules;
      ctxDoc.compactionStrategy = compactionStrategy;
      ctxDoc.compactionWorkflowId = compactionWorkflowId;
    }, ctx);

    const conversation = await requireConversation(current);
    const tooling = resolveConversationTooling(
      deps.registry.snapshot(),
      tools,
      toolExecutionMode,
      deps.codemodeExtension,
      deps.toolSearchExtension,
    );
    const preserveLoadedSearchTools =
      prevMode === 'tool_search' && toolExecutionMode === 'tool_search' && patch['tools'] === undefined;
    await conversation.configure(
      {
        model: { provider, modelId: model },
        thinkingLevel,
        instructions,
        tools: tooling.tools,
        ...(preserveLoadedSearchTools ? {} : { modelTools: tooling.modelTools }),
        extensions: tooling.extensions,
        maxTurns: maxTurns > 0 ? maxTurns : null,
        cwd: cwd || null,
      },
      ctx,
    );
    return get(id);
  };

  const remove = async (id: string): Promise<void> => {
    const session = await get(id);
    const conversation = await deps.harness.conversation(session.conversationId as ConversationId, ctx);
    if (conversation) await conversation.abort(ctx).catch(() => undefined);
    await deps.harness.commit(async (tx) => {
      const workspace = await tx.doc(deps.workspaceDoc);
      workspace.sessionIndex = (workspace.sessionIndex ?? []).filter((item) => item !== id);
      await tx.retireDoc(SessionDoc, id);
    }, ctx);
  };

  const submitMessage = async (
    id: string,
    input: { content: string; mode?: 'steer' | 'followUp' | 'reject'; requestId?: string },
  ) => {
    if (typeof input.content !== 'string' || !input.content.trim() || input.content.length > 50000)
      throw new ApiError(400, 'Укажите текст сообщения до 50 000 символов.');
    const mode = input.mode ?? 'followUp';
    if (!['steer', 'followUp', 'reject'].includes(mode))
      throw new ApiError(400, 'Некорректный режим доставки сообщения.');
    const session = await get(id);
    const conversation = await requireConversation(session);
    const submission = await conversation.submit(
      {
        type: 'input',
        content: input.content,
        whenBusy: mode,
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
      ctx,
    );
    await deps.harness.commit(async (tx) => {
      const ctxDoc = await tx.doc(SessionCtxDoc, session.conversationId as ConversationId);
      ctxDoc.locale = currentLocale();
      const doc = await tx.doc(SessionDoc, id, id);
      doc.locale = currentLocale();
      doc.updatedAt = Date.now();
    }, ctx);
    deps.harness.resume();
    return { submissionId: String(submission.id), session: await get(id) };
  };

  const continueRun = async (id: string) => {
    const session = await get(id);
    const conversation = await requireConversation(session);
    let submission;
    try {
      submission = await conversation.submit({ type: 'continue' }, ctx);
    } catch (error) {
      if (error instanceof ConversationBusy) {
        throw new ApiError(409, 'Сессия уже выполняет запрос.');
      }
      throw error;
    }
    await deps.harness.commit(async (tx) => {
      const ctxDoc = await tx.doc(SessionCtxDoc, session.conversationId as ConversationId);
      ctxDoc.locale = currentLocale();
      const doc = await tx.doc(SessionDoc, id, id);
      doc.locale = currentLocale();
      doc.updatedAt = Date.now();
    }, ctx);
    deps.harness.resume();
    return { submissionId: String(submission.id), session: await get(id) };
  };

  const abort = async (id: string): Promise<SessionState> => {
    const session = await get(id);
    const conversation = await requireConversation(session);
    await conversation.abort(ctx);
    await deps.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionDoc, id, id);
      doc.pendingTool = null;
      doc.updatedAt = Date.now();
    }, ctx);
    return get(id);
  };

  const reset = async (id: string, handoff?: string): Promise<SessionState> => {
    const session = await get(id);
    const conversation = await requireConversation(session);
    await conversation.reset(handoff?.trim() || undefined, ctx);
    await deps.harness.commit(async (tx) => {
      const ctxDoc = await tx.doc(SessionCtxDoc, session.conversationId as ConversationId);
      ctxDoc.locale = currentLocale();
      const doc = await tx.doc(SessionDoc, id, id);
      doc.locale = currentLocale();
      doc.updatedAt = Date.now();
    }, ctx);
    return get(id);
  };

  const fork = async (
    id: string,
    input: {
      at: number;
      title?: string;
      workflowId?: string;
      compactionStrategy?: CompactionStrategy;
      compactionWorkflowId?: string;
      toolRules?: ToolPolicyRule[];
    },
  ): Promise<SessionState> => {
    if (!Number.isSafeInteger(input.at) || input.at <= 0)
      throw new ApiError(400, 'Укажите корректный идентификатор записи (at) для ветвления.');
    const parent = await get(id);
    const conversation = await requireConversation(parent);
    const childConversation = await conversation.fork(
      input.at as EntryId,
      { ownership: { kind: 'ownerless' } },
      ctx,
    );
    const strategy = validateStrategy(input.compactionStrategy, parent.compactionStrategy);
    const compactionWorkflowId = validateOptionalWorkflowId(
      input.compactionWorkflowId,
      parent.compactionWorkflowId ?? '',
    );
    const toolRules = validateToolRules(input.toolRules, structuredClone(parent.toolRules ?? []));
    const childId = crypto.randomUUID();
    const now = Date.now();
    const title =
      typeof input.title === 'string' && input.title.trim()
        ? input.title.trim().slice(0, TITLE_CHARS)
        : `${parent.title} (${tr('форк')} #${input.at})`;
    const workflowId =
      typeof input.workflowId === 'string' && /^[a-zA-Z0-9_-]{0,100}$/.test(input.workflowId)
        ? input.workflowId
        : parent.workflowId;

    await deps.harness.commit(async (tx) => {
      const ctxDoc = await tx.doc(SessionCtxDoc, childConversation.id);
      ctxDoc.sessionId = childId;
      ctxDoc.cwd = parent.cwd;
      ctxDoc.toolPolicy = parent.toolPolicy;
      ctxDoc.toolRules = toolRules;
      ctxDoc.compactionStrategy = strategy;
      ctxDoc.compactionWorkflowId = compactionWorkflowId;
      ctxDoc.locale = currentLocale();
      const doc = await tx.doc(SessionDoc, childId, childId);
      Object.assign(doc, {
        ...parent,
        id: childId,
        conversationId: Number(childConversation.id),
        title,
        workflowId,
        toolRules,
        compactionStrategy: strategy,
        compactionWorkflowId,
        parentSessionId: parent.id,
        forkedAtEntryId: input.at,
        runIds: [],
        pendingTool: null,
        locale: currentLocale(),
        createdAt: now,
        updatedAt: now,
      });
      if (parent.worldviewId) {
        // MemoryBindingsDoc forks to its initial (empty) value, so copy the parent's bindings explicitly.
        const parentMem = await tx.doc(MemoryBindingsDoc, parent.conversationId as ConversationId);
        const childMem = await tx.doc(MemoryBindingsDoc, childConversation.id);
        childMem.bindings = JSON.parse(JSON.stringify(parentMem.bindings ?? []));
        childMem.scopeFallback = parentMem.scopeFallback ?? '';
      }
      const workspace = await tx.doc(deps.workspaceDoc);
      workspace.sessionIndex ??= [];
      workspace.sessionIndex.push(childId);
    }, ctx);
    return get(childId);
  };

  const contextView = async (id: string): Promise<SessionContextView> => {
    const session = await get(id);
    const conversation = await requireConversation(session);
    const [active, fullPage] = await Promise.all([
      conversation.context(ctx),
      conversation.entries({ order: 'ascending' }, 500, undefined, ctx),
    ]);
    const activeIds = new Set(active.entries.map((entry) => Number(entry.id)));
    const editedTargets = new Set<number>();
    for (const entry of active.entries) {
      for (const edit of entry.edits ?? []) editedTargets.add(Number(edit.target));
    }

    const breakdown = { system: 0, user: 0, assistant: 0, toolResult: 0, compaction: 0 };
    const messageOverrides = new Map<number, Message[]>();
    // Map active message contributions back to entries roughly by active view + edits.
    const views = fullPage.items.map((entry) => {
      const idNum = Number(entry.id);
      const inContext = activeIds.has(idNum);
      const edited = editedTargets.has(idNum);
      const view = entryToView(entry, inContext, edited);
      if (inContext && !edited && view.role in breakdown) {
        breakdown[view.role as keyof typeof breakdown] += view.estimatedTokens;
      }
      return view;
    });
    for (const entry of active.entries) {
      for (const edit of entry.edits ?? []) {
        if (edit.action === 'replace') {
          messageOverrides.set(Number(edit.target), [...edit.messages]);
        } else if (edit.action === 'omit') {
          messageOverrides.set(Number(edit.target), []);
        }
      }
    }
    const finalEntries = views.map((view) => {
      if (!view.inContext || !view.edited) return view;
      const override = messageOverrides.get(view.id);
      if (!override || !override.length) {
        return { ...view, inContext: false, estimatedTokens: 0 };
      }
      const replacedText = override.map((msg) => messageText(msg)).join('\n');
      const tokens = estimateTokens(replacedText);
      if (view.role in breakdown) breakdown[view.role as keyof typeof breakdown] += tokens;
      return { ...view, text: replacedText, estimatedTokens: tokens };
    });

    const totalTokens =
      breakdown.system + breakdown.user + breakdown.assistant + breakdown.toolResult + breakdown.compaction;
    const modelMeta = deps.models.getModel(session.provider, session.model);
    const contextWindow = modelMeta?.contextWindow ?? 128_000;
    const conversationAgent = session.worldviewId ? await conversation.agent(ctx) : undefined;
    const policy = resolveCompactionPolicy(
      conversationAgent?.compaction
        ? { ...deps.compactionSettings, ...conversationAgent.compaction }
        : deps.compactionSettings,
      session.provider,
      session.model,
    );
    const touchedFiles = collectFilesFromMessages(active.messages);

    return {
      sessionId: session.id,
      conversationId: session.conversationId,
      headEntryId: active.head ? Number(active.head.id) : null,
      contextWindow,
      estimatedTokens: totalTokens,
      compactionThresholds: {
        reserveTokens: policy.reserveTokens,
        keepRecentTokens: policy.keepRecentTokens,
        backgroundTokens: policy.backgroundTokens,
      },
      breakdown,
      touchedFiles,
      entries: finalEntries,
    };
  };

  const editContext = async (
    id: string,
    input: { target: number; action: 'omit' | 'replace'; text?: string },
  ): Promise<SessionContextView> => {
    if (!Number.isSafeInteger(input.target) || input.target <= 0)
      throw new ApiError(400, 'Укажите корректный target EntryId.');
    if (input.action !== 'omit' && input.action !== 'replace')
      throw new ApiError(400, 'Допустимы действия omit или replace.');
    if (input.action === 'replace' && typeof input.text !== 'string')
      throw new ApiError(400, 'Для действия replace укажите заменяющий текст.');

    const session = await get(id);
    const conversation = await requireConversation(session);
    const active = await conversation.context(ctx);
    const targetEntry = active.entries.find((entry) => Number(entry.id) === input.target);
    if (!targetEntry) throw new ApiError(404, 'Целевая запись не найдена в активном контексте.');

    let edit: ContextEdit;
    if (input.action === 'omit') {
      edit = { target: targetEntry.id, action: 'omit' };
    } else {
      const replacementText = input.text!;
      const orig = targetEntry.model?.[0];
      let replacement: Message;
      if (orig?.role === 'assistant') {
        replacement = { ...orig, content: [{ type: 'text', text: replacementText }] };
      } else if (orig?.role === 'toolResult') {
        replacement = { ...orig, content: [{ type: 'text', text: replacementText }] };
      } else if (orig?.role === 'system') {
        replacement = { ...orig, content: replacementText };
      } else {
        replacement = {
          role: 'user',
          content: [{ type: 'text', text: replacementText }],
          timestamp: Date.now(),
        };
      }
      edit = { target: targetEntry.id, action: 'replace', messages: [replacement] };
    }

    const sub = await conversation.submit(
      { type: 'write', entry: { kind: 'weltsicht.context-edit', edits: [edit] } },
      ctx,
    );
    await sub.wait(ctx);
    return contextView(id);
  };

  const compact = async (
    id: string,
    input: { instructions?: string; strategy?: CompactionStrategy; compactionWorkflowId?: string },
  ): Promise<{ compacted: boolean; strategy: CompactionStrategy; context: SessionContextView }> => {
    let session = await get(id);
    const strategy = validateStrategy(input.strategy, session.compactionStrategy);
    const compactionWorkflowId =
      input.compactionWorkflowId !== undefined
        ? validateOptionalWorkflowId(input.compactionWorkflowId)
        : (session.compactionWorkflowId ?? '');
    if (strategy === 'workflow' && !compactionWorkflowId)
      throw new ApiError(400, 'Выберите сохранённый граф-компрессор для сжатия контекста.');
    if (
      strategy !== session.compactionStrategy ||
      compactionWorkflowId !== (session.compactionWorkflowId ?? '')
    ) {
      session = await update(id, { compactionStrategy: strategy, compactionWorkflowId });
    }
    const conversation = await requireConversation(session);
    const taskId = await conversation.compact(input.instructions?.trim() || undefined, ctx);
    deps.harness.resume();
    const settled = await deps.harness.waitForTask(
      taskId as TaskId<{ entryId?: EntryId; submissionId?: string }>,
      ctx,
    );
    if (settled.state.outcome.status === 'failed') {
      const message = settled.state.outcome.error.message || tr('Ошибка сжатия контекста.');
      const lower = message.toLowerCase();
      const statusCode =
        lower.includes('подтверждения') || lower.includes('approval')
          ? 422
          : lower.includes('не найден') || lower.includes('not found')
            ? 404
            : 502;
      throw new ApiError(statusCode, message);
    }

    let compacted = false;
    if (settled.state.outcome.status === 'completed') {
      const result = settled.state.outcome.result;
      if (result?.submissionId) {
        const sub = await deps.harness.submission(result.submissionId as never, ctx);
        await sub?.wait(ctx);
        compacted = true;
      } else if (result?.entryId) {
        compacted = true;
      }
    }

    if (!compacted) {
      const active = await conversation.context(ctx);
      if (active.entries.length >= 2) {
        const wvState = session.worldviewId
          ? await deps.harness.snapshot(SessionWorldviewDoc, session.conversationId as ConversationId, ctx)
          : undefined;
        const sliding = wvState?.snapshot?.compaction.strategy === 'sliding';
        const summary = sliding
          ? tr(SLIDING_MARKER, wvState.snapshot.metadata.locale)
          : strategy === 'workflow'
            ? await deps.runCompactionWorkflow(compactionWorkflowId, active.messages, input.instructions, ctx)
            : buildCompactionSummary(strategy, active.messages, input.instructions);
        const lastKept = [...active.entries]
          .reverse()
          .find((entry) => entry.model?.[0]?.role === 'user' || entry.model?.[0]?.role === 'assistant');
        const head: EntryId | 'self' =
          lastKept && lastKept.id !== active.entries[0].id ? lastKept.id : 'self';
        const draft: EntryDraft = {
          kind: 'weltsicht.compaction',
          head,
          model: [{ role: 'user', content: [{ type: 'text', text: summary }], timestamp: Date.now() }],
          data: {
            reason: 'manual',
            strategy,
            ...(strategy === 'workflow' ? { workflowId: compactionWorkflowId } : {}),
          },
        };
        const sub = await conversation.submit({ type: 'write', entry: draft }, ctx);
        await sub.wait(ctx);
        compacted = true;
      }
    }

    await deps.harness.commit(async (tx) => {
      const ctxDoc = await tx.doc(SessionCtxDoc, session.conversationId as ConversationId);
      ctxDoc.locale = currentLocale();
      const doc = await tx.doc(SessionDoc, id, id);
      doc.locale = currentLocale();
      doc.updatedAt = Date.now();
    }, ctx);

    return { compacted, strategy, context: await contextView(id) };
  };

  const decideTool = async (
    id: string,
    input: {
      approvalId: string;
      decision: 'allow' | 'allow_session' | 'deny';
      args?: Record<string, SessionJson>;
      reason?: string;
    },
  ): Promise<SessionState> => {
    const session = await get(id);
    const pending = session.pendingTool;
    if (!pending || pending.id !== input.approvalId)
      throw new ApiError(409, 'Запрос подтверждения инструмента уже закрыт или устарел.');
    if (!['allow', 'allow_session', 'deny'].includes(input.decision))
      throw new ApiError(400, 'Некорректное решение по инструменту.');

    if (input.decision === 'allow_session') {
      await deps.harness.commit(async (tx) => {
        const doc = await tx.doc(SessionDoc, id, id);
        doc.toolPolicy = 'auto';
        doc.pendingTool = null;
        doc.updatedAt = Date.now();
        const ctxDoc = await tx.doc(SessionCtxDoc, session.conversationId as ConversationId);
        ctxDoc.toolPolicy = 'auto';
      }, ctx);
    } else {
      await deps.harness.commit(async (tx) => {
        const doc = await tx.doc(SessionDoc, id, id);
        doc.pendingTool = null;
        doc.updatedAt = Date.now();
      }, ctx);
    }

    if (pending.taskId !== undefined) {
      await deps.harness.signal(
        pending.taskId as TaskId,
        ToolApprovalSignal,
        `approval:${pending.callId}`,
        {
          decision: input.decision,
          ...(input.args ? { args: input.args } : {}),
          ...(input.reason ? { reason: input.reason } : {}),
        },
        ctx,
      );
    }
    return get(id);
  };

  const watch = async (id: string) => {
    let latestSession = await get(id);
    const conversation = await requireConversation(latestSession);
    const convWatch = await conversation.watch(ctx);
    const docWatch = await deps.harness.watchDoc(SessionDoc, id, ctx);
    let latestConv: ConversationView | undefined = convWatch.value;
    let stopped = false;

    const currentSnapshot = () => snapshotFromView(latestSession, latestConv);
    let settleClosed!: (end: WatchEnd) => void;
    const closed = new Promise<WatchEnd>((resolveClosed) => {
      settleClosed = resolveClosed;
    });

    const stop = async (): Promise<WatchEnd> => {
      if (stopped) return closed;
      stopped = true;
      const [convEnd] = await Promise.all([
        convWatch.stop(),
        docWatch ? docWatch.stop() : Promise.resolve(undefined),
      ]);
      settleClosed(convEnd);
      return convEnd;
    };

    const start = (
      listener: (
        call:
          | { readonly kind: 'value'; readonly value: SessionEventSnapshot; readonly retired?: boolean }
          | { readonly kind: 'failed'; readonly error: unknown },
      ) => Promise<void>,
    ) => {
      let queue = Promise.resolve();
      const emit = () => {
        if (stopped) return;
        const snapshot = currentSnapshot();
        queue = queue.then(() => listener({ kind: 'value', value: snapshot })).catch(() => undefined);
      };
      convWatch.start(async (call) => {
        if (call.kind !== 'value') return;
        latestConv = call.value;
        emit();
      });
      docWatch?.start(async (call) => {
        if (call.kind !== 'value') return;
        if (!call.retired) {
          latestSession = JSON.parse(JSON.stringify(call.value)) as SessionState;
          emit();
        } else {
          await stop();
        }
      });
      void convWatch.closed.then((end) => {
        if (!stopped) {
          stopped = true;
          void docWatch?.stop();
          settleClosed(end);
        }
      });
    };

    return {
      get value() {
        return currentSnapshot();
      },
      start,
      stop,
      closed,
    };
  };

  const compare = async (leftId: string, rightId: string): Promise<SessionBranchComparison> => {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(leftId) || !/^[a-zA-Z0-9_-]{1,100}$/.test(rightId))
      throw new ApiError(400, 'Некорректный идентификатор ветки сессии.');
    if (leftId === rightId) throw new ApiError(400, 'Выберите две разные ветки сессии для сравнения.');

    const [leftSession, rightSession, leftView, rightView] = await Promise.all([
      get(leftId),
      get(rightId),
      contextView(leftId),
      contextView(rightId),
    ]);
    const [leftUsageDoc, rightUsageDoc] = await Promise.all([
      deps.harness.snapshot(UsageDoc, leftSession.conversationId as ConversationId, ctx),
      deps.harness.snapshot(UsageDoc, rightSession.conversationId as ConversationId, ctx),
    ]);

    let sharedPrefixCount = 0;
    const minLen = Math.min(leftView.entries.length, rightView.entries.length);
    while (sharedPrefixCount < minLen) {
      const a = leftView.entries[sharedPrefixCount];
      const b = rightView.entries[sharedPrefixCount];
      if (
        a.role !== b.role ||
        a.text !== b.text ||
        (a.toolName ?? '') !== (b.toolName ?? '') ||
        JSON.stringify(a.toolCalls ?? []) !== JSON.stringify(b.toolCalls ?? [])
      ) {
        break;
      }
      sharedPrefixCount += 1;
    }

    const buildMetrics = (
      session: SessionState,
      view: SessionContextView,
      usageDoc: UsageState | undefined,
    ): SessionBranchMetrics => {
      const toolCallCount = view.entries.reduce((sum, entry) => sum + (entry.toolCalls?.length ?? 0), 0);
      const inContextCount = view.entries.filter((entry) => entry.inContext).length;
      const lastAssistant = [...view.entries]
        .reverse()
        .find((entry) => entry.role === 'assistant' && entry.text.trim().length > 0);
      return {
        sessionId: session.id,
        title: session.title,
        ...(session.parentSessionId ? { parentSessionId: session.parentSessionId } : {}),
        ...(session.forkedAtEntryId ? { forkedAtEntryId: session.forkedAtEntryId } : {}),
        estimatedTokens: view.estimatedTokens,
        contextWindow: view.contextWindow,
        usage: sumConversationUsage(usageDoc),
        entryCount: view.entries.length,
        inContextCount,
        toolCallCount,
        readFiles: [...view.touchedFiles.read],
        modifiedFiles: [...view.touchedFiles.modified],
        lastOutput: (lastAssistant?.text ?? '').slice(0, 4000),
      };
    };

    const left = buildMetrics(leftSession, leftView, leftUsageDoc);
    const right = buildMetrics(rightSession, rightView, rightUsageDoc);

    const leftMod = new Set(left.modifiedFiles);
    const rightMod = new Set(right.modifiedFiles);
    const leftRead = new Set(left.readFiles);
    const rightRead = new Set(right.readFiles);

    return {
      left,
      right,
      sharedPrefixCount,
      divergedLeft: leftView.entries.slice(sharedPrefixCount),
      divergedRight: rightView.entries.slice(sharedPrefixCount),
      filesDiff: {
        modifiedOnlyLeft: left.modifiedFiles.filter((file) => !rightMod.has(file)),
        modifiedOnlyRight: right.modifiedFiles.filter((file) => !leftMod.has(file)),
        modifiedBoth: left.modifiedFiles.filter((file) => rightMod.has(file)),
        readOnlyLeft: left.readFiles.filter((file) => !rightRead.has(file)),
        readOnlyRight: right.readFiles.filter((file) => !leftRead.has(file)),
      },
      tokenDelta: right.usage.totalTokens - left.usage.totalTokens,
      costDelta: Number((right.usage.costTotal - left.usage.costTotal).toFixed(6)),
    };
  };

  return {
    list,
    get,
    create,
    update,
    remove,
    submitMessage,
    continueRun,
    abort,
    reset,
    fork,
    context: contextView,
    editContext,
    compact,
    decideTool,
    compare,
    watch,
  };
}
