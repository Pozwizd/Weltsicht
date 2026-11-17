import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import type { Models } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import {
  AssistantEntry,
  configure,
  createRegistry,
  defineDoc,
  defineDocFamily,
  defineExtension,
  defineTask,
  Harness,
  LiveDoc,
  ToolResultEntry,
  UsageDoc,
} from '@earendil-works/pi-durable';
import type { ConversationId, LiveState, TaskId, Tx } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { interpolate, validateWorkflow, parseDiagram } from '../shared/workflow.js';
import type {
  CanvasNode,
  Diagram,
  EvalBatchResult,
  EvalCase,
  EvalCaseResult,
  KnowledgeDocSummary,
  McpServerStatus,
  RunState,
  RuntimeHealth,
  SavedWorkflow,
  StepUsage,
  ToolCallTrace,
  ToolCatalogItem,
  WorkflowEvalSuite,
} from '../shared/workflow.js';
import { FileCredentialStore } from './credentials.js';
import { OpenAIAuth } from './openai-auth.js';
import { ApiError } from './errors.js';
import { createGraphEngine, reusableSteps } from './graph-engine.js';
import { generateWorkflowDraft } from './draft-generator.js';
import { createBuiltinTools, createKnowledgeStore, type LookupFn } from './tools.js';
import { createMcpBridge } from './mcp-bridge.js';
import { extractFragment } from '../shared/fragments.js';
import type { WorkflowFragment } from '../shared/fragments.js';
export { ApiError } from './errors.js';

const context = BACKGROUND_CONTEXT;
type RunRef = {
  id: string;
  workflowId: string;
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

type Values = { input: string; previous: string; context: string };
type NodeResult = {
  output: string;
  context: string;
  branch: string;
  usage?: StepUsage;
  toolCalls?: ToolCallTrace[];
};
type NodeInput = { node: CanvasNode; values: Values };
type NodePhase =
  | { phase: 'execute' }
  | { phase: 'agent'; conversationId: ConversationId }
  | { phase: 'wake' };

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
    step.finishedAt = Date.now();
  }
  return { status: 'terminal' as const, outcome: { status: 'completed' as const, result } };
}

