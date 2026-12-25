import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BACKGROUND_CONTEXT, withoutAbortSignal } from '@earendil-works/chord/context';
import type { Context } from '@earendil-works/chord/context';
import type { Message } from '@earendil-works/pi-ai';
import type { Models } from '@earendil-works/pi-ai/models';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import { CodemodeSandbox } from '@earendil-works/pi-codemode';
import { obj, str } from '@earendil-works/pi-schema';
import {
  AssistantEntry,
  CompactionEntry,
  CompactionTask,
  configure,
  createRegistry,
  defineDoc,
  defineDocFamily,
  defineExtension,
  defineTask,
  defineTool,
  Harness,
  LiveDoc,
  ToolResultEntry,
  UsageDoc,
} from '@earendil-works/pi-durable';
import { createCodemodeExtension, type CodemodeToolDetails } from '@earendil-works/pi-durable/codemode';
import { createToolSearchExtension } from '@earendil-works/pi-durable/tool-search';
import type {
  CompactionInput,
  CompactionResult,
  CompactionSettings,
  ConversationId,
  EntryId,
  LiveState,
  TaskId,
  Tx,
  UsageState,
} from '@earendil-works/pi-durable';
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import type { CompactionStrategy } from '../shared/session.js';
import { buildHarnessBundle, generatePiExtensionTs } from '../shared/pi-export.js';
import {
  collectTransitiveGraphs,
  CONDITION_OPERATORS,
  EVAL_ASSERTION_TYPES,
  evaluateAgentReadiness,
  evaluateCondition,
  extractAgentRequirements,
  extractJsonCandidate,
  interpolate,
  isValidProviderId,
  isWithinScheduleWindow,
  parseCustomCompactionType,
  parseCustomMemoryType,
  parseDiagram,
  subworkflowToolName,
  validateJsonOutput,
  validateWorkflow,
} from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import type {
  AgentReadinessReport,
  CanvasNode,
  ConditionOperator,
  CustomCompactionTypeSpec,
  CustomMemoryTypeSpec,
  Diagram,
  EvalAssertionType,
  EvalBatchResult,
  EvalCase,
  EvalCaseResult,
  EvalModelOverride,
  KnowledgeDocSummary,
  Locale,
  McpServerStatus,
  ProviderAuthMethod,
  ProviderModelInfo,
  ProviderSummary,
  PublishedEndpoint,
  PublishEndpointResult,
  PublishedRunResponse,
  RunState,
  RuntimeHealth,
  SavedWorkflow,
  SessionMode,
  StepUsage,
  ToolCallTrace,
  ToolCatalogItem,
  WorkspaceExtensionStatus,
  WorkflowEvalSuite,
  WorkflowRevisionSnapshot,
  WorkflowSchedule,
} from '../shared/workflow.js';
import { FileCredentialStore } from './credentials.js';
import { createWorldviewStore } from './worldviews.js';
import {
  createWorldviewSessionExtension,
  createWorldviewSessionRuntime,
  type WorldviewSessionRuntime,
} from './session-worldview-runtime.js';
import { OpenAIAuth } from './openai-auth.js';
import { ProviderAuthManager } from './provider-auth.js';
import { createChannelManager } from './channels/manager.js';
import { createRuntimeChannelRunner } from './channels/runtime-runner.js';
import { createHubStore } from './channels/store.js';
import { ApiError } from './errors.js';
import { createPackService } from './packs.js';
import { currentLocale, runWithLocale, tr } from './locale.js';
import { applyDefaultModelFromEnv } from './default-model.js';
import { PI_DURABLE_VERSION } from './pi-version.js';
import { getDefaultModel } from '../shared/defaults.js';
import { createGraphEngine, reusableSteps } from './graph-engine.js';
import { generateWorkflowDraft } from './draft-generator.js';
import { createBuiltinTools, createKnowledgeStore, type LookupFn } from './tools.js';
import { createMcpBridge } from './mcp-bridge.js';
import { createExtensionLoader } from './extensions.js';
import {
  AgentCompactionDoc,
  buildCompactionSummary,
  type CompactionWorkflowRunner,
  createCodingExtension,
  createHarnessHooksExtension,
  createSessionManager,
  formatCompressorInput,
  GenerationGuardDoc,
  MAX_SUBWORKFLOW_DEPTH,
  resolveConversationTooling,
  SessionCtxDoc,
  SessionDoc,
  type SubworkflowContextState,
  SubworkflowCtxDoc,
} from './sessions.js';
import { extractFragment } from '../shared/fragments.js';
import type { WorkflowFragment } from '../shared/fragments.js';
import { createMemoryConnectionStore } from './memory-connections.js';
import {
  createMemoryEngine,
  MEMORY_TOOLS_EXTENSION,
  type MemoryBinding,
  MemoryBindingsDoc,
  withMemoryRun,
} from './memory-engine.js';
import { handlePublishedMcpRequest, type PublishedMcpDescriptor } from './published-mcp.js';
import { MODEL_ID_CHARS, RUN_INPUT_CHARS, STEP_TEXT_CHARS, STEPS_PER_RUN } from '../shared/limits.js';
export { ApiError } from './errors.js';

const context = BACKGROUND_CONTEXT;
type RunRef = {
  id: string;
  workflowId: string;
  sessionId?: string;
  conversationId: ConversationId;
  taskId: TaskId;
  requestId: string;
  revision: number;
  input: string;
  parentRunId?: string;
  restartNodeId?: string;
};
type WorkflowIndexItem = {
  id: string;
  title: string;
  nodeCount: number;
  revision: number;
  updatedAt: number;
};
type WorkspaceState = {
  workflows: SavedWorkflow[];
  workflowIndex?: WorkflowIndexItem[];
  runs: RunRef[];
  fragments?: WorkflowFragment[];
  sessionIndex?: string[];
  customMemoryTypes?: CustomMemoryTypeSpec[];
  customCompactionTypes?: CustomCompactionTypeSpec[];
};
export const WorkspaceDoc = defineDoc<WorkspaceState>({
  kind: 'weltsicht.workspace',
  version: 1,
  scope: 'session',
  initial: () => ({ workflows: [], workflowIndex: [], runs: [] }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 25,
});
export const WorkflowDoc = defineDocFamily<SavedWorkflow, string>({
  kind: 'weltsicht.workflow',
  version: 1,
  scope: 'session',
  family: true,
  initial: (id) => ({
    workflow: { version: 3, id, title: '', nodes: [], links: [] },
    revision: 0,
    updatedAt: 0,
  }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 10,
});
export const RunDoc = defineDoc<RunState>({
  kind: 'weltsicht.run',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({
    id: '',
    workflowId: '',
    title: '',
    revision: 0,
    status: 'running',
    input: '',
    output: '',
    error: '',
    steps: [],
    startedAt: 0,
    finishedAt: 0,
    taskId: '',
  }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 30,
});
export const EvalSuiteDoc = defineDocFamily<WorkflowEvalSuite, string>({
  kind: 'weltsicht.eval-suite',
  version: 1,
  scope: 'session',
  family: true,
  initial: (workflowId) => ({ workflowId, cases: [], batches: [] }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});
type WorkflowHistoryState = { workflowId: string; revisions: WorkflowRevisionSnapshot[] };
export const WorkflowHistoryDoc = defineDocFamily<WorkflowHistoryState, string>({
  kind: 'weltsicht.workflow-history',
  version: 1,
  scope: 'session',
  family: true,
  initial: (workflowId) => ({ workflowId, revisions: [] }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 10,
});
type StoredPublishedEndpoint = {
  slug: string;
  workflowId: string;
  title: string;
  pinnedRevision: number | null;
  requireAuth: boolean;
  tokenHash?: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  callCount: number;
  lastCalledAt?: number;
  triggerOperator?: ConditionOperator;
  triggerValue?: string;
  inputTemplate?: string;
};
type PublishedApiState = { endpoints: Record<string, StoredPublishedEndpoint> };
export const PublishedApiDoc = defineDoc<PublishedApiState>({
  kind: 'weltsicht.published-api',
  version: 1,
  scope: 'session',
  initial: () => ({ endpoints: {} }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});
type SchedulesState = { schedules: Record<string, WorkflowSchedule> };
export const ScheduleDoc = defineDoc<SchedulesState>({
  kind: 'weltsicht.schedules',
  version: 1,
  scope: 'session',
  initial: () => ({ schedules: {} }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
function hashBearerToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
function verifyBearerToken(token: string, expectedHash: string): boolean {
  if (!expectedHash) return false;
  const actual = createHash('sha256').update(token, 'utf8').digest();
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
function toPublicEndpoint(stored: StoredPublishedEndpoint, liveTitle?: string): PublishedEndpoint {
  return {
    slug: stored.slug,
    workflowId: stored.workflowId,
    title: liveTitle ?? stored.title,
    pinnedRevision: stored.pinnedRevision,
    requireAuth: stored.requireAuth,
    hasToken: Boolean(stored.tokenHash),
    enabled: stored.enabled,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    callCount: stored.callCount,
    ...(stored.lastCalledAt !== undefined ? { lastCalledAt: stored.lastCalledAt } : {}),
    ...(stored.triggerOperator !== undefined ? { triggerOperator: stored.triggerOperator } : {}),
    ...(stored.triggerValue !== undefined ? { triggerValue: stored.triggerValue } : {}),
    ...(stored.inputTemplate !== undefined ? { inputTemplate: stored.inputTemplate } : {}),
  };
}

type Values = { input: string; previous: string; context: string };
type NodeResult = {
  output: string;
  context: string;
  branch: string;
  usage?: StepUsage;
  toolCalls?: ToolCallTrace[];
  entryId?: number;
};
type NodeInput = {
  node: CanvasNode;
  values: Values;
  locale?: Locale;
  workflowId?: string;
  memoryBindings?: MemoryBinding[];
  runId?: string;
  compactionNode?: CanvasNode;
  sessionId?: string;
  sessionConversationId?: ConversationId;
  subworkflowContext?: SubworkflowContextState;
};
type NodePhase =
  | { phase: 'execute' }
  | {
      phase: 'agent';
      conversationId: ConversationId;
      sessionMode?: SessionMode;
      baselineUsage?: StepUsage;
      lastEntryIdBefore?: number;
    }
  | { phase: 'wake' }
  | {
      phase: 'compact';
      childTaskId: TaskId<CompactionResult>;
      sessionConversationId: ConversationId;
      strategy: CompactionStrategy;
      compactionWorkflowId: string;
      instructions: string;
    }
  | {
      phase: 'compactWorkflow';
      graphTaskId: TaskId<unknown>;
      graphConversationId: ConversationId;
      sessionConversationId: ConversationId;
      strategy: CompactionStrategy;
      compactionWorkflowId: string;
    };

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

async function completeNode(tx: Tx, conversationId: ConversationId, taskId: TaskId, result: NodeResult) {
  const run = await tx.doc(RunDoc, conversationId);
  const step = run.steps.find((s) => s.id === String(taskId));
  if (step) {
    step.status = 'completed';
    step.output = result.output;
    step.context = result.context;
    step.branch = result.branch;
    if (result.usage) step.usage = result.usage;
    if (result.toolCalls?.length) step.toolCalls = result.toolCalls;
    if (result.entryId) step.entryId = result.entryId;
    step.finishedAt = Date.now();
  }
  return { status: 'terminal' as const, outcome: { status: 'completed' as const, result } };
}

async function failNode(tx: Tx, conversationId: ConversationId, taskId: TaskId, message: string) {
  const run = await tx.doc(RunDoc, conversationId);
  const step = run.steps.find((s) => s.id === String(taskId));
  if (step && step.status !== 'completed') {
    step.status = 'failed';
    step.error = message;
    step.finishedAt = Date.now();
  }
  return { status: 'terminal' as const, outcome: { status: 'failed' as const, error: { message } } };
}

type MemoryEngineHandle = ReturnType<typeof createMemoryEngine>;
type MemoryRuntimeRef = {
  current?: MemoryEngineHandle & {
    onCycleComplete?: MemoryEngineHandle['runCycleComplete'];
  };
};
type GraphEngineTask = ReturnType<typeof createGraphEngine>;

export function createThinkingNode(
  memoryRef?: MemoryRuntimeRef,
  graphTaskRef?: { current?: GraphEngineTask },
) {
  return defineTask<NodeInput, NodePhase, NodeResult>({
    name: 'weltsicht.thinking-node',
    version: 2,
    migrate: (rawInput, rawCheckpoint) => ({
      input: rawInput as NodeInput,
      checkpoint: rawCheckpoint as NodePhase,
    }),
    initial: () => ({ phase: 'execute' }),
    phases: {
      execute: async (task, runtime, ctx) =>
        runWithLocale(task.input.locale, async () => {
          const { node, values } = task.input;
          if (node.type === 'agent') {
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
                const latestBefore = (
                  await tx.scanEntries({ conversationId: targetId, order: 'descending' }, 1)
                ).items[0];
                lastEntryIdBefore = latestBefore ? Number(latestBefore.id) : 0;
              } else if (mode === 'forked') {
                const sourceId = task.input.sessionConversationId!;
                const latest = (await tx.scanEntries({ conversationId: sourceId, order: 'descending' }, 1))
                  .items[0];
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
            return;
          }
          if (node.type === 'compact') {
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
                  ? configuredWorkflowId ||
                    activeSession?.compactionWorkflowId ||
                    ctxDoc.compactionWorkflowId ||
                    ''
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
            return;
          }
          if (node.type === 'wait') {
            await runtime.commit(async (tx) => {
              const run = await tx.doc(RunDoc, runtime.conversationId);
              const step = run.steps.find((s) => s.id === String(task.id));
              if (step) step.status = 'waiting';
              return {
                status: 'sleeping',
                until: runtime.now() + node.config.seconds * 1000,
                checkpoint: { phase: 'wake' },
              };
            }, ctx);
            return;
          }
          const result: NodeResult = { output: values.previous, context: values.context, branch: 'default' };
          if (node.type === 'input') result.output = values.input;
          if (node.type === 'context')
            result.context = [values.context, interpolate(node.config.text, values)]
              .filter(Boolean)
              .join('\n\n');
          if (node.type === 'output') result.output = interpolate(node.config.text, values);
          if (node.type === 'condition') {
            result.branch = String(
              evaluateCondition(node.config.operator, values[node.config.source], node.config.value),
            );
          }
          if (result.context.length > STEP_TEXT_CHARS || result.output.length > STEP_TEXT_CHARS)
            throw new Error(tr('Превышен лимит текста одного шага (100 000 символов).'));
          await runtime.commit((tx) => completeNode(tx, runtime.conversationId, task.id, result), ctx);
        }),
      agent: async (task, runtime, ctx) =>
        runWithLocale(task.input.locale, async () => {
          const childId = task.state.checkpoint.conversationId;
          const child = await runtime.conversation(childId, ctx);
          if (!child) throw new Error(tr('Не найдена сохранённая сессия AI-узла.'));
          const liveWatch = await runtime.watchDoc(LiveDoc, childId, ctx);
          let stopped = false;
          let lastSignature = '';
          let pendingCommit: Promise<void> = Promise.resolve();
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
                  output:
                    typeof slot.output === 'string'
                      ? slot.output.slice(0, 4000)
                      : (slot.summary?.error ?? ''),
                  ...(slot.summary?.isError || slot.diagnostics?.some((item) => item.severity === 'error')
                    ? { isError: true }
                    : {}),
                  ...(slot.summary?.durationMs !== undefined ? { durationMs: slot.summary.durationMs } : {}),
                });
              }
            }
            return traces;
          };
          const pushLive = (partial: string, tools: ToolCallTrace[]) => {
            const signature = `${partial}\0${JSON.stringify(tools)}`;
            if (
              (!partial && !tools.length) ||
              signature === lastSignature ||
              stopped ||
              runtime.signal.aborted
            )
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
            const recent = await tx.scanEntries({ conversationId: childId, order: 'descending' }, 200);
            const baselineEntryId = task.state.checkpoint.lastEntryIdBefore ?? 0;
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
        }),
      compact: async (task, runtime, ctx) =>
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
                (tx) =>
                  failNode(tx, runtime.conversationId, task.id, issues.map((i) => i.message).join('\n')),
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
                graphTaskRef?.current ?? ThinkingGraphWithPorts,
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
        }),
      compactWorkflow: async (task, runtime, ctx) =>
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
              active.entries.length && lastKept && lastKept.id !== active.entries[0].id
                ? lastKept.id
                : 'self';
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
        }),
      wake: (task, runtime, ctx) =>
        runtime.commit(
          (tx) =>
            completeNode(tx, runtime.conversationId, task.id, {
              output: task.input.values.previous,
              context: task.input.values.context,
              branch: 'default',
            }),
          ctx,
        ),
    },
    abort: (task, runtime, ctx) =>
      runtime.commit(async (tx) => {
        if (task.state.checkpoint.phase === 'agent' && task.state.checkpoint.sessionMode === 'shared') {
          const guard = await tx.doc(GenerationGuardDoc, task.state.checkpoint.conversationId);
          guard.active = false;
          const subCtx = await tx.doc(SubworkflowCtxDoc, task.state.checkpoint.conversationId);
          subCtx.ancestors = [];
          subCtx.depth = 0;
        }
        const run = await tx.doc(RunDoc, runtime.conversationId);
        const step = run.steps.find((s) => s.id === String(task.id));
        if (step && step.status !== 'completed') {
          step.status = 'aborted';
          step.finishedAt = Date.now();
        }
        return { status: 'terminal', outcome: { status: 'aborted' } };
      }, ctx),
  });
}

export const ThinkingNode = createThinkingNode();

type Token = { nodeId: string; values: Values };
type GraphInput = { graph: Diagram; input: string; locale?: Locale };
type GraphPhase =
  | { phase: 'dispatch'; queue: Token[]; count: number }
  | { phase: 'collect'; queue: Token[]; count: number; child: TaskId<NodeResult>; nodeId: string };
export const ThinkingGraph = defineTask<GraphInput, GraphPhase, string>({
  name: 'weltsicht.thinking-graph',
  version: 1,
  initial: ({ graph, input }) => ({
    phase: 'dispatch',
    queue: [
      {
        nodeId: graph.nodes.find((n) => n.type === 'input')!.id,
        values: { input, previous: input, context: '' },
      },
    ],
    count: 0,
  }),
  phases: {
    dispatch: async (task, runtime, ctx) =>
      runWithLocale(task.input.locale, async () => {
        const { queue, count } = task.state.checkpoint;
        await runtime.commit(async (tx) => {
          const run = await tx.doc(RunDoc, runtime.conversationId);
          if (!queue.length) {
            run.status = 'completed';
            run.finishedAt = runtime.now();
            return { status: 'terminal', outcome: { status: 'completed', result: run.output } };
          }
          if (count >= STEPS_PER_RUN) {
            run.status = 'failed';
            run.error = tr('Превышен лимит: 200 исполненных шагов за запуск.');
            run.finishedAt = runtime.now();
            return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
          }
          const next = queue[0];
          const node = task.input.graph.nodes.find((n) => n.id === next.nodeId)!;
          const child = await tx.createTask(
            ThinkingNode,
            {
              node,
              values: next.values,
              ...(task.input.locale ? { locale: task.input.locale } : {}),
            },
            { ownership: { kind: 'task', taskId: task.id } },
          );
          run.steps.push({
            id: String(child),
            nodeId: node.id,
            label: node.label,
            type: node.type,
            status: 'running',
            input:
              node.type === 'agent' ? interpolate(node.config.prompt, next.values) : next.values.previous,
            output: '',
            context: next.values.context,
            instructions: node.type === 'agent' ? node.config.instructions : '',
            branch: '',
            error: '',
            startedAt: runtime.now(),
            finishedAt: 0,
          });
          return {
            status: 'waiting',
            checkpoint: { phase: 'collect', queue, count: count + 1, child, nodeId: node.id },
            on: [child],
            policy: 'allSettled',
          };
        }, ctx);
      }),
    collect: async (task, runtime, ctx) =>
      runWithLocale(task.input.locale, async () => {
        const { child, queue, count, nodeId } = task.state.checkpoint;
        const [outcome] = await runtime.outcomes([child], ctx);
        await runtime.commit(async (tx) => {
          const run = await tx.doc(RunDoc, runtime.conversationId);
          if (outcome.status !== 'completed') {
            const error =
              'error' in outcome
                ? tr(outcome.error?.message ?? `Шаг завершён: ${outcome.status}`)
                : tr(`Шаг завершён: ${outcome.status}`);
            run.status = 'failed';
            run.error = error;
            run.finishedAt = runtime.now();
            const step = run.steps.find((s) => s.id === String(child));
            if (step) {
              step.status = 'failed';
              step.error = error;
              step.finishedAt = runtime.now();
            }
            return { status: 'terminal', outcome: { status: 'failed', error: { message: error } } };
          }
          const result = outcome.result;
          const node = task.input.graph.nodes.find((n) => n.id === nodeId)!;
          if (node.type === 'output') run.output = [run.output, result.output].filter(Boolean).join('\n\n');
          const successors = task.input.graph.links
            .filter((l) => l.from === nodeId && l.output === result.branch)
            .map((l) => ({
              nodeId: l.to,
              values: { input: task.input.input, previous: result.output, context: result.context },
            }));
          return {
            status: 'running',
            checkpoint: { phase: 'dispatch', count, queue: [...queue.slice(1), ...successors] },
          };
        }, ctx);
      }),
  },
  abort: (_task, runtime, ctx) =>
    runtime.commit(async (tx) => {
      const run = await tx.doc(RunDoc, runtime.conversationId);
      run.status = 'aborted';
      run.finishedAt = runtime.now();
      return { status: 'terminal', outcome: { status: 'aborted' } };
    }, ctx),
});

export const ThinkingGraphWithPorts = createGraphEngine(RunDoc, ThinkingNode);

const POPULAR_PROVIDERS = [
  'openai',
  'anthropic',
  'google',
  'github-copilot',
  'openrouter',
  'deepseek',
  'groq',
  'mistral',
  'xai',
  'openai-codex',
  'google-vertex',
  'amazon-bedrock',
  'azure',
];

export async function openRuntime(
  database: string,
  injectedModels?: Models,
  options?: {
    fetchImpl?: typeof fetch;
    lookupImpl?: LookupFn;
    compaction?: CompactionSettings;
    scheduleTickMs?: number;
  },
) {
  applyDefaultModelFromEnv();
  const credentials = await FileCredentialStore.open(`${database}.auth`);
  const deviceId = await credentials.deviceId();
  const models = injectedModels ?? builtinModels({ credentials });
  const auth = new OpenAIAuth(models, credentials, deviceId);
  const providerAuth = new ProviderAuthManager(models, credentials, deviceId, auth);
  const knowledge = createKnowledgeStore(`${database}.knowledge`);
  const memoryConnections = createMemoryConnectionStore(`${database}.memory-connections.json`, {
    lookupImpl: options?.lookupImpl,
  });
  await memoryConnections.reload();
  const worldviews = createWorldviewStore(`${database}.worldviews.sqlite`, options);
  const builtinTools = createBuiltinTools(knowledge, options);
  const harnessRef: { current?: Harness } = {};
  const compactionRunnerRef: { current?: CompactionWorkflowRunner } = {};
  const memoryEngineRef: MemoryRuntimeRef = {};
  const memoryEngine = createMemoryEngine({
    wikiRoot: `${database}.wiki`,
    harnessRef,
    knowledge,
    getConnection: (id) => memoryConnections.getConfig(id),
    fetchImpl: options?.fetchImpl,
    runDoc: RunDoc,
    runConversationFor: async (runId) => {
      const harness = harnessRef.current;
      if (!harness) return undefined;
      const state = await harness.snapshot(WorkspaceDoc, context);
      return state?.runs.find((item) => item.id === runId)?.conversationId;
    },
  });
  memoryEngineRef.current = {
    ...memoryEngine,
    onCycleComplete: (graph, run, cycleCtx) => memoryEngine.runCycleComplete(graph, run, cycleCtx),
  };
  const preCompactFlushRef: {
    current?: (
      bindings: readonly MemoryBinding[],
      scopeFallback: string,
      summaryText: string,
      flushCtx: Context,
    ) => Promise<void>;
  } = {
    current: (bindings, scope, summaryText, flushCtx) =>
      memoryEngine.flushPreCompaction(bindings, scope, summaryText, flushCtx),
  };
  const graphTaskRef: { current?: GraphEngineTask } = {};
  const runtimeThinkingNode = createThinkingNode(memoryEngineRef, graphTaskRef);
  const runtimeThinkingGraphWithPorts = createGraphEngine(RunDoc, runtimeThinkingNode, memoryEngineRef);
  graphTaskRef.current = runtimeThinkingGraphWithPorts;
  const codemodeSandbox = new CodemodeSandbox();
  const codemodeExtension = createCodemodeExtension({ sandbox: codemodeSandbox, models: false });
  const toolSearchExtension = createToolSearchExtension();
  const registry = createRegistry();
  registry.install(
    defineExtension({
      name: 'weltsicht',
      tools: builtinTools,
      tasks: [runtimeThinkingNode, ThinkingGraph, runtimeThinkingGraphWithPorts],
    }),
  );
  registry.install(createCodingExtension());
  registry.install(memoryEngine.extension);
  registry.install(codemodeExtension);
  registry.install(toolSearchExtension);
  const worldviewSessionsRef: { current?: WorldviewSessionRuntime } = {};
  // Registered first: its sliding decision must win over the default session summary.
  registry.install(createWorldviewSessionExtension(worldviewSessionsRef));
  registry.install(createHarnessHooksExtension(harnessRef, compactionRunnerRef, preCompactFlushRef));
  const harness = await Harness.open(
    await openNodeSqliteStorage(database),
    {
      models,
      registry,
      env: (target) => (target.cwd ? new NodeExecutionEnv({ cwd: target.cwd }) : undefined),
      ...(options?.compaction ? { settings: { compaction: options.compaction } } : {}),
      onReport: (report) => console.error(`Pi Durable: ${report.kind}`),
    },
    context,
  );
  harnessRef.current = harness;
  await harness.commit(async (tx) => {
    const state = await tx.doc(WorkspaceDoc);
    state.workflowIndex ??= [];
    if (state.workflows.length > 0) {
      for (const legacy of state.workflows) {
        const parsed = parseDiagram(legacy.workflow);
        const saved: SavedWorkflow = {
          workflow: parsed,
          revision: legacy.revision,
          updatedAt: legacy.updatedAt,
        };
        const doc = await tx.doc(WorkflowDoc, parsed.id, parsed.id);
        Object.assign(doc, saved);
        if (!state.workflowIndex.some((item) => item.id === parsed.id)) {
          state.workflowIndex.push({
            id: parsed.id,
            title: parsed.title,
            nodeCount: parsed.nodes.length,
            revision: saved.revision,
            updatedAt: saved.updatedAt,
          });
        }
      }
      state.workflows = [];
    }
  }, context);
  const mcp = createMcpBridge(`${database}.mcp.json`, registry);
  await mcp.reload();
  const extensions = createExtensionLoader(registry);
  const workspace = async () => (await harness.snapshot(WorkspaceDoc, context))!;
  const getRunRef = async (runId: string) => {
    const ref = (await workspace()).runs.find((r) => r.id === runId);
    if (!ref) throw new ApiError(404, 'Запуск не найден.');
    return ref;
  };
  const providers = async (): Promise<ProviderSummary[]> => {
    const stored = new Map((await credentials.list()).map((item) => [item.providerId, item.type]));
    const items = await Promise.all(
      models.getProviders().map(async (provider): Promise<ProviderSummary> => {
        const storedCredential = stored.get(provider.id) ?? null;
        if (provider.id === 'openai') {
          const openai = await auth.status();
          return {
            id: provider.id,
            name: provider.name,
            configured: openai.connected,
            method: openai.method,
            storedCredential: openai.storedCredential ?? storedCredential,
            supportsOAuth: Boolean(provider.auth.oauth),
            ...(provider.auth.oauth?.name ? { oauthName: provider.auth.oauth.name } : {}),
            supportsApiKey: Boolean(provider.auth.apiKey),
            modelCount: provider.getModels().length,
          };
        }
        const check = await models.checkAuth(provider.id).catch(() => undefined);
        const method: ProviderAuthMethod =
          check?.type === 'oauth' ? 'oauth' : check?.type === 'api_key' ? 'api_key' : 'none';
        return {
          id: provider.id,
          name: provider.name,
          configured: method !== 'none',
          method,
          storedCredential,
          supportsOAuth: Boolean(provider.auth.oauth),
          ...(provider.auth.oauth?.name ? { oauthName: provider.auth.oauth.name } : {}),
          supportsApiKey: Boolean(provider.auth.apiKey),
          modelCount: provider.getModels().length,
        };
      }),
    );
    return items.sort((a, b) => {
      if (a.configured !== b.configured) return Number(b.configured) - Number(a.configured);
      const aRank = POPULAR_PROVIDERS.indexOf(a.id);
      const bRank = POPULAR_PROVIDERS.indexOf(b.id);
      if (aRank !== -1 || bRank !== -1) {
        if (aRank === -1) return 1;
        if (bRank === -1) return -1;
        return aRank - bRank;
      }
      return a.name.localeCompare(b.name);
    });
  };
  const providerModels = async (providerId: string): Promise<ProviderModelInfo[]> => {
    if (!isValidProviderId(providerId) || !models.getProvider(providerId))
      throw new ApiError(404, 'Неизвестный провайдер.');
    const catalog = models.getModels(providerId);
    const availableIds = new Set((await models.getAvailable(providerId).catch(() => [])).map((m) => m.id));
    return catalog
      .map((model) => ({
        id: model.id,
        name: model.name,
        provider: model.provider,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        reasoning: model.reasoning,
        available: availableIds.has(model.id),
      }))
      .sort((a, b) => Number(b.available) - Number(a.available));
  };
  const health = async (): Promise<RuntimeHealth> => {
    const all = await providers();
    const byId = new Map(all.map((item) => [item.id, item]));
    const summary: RuntimeHealth['providers'] = [];
    for (const requiredId of ['openai', 'anthropic']) {
      const item = byId.get(requiredId);
      summary.push(
        item
          ? { id: item.id, configured: item.configured, method: item.method }
          : { id: requiredId, configured: false, method: 'none' },
      );
    }
    for (const item of all) {
      if (item.id !== 'openai' && item.id !== 'anthropic' && item.configured)
        summary.push({ id: item.id, configured: true, method: item.method });
    }
    return {
      runtime: 'pi-durable',
      version: PI_DURABLE_VERSION,
      storage: 'sqlite',
      providers: summary,
      defaultModel: getDefaultModel(),
    };
  };
  const startRun = async (
    workflowId: string,
    revision: number,
    input: string,
    requestId: string,
    replay?: { runId: string; nodeId: string },
    sessionLink?: { sessionId: string; sessionConversationId: ConversationId },
    options?: {
      allowPinnedRevision?: boolean;
      modelOverride?: EvalModelOverride;
      subworkflowContext?: SubworkflowContextState;
    },
  ): Promise<RunState> => {
    if (options?.modelOverride) {
      if (
        !isValidProviderId(options.modelOverride.provider) ||
        !options.modelOverride.model.trim() ||
        options.modelOverride.model.length > MODEL_ID_CHARS
      ) {
        throw new ApiError(400, 'Некорректная модель переопределения прогона.');
      }
    }
    const providerStatus = !injectedModels ? await health() : null;
    let ref!: RunRef;
    await harness.commit(async (tx) => {
      const state = await tx.doc(WorkspaceDoc);
      state.workflowIndex ??= [];
      const existing = state.runs.find((r) => r.workflowId === workflowId && r.requestId === requestId);
      if (existing) {
        if (
          existing.input !== input ||
          existing.revision !== revision ||
          existing.parentRunId !== replay?.runId ||
          existing.restartNodeId !== replay?.nodeId ||
          existing.sessionId !== sessionLink?.sessionId
        )
          throw new ApiError(409, 'Этот идентификатор запуска уже использован с другими данными.');
        ref = { ...existing };
        return;
      }
      const indexed = state.workflowIndex.find((w) => w.id === workflowId);
      if (!indexed) throw new ApiError(404, 'Сначала сохраните граф.');
      let graph: Diagram;
      if (indexed.revision !== revision) {
        if (!options?.allowPinnedRevision)
          throw new ApiError(409, 'Версия графа изменилась. Сохраните текущий черновик.');
        const historyDoc = await tx.doc(WorkflowHistoryDoc, workflowId, workflowId);
        const snap = historyDoc.revisions?.find((item) => item.revision === revision)?.workflow;
        if (!snap) throw new ApiError(404, 'Закреплённая версия графа не найдена в истории.');
        graph = parseDiagram(JSON.parse(JSON.stringify(snap)));
      } else {
        const saved = await tx.doc(WorkflowDoc, workflowId, workflowId);
        if (saved.revision !== revision)
          throw new ApiError(409, 'Версия графа изменилась. Сохраните текущий черновик.');
        graph = parseDiagram(JSON.parse(JSON.stringify(saved.workflow)));
      }
      if (options?.modelOverride) {
        const overrideProvider = options.modelOverride.provider;
        const overrideModel = options.modelOverride.model.trim();
        for (const node of graph.nodes) {
          if (node.type === 'agent') {
            node.config.provider = overrideProvider;
            node.config.model = overrideModel;
          }
        }
      }
      const issues = validateWorkflow(graph);
      if (issues.length) throw new ApiError(422, issues.map((i) => i.message).join('\n'));
      let reused: RunState['steps'] = [];
      if (replay) {
        const parent = state.runs.find((item) => item.id === replay.runId && item.workflowId === workflowId);
        if (!parent) throw new ApiError(404, 'Исходный запуск не найден.');
        const source = await tx.doc(RunDoc, parent.conversationId);
        if (source.status === 'running' || source.status === 'waiting')
          throw new ApiError(409, 'Дождитесь завершения или остановите исходный запуск.');
        if (source.input !== input) throw new ApiError(409, 'Для повтора используется исходная задача.');
        try {
          reused = reusableSteps(graph, JSON.parse(JSON.stringify(source)) as RunState, replay.nodeId);
        } catch (error) {
          throw new ApiError(422, error instanceof Error ? error.message : 'Повтор недоступен.');
        }
      }
      if (!injectedModels)
        for (const node of graph.nodes.filter(
          (n) => n.type === 'agent' && !reused.some((step) => step.nodeId === n.id),
        )) {
          if (!models.getProvider(node.config.provider))
            throw new ApiError(422, `Неизвестный провайдер: ${node.config.provider}.`);
          if (!providerStatus?.providers.find((p) => p.id === node.config.provider)?.configured)
            throw new ApiError(
              422,
              node.config.provider === 'openai'
                ? 'Подключите ChatGPT через настройки OpenAI или задайте OPENAI_API_KEY в серверном .env.'
                : node.config.provider === 'anthropic'
                  ? 'Добавьте ANTHROPIC_API_KEY в серверный .env.'
                  : `Настройте доступ для провайдера ${node.config.provider} (API-ключ в .env или OAuth).`,
            );
        }
      const effectiveSubCtx: SubworkflowContextState = options?.subworkflowContext ?? {
        ancestors: [workflowId],
        depth: 0,
      };
      const conversation = await tx.createConversation({ ownership: { kind: 'ownerless' } });
      const taskId = await tx.createTask(
        runtimeThinkingGraphWithPorts,
        {
          graph,
          input,
          reused,
          locale: currentLocale(),
          subworkflowContext: effectiveSubCtx,
          ...(sessionLink
            ? { sessionId: sessionLink.sessionId, sessionConversationId: sessionLink.sessionConversationId }
            : {}),
        },
        { ownership: { kind: 'conversation' }, conversationId: conversation.id },
      );
      ref = {
        id: crypto.randomUUID(),
        workflowId,
        ...(sessionLink ? { sessionId: sessionLink.sessionId } : {}),
        conversationId: conversation.id,
        taskId,
        requestId,
        revision,
        input,
        ...(replay ? { parentRunId: replay.runId, restartNodeId: replay.nodeId } : {}),
      };
      const run = await tx.doc(RunDoc, conversation.id);
      Object.assign(run, {
        id: ref.id,
        workflowId,
        ...(sessionLink ? { sessionId: sessionLink.sessionId } : {}),
        title: graph.title,
        revision,
        input,
        startedAt: Date.now(),
        taskId: String(taskId),
        graph,
        steps: reused,
        decisions: [],
        pending: null,
        ...(replay ? { parentRunId: replay.runId, restartNodeId: replay.nodeId } : {}),
      });
      state.runs.push(ref);
      if (sessionLink) {
        const sessionDoc = await tx.doc(SessionDoc, sessionLink.sessionId, sessionLink.sessionId);
        if (sessionDoc.conversationId) {
          sessionDoc.runIds ??= [];
          if (!sessionDoc.runIds.includes(ref.id)) sessionDoc.runIds.push(ref.id);
          sessionDoc.updatedAt = Date.now();
        }
      }
      const workflowRuns = state.runs.filter((item) => item.workflowId === workflowId);
      if (workflowRuns.length > 200) {
        const drop = new Set<string>();
        for (const old of workflowRuns.slice(0, workflowRuns.length - 200)) {
          const oldRun = await tx.doc(RunDoc, old.conversationId);
          if (!['running', 'waiting'].includes(oldRun.status)) drop.add(old.id);
        }
        if (drop.size) state.runs = state.runs.filter((item) => !drop.has(item.id));
      }
    }, context);
    harness.resume();
    return (await harness.snapshot(RunDoc, ref.conversationId, context))!;
  };
  const WORKFLOW_TOOLS_EXTENSION = 'weltsicht-workflows';
  const syncWorkflowTools = async (): Promise<void> => {
    const index = (await workspace()).workflowIndex ?? [];
    const docs = await Promise.all(index.map((item) => harness.snapshot(WorkflowDoc, item.id, context)));
    const tools = [];
    for (const saved of docs) {
      if (!saved || !saved.revision) continue;
      const wf = JSON.parse(JSON.stringify(saved.workflow)) as Diagram;
      const toolName = subworkflowToolName(wf.id);
      if (toolName.length > 120) continue;
      if (wf.nodes.some((n) => n.type === 'approval' && n.config.seconds === 0)) continue;
      const targetWorkflowId = wf.id;
      const description =
        `Запустить сохранённый граф Weltsicht «${wf.title || wf.id}» (узлов: ${wf.nodes.length}).`.slice(
          0,
          500,
        );
      tools.push(
        defineTool({
          name: toolName,
          description,
          parameters: obj({
            input: str({ description: 'Входная задача или запрос для дочернего графа-агента.' }),
          }),
          replay: 'unsafe',
          outputLimits: { maxBytes: 32_000, maxLines: 800, retain: 'head' },
          execute: async (args, api, toolCtx) => {
            const taskInput = typeof args.input === 'string' ? args.input : '';
            if (!taskInput.trim() || taskInput.length > RUN_INPUT_CHARS) {
              return {
                isError: true,
                output: [{ type: 'text', text: tr('Укажите входной текст до 20 000 символов.') }],
              };
            }
            const subCtx = await api.snapshot(SubworkflowCtxDoc, api.conversationId, toolCtx);
            const ancestors = [...(subCtx?.ancestors ?? [])];
            const depth = subCtx?.depth ?? 0;
            if (ancestors.includes(targetWorkflowId)) {
              return {
                isError: true,
                output: [
                  {
                    type: 'text',
                    text: tr(
                      `Обнаружен рекурсивный вызов графа-агента (${[...ancestors, targetWorkflowId].join(' → ')}).`,
                    ),
                  },
                ],
              };
            }
            if (depth >= MAX_SUBWORKFLOW_DEPTH) {
              return {
                isError: true,
                output: [
                  {
                    type: 'text',
                    text: tr(
                      `Превышена максимальная глубина вложенных графов-агентов (${MAX_SUBWORKFLOW_DEPTH}).`,
                    ),
                  },
                ],
              };
            }
            const latestSaved = await harness.snapshot(
              WorkflowDoc,
              targetWorkflowId,
              withoutAbortSignal(toolCtx),
            );
            if (!latestSaved || !latestSaved.revision) {
              return {
                isError: true,
                output: [{ type: 'text', text: tr(`Дочерний граф «${targetWorkflowId}» не найден.`) }],
              };
            }
            if (latestSaved.workflow.nodes.some((n) => n.type === 'approval' && n.config.seconds === 0)) {
              return {
                isError: true,
                output: [
                  {
                    type: 'text',
                    text: tr(
                      'Нельзя вызвать граф с интерактивным подтверждением без таймаута как инструмент.',
                    ),
                  },
                ],
              };
            }
            try {
              const started = await startRun(
                targetWorkflowId,
                latestSaved.revision,
                taskInput,
                `subwf-${api.taskId}-${crypto.randomUUID()}`,
                undefined,
                undefined,
                {
                  subworkflowContext: {
                    ancestors: [...ancestors, targetWorkflowId],
                    depth: depth + 1,
                  },
                },
              );
              const ref = await getRunRef(started.id);
              const onAbort = () => {
                void harness.abortTask(ref.taskId, withoutAbortSignal(toolCtx)).catch(() => undefined);
              };
              if (toolCtx.abortSignal?.aborted) onAbort();
              else toolCtx.abortSignal?.addEventListener('abort', onAbort, { once: true });
              try {
                if (
                  started.status !== 'completed' &&
                  started.status !== 'failed' &&
                  started.status !== 'aborted'
                ) {
                  await harness.waitForTask(ref.taskId, toolCtx);
                }
              } finally {
                toolCtx.abortSignal?.removeEventListener('abort', onAbort);
              }
              const finalRun = await harness.snapshot(
                RunDoc,
                ref.conversationId,
                withoutAbortSignal(toolCtx),
              );
              if (finalRun?.status === 'completed') {
                return {
                  output: [{ type: 'text', text: finalRun.output || tr('(пустой результат)') }],
                };
              }
              return {
                isError: true,
                output: [
                  {
                    type: 'text',
                    text: tr(
                      finalRun?.error ||
                        `Дочерний граф «${targetWorkflowId}» завершился со статусом ${finalRun?.status ?? 'unknown'}.`,
                    ),
                  },
                ],
              };
            } catch (error) {
              return {
                isError: true,
                output: [
                  {
                    type: 'text',
                    text: tr(
                      error instanceof Error
                        ? error.message
                        : `Ошибка запуска дочернего графа «${targetWorkflowId}».`,
                    ),
                  },
                ],
              };
            }
          },
        }),
      );
    }
    registry.uninstall({ name: WORKFLOW_TOOLS_EXTENSION });
    if (tools.length > 0) {
      registry.install(
        defineExtension({
          name: WORKFLOW_TOOLS_EXTENSION,
          namespace: {
            name: 'workflows',
            description: 'Сохранённые графы-агенты Weltsicht',
          },
          tools,
        }),
      );
    }
  };
  await syncWorkflowTools();
  const runCompactionWorkflow: CompactionWorkflowRunner = async (
    workflowId: string,
    messages: readonly Message[],
    instructions: string | undefined,
    runCtx: Context,
  ): Promise<string> => {
    const indexed = (await workspace()).workflowIndex?.find((item) => item.id === workflowId);
    const saved = indexed ? await harness.snapshot(WorkflowDoc, workflowId, runCtx) : undefined;
    if (!indexed || !saved || saved.revision < 1) {
      throw new ApiError(404, 'Граф-компрессор не найден. Сохраните его в библиотеке.');
    }
    const graph = parseDiagram(saved.workflow);
    const issues = validateWorkflow(graph);
    if (issues.length) throw new ApiError(422, issues.map((i) => i.message).join('\n'));
    if (graph.nodes.some((n) => n.type === 'approval')) {
      throw new ApiError(422, 'Граф-компрессор не может содержать узлы подтверждения человеком.');
    }
    const input = formatCompressorInput(messages, instructions);
    const started = await startRun(workflowId, saved.revision, input, `compact-${crypto.randomUUID()}`);
    const ref = await getRunRef(started.id);
    const onAbort = () => {
      void harness.abortTask(ref.taskId, withoutAbortSignal(runCtx)).catch(() => undefined);
    };
    if (runCtx.abortSignal?.aborted) onAbort();
    else runCtx.abortSignal?.addEventListener('abort', onAbort, { once: true });
    try {
      await harness.waitForTask(ref.taskId, runCtx);
    } finally {
      runCtx.abortSignal?.removeEventListener('abort', onAbort);
    }
    const finalRun = await harness.snapshot(RunDoc, ref.conversationId, withoutAbortSignal(runCtx));
    if (!finalRun || finalRun.status !== 'completed' || !finalRun.output.trim()) {
      throw new Error(finalRun?.error || 'Граф-компрессор завершился без текстового резюме.');
    }
    return finalRun.output.trim();
  };
  compactionRunnerRef.current = runCompactionWorkflow;
  const sessions = createSessionManager({
    harness,
    models,
    registry,
    workspaceDoc: WorkspaceDoc,
    runCompactionWorkflow,
    codemodeExtension,
    toolSearchExtension,
    ...(options?.compaction ? { compactionSettings: options.compaction } : {}),
    context,
    loadWorldview: (id) => worldviews.get(id).worldview,
    listMemoryConnections: () => memoryConnections.status(),
  });
  worldviewSessionsRef.current = createWorldviewSessionRuntime({
    harness,
    models,
    memory: memoryEngine,
    conversationIds: async () => (await sessions.list()).map((item) => item.conversationId),
  });
  harness.resume();
  const startSessionTurn = async (
    sessionId: string,
    input: { input: string; workflowId?: string; revision?: number; requestId?: string },
  ): Promise<RunState> => {
    const session = await sessions.get(sessionId);
    const workflowId = input.workflowId || session.workflowId;
    if (!workflowId) throw new ApiError(400, 'Укажите сохранённый граф для запуска хода сессии.');
    const indexed = (await workspace()).workflowIndex?.find((item) => item.id === workflowId);
    if (!indexed) throw new ApiError(404, 'Сначала сохраните граф.');
    const revision = input.revision ?? indexed.revision;
    const requestId = input.requestId || crypto.randomUUID();
    return startRun(workflowId, revision, input.input, requestId, undefined, {
      sessionId: session.id,
      sessionConversationId: session.conversationId as ConversationId,
    });
  };
  const listPublishedEndpoints = async (): Promise<PublishedEndpoint[]> => {
    const index = (await workspace()).workflowIndex ?? [];
    const titles = new Map(index.map((item) => [item.id, item.title]));
    const pubSnapshot = await harness.snapshot(PublishedApiDoc, context);
    const endpoints = Object.values(pubSnapshot?.endpoints ?? {});
    return endpoints
      .map((ep) => toPublicEndpoint(ep, titles.get(ep.workflowId)))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  };
  const resolveAuthorizedPublishedEndpoint = async (
    rawSlug: string,
    authorization?: string,
  ): Promise<StoredPublishedEndpoint> => {
    const slug = rawSlug.trim().toLowerCase();
    if (!SLUG_RE.test(slug)) throw new ApiError(400, 'Некорректный адрес API (slug).');
    const pubSnapshot = await harness.snapshot(PublishedApiDoc, context);
    const ep = pubSnapshot?.endpoints?.[slug];
    if (!ep) throw new ApiError(404, 'Опубликованный endpoint не найден.');
    if (!ep.enabled) throw new ApiError(503, 'Опубликованный endpoint временно отключён.');
    if (ep.requireAuth) {
      const match = authorization?.match(/^Bearer\s+(.+)$/i);
      const token = match?.[1]?.trim() ?? '';
      if (!token || !verifyBearerToken(token, ep.tokenHash ?? '')) {
        throw new ApiError(401, 'Требуется корректный Bearer-токен в заголовке Authorization.');
      }
    }
    return JSON.parse(JSON.stringify(ep)) as StoredPublishedEndpoint;
  };
  const formatPublishedRun = (slug: string, rawRun: RunState): PublishedRunResponse => {
    const run = JSON.parse(JSON.stringify(rawRun)) as RunState;
    return {
      slug,
      runId: run.id,
      workflowId: run.workflowId,
      revision: run.revision,
      status: run.status,
      output: run.output,
      ...(run.error ? { error: run.error } : {}),
      ...(run.usage ? { usage: run.usage } : {}),
      ...(run.stopReason ? { stopReason: run.stopReason } : {}),
      steps: run.steps.map((step) => ({
        id: step.id,
        nodeId: step.nodeId,
        label: step.label,
        type: step.type,
        status: step.status,
        ...(step.iteration !== undefined ? { iteration: step.iteration } : {}),
        output: step.output,
        ...(step.error ? { error: step.error } : {}),
      })),
    };
  };
  const resolvePublishedWebhookInput = (
    ep: StoredPublishedEndpoint,
    raw: { input?: string; payload?: unknown },
  ): { resolvedInput: string; matched: boolean } => {
    const rawSource =
      raw.payload !== undefined
        ? typeof raw.payload === 'string'
          ? raw.payload
          : JSON.stringify(raw.payload)
        : (raw.input ?? '');
    if (ep.triggerValue?.trim()) {
      const matched = evaluateCondition(ep.triggerOperator ?? 'contains', rawSource, ep.triggerValue);
      if (!matched) return { resolvedInput: '', matched: false };
    }
    const baseInput = raw.input?.trim() ? raw.input : rawSource;
    const resolvedInput = ep.inputTemplate?.trim()
      ? ep.inputTemplate
          .replace(/\{\{\s*payload\s*\}\}/g, rawSource)
          .replace(/\{\{\s*input\s*\}\}/g, baseInput)
      : baseInput;
    return { resolvedInput, matched: true };
  };
  const launchPublishedRun = async (
    ep: StoredPublishedEndpoint,
    input: { input: string; requestId?: string },
  ): Promise<{ launched: RunState; ref: RunRef }> => {
    if (typeof input.input !== 'string' || !input.input.trim() || input.input.length > RUN_INPUT_CHARS) {
      throw new ApiError(400, 'Укажите входной текст до 20 000 символов.');
    }
    const requestId = input.requestId?.trim() || crypto.randomUUID();
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(requestId)) {
      throw new ApiError(400, 'Некорректный идентификатор запроса (requestId).');
    }
    let targetRevision = ep.pinnedRevision;
    if (targetRevision === null) {
      const indexed = (await workspace()).workflowIndex?.find((item) => item.id === ep.workflowId);
      if (!indexed) throw new ApiError(404, 'Связанный граф не найден.');
      targetRevision = indexed.revision;
    }
    const launched = await startRun(
      ep.workflowId,
      targetRevision,
      input.input,
      requestId,
      undefined,
      undefined,
      { allowPinnedRevision: ep.pinnedRevision !== null },
    );
    await harness.commit(async (tx) => {
      const pubDoc = await tx.doc(PublishedApiDoc);
      const current = pubDoc.endpoints?.[ep.slug];
      if (current) {
        current.callCount += 1;
        current.lastCalledAt = Date.now();
      }
    }, context);
    return { launched, ref: await getRunRef(launched.id) };
  };
  const invokePublished = async (
    rawSlug: string,
    input: {
      input?: string;
      payload?: unknown;
      requestId?: string;
      async?: boolean;
      authorization?: string;
    },
  ): Promise<{ statusCode: 200 | 202; body: PublishedRunResponse }> => {
    const ep = await resolveAuthorizedPublishedEndpoint(rawSlug, input.authorization);
    const { resolvedInput, matched } = resolvePublishedWebhookInput(ep, input);
    if (!matched) {
      return {
        statusCode: 200,
        body: {
          slug: ep.slug,
          runId: '',
          workflowId: ep.workflowId,
          revision: ep.pinnedRevision ?? 0,
          status: 'completed',
          output: '',
          skipped: true,
          skipReason: 'Событие отфильтровано условием webhook-триггера.',
          steps: [],
        },
      };
    }
    const { launched, ref } = await launchPublishedRun(ep, {
      input: resolvedInput,
      requestId: input.requestId,
    });
    if (input.async) {
      return { statusCode: 202, body: formatPublishedRun(ep.slug, launched) };
    }
    if (launched.status === 'completed' || launched.status === 'failed' || launched.status === 'aborted') {
      return { statusCode: 200, body: formatPublishedRun(ep.slug, launched) };
    }
    await harness.waitForTask(ref.taskId, context);
    const finalRun = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
    return { statusCode: 200, body: formatPublishedRun(ep.slug, finalRun) };
  };
  const activeScheduleRuns = new Set<string>();
  let closed = false;
  const executeScheduleById = async (
    scheduleId: string,
    throwIfRunning: boolean,
  ): Promise<{ schedule: WorkflowSchedule; run: RunState } | null> => {
    if (closed) return null;
    if (activeScheduleRuns.has(scheduleId)) {
      if (throwIfRunning) throw new ApiError(409, 'Этот запланированный запуск уже выполняется.');
      return null;
    }
    const schedSnap = await harness.snapshot(ScheduleDoc, context);
    const rawSched = schedSnap?.schedules?.[scheduleId];
    if (!rawSched) throw new ApiError(404, 'Расписание не найдено.');
    const schedule = JSON.parse(JSON.stringify(rawSched)) as WorkflowSchedule;
    activeScheduleRuns.add(scheduleId);
    try {
      const indexed = (await workspace()).workflowIndex?.find((item) => item.id === schedule.workflowId);
      if (!indexed) throw new ApiError(404, 'Связанный граф не найден.');
      const launched = await startRun(
        schedule.workflowId,
        indexed.revision,
        schedule.input,
        `sched-${crypto.randomUUID()}`,
      );
      const ref = await getRunRef(launched.id);
      if (launched.status !== 'completed' && launched.status !== 'failed' && launched.status !== 'aborted') {
        await harness.waitForTask(ref.taskId, context);
      }
      const finalRun = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
      const runCopy = JSON.parse(JSON.stringify(finalRun)) as RunState;
      let updatedSchedule!: WorkflowSchedule;
      await harness.commit(async (tx) => {
        const doc = await tx.doc(ScheduleDoc);
        const current = doc.schedules?.[scheduleId];
        if (!current) {
          updatedSchedule = {
            ...schedule,
            lastRunAt: Date.now(),
            lastRunId: runCopy.id,
            lastStatus: runCopy.status,
            ...(runCopy.error ? { lastError: runCopy.error } : {}),
            runCount: schedule.runCount + 1,
          };
          return;
        }
        const now = Date.now();
        current.lastRunAt = now;
        current.lastRunId = runCopy.id;
        current.lastStatus = runCopy.status;
        if (runCopy.error) current.lastError = runCopy.error;
        else delete current.lastError;
        current.runCount += 1;
        current.consecutiveFailures =
          runCopy.status === 'completed' ? 0 : (current.consecutiveFailures ?? 0) + 1;
        if (
          current.stopWhenOutputMatches?.trim() &&
          runCopy.status === 'completed' &&
          evaluateCondition(
            current.stopOutputOperator ?? 'contains',
            runCopy.output,
            current.stopWhenOutputMatches,
          )
        ) {
          current.enabled = false;
          current.stoppedReason = 'goal_reached';
        } else if (current.maxRuns && current.runCount >= current.maxRuns) {
          current.enabled = false;
          current.stoppedReason = 'max_runs';
        } else if (
          current.stopOnConsecutiveFailures &&
          current.consecutiveFailures >= current.stopOnConsecutiveFailures
        ) {
          current.enabled = false;
          current.stoppedReason = 'consecutive_failures';
        }
        current.nextRunAt = now + current.intervalMinutes * 60_000;
        current.updatedAt = now;
        updatedSchedule = JSON.parse(JSON.stringify(current)) as WorkflowSchedule;
      }, context);
      return { schedule: updatedSchedule, run: runCopy };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Ошибка запуска по расписанию.';
      await harness
        .commit(async (tx) => {
          const doc = await tx.doc(ScheduleDoc);
          const current = doc.schedules?.[scheduleId];
          if (!current) return;
          const now = Date.now();
          current.lastRunAt = now;
          current.lastError = message;
          current.consecutiveFailures = (current.consecutiveFailures ?? 0) + 1;
          if (
            current.stopOnConsecutiveFailures &&
            current.consecutiveFailures >= current.stopOnConsecutiveFailures
          ) {
            current.enabled = false;
            current.stoppedReason = 'consecutive_failures';
          }
          current.nextRunAt = now + current.intervalMinutes * 60_000;
          current.updatedAt = now;
        }, context)
        .catch(() => undefined);
      if (throwIfRunning) throw error;
      return null;
    } finally {
      activeScheduleRuns.delete(scheduleId);
    }
  };
  const tickSchedules = async (now = Date.now()): Promise<number> => {
    if (closed) return 0;
    const schedSnap = await harness.snapshot(ScheduleDoc, context);
    const due = (Object.values(schedSnap?.schedules ?? {}) as WorkflowSchedule[]).filter(
      (item) =>
        item.enabled &&
        item.nextRunAt <= now &&
        isWithinScheduleWindow(item, now) &&
        !activeScheduleRuns.has(item.id),
    );
    let executed = 0;
    for (const item of due) {
      if (closed) break;
      const result = await executeScheduleById(item.id, false).catch(() => null);
      if (result) executed += 1;
    }
    return executed;
  };
  const tickMs = options?.scheduleTickMs ?? 15_000;
  const scheduleTimer =
    tickMs > 0
      ? setInterval(() => {
          void tickSchedules().catch(() => undefined);
        }, tickMs)
      : undefined;
  scheduleTimer?.unref();
  const hubStore = createHubStore(`${database}.hub`);
  const channels = createChannelManager({
    store: hubStore,
    ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    runner: createRuntimeChannelRunner({
      workflow: async (workflowId) => {
        if (!(await workspace()).workflowIndex?.some((item) => item.id === workflowId)) return undefined;
        const saved = await harness.snapshot(WorkflowDoc, workflowId, context);
        return saved ? (JSON.parse(JSON.stringify(saved.workflow)) as Diagram) : undefined;
      },
      createSession: async (input) => (await sessions.create(input)).id,
      hasSession: async (sessionId) => Boolean((await workspace()).sessionIndex?.includes(sessionId)),
      startTurn: async (sessionId, workflowId, input) =>
        (await startSessionTurn(sessionId, { workflowId, input })).id,
      waitRun: async (runId) => {
        const ref = await getRunRef(runId);
        const before = await harness.snapshot(RunDoc, ref.conversationId, context);
        if (before?.status === 'running' || before?.status === 'waiting')
          await harness.waitForTask(ref.taskId, context);
        const run = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
        return { status: run.status, output: run.output, error: run.error };
      },
      stopRun: async (runId) => {
        await harness.abortTask((await getRunRef(runId)).taskId, context);
      },
    }),
  });

  const api = {
    harness,
    auth,
    providerAuth,
    providers,
    providerModels,
    preflightWorkflow: async (workflowId: string): Promise<AgentReadinessReport> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId)) {
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      }
      const index = (await workspace()).workflowIndex ?? [];
      if (!index.some((item) => item.id === workflowId)) {
        throw new ApiError(404, 'Граф не найден.');
      }
      const saved = await harness.snapshot(WorkflowDoc, workflowId, context);
      if (!saved || !saved.revision) {
        throw new ApiError(404, 'Граф не найден.');
      }
      const graph = parseDiagram(JSON.parse(JSON.stringify(saved.workflow)));
      const savedDocs = await Promise.all(
        index.map(async (item) => {
          const doc = item.id === workflowId ? saved : await harness.snapshot(WorkflowDoc, item.id, context);
          return doc?.revision ? parseDiagram(JSON.parse(JSON.stringify(doc.workflow))) : undefined;
        }),
      );
      const savedById = new Map(savedDocs.filter((d): d is Diagram => Boolean(d)).map((d) => [d.id, d]));
      const extraGraphs = collectTransitiveGraphs(graph, (id) => savedById.get(id));
      const providerList = injectedModels
        ? extractAgentRequirements(graph, extraGraphs).providers.map((id) => {
            const prov = models.getProvider(id);
            return { id, name: prov?.name ?? id, configured: Boolean(prov) };
          })
        : await providers();
      return evaluateAgentReadiness(graph, {
        providers: providerList,
        mcpServers: mcp.status(),
        memoryConnections: memoryConnections.status(),
        savedWorkflowIds: index.map((item) => item.id),
        extraGraphs,
      });
    },
    sessions,
    worldviews,
    startSessionTurn,
    health,
    getRunRef,
    memoryConnections: () => memoryConnections.status(),
    saveMemoryConnection: (
      id: string,
      input: { backend: unknown; url: string; namespace?: string; secret?: string },
    ) => memoryConnections.save(id, input),
    deleteMemoryConnection: (id: string) => memoryConnections.remove(id),
    customTypes: async (): Promise<{
      memoryTypes: CustomMemoryTypeSpec[];
      compactionTypes: CustomCompactionTypeSpec[];
    }> => {
      const state = await workspace();
      return {
        memoryTypes: JSON.parse(JSON.stringify(state.customMemoryTypes ?? [])) as CustomMemoryTypeSpec[],
        compactionTypes: JSON.parse(
          JSON.stringify(state.customCompactionTypes ?? []),
        ) as CustomCompactionTypeSpec[],
      };
    },
    saveCustomMemoryType: async (raw: unknown): Promise<CustomMemoryTypeSpec> => {
      let spec: CustomMemoryTypeSpec;
      try {
        spec = parseCustomMemoryType(raw);
      } catch (error) {
        throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный тип памяти.');
      }
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.customMemoryTypes ??= [];
        const idx = state.customMemoryTypes.findIndex((item) => item.id === spec.id);
        const now = Date.now();
        const saved: CustomMemoryTypeSpec = {
          ...spec,
          createdAt: idx >= 0 ? state.customMemoryTypes[idx].createdAt : now,
          updatedAt: now,
        };
        spec = saved;
        if (idx >= 0) state.customMemoryTypes[idx] = saved;
        else state.customMemoryTypes.push(saved);
      }, context);
      return JSON.parse(JSON.stringify(spec)) as CustomMemoryTypeSpec;
    },
    deleteCustomMemoryType: async (typeId: string): Promise<{ deleted: true; id: string }> => {
      const cleanId = typeId.trim();
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.customMemoryTypes = (state.customMemoryTypes ?? []).filter((item) => item.id !== cleanId);
      }, context);
      return { deleted: true, id: cleanId };
    },
    saveCustomCompactionType: async (raw: unknown): Promise<CustomCompactionTypeSpec> => {
      let spec: CustomCompactionTypeSpec;
      try {
        spec = parseCustomCompactionType(raw);
      } catch (error) {
        throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный тип сжатия.');
      }
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.customCompactionTypes ??= [];
        const idx = state.customCompactionTypes.findIndex((item) => item.id === spec.id);
        const now = Date.now();
        const saved: CustomCompactionTypeSpec = {
          ...spec,
          createdAt: idx >= 0 ? state.customCompactionTypes[idx].createdAt : now,
          updatedAt: now,
        };
        spec = saved;
        if (idx >= 0) state.customCompactionTypes[idx] = saved;
        else state.customCompactionTypes.push(saved);
      }, context);
      return JSON.parse(JSON.stringify(spec)) as CustomCompactionTypeSpec;
    },
    deleteCustomCompactionType: async (typeId: string): Promise<{ deleted: true; id: string }> => {
      const cleanId = typeId.trim();
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.customCompactionTypes = (state.customCompactionTypes ?? []).filter(
          (item) => item.id !== cleanId,
        );
      }, context);
      return { deleted: true, id: cleanId };
    },
    mcpStatus: (): McpServerStatus[] => mcp.status(),
    reloadMcp: (): Promise<McpServerStatus[]> => mcp.reload(),
    saveMcpServer: (name: string, input: { url: string; headers?: Record<string, string> }) =>
      mcp.saveServer(name, input),
    deleteMcpServer: (name: string) => mcp.removeServer(name),
    extensionsStatus: (): WorkspaceExtensionStatus[] => extensions.status(),
    loadExtensions: (cwd: string): Promise<WorkspaceExtensionStatus[]> => extensions.load(cwd),
    clearExtensions: (): WorkspaceExtensionStatus[] => extensions.clear(),
    exportSessionExtension: async (sessionId: string) => {
      const session = await sessions.get(sessionId);
      const indexed = (await workspace()).workflowIndex ?? [];
      let workflow: Diagram;
      if (session.workflowId) {
        const saved = indexed.some((item) => item.id === session.workflowId)
          ? await harness.snapshot(WorkflowDoc, session.workflowId, context)
          : undefined;
        if (!saved?.workflow) throw new ApiError(404, 'Связанный граф сессии не найден.');
        workflow = parseDiagram(saved.workflow);
      } else {
        const starter = templateDiagram('starter');
        starter.title = session.title;
        workflow = starter;
      }
      let compactionWorkflow: Diagram | undefined;
      if (session.compactionWorkflowId && indexed.some((item) => item.id === session.compactionWorkflowId)) {
        const savedComp = await harness.snapshot(WorkflowDoc, session.compactionWorkflowId, context);
        if (savedComp?.workflow) compactionWorkflow = parseDiagram(savedComp.workflow);
      }
      const bundle = buildHarnessBundle({ workflow, session, compactionWorkflow });
      const content = generatePiExtensionTs(bundle);
      const slug =
        (session.title || workflow.title)
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 48) || 'weltsicht-session';
      return { filename: `${slug}.pi-extension.ts`, content, bundle };
    },
    tools: (): ToolCatalogItem[] =>
      registry
        .snapshot()
        .tools()
        .filter(
          (entry) =>
            entry.extension.name !== 'codemode' &&
            entry.extension.name !== 'tool-search' &&
            entry.extension.name !== MEMORY_TOOLS_EXTENSION &&
            !entry.tool.name.startsWith('pi.codemode.'),
        )
        .map((entry) => ({
          name: entry.tool.name,
          description: tr(entry.tool.description),
          source:
            entry.extension.name === 'weltsicht-mcp' || entry.extension.name.startsWith('weltsicht-mcp:')
              ? 'mcp'
              : entry.extension.name === WORKFLOW_TOOLS_EXTENSION
                ? 'workflow'
                : entry.extension.name === 'weltsicht-coding'
                  ? 'coding'
                  : extensions.isWorkspaceExtension(entry.extension.name)
                    ? 'extension'
                    : 'builtin',
        })),
    listKnowledge: (): Promise<KnowledgeDocSummary[]> => knowledge.list(),
    saveKnowledge: (name: string, content: string): Promise<KnowledgeDocSummary> =>
      knowledge.save(name, content),
    deleteKnowledge: (name: string): Promise<void> => knowledge.remove(name),
    generateDraft: (input: { prompt: string; provider?: string; model?: string }) =>
      generateWorkflowDraft(harness, models, health, Boolean(injectedModels), {
        ...input,
        excludeExtensions: [codemodeExtension, toolSearchExtension, memoryEngine.extension],
      }),
    fragments: async () => (await workspace()).fragments ?? [],
    saveFragment: async (graph: Diagram, nodeIds: string[], title: string) => {
      let fragment: WorkflowFragment;
      try {
        fragment = extractFragment(parseDiagram(graph), nodeIds, title);
      } catch (error) {
        throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный приём.');
      }
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.fragments ??= [];
        if (state.fragments.length >= 200)
          throw new ApiError(422, 'Сохранено 200 приёмов. Удалите ненужные.');
        state.fragments.push(fragment);
      }, context);
      return fragment;
    },
    /** Adds or replaces a fragment by id (pack import). */
    importFragment: async (fragment: WorkflowFragment) => {
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.fragments ??= [];
        const index = state.fragments.findIndex((item) => item.id === fragment.id);
        if (index >= 0) state.fragments[index] = fragment;
        else if (state.fragments.length >= 200)
          throw new ApiError(422, 'Сохранено 200 приёмов. Удалите ненужные.');
        else state.fragments.push(fragment);
      }, context);
      return fragment;
    },
    deleteFragment: async (id: string) => {
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.fragments = (state.fragments ?? []).filter((fragment) => fragment.id !== id);
      }, context);
    },
    list: async (): Promise<SavedWorkflow[]> => {
      const index = (await workspace()).workflowIndex ?? [];
      const docs = await Promise.all(index.map((item) => harness.snapshot(WorkflowDoc, item.id, context)));
      return docs.flatMap((doc) => (doc ? [structuredClone(doc) as SavedWorkflow] : []));
    },
    save: async (workflow: Diagram, expectedRevision: number): Promise<SavedWorkflow> => {
      workflow = parseDiagram(workflow);
      let saved!: SavedWorkflow;
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.workflowIndex ??= [];
        const previous = state.workflowIndex.find((w) => w.id === workflow.id);
        if ((previous?.revision ?? 0) !== expectedRevision)
          throw new ApiError(
            409,
            'Граф изменён в другой вкладке. Откройте сохранённую версию или экспортируйте свой черновик.',
          );
        saved = { workflow, revision: expectedRevision + 1, updatedAt: Date.now() };
        const doc = await tx.doc(WorkflowDoc, workflow.id, workflow.id);
        Object.assign(doc, saved);
        const historyDoc = await tx.doc(WorkflowHistoryDoc, workflow.id, workflow.id);
        historyDoc.workflowId = workflow.id;
        historyDoc.revisions ??= [];
        historyDoc.revisions = [
          ...historyDoc.revisions.filter((item) => item.revision !== saved.revision),
          {
            revision: saved.revision,
            savedAt: saved.updatedAt,
            title: workflow.title,
            nodeCount: workflow.nodes.length,
            linkCount: workflow.links.length,
            workflow: structuredClone(workflow),
          },
        ].slice(-30);
        const entry: WorkflowIndexItem = {
          id: workflow.id,
          title: workflow.title,
          nodeCount: workflow.nodes.length,
          revision: saved.revision,
          updatedAt: saved.updatedAt,
        };
        if (previous) state.workflowIndex[state.workflowIndex.indexOf(previous)] = entry;
        else state.workflowIndex.push(entry);
      }, context);
      await syncWorkflowTools();
      return saved;
    },
    listRevisions: async (workflowId: string): Promise<WorkflowRevisionSnapshot[]> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId))
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      const indexed = (await workspace()).workflowIndex?.find((item) => item.id === workflowId);
      if (!indexed) throw new ApiError(404, 'Граф не найден.');
      const history = await harness.snapshot(WorkflowHistoryDoc, workflowId, context);
      if (history?.revisions?.length) {
        return [...history.revisions]
          .map((item) => JSON.parse(JSON.stringify(item)) as WorkflowRevisionSnapshot)
          .sort((a, b) => b.revision - a.revision);
      }
      const current = await harness.snapshot(WorkflowDoc, workflowId, context);
      if (!current || !current.revision) return [];
      return [
        {
          revision: current.revision,
          savedAt: current.updatedAt,
          title: current.workflow.title,
          nodeCount: current.workflow.nodes.length,
          linkCount: current.workflow.links.length,
          workflow: JSON.parse(JSON.stringify(current.workflow)) as Diagram,
        },
      ];
    },
    restoreRevision: async (
      workflowId: string,
      targetRevision: number,
      expectedRevision?: number,
    ): Promise<SavedWorkflow> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId))
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      if (!Number.isSafeInteger(targetRevision) || targetRevision <= 0)
        throw new ApiError(400, 'Некорректный номер версии графа.');
      let saved!: SavedWorkflow;
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.workflowIndex ??= [];
        const previous = state.workflowIndex.find((w) => w.id === workflowId);
        if (!previous) throw new ApiError(404, 'Граф не найден.');
        if (expectedRevision !== undefined && previous.revision !== expectedRevision) {
          throw new ApiError(409, 'Граф изменён в другой вкладке. Обновите историю перед откатом.');
        }
        const historyDoc = await tx.doc(WorkflowHistoryDoc, workflowId, workflowId);
        const currentDoc = await tx.doc(WorkflowDoc, workflowId, workflowId);
        const snap =
          historyDoc.revisions?.find((item) => item.revision === targetRevision)?.workflow ??
          (currentDoc.revision === targetRevision ? currentDoc.workflow : undefined);
        if (!snap) throw new ApiError(404, 'Указанная версия графа не найдена в истории.');
        const restoredWorkflow = parseDiagram(JSON.parse(JSON.stringify(snap)));
        saved = { workflow: restoredWorkflow, revision: previous.revision + 1, updatedAt: Date.now() };
        Object.assign(currentDoc, saved);
        historyDoc.workflowId = workflowId;
        historyDoc.revisions ??= [];
        const existingRevs = (
          JSON.parse(JSON.stringify(historyDoc.revisions)) as WorkflowRevisionSnapshot[]
        ).filter((item) => item.revision !== saved.revision);
        historyDoc.revisions = [
          ...existingRevs,
          {
            revision: saved.revision,
            savedAt: saved.updatedAt,
            title: restoredWorkflow.title,
            nodeCount: restoredWorkflow.nodes.length,
            linkCount: restoredWorkflow.links.length,
            restoredFrom: targetRevision,
            workflow: structuredClone(restoredWorkflow),
          },
        ].slice(-30);
        const entry: WorkflowIndexItem = {
          id: workflowId,
          title: restoredWorkflow.title,
          nodeCount: restoredWorkflow.nodes.length,
          revision: saved.revision,
          updatedAt: saved.updatedAt,
        };
        state.workflowIndex[state.workflowIndex.indexOf(previous)] = entry;
      }, context);
      await syncWorkflowTools();
      return saved;
    },
    deleteWorkflow: async (id: string): Promise<void> => {
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.workflowIndex ??= [];
        if (!state.workflowIndex.some((item) => item.id === id)) return;
        for (const ref of state.runs.filter((item) => item.workflowId === id)) {
          const run = await tx.doc(RunDoc, ref.conversationId);
          if (run.status === 'running' || run.status === 'waiting')
            throw new ApiError(409, 'Сначала остановите активный запуск этого графа.');
        }
        state.workflowIndex = state.workflowIndex.filter((item) => item.id !== id);
        await tx.retireDoc(WorkflowDoc, id);
        await tx.retireDoc(WorkflowHistoryDoc, id);
        const pubDoc = await tx.doc(PublishedApiDoc);
        for (const [slug, ep] of Object.entries(pubDoc.endpoints ?? {})) {
          if (ep.workflowId === id) delete pubDoc.endpoints[slug];
        }
        const schedDoc = await tx.doc(ScheduleDoc);
        for (const [schedId, sched] of Object.entries(schedDoc.schedules ?? {})) {
          if (sched.workflowId === id) delete schedDoc.schedules[schedId];
        }
      }, context);
      await syncWorkflowTools();
    },
    listSchedules: async (workflowId?: string): Promise<WorkflowSchedule[]> => {
      if (workflowId !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId)) {
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      }
      const index = (await workspace()).workflowIndex ?? [];
      const titles = new Map(index.map((item) => [item.id, item.title]));
      const schedSnap = await harness.snapshot(ScheduleDoc, context);
      const list = (Object.values(schedSnap?.schedules ?? {}) as WorkflowSchedule[])
        .map((item) => {
          const copy = JSON.parse(JSON.stringify(item)) as WorkflowSchedule;
          copy.title = titles.get(copy.workflowId) ?? copy.title;
          return copy;
        })
        .filter((item) => !workflowId || item.workflowId === workflowId)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      return list;
    },
    saveSchedule: async (input: {
      id?: string;
      workflowId: string;
      input: string;
      intervalMinutes: number;
      enabled?: boolean;
      activeDays?: number[];
      windowStartHour?: number;
      windowEndHour?: number;
      maxRuns?: number;
      stopOnConsecutiveFailures?: number;
      stopOutputOperator?: ConditionOperator;
      stopWhenOutputMatches?: string;
    }): Promise<WorkflowSchedule> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(input.workflowId)) {
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      }
      if (input.id !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(input.id)) {
        throw new ApiError(400, 'Некорректный идентификатор расписания.');
      }
      if (typeof input.input !== 'string' || !input.input.trim() || input.input.length > RUN_INPUT_CHARS) {
        throw new ApiError(400, 'Укажите входной текст до 20 000 символов.');
      }
      if (
        !Number.isSafeInteger(input.intervalMinutes) ||
        input.intervalMinutes < 1 ||
        input.intervalMinutes > 10080
      ) {
        throw new ApiError(400, 'Интервал должен быть от 1 до 10080 минут.');
      }
      let activeDays: number[] | undefined;
      if (input.activeDays !== undefined) {
        if (
          !Array.isArray(input.activeDays) ||
          input.activeDays.some((d) => typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 6)
        ) {
          throw new ApiError(400, 'Дни недели должны быть числами от 0 до 6.');
        }
        const unique = [...new Set(input.activeDays)].sort((a, b) => a - b);
        if (unique.length > 0 && unique.length < 7) activeDays = unique;
      }
      const checkHour = (h: unknown, label: string): number | undefined => {
        if (h === undefined || h === null || h === '') return undefined;
        if (typeof h !== 'number' || !Number.isInteger(h) || h < 0 || h > 23) {
          throw new ApiError(400, `${label} должен быть целым числом от 0 до 23.`);
        }
        return h;
      };
      const windowStartHour = checkHour(input.windowStartHour, 'Начальный час окна');
      const windowEndHour = checkHour(input.windowEndHour, 'Конечный час окна');
      if ((windowStartHour === undefined) !== (windowEndHour === undefined)) {
        throw new ApiError(400, 'Укажите оба часа активного окна (начало и конец).');
      }
      let maxRuns: number | undefined;
      if (input.maxRuns !== undefined && input.maxRuns !== null && input.maxRuns !== 0) {
        if (!Number.isSafeInteger(input.maxRuns) || input.maxRuns < 1 || input.maxRuns > 10000) {
          throw new ApiError(400, 'Максимум запусков расписания должен быть от 1 до 10000.');
        }
        maxRuns = input.maxRuns;
      }
      let stopOnConsecutiveFailures: number | undefined;
      if (
        input.stopOnConsecutiveFailures !== undefined &&
        input.stopOnConsecutiveFailures !== null &&
        input.stopOnConsecutiveFailures !== 0
      ) {
        if (
          !Number.isSafeInteger(input.stopOnConsecutiveFailures) ||
          input.stopOnConsecutiveFailures < 1 ||
          input.stopOnConsecutiveFailures > 20
        ) {
          throw new ApiError(400, 'Лимит ошибок подряд должен быть от 1 до 20.');
        }
        stopOnConsecutiveFailures = input.stopOnConsecutiveFailures;
      }
      let stopWhenOutputMatches: string | undefined;
      let stopOutputOperator: ConditionOperator | undefined;
      if (input.stopWhenOutputMatches !== undefined && input.stopWhenOutputMatches.trim()) {
        if (input.stopWhenOutputMatches.length > 500) {
          throw new ApiError(400, 'Условие авто-остановки расписания не должно превышать 500 символов.');
        }
        const op = input.stopOutputOperator ?? 'contains';
        if (!CONDITION_OPERATORS.includes(op)) {
          throw new ApiError(400, 'Некорректный оператор авто-остановки расписания.');
        }
        if (op === 'regex') {
          try {
            new RegExp(input.stopWhenOutputMatches.trim(), 'i');
          } catch {
            throw new ApiError(400, 'Некорректное регулярное выражение авто-остановки расписания.');
          }
        }
        stopWhenOutputMatches = input.stopWhenOutputMatches.trim();
        stopOutputOperator = op;
      }
      const id = input.id ?? crypto.randomUUID();
      let saved!: WorkflowSchedule;
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        const indexed = (state.workflowIndex ?? []).find((item) => item.id === input.workflowId);
        if (!indexed) throw new ApiError(404, 'Сначала сохраните граф.');
        const currentDoc = await tx.doc(WorkflowDoc, input.workflowId, input.workflowId);
        const graph = parseDiagram(JSON.parse(JSON.stringify(currentDoc.workflow)));
        const issues = validateWorkflow(graph);
        if (issues.length) throw new ApiError(422, issues.map((item) => item.message).join('\n'));
        if (graph.nodes.some((node) => node.type === 'approval' && node.config.seconds === 0)) {
          throw new ApiError(422, 'Нельзя создать расписание для графа с узлом подтверждения без таймаута.');
        }
        const schedDoc = await tx.doc(ScheduleDoc);
        schedDoc.schedules ??= {};
        const existing = schedDoc.schedules[id];
        if (!existing && Object.keys(schedDoc.schedules).length >= 100) {
          throw new ApiError(422, 'Достигнут лимит 100 расписаний.');
        }
        if (existing && existing.workflowId !== input.workflowId) {
          throw new ApiError(409, 'Это расписание привязано к другому графу.');
        }
        const now = Date.now();
        const enabled = input.enabled ?? existing?.enabled ?? true;
        const resolvedDays = input.activeDays !== undefined ? activeDays : existing?.activeDays;
        const resolvedStart =
          input.windowStartHour !== undefined ? windowStartHour : existing?.windowStartHour;
        const resolvedEnd = input.windowEndHour !== undefined ? windowEndHour : existing?.windowEndHour;
        const resolvedMaxRuns = input.maxRuns !== undefined ? maxRuns : existing?.maxRuns;
        const resolvedConsec =
          input.stopOnConsecutiveFailures !== undefined
            ? stopOnConsecutiveFailures
            : existing?.stopOnConsecutiveFailures;
        const resolvedStopMatch =
          input.stopWhenOutputMatches !== undefined ? stopWhenOutputMatches : existing?.stopWhenOutputMatches;
        const resolvedStopOp =
          input.stopWhenOutputMatches !== undefined ? stopOutputOperator : existing?.stopOutputOperator;
        const resetStop = enabled && Boolean(existing?.stoppedReason);
        saved = {
          id,
          workflowId: input.workflowId,
          title: graph.title,
          input: input.input.trim(),
          intervalMinutes: input.intervalMinutes,
          enabled,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          nextRunAt: now + input.intervalMinutes * 60_000,
          ...(existing?.lastRunAt !== undefined ? { lastRunAt: existing.lastRunAt } : {}),
          ...(existing?.lastRunId !== undefined ? { lastRunId: existing.lastRunId } : {}),
          ...(existing?.lastStatus !== undefined ? { lastStatus: existing.lastStatus } : {}),
          ...(existing?.lastError !== undefined ? { lastError: existing.lastError } : {}),
          runCount: existing?.runCount ?? 0,
          ...(resolvedDays?.length ? { activeDays: resolvedDays } : {}),
          ...(resolvedStart !== undefined && resolvedEnd !== undefined
            ? { windowStartHour: resolvedStart, windowEndHour: resolvedEnd }
            : {}),
          ...(resolvedMaxRuns !== undefined ? { maxRuns: resolvedMaxRuns } : {}),
          ...(resolvedConsec !== undefined ? { stopOnConsecutiveFailures: resolvedConsec } : {}),
          ...(resetStop
            ? { consecutiveFailures: 0 }
            : existing?.consecutiveFailures !== undefined
              ? { consecutiveFailures: existing.consecutiveFailures }
              : {}),
          ...(resolvedStopMatch ? { stopWhenOutputMatches: resolvedStopMatch } : {}),
          ...(resolvedStopMatch && resolvedStopOp ? { stopOutputOperator: resolvedStopOp } : {}),
          ...(!resetStop && existing?.stoppedReason ? { stoppedReason: existing.stoppedReason } : {}),
        };
        schedDoc.schedules[id] = saved;
      }, context);
      return JSON.parse(JSON.stringify(saved)) as WorkflowSchedule;
    },
    deleteSchedule: async (id: string): Promise<void> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
        throw new ApiError(400, 'Некорректный идентификатор расписания.');
      }
      await harness.commit(async (tx) => {
        const schedDoc = await tx.doc(ScheduleDoc);
        if (!schedDoc.schedules?.[id]) throw new ApiError(404, 'Расписание не найдено.');
        delete schedDoc.schedules[id];
      }, context);
    },
    triggerSchedule: async (id: string): Promise<{ schedule: WorkflowSchedule; run: RunState }> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
        throw new ApiError(400, 'Некорректный идентификатор расписания.');
      }
      const res = await executeScheduleById(id, true);
      if (!res) throw new ApiError(503, 'Сервер исполнения завершает работу.');
      return res;
    },
    tickSchedules: async (now = Date.now()) => {
      const executed = await tickSchedules(now);
      await worldviewSessionsRef.current?.tickSchedules().catch(() => undefined);
      return executed;
    },
    endWorldviewSession: async (id: string) =>
      (await worldviewSessionsRef.current?.endSession(id)) ?? { phases: [] },
    advanceWorldviewClock: (ms: number) => worldviewSessionsRef.current?.advanceClock(ms),
    worldviewSessionState: async (id: string) => {
      const session = await sessions.get(id);
      const state = await worldviewSessionsRef.current?.load(session.conversationId);
      if (!state) return null;
      const { snapshot, ...rest } = state;
      return { ...rest, compactionStrategy: snapshot?.compaction.strategy ?? null };
    },
    listPublished: listPublishedEndpoints,
    publishWorkflow: async (input: {
      slug: string;
      workflowId: string;
      pinnedRevision?: number | null;
      requireAuth?: boolean;
      rotateToken?: boolean;
      enabled?: boolean;
      triggerOperator?: ConditionOperator;
      triggerValue?: string;
      inputTemplate?: string;
    }): Promise<PublishEndpointResult> => {
      const slug = input.slug.trim().toLowerCase();
      if (!SLUG_RE.test(slug)) {
        throw new ApiError(
          400,
          'Некорректный адрес API (slug): используйте 2–64 латинских символа, цифры, дефис или подчёркивание.',
        );
      }
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(input.workflowId)) {
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      }
      const pinnedRevision = input.pinnedRevision ?? null;
      if (pinnedRevision !== null && (!Number.isSafeInteger(pinnedRevision) || pinnedRevision <= 0)) {
        throw new ApiError(400, 'Некорректный номер закреплённой версии графа.');
      }
      let nextTriggerOp: ConditionOperator | undefined;
      let nextTriggerVal: string | undefined;
      if (input.triggerValue !== undefined) {
        if (input.triggerValue.length > 500) {
          throw new ApiError(400, 'Условие webhook-триггера не должно превышать 500 символов.');
        }
        if (input.triggerValue.trim()) {
          const op = input.triggerOperator ?? 'contains';
          if (!CONDITION_OPERATORS.includes(op)) {
            throw new ApiError(400, 'Некорректный оператор webhook-триггера.');
          }
          if (op === 'regex') {
            try {
              new RegExp(input.triggerValue.trim(), 'i');
            } catch {
              throw new ApiError(400, 'Некорректное регулярное выражение webhook-триггера.');
            }
          }
          nextTriggerOp = op;
          nextTriggerVal = input.triggerValue.trim();
        }
      }
      let nextInputTemplate: string | undefined;
      if (input.inputTemplate !== undefined) {
        if (input.inputTemplate.length > 4000) {
          throw new ApiError(400, 'Шаблон входа webhook не должен превышать 4000 символов.');
        }
        if (input.inputTemplate.trim()) nextInputTemplate = input.inputTemplate;
      }
      let stored!: StoredPublishedEndpoint;
      let plaintextToken: string | undefined;
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        const indexed = (state.workflowIndex ?? []).find((item) => item.id === input.workflowId);
        if (!indexed) throw new ApiError(404, 'Сначала сохраните граф.');
        const currentDoc = await tx.doc(WorkflowDoc, input.workflowId, input.workflowId);
        let targetRaw: unknown;
        if (pinnedRevision !== null && pinnedRevision !== currentDoc.revision) {
          const historyDoc = await tx.doc(WorkflowHistoryDoc, input.workflowId, input.workflowId);
          targetRaw = historyDoc.revisions?.find((item) => item.revision === pinnedRevision)?.workflow;
          if (!targetRaw) throw new ApiError(404, 'Указанная версия графа не найдена в истории.');
        } else {
          targetRaw = currentDoc.workflow;
        }
        const graph = parseDiagram(JSON.parse(JSON.stringify(targetRaw)));
        const issues = validateWorkflow(graph);
        if (issues.length) throw new ApiError(422, issues.map((item) => item.message).join('\n'));
        if (graph.nodes.some((node) => node.type === 'approval' && node.config.seconds === 0)) {
          throw new ApiError(
            422,
            'Нельзя опубликовать HTTP API для графа с узлом подтверждения без таймаута.',
          );
        }
        const pubDoc = await tx.doc(PublishedApiDoc);
        pubDoc.endpoints ??= {};
        const existing = pubDoc.endpoints[slug];
        if (existing && existing.workflowId !== input.workflowId) {
          throw new ApiError(409, 'Этот адрес API (slug) уже занят другим графом.');
        }
        const requireAuth = input.requireAuth ?? existing?.requireAuth ?? true;
        const enabled = input.enabled ?? existing?.enabled ?? true;
        let tokenHash = existing?.tokenHash;
        if (requireAuth) {
          if (!tokenHash || input.rotateToken) {
            plaintextToken = `wl_${randomBytes(24).toString('hex')}`;
            tokenHash = hashBearerToken(plaintextToken);
          }
        } else {
          tokenHash = undefined;
        }
        const resolvedTrigVal = input.triggerValue !== undefined ? nextTriggerVal : existing?.triggerValue;
        const resolvedTrigOp =
          input.triggerValue !== undefined
            ? nextTriggerOp
            : (input.triggerOperator ?? existing?.triggerOperator);
        const resolvedTemplate =
          input.inputTemplate !== undefined ? nextInputTemplate : existing?.inputTemplate;
        const now = Date.now();
        stored = {
          slug,
          workflowId: input.workflowId,
          title: graph.title,
          pinnedRevision,
          requireAuth,
          ...(tokenHash ? { tokenHash } : {}),
          enabled,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          callCount: existing?.callCount ?? 0,
          ...(existing?.lastCalledAt !== undefined ? { lastCalledAt: existing.lastCalledAt } : {}),
          ...(resolvedTrigVal
            ? { triggerValue: resolvedTrigVal, triggerOperator: resolvedTrigOp ?? 'contains' }
            : {}),
          ...(resolvedTemplate ? { inputTemplate: resolvedTemplate } : {}),
        };
        pubDoc.endpoints[slug] = stored;
      }, context);
      return {
        endpoint: toPublicEndpoint(stored),
        ...(plaintextToken ? { token: plaintextToken } : {}),
      };
    },
    unpublishWorkflow: async (rawSlug: string): Promise<void> => {
      const slug = rawSlug.trim().toLowerCase();
      if (!SLUG_RE.test(slug)) throw new ApiError(400, 'Некорректный адрес API (slug).');
      await harness.commit(async (tx) => {
        const pubDoc = await tx.doc(PublishedApiDoc);
        if (!pubDoc.endpoints?.[slug]) throw new ApiError(404, 'Опубликованный endpoint не найден.');
        delete pubDoc.endpoints[slug];
      }, context);
    },
    invokePublished,
    handlePublishedMcp: async (rawSlug: string | null, payload: unknown, authorization?: string) => {
      const toDescriptor = (
        ep: Pick<StoredPublishedEndpoint, 'slug' | 'title' | 'pinnedRevision' | 'requireAuth' | 'workflowId'>,
        titles?: Map<string, string>,
      ): PublishedMcpDescriptor => ({
        slug: ep.slug,
        title: titles?.get(ep.workflowId) ?? ep.title,
        pinnedRevision: ep.pinnedRevision,
        requireAuth: ep.requireAuth,
      });
      return handlePublishedMcpRequest(
        { slug: rawSlug, payload, authorization },
        {
          authorizeSingle: async (slug, authHeader) => {
            const ep = await resolveAuthorizedPublishedEndpoint(slug, authHeader);
            const titles = new Map(
              ((await workspace()).workflowIndex ?? []).map((item) => [item.id, item.title]),
            );
            return toDescriptor(ep, titles);
          },
          listAccessible: async (authHeader) => {
            const index = (await workspace()).workflowIndex ?? [];
            const titles = new Map(index.map((item) => [item.id, item.title]));
            const pubSnapshot = await harness.snapshot(PublishedApiDoc, context);
            const match = authHeader?.match(/^Bearer\s+(.+)$/i);
            const token = match?.[1]?.trim() ?? '';
            return Object.values(pubSnapshot?.endpoints ?? {})
              .filter(
                (ep) =>
                  ep.enabled &&
                  (!ep.requireAuth || (Boolean(token) && verifyBearerToken(token, ep.tokenHash ?? ''))),
              )
              .sort((a, b) => b.updatedAt - a.updatedAt)
              .map((ep) => toDescriptor(ep, titles));
          },
          invoke: (slug, args) => invokePublished(slug, args),
        },
      );
    },
    getPublishedRun: async (
      rawSlug: string,
      runId: string,
      authorization?: string,
    ): Promise<PublishedRunResponse> => {
      const ep = await resolveAuthorizedPublishedEndpoint(rawSlug, authorization);
      const ref = await getRunRef(runId);
      if (ref.workflowId !== ep.workflowId) {
        throw new ApiError(404, 'Запуск не найден для этого опубликованного API.');
      }
      const run = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
      return formatPublishedRun(ep.slug, run);
    },
    streamPublished: async (
      rawSlug: string,
      input: { input: string; requestId?: string; authorization?: string },
    ) => {
      const ep = await resolveAuthorizedPublishedEndpoint(rawSlug, input.authorization);
      const { launched, ref } = await launchPublishedRun(ep, input);
      const watch = (await harness.watchDoc(RunDoc, ref.conversationId, context))!;
      const initial = formatPublishedRun(ep.slug, watch.value ?? launched);
      return {
        slug: ep.slug,
        initial,
        watch,
        format: (rawRun: RunState) => formatPublishedRun(ep.slug, rawRun),
      };
    },
    publishedOpenApiSpec: async (serverOrigin: string): Promise<Record<string, unknown>> => {
      const endpoints = (await listPublishedEndpoints()).filter((ep) => ep.enabled);
      const paths: Record<string, unknown> = {
        '/api/published/mcp': {
          post: {
            summary: 'Streamable HTTP MCP server exposing all accessible published workflows',
            operationId: 'mcp_catalog',
            responses: {
              '200': { description: 'JSON-RPC 2.0 MCP response' },
              '202': { description: 'JSON-RPC notification accepted' },
            },
          },
        },
      };
      for (const ep of endpoints) {
        const security = ep.requireAuth ? [{ bearerAuth: [] }] : [];
        paths[`/api/published/${ep.slug}/mcp`] = {
          post: {
            summary: `Streamable HTTP MCP server for "${ep.title}"`,
            operationId: `mcp_${ep.slug}`,
            security,
            responses: {
              '200': { description: 'JSON-RPC 2.0 MCP response' },
              '202': { description: 'JSON-RPC notification accepted' },
              '401': {
                description: 'Unauthorized (missing or invalid Bearer token)',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
            },
          },
        };
        paths[`/api/published/${ep.slug}/run`] = {
          post: {
            summary: `Run published workflow "${ep.title}"`,
            operationId: `run_${ep.slug}`,
            security,
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/PublishedRunRequest' },
                },
              },
            },
            responses: {
              '200': {
                description: 'Synchronous execution completed',
                content: {
                  'application/json': { schema: { $ref: '#/components/schemas/PublishedRunResponse' } },
                },
              },
              '202': {
                description: 'Asynchronous execution accepted',
                content: {
                  'application/json': { schema: { $ref: '#/components/schemas/PublishedRunResponse' } },
                },
              },
              '401': {
                description: 'Unauthorized (missing or invalid Bearer token)',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
              '409': {
                description: 'Idempotency conflict on requestId',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
              '422': {
                description: 'Workflow validation or configuration error',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
            },
          },
        };
        paths[`/api/published/${ep.slug}/stream`] = {
          post: {
            summary: `Stream Server-Sent Events for "${ep.title}"`,
            operationId: `stream_${ep.slug}`,
            security,
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/PublishedRunRequest' },
                },
              },
            },
            responses: {
              '200': {
                description: 'SSE stream of PublishedRunResponse frames',
                content: { 'text/event-stream': { schema: { type: 'string' } } },
              },
              '401': {
                description: 'Unauthorized (missing or invalid Bearer token)',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
            },
          },
        };
        paths[`/api/published/${ep.slug}/runs/{runId}`] = {
          get: {
            summary: `Get published workflow run status for "${ep.title}"`,
            operationId: `getRun_${ep.slug}`,
            security,
            parameters: [
              {
                name: 'runId',
                in: 'path',
                required: true,
                schema: { type: 'string' },
              },
            ],
            responses: {
              '200': {
                description: 'Current run state',
                content: {
                  'application/json': { schema: { $ref: '#/components/schemas/PublishedRunResponse' } },
                },
              },
              '401': {
                description: 'Unauthorized (missing or invalid Bearer token)',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
              '404': {
                description: 'Run not found for this endpoint',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
              },
            },
          },
        };
      }
      return {
        openapi: '3.1.0',
        info: {
          title: 'Weltsicht Published Workflows API',
          version: '0.9.0',
          description: 'Локальный HTTP API и Streamable HTTP MCP опубликованных графов Weltsicht.',
        },
        servers: [{ url: serverOrigin }],
        components: {
          securitySchemes: {
            bearerAuth: {
              type: 'http',
              scheme: 'bearer',
            },
          },
          schemas: {
            PublishedRunRequest: {
              type: 'object',
              required: ['input'],
              properties: {
                input: { type: 'string', maxLength: RUN_INPUT_CHARS },
                requestId: { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,100}$' },
                async: { type: 'boolean', default: false },
              },
            },
            PublishedRunStepSummary: {
              type: 'object',
              required: ['id', 'nodeId', 'label', 'type', 'status', 'output'],
              properties: {
                id: { type: 'string' },
                nodeId: { type: 'string' },
                label: { type: 'string' },
                type: { type: 'string' },
                status: { type: 'string' },
                iteration: { type: 'integer' },
                output: { type: 'string' },
                error: { type: 'string' },
              },
            },
            PublishedRunResponse: {
              type: 'object',
              required: ['slug', 'runId', 'workflowId', 'revision', 'status', 'output', 'steps'],
              properties: {
                slug: { type: 'string' },
                runId: { type: 'string' },
                workflowId: { type: 'string' },
                revision: { type: 'integer' },
                status: { type: 'string', enum: ['running', 'waiting', 'completed', 'failed', 'aborted'] },
                output: { type: 'string' },
                error: { type: 'string' },
                steps: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/PublishedRunStepSummary' },
                },
              },
            },
            ErrorResponse: {
              type: 'object',
              required: ['error'],
              properties: {
                error: { type: 'string' },
              },
            },
          },
        },
        paths,
      };
    },
    start: startRun,
    getEvals: async (workflowId: string): Promise<WorkflowEvalSuite> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId))
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      return (
        (await harness.snapshot(EvalSuiteDoc, workflowId, context)) ?? {
          workflowId,
          cases: [],
          batches: [],
        }
      );
    },
    saveEvals: async (workflowId: string, rawCases: unknown[]): Promise<WorkflowEvalSuite> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId))
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      if (rawCases.length > 20) throw new ApiError(400, 'Допускается до 20 тестовых случаев в наборе.');
      const cases: EvalCase[] = rawCases.map((raw, index) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw))
          throw new ApiError(400, 'Некорректный тестовый случай.');
        const item = raw as Record<string, unknown>;
        const input = typeof item['input'] === 'string' ? item['input'] : '';
        if (!input.trim() || input.length > RUN_INPUT_CHARS)
          throw new ApiError(400, `Кейс ${index + 1}: укажите входной текст до 20 000 символов.`);
        const assertion = item['assertion'];
        if (typeof assertion !== 'string' || !EVAL_ASSERTION_TYPES.includes(assertion as EvalAssertionType))
          throw new ApiError(400, `Кейс ${index + 1}: неизвестный тип проверки.`);
        const expected = typeof item['expected'] === 'string' ? item['expected'] : '';
        if (expected.length > 8000)
          throw new ApiError(400, `Кейс ${index + 1}: ожидаемое значение превышает 8000 символов.`);
        if (assertion !== 'not_empty' && !expected.trim())
          throw new ApiError(400, `Кейс ${index + 1}: укажите ожидаемое значение или критерий проверки.`);
        if (assertion === 'regex') {
          if (expected.trim().length > 500) {
            throw new ApiError(
              400,
              `Кейс ${index + 1}: регулярное выражение не должно превышать 500 символов.`,
            );
          }
          try {
            new RegExp(expected.trim(), 'i');
          } catch {
            throw new ApiError(400, `Кейс ${index + 1}: некорректное регулярное выражение.`);
          }
        }
        if (assertion === 'json_schema') {
          try {
            const parsed: unknown = JSON.parse(expected);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
          } catch {
            throw new ApiError(400, `Кейс ${index + 1}: JSON Schema должна быть корректным JSON-объектом.`);
          }
        }
        let maxTokens: number | undefined;
        if (item['maxTokens'] !== undefined && item['maxTokens'] !== null && item['maxTokens'] !== 0) {
          const val = item['maxTokens'];
          if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > 10_000_000) {
            throw new ApiError(400, `Кейс ${index + 1}: лимит токенов должен быть от 1 до 10 000 000.`);
          }
          maxTokens = val;
        }
        let maxDurationMs: number | undefined;
        if (
          item['maxDurationMs'] !== undefined &&
          item['maxDurationMs'] !== null &&
          item['maxDurationMs'] !== 0
        ) {
          const val = item['maxDurationMs'];
          if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > 3_600_000) {
            throw new ApiError(
              400,
              `Кейс ${index + 1}: лимит длительности должен быть от 1 до 3 600 000 мс.`,
            );
          }
          maxDurationMs = val;
        }
        let judgeProvider: string | undefined;
        if (typeof item['judgeProvider'] === 'string' && item['judgeProvider'].trim()) {
          if (!isValidProviderId(item['judgeProvider'].trim())) {
            throw new ApiError(400, `Кейс ${index + 1}: некорректный провайдер LLM-судьи.`);
          }
          judgeProvider = item['judgeProvider'].trim();
        }
        let judgeModel: string | undefined;
        if (typeof item['judgeModel'] === 'string' && item['judgeModel'].trim()) {
          if (item['judgeModel'].trim().length > MODEL_ID_CHARS) {
            throw new ApiError(400, `Кейс ${index + 1}: имя модели LLM-судьи превышает 150 символов.`);
          }
          judgeModel = item['judgeModel'].trim();
        }
        const label =
          typeof item['label'] === 'string' && item['label'].trim()
            ? item['label'].trim().slice(0, 120)
            : `Кейс ${index + 1}`;
        const id =
          typeof item['id'] === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(item['id'])
            ? item['id']
            : crypto.randomUUID();
        return {
          id,
          label,
          input,
          assertion: assertion as EvalAssertionType,
          expected,
          ...(maxTokens !== undefined ? { maxTokens } : {}),
          ...(maxDurationMs !== undefined ? { maxDurationMs } : {}),
          ...(judgeProvider ? { judgeProvider } : {}),
          ...(judgeModel ? { judgeModel } : {}),
        };
      });
      await harness.commit(async (tx) => {
        const doc = await tx.doc(EvalSuiteDoc, workflowId, workflowId);
        doc.workflowId = workflowId;
        doc.cases = cases;
      }, context);
      return (await harness.snapshot(EvalSuiteDoc, workflowId, context))!;
    },
    runEvals: async (
      workflowId: string,
      revision: number,
      options?: { modelOverride?: EvalModelOverride },
    ): Promise<WorkflowEvalSuite> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId))
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      if (options?.modelOverride) {
        if (
          !isValidProviderId(options.modelOverride.provider) ||
          !options.modelOverride.model.trim() ||
          options.modelOverride.model.length > MODEL_ID_CHARS
        ) {
          throw new ApiError(400, 'Некорректное переопределение модели для прогона.');
        }
      }
      const indexed = (await workspace()).workflowIndex?.find((item) => item.id === workflowId);
      if (!indexed) throw new ApiError(404, 'Сначала сохраните граф.');
      const saved = await harness.snapshot(WorkflowDoc, workflowId, context);
      let rawGraph: unknown;
      if (saved && saved.revision === revision) {
        rawGraph = saved.workflow;
      } else {
        const history = await harness.snapshot(WorkflowHistoryDoc, workflowId, context);
        rawGraph = history?.revisions?.find((item) => item.revision === revision)?.workflow;
      }
      if (!rawGraph)
        throw new ApiError(409, 'Указанная версия графа не найдена. Сохраните текущий черновик.');
      const graph = parseDiagram(JSON.parse(JSON.stringify(rawGraph)));
      const issues = validateWorkflow(graph);
      if (issues.length) throw new ApiError(422, issues.map((item) => item.message).join('\n'));
      if (graph.nodes.some((node) => node.type === 'approval' && node.config.seconds === 0))
        throw new ApiError(
          422,
          'Пакетная проверка невозможна для графов с узлом подтверждения человеком без таймаута.',
        );
      const existing = (await harness.snapshot(EvalSuiteDoc, workflowId, context)) ?? {
        workflowId,
        cases: [],
        batches: [],
      };
      if (!existing.cases.length)
        throw new ApiError(400, 'Добавьте хотя бы один тестовый случай перед запуском проверки.');

      const resolveJudgeModel = async (
        evalCase: EvalCase,
      ): Promise<{ provider: string; modelId: string }> => {
        const firstAgent = graph.nodes.find((node) => node.type === 'agent');
        const provider =
          evalCase.judgeProvider ||
          options?.modelOverride?.provider ||
          firstAgent?.config.provider ||
          models.getModels()[0]?.provider ||
          'openai';
        const modelId =
          evalCase.judgeModel ||
          (options?.modelOverride?.model ? options.modelOverride.model.trim() : '') ||
          firstAgent?.config.model ||
          models.getModels(provider)[0]?.id ||
          getDefaultModel().model;
        if (!injectedModels) {
          const provList = await providers();
          if (!provList.find((item) => item.id === provider)?.configured) {
            throw new ApiError(422, `Подключите провайдера ${provider} для оценки LLM-судьи.`);
          }
        }
        return { provider, modelId };
      };

      const runJudge = async (
        evalCase: EvalCase,
        candidateOutput: string,
      ): Promise<{ pass: boolean; reason: string }> => {
        const judgeLocale = currentLocale();
        const model = await resolveJudgeModel(evalCase);
        const conv = await harness.createConversation({ ownership: { kind: 'ownerless' } }, context);
        await conv.configure(
          {
            model,
            instructions:
              judgeLocale === 'en'
                ? 'You are a strict quality judge for an AI agent response. Return ONLY valid JSON with no commentary or markdown fences: {"pass": true|false, "reason": "short explanation"}'
                : 'Ты строгий судья качества ответа AI-агента. Верни ТОЛЬКО JSON без комментариев и markdown-блоков в формате: {"pass": true|false, "reason": "краткое объяснение"}',
            tools: [],
            extensions: { remove: [codemodeExtension, toolSearchExtension] },
          },
          context,
        );
        const submission = await conv.submit(
          {
            type: 'input',
            content:
              judgeLocale === 'en'
                ? `Input task:\n${evalCase.input}\n\nEvaluation criteria / rubric:\n${evalCase.expected}\n\nCandidate output:\n${candidateOutput}`
                : `Входная задача:\n${evalCase.input}\n\nКритерий / рубрика оценки:\n${evalCase.expected}\n\nОтвет кандидата:\n${candidateOutput}`,
          },
          context,
        );
        const settled = await submission.wait(context);
        if (settled.status !== 'done' || settled.type !== 'input' || settled.answer === undefined) {
          return { pass: false, reason: tr('LLM-судья не смог оценить ответ.', judgeLocale) };
        }
        const page = await conv.entries({ order: 'descending' }, 5, undefined, context);
        const entry = page.items.find((item) => item.id === settled.answer);
        const assistant = entry && AssistantEntry.is(entry) ? entry.model?.[0] : undefined;
        const rawText =
          assistant?.role === 'assistant'
            ? assistant.content
                .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
                .map((part) => part.text)
                .join('\n')
            : '';
        if (!rawText.trim())
          return { pass: false, reason: tr('LLM-судья вернул пустой ответ.', judgeLocale) };
        const candidate = extractJsonCandidate(rawText);
        let parsed: unknown;
        try {
          parsed = JSON.parse(candidate);
        } catch {
          const s = candidate.indexOf('{');
          const e = candidate.lastIndexOf('}');
          if (s >= 0 && e > s) {
            try {
              parsed = JSON.parse(candidate.slice(s, e + 1));
            } catch {
              return { pass: false, reason: tr('LLM-судья вернул некорректный JSON.', judgeLocale) };
            }
          } else {
            return { pass: false, reason: tr('LLM-судья вернул некорректный JSON.', judgeLocale) };
          }
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return {
            pass: false,
            reason: tr('LLM-судья должен вернуть JSON-объект {"pass":boolean,"reason":string}.', judgeLocale),
          };
        }
        const rec = parsed as Record<string, unknown>;
        return {
          pass: rec['pass'] === true,
          reason: typeof rec['reason'] === 'string' ? rec['reason'].slice(0, 500) : '',
        };
      };

      const normalizedOverride = options?.modelOverride
        ? { provider: options.modelOverride.provider, model: options.modelOverride.model.trim() }
        : undefined;
      const results: EvalCaseResult[] = [];
      for (const evalCase of existing.cases) {
        const launched = await startRun(
          workflowId,
          revision,
          evalCase.input,
          crypto.randomUUID(),
          undefined,
          undefined,
          {
            allowPinnedRevision: true,
            ...(normalizedOverride ? { modelOverride: normalizedOverride } : {}),
          },
        );
        const ref = await getRunRef(launched.id);
        await harness.waitForTask(ref.taskId, context);
        const finalRun = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
        const durationMs = Math.max(0, (finalRun.finishedAt || Date.now()) - finalRun.startedAt);
        const totalTokens = finalRun.usage?.totalTokens ?? 0;

        let passed = false;
        let reason = '';
        let judgeVerdict: string | undefined;
        if (finalRun.status !== 'completed') {
          passed = false;
          reason = tr(finalRun.error || `Запуск завершился со статусом ${finalRun.status}.`);
        } else if (evalCase.assertion === 'not_empty') {
          passed = finalRun.output.trim().length > 0;
          if (!passed) reason = tr('Получен пустой ответ.');
        } else if (evalCase.assertion === 'json_schema') {
          const check = validateJsonOutput(finalRun.output, evalCase.expected);
          passed = check.ok;
          if (!check.ok) reason = check.error;
        } else if (evalCase.assertion === 'llm_judge') {
          const judge = await runJudge(evalCase, finalRun.output);
          passed = judge.pass;
          judgeVerdict = judge.reason;
          if (!passed) reason = judge.reason || tr('Не прошёл оценку LLM-судьи.');
        } else {
          passed = evaluateCondition(evalCase.assertion, finalRun.output, evalCase.expected);
          if (!passed) reason = tr(`Ответ не удовлетворяет правилу «${evalCase.assertion}».`);
        }

        if (passed && evalCase.maxTokens && totalTokens > evalCase.maxTokens) {
          passed = false;
          reason = tr(`Превышен бюджет токенов кейса (${totalTokens} > ${evalCase.maxTokens}).`);
        } else if (passed && evalCase.maxDurationMs && durationMs > evalCase.maxDurationMs) {
          passed = false;
          reason = tr(`Превышен лимит времени кейса (${durationMs} мс > ${evalCase.maxDurationMs} мс).`);
        }

        results.push({
          caseId: evalCase.id,
          label: evalCase.label,
          runId: finalRun.id,
          passed,
          status: finalRun.status,
          output: finalRun.output.slice(0, 2000),
          expected: evalCase.expected,
          assertion: evalCase.assertion,
          durationMs,
          totalTokens,
          ...(finalRun.error ? { error: finalRun.error } : {}),
          ...(reason ? { reason } : {}),
          ...(judgeVerdict !== undefined ? { judgeVerdict } : {}),
        });
      }

      const batch: EvalBatchResult = {
        id: crypto.randomUUID(),
        revision,
        createdAt: Date.now(),
        passedCount: results.filter((item) => item.passed).length,
        totalCount: results.length,
        totalTokens: results.reduce((sum, item) => sum + item.totalTokens, 0),
        totalDurationMs: results.reduce((sum, item) => sum + item.durationMs, 0),
        ...(normalizedOverride ? { modelOverride: normalizedOverride } : {}),
        results,
      };
      await harness.commit(async (tx) => {
        const doc = await tx.doc(EvalSuiteDoc, workflowId, workflowId);
        doc.workflowId = workflowId;
        doc.batches = [batch, ...doc.batches].slice(0, 20);
      }, context);
      return (await harness.snapshot(EvalSuiteDoc, workflowId, context))!;
    },
    run: async (runId: string) =>
      (await harness.snapshot(RunDoc, (await getRunRef(runId)).conversationId, context))!,
    runs: async (workflowId: string) => {
      const refs = (await workspace()).runs
        .filter((r) => r.workflowId === workflowId)
        .slice(-30)
        .reverse();
      return Promise.all(
        refs.map(async (ref) => {
          const run = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
          return {
            id: run.id,
            workflowId: run.workflowId,
            title: run.title,
            status: run.status,
            input: run.input,
            startedAt: run.startedAt,
            finishedAt: run.finishedAt,
            revision: run.revision,
          };
        }),
      );
    },
    stop: async (runId: string) => {
      const ref = await getRunRef(runId);
      await harness.abortTask(ref.taskId, context);
      await harness.waitForTask(ref.taskId, context);
    },
    answer: async (
      runId: string,
      requestId: string,
      answer: 'true' | 'false',
      note: string,
      editedOutput?: string,
    ) => {
      if (editedOutput !== undefined && editedOutput.length > STEP_TEXT_CHARS)
        throw new ApiError(400, 'Текст слишком длинный.');
      const ref = await getRunRef(runId);
      await harness.commit(async (tx) => {
        const run = await tx.doc(RunDoc, ref.conversationId);
        const existing = run.decisions?.find((item) => item.requestId === requestId);
        if (existing) {
          const baseline =
            run.pending?.id === requestId
              ? (run.pending.draft ?? '')
              : (run.steps.filter((s) => s.type === 'approval' && s.startedAt <= existing.at).at(-1)?.input ??
                '');
          const normalized =
            editedOutput !== undefined && editedOutput !== baseline ? editedOutput : undefined;
          if (
            existing.answer !== answer ||
            existing.note !== note ||
            (existing.editedOutput ?? undefined) !== normalized
          )
            throw new ApiError(409, 'Для этого запроса уже сохранён другой ответ.');
          return;
        }
        if (run.status !== 'waiting' || !run.pending || run.pending.id !== requestId || run.pending.answer)
          throw new ApiError(409, 'Запрос подтверждения уже закрыт.');
        if (run.pending.expiresAt && Date.now() >= run.pending.expiresAt)
          throw new ApiError(409, 'Срок ответа истёк.');
        if (note.length > 20000) throw new ApiError(400, 'Комментарий слишком длинный.');
        const edited = editedOutput !== undefined && editedOutput !== (run.pending.draft ?? '');
        run.pending.answer = answer;
        run.pending.note = note;
        if (edited) run.pending.editedOutput = editedOutput;
        run.decisions ??= [];
        run.decisions.push({
          requestId,
          answer,
          note,
          at: Date.now(),
          ...(edited ? { edited: true, editedOutput } : {}),
        });
      }, context);
    },
    watch: async (runId: string) =>
      (await harness.watchDoc(RunDoc, (await getRunRef(runId)).conversationId, context))!,
    close: async () => {
      closed = true;
      if (scheduleTimer) clearInterval(scheduleTimer);
      await channels.stop();
      hubStore.close();
      await providerAuth.close();
      await harness.close(context);
      worldviews.close();
      await codemodeSandbox.close().catch(() => undefined);
    },
  };
  return Object.assign(api, {
    channels,
    packs: createPackService({ ...api, listWorkflows: api.list, saveWorkflow: api.save }, hubStore),
  });
}