export const ThinkingNode = defineTask<NodeInput, NodePhase, NodeResult>({
  name: 'weltsicht.thinking-node',
  version: 1,
  initial: () => ({ phase: 'execute' }),
  phases: {
    execute: async (task, runtime, ctx) => {
      const { node, values } = task.input;
      if (node.type === 'agent') {
        await runtime.commit(async (tx) => {
          const child = await tx.createConversation({ ownership: { kind: 'task', taskId: task.id } });
          await tx.doc(LiveDoc, child.id);
          const enabledTools = new Set(node.config.tools ?? []);
          const selectedTools = runtime.registry
            .tools()
            .filter((entry) => enabledTools.has(entry.tool.name))
            .map((entry) => entry.tool);
          await configure(tx, child.id, {
            model: { provider: node.config.provider, modelId: node.config.model },
            thinkingLevel: node.config.thinkingLevel,
            instructions:
              node.config.instructions + (values.context ? `\n\nКонтекст задачи:\n${values.context}` : ''),
            tools: selectedTools,
          });
          return { status: 'running', checkpoint: { phase: 'agent', conversationId: child.id } };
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
        result.context = [values.context, interpolate(node.config.text, values)].filter(Boolean).join('\n\n');
      if (node.type === 'output') result.output = interpolate(node.config.text, values);
      if (node.type === 'condition') {
        const source = values[node.config.source].toLocaleLowerCase();
        const expected = node.config.value.toLocaleLowerCase();
        result.branch = String(
          node.config.operator === 'equals' ? source === expected : source.includes(expected),
        );
      }
      if (result.context.length > 100000 || result.output.length > 100000)
        throw new Error('Превышен лимит текста одного шага (100 000 символов).');
      await runtime.commit((tx) => completeNode(tx, runtime.conversationId, task.id, result), ctx);
    },
    agent: async (task, runtime, ctx) => {
      const childId = task.state.checkpoint.conversationId;
      const child = await runtime.conversation(childId, ctx);
      if (!child) throw new Error('Не найдена сохранённая сессия AI-узла.');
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
          .slice(0, 100000);
      };
      const extractTools = (live: Readonly<LiveState> | null | undefined): ToolCallTrace[] => {
        if (!Array.isArray(live?.tools) || !live.tools.length) return [];
        return live.tools.map((slot) => ({
          id: slot.callId,
          name: slot.name,
          args: '',
          status: slot.status,
          output: typeof slot.output === 'string' ? slot.output.slice(0, 8000) : '',
          ...(slot.diagnostics?.some((item) => item.severity === 'error') ? { isError: true } : {}),
        }));
      };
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
      liveWatch?.start(async (live) => {
        pushLive(extractText(live), extractTools(live));
      });
      const settled = await (async () => {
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
      await runtime.commit(async (tx) => {
        if (settled.status !== 'done' || settled.type !== 'input') {
          const reason =
            settled.status === 'unanswered' ? settled.detail || settled.reason : 'Нет ответа модели';
          return { status: 'terminal', outcome: { status: 'failed', error: { message: String(reason) } } };
        }
        const entry = await tx.entry(AssistantEntry, settled.answer);
        const message = entry?.model?.[0];
        const output =
          message?.role === 'assistant'
            ? message.content
                .filter((part) => part.type === 'text')
                .map((part) => part.text)
                .join('\n')
            : '';
        if (!output)
          return {
            status: 'terminal',
            outcome: { status: 'failed', error: { message: 'Модель завершила шаг без текстового ответа.' } },
          };
        const usageDoc = await tx.doc(UsageDoc, childId);
        const usage = Object.values(usageDoc.models).reduce<StepUsage>(
          (acc, item) => ({
            input: acc.input + (item.input ?? 0),
            output: acc.output + (item.output ?? 0),
            reasoning: acc.reasoning + (item.reasoning ?? 0),
            totalTokens: acc.totalTokens + (item.totalTokens ?? 0),
            costTotal: Number((acc.costTotal + (item.cost?.total ?? 0)).toFixed(6)),
          }),
          { input: 0, output: 0, reasoning: 0, totalTokens: 0, costTotal: 0 },
        );
        const transcript = await tx.scanEntries({ conversationId: childId, order: 'ascending' }, 200);
        const toolCalls: ToolCallTrace[] = [];
        const callIndex = new Map<string, ToolCallTrace>();
        for (const item of transcript.items) {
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
            }
          }
        }
        return completeNode(tx, runtime.conversationId, task.id, {
          output,
          context: task.input.values.context,
          branch: 'default',
          ...(usage.totalTokens > 0 || usage.costTotal > 0 ? { usage } : {}),
          ...(toolCalls.length ? { toolCalls } : {}),
        });
      }, ctx);
    },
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
      const run = await tx.doc(RunDoc, runtime.conversationId);
      const step = run.steps.find((s) => s.id === String(task.id));
      if (step && step.status !== 'completed') {
        step.status = 'aborted';
        step.finishedAt = Date.now();
      }
      return { status: 'terminal', outcome: { status: 'aborted' } };
    }, ctx),
});

type Token = { nodeId: string; values: Values };
type GraphInput = { graph: Diagram; input: string };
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
    dispatch: async (task, runtime, ctx) => {
      const { queue, count } = task.state.checkpoint;
      await runtime.commit(async (tx) => {
        const run = await tx.doc(RunDoc, runtime.conversationId);
        if (!queue.length) {
          run.status = 'completed';
          run.finishedAt = runtime.now();
          return { status: 'terminal', outcome: { status: 'completed', result: run.output } };
        }
        if (count >= 200) {
          run.status = 'failed';
          run.error = 'Превышен лимит: 200 исполненных шагов за запуск.';
          run.finishedAt = runtime.now();
          return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
        }
        const next = queue[0];
        const node = task.input.graph.nodes.find((n) => n.id === next.nodeId)!;
        const child = await tx.createTask(
          ThinkingNode,
          { node, values: next.values },
          { ownership: { kind: 'task', taskId: task.id } },
        );
        run.steps.push({
          id: String(child),
          nodeId: node.id,
          label: node.label,
          type: node.type,
          status: 'running',
          input: node.type === 'agent' ? interpolate(node.config.prompt, next.values) : next.values.previous,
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
    },
    collect: async (task, runtime, ctx) => {
      const { child, queue, count, nodeId } = task.state.checkpoint;
      const [outcome] = await runtime.outcomes([child], ctx);
      await runtime.commit(async (tx) => {
        const run = await tx.doc(RunDoc, runtime.conversationId);
        if (outcome.status !== 'completed') {
          const error =
            'error' in outcome
              ? (outcome.error?.message ?? `Шаг завершён: ${outcome.status}`)
              : `Шаг завершён: ${outcome.status}`;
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
    },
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

export async function openRuntime(
  database: string,
  injectedModels?: Models,
  options?: { fetchImpl?: typeof fetch; lookupImpl?: LookupFn },
) {
  const credentials = await FileCredentialStore.open(`${database}.auth`);
  const configuredModels = createModels({ credentials });
  if (!injectedModels) {
    configuredModels.setProvider(openaiProvider());
    configuredModels.setProvider(anthropicProvider());
  }
  const models = injectedModels ?? configuredModels;
  const auth = new OpenAIAuth(models, credentials, await credentials.deviceId());
  const knowledge = createKnowledgeStore(`${database}.knowledge`);
  const builtinTools = createBuiltinTools(knowledge, options);
  const registry = createRegistry();
  registry.install(
    defineExtension({
      name: 'weltsicht',
      tools: builtinTools,
      tasks: [ThinkingNode, ThinkingGraph, ThinkingGraphWithPorts],
    }),
  );
  const harness = await Harness.open(
    await openNodeSqliteStorage(database),
    { models, registry, onReport: (_error, info) => console.error(`Pi Durable: ${info.type}`) },
    context,
  );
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
  harness.resume();
  const mcp = createMcpBridge(`${database}.mcp.json`, registry);
  await mcp.reload();
  const workspace = async () => (await harness.snapshot(WorkspaceDoc, context))!;
  const getRunRef = async (runId: string) => {
    const ref = (await workspace()).runs.find((r) => r.id === runId);
    if (!ref) throw new ApiError(404, 'Запуск не найден.');
    return ref;
  };
  const health = async (): Promise<RuntimeHealth> => {
    const openai = await auth.status();
    const anthropic = await models.checkAuth('anthropic');
    return {
      runtime: 'pi-durable',
      version: '1.4.0',
      storage: 'sqlite',
      providers: [
        { id: 'openai', configured: openai.connected, method: openai.method },
        { id: 'anthropic', configured: Boolean(anthropic), method: anthropic ? 'api_key' : 'none' },
      ],
    };
  };
  const startRun = async (
    workflowId: string,
    revision: number,
    input: string,
    requestId: string,
    replay?: { runId: string; nodeId: string },
  ): Promise<RunState> => {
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
          existing.restartNodeId !== replay?.nodeId
        )
          throw new ApiError(409, 'Этот идентификатор запуска уже использован с другими данными.');
        ref = { ...existing };
        return;
      }
      const indexed = state.workflowIndex.find((w) => w.id === workflowId);
      if (!indexed) throw new ApiError(404, 'Сначала сохраните граф.');
      if (indexed.revision !== revision)
        throw new ApiError(409, 'Версия графа изменилась. Сохраните текущий черновик.');
      const saved = await tx.doc(WorkflowDoc, workflowId, workflowId);
      if (saved.revision !== revision)
        throw new ApiError(409, 'Версия графа изменилась. Сохраните текущий черновик.');
      const graph = parseDiagram(saved.workflow);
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
        ))
          if (!providerStatus?.providers.find((p) => p.id === node.config.provider)?.configured)
            throw new ApiError(
              422,
              node.config.provider === 'openai'
                ? 'Подключите ChatGPT через настройки OpenAI или задайте OPENAI_API_KEY в серверном .env.'
                : 'Добавьте ANTHROPIC_API_KEY в серверный .env.',
            );
      const conversation = await tx.createConversation({ ownership: { kind: 'ownerless' } });
      const taskId = await tx.createTask(
        ThinkingGraphWithPorts,
        { graph, input, reused },
        { ownership: { kind: 'conversation' }, conversationId: conversation.id },
      );
      ref = {
        id: crypto.randomUUID(),
        workflowId,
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
        title: saved.workflow.title,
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
  return {
    harness,
    auth,
    health,
    getRunRef,
    mcpStatus: (): McpServerStatus[] => mcp.status(),
    reloadMcp: (): Promise<McpServerStatus[]> => mcp.reload(),
    tools: (): ToolCatalogItem[] =>
      registry
        .snapshot()
        .tools()
        .map((entry) => ({
          name: entry.tool.name,
          description: entry.tool.description,
          source: entry.extension.name === 'weltsicht-mcp' ? 'mcp' : 'builtin',
        })),
    listKnowledge: (): Promise<KnowledgeDocSummary[]> => knowledge.list(),
    saveKnowledge: (name: string, content: string): Promise<KnowledgeDocSummary> =>
      knowledge.save(name, content),
    deleteKnowledge: (name: string): Promise<void> => knowledge.remove(name),
    generateDraft: (input: { prompt: string; provider?: 'openai' | 'anthropic'; model?: string }) =>
      generateWorkflowDraft(harness, models, health, Boolean(injectedModels), input),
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
      }, context);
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
        if (!input.trim() || input.length > 20000)
          throw new ApiError(400, `Кейс ${index + 1}: укажите входной текст до 20 000 символов.`);
        const assertion = item['assertion'];
        if (assertion !== 'not_empty' && assertion !== 'contains')
          throw new ApiError(400, `Кейс ${index + 1}: неизвестный тип проверки.`);
        const expected = typeof item['expected'] === 'string' ? item['expected'] : '';
        if (expected.length > 2000)
          throw new ApiError(400, `Кейс ${index + 1}: ожидаемый текст превышает 2000 символов.`);
        if (assertion === 'contains' && !expected.trim())
          throw new ApiError(400, `Кейс ${index + 1}: укажите подстроку для проверки «Содержит подстроку».`);
        const label =
          typeof item['label'] === 'string' && item['label'].trim()
            ? item['label'].trim().slice(0, 120)
            : `Кейс ${index + 1}`;
        const id =
          typeof item['id'] === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(item['id'])
            ? item['id']
            : crypto.randomUUID();
        return { id, label, input, assertion, expected };
      });
      await harness.commit(async (tx) => {
        const doc = await tx.doc(EvalSuiteDoc, workflowId, workflowId);
        doc.workflowId = workflowId;
        doc.cases = cases;
      }, context);
      return (await harness.snapshot(EvalSuiteDoc, workflowId, context))!;
    },
    runEvals: async (workflowId: string, revision: number): Promise<WorkflowEvalSuite> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId))
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      const indexed = (await workspace()).workflowIndex?.find((item) => item.id === workflowId);
      if (!indexed) throw new ApiError(404, 'Сначала сохраните граф.');
      if (indexed.revision !== revision)
        throw new ApiError(409, 'Версия графа изменилась. Сохраните текущий черновик.');
      const saved = await harness.snapshot(WorkflowDoc, workflowId, context);
      if (!saved || saved.revision !== revision)
        throw new ApiError(409, 'Версия графа изменилась. Сохраните текущий черновик.');
      const graph = parseDiagram(saved.workflow);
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

      const results: EvalCaseResult[] = [];
      for (const evalCase of existing.cases) {
        const launched = await startRun(workflowId, revision, evalCase.input, crypto.randomUUID());
        const ref = await getRunRef(launched.id);
        await harness.waitForTask(ref.taskId, context);
        const finalRun = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
        const passed =
          finalRun.status === 'completed' &&
          (evalCase.assertion === 'not_empty'
            ? finalRun.output.trim().length > 0
            : finalRun.output.toLocaleLowerCase().includes(evalCase.expected.trim().toLocaleLowerCase()));
        results.push({
          caseId: evalCase.id,
          label: evalCase.label,
          runId: finalRun.id,
          passed,
          status: finalRun.status,
          output: finalRun.output.slice(0, 2000),
          expected: evalCase.expected,
          assertion: evalCase.assertion,
          durationMs: Math.max(0, (finalRun.finishedAt || Date.now()) - finalRun.startedAt),
          totalTokens: finalRun.usage?.totalTokens ?? 0,
          ...(finalRun.error ? { error: finalRun.error } : {}),
        });
      }

      const batch: EvalBatchResult = {
        id: crypto.randomUUID(),
        revision,
        createdAt: Date.now(),
        passedCount: results.filter((item) => item.passed).length,
        totalCount: results.length,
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
      if (editedOutput !== undefined && editedOutput.length > 100000)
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
      await auth.close();
      await harness.close(context);
    },
  };
}
