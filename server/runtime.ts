import { BACKGROUND_CONTEXT as context, type Context } from '@earendil-works/chord/context';
import type { Models } from '@earendil-works/pi-ai/models';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import { CodemodeSandbox } from '@earendil-works/pi-codemode';
import {
  createRegistry,
  defineExtension,
  defineTask,
  Harness,
  type CompactionSettings,
  type ConversationId,
  type TaskId,
} from '@earendil-works/pi-durable';
import { createCodemodeExtension } from '@earendil-works/pi-durable/codemode';
import { createToolSearchExtension } from '@earendil-works/pi-durable/tool-search';
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { STEPS_PER_RUN } from '../shared/limits.js';
import { buildHarnessBundle, generatePiExtensionTs } from '../shared/pi-export.js';
import { templateDiagram } from '../shared/templates.js';
import {
  interpolate,
  parseDiagram,
  type Diagram,
  type KnowledgeDocSummary,
  type Locale,
  type McpServerStatus,
  type RunState,
  type ToolCatalogItem,
  type WorkspaceExtensionStatus,
} from '../shared/workflow.js';
import { createChannelManager } from './channels/manager.js';
import { createRuntimeChannelRunner } from './channels/runtime-runner.js';
import { createHubStore } from './channels/store.js';
import { FileCredentialStore } from './credentials.js';
import { applyDefaultModelFromEnv } from './default-model.js';
import { RunDoc, WorkflowDoc, WorkspaceDoc } from './docs.js';
import { generateWorkflowDraft } from './draft-generator.js';
import { ApiError } from './errors.js';
import { createExtensionLoader } from './extensions.js';
import { createGraphEngine } from './graph-engine.js';
import { runWithLocale, tr } from './locale.js';
import { createMcpBridge } from './mcp-bridge.js';
import { createMemoryConnectionStore } from './memory-connections.js';
import { createMemoryEngine, MEMORY_TOOLS_EXTENSION, type MemoryBinding } from './memory-engine.js';
import { OpenAIAuth } from './openai-auth.js';
import { createPackService } from './packs.js';
import { ProviderAuthManager } from './provider-auth.js';
import { createCustomTypeService } from './services/custom-types.js';
import { createEvalService } from './services/evals.js';
import { createProviderService } from './services/providers.js';
import { createPublishedService } from './services/published.js';
import { createRunService, type RunAccess } from './services/runs.js';
import { createScheduleService } from './services/schedules.js';
import {
  createThinkingNode,
  ThinkingNode,
  type Values,
  type NodeResult,
  type MemoryRuntimeRef,
  type GraphEngineTask,
} from './services/thinking-node.js';
import {
  createCompactionRunner,
  createWorkflowService,
  migrateLegacyWorkflows,
  WORKFLOW_TOOLS_EXTENSION,
} from './services/workflows.js';
import {
  createWorldviewSessionExtension,
  createWorldviewSessionRuntime,
  type WorldviewSessionRuntime,
} from './session-worldview-runtime.js';
import {
  type CompactionWorkflowRunner,
  createCodingExtension,
  createHarnessHooksExtension,
  createSessionManager,
} from './sessions.js';
import { createBuiltinTools, createKnowledgeStore, type LookupFn } from './tools.js';
import { createWorldviewStore } from './worldviews.js';

export {
  EvalSuiteDoc,
  PublishedApiDoc,
  RunDoc,
  ScheduleDoc,
  WorkflowDoc,
  WorkflowHistoryDoc,
  WorkspaceDoc,
} from './docs.js';
export { ApiError } from './errors.js';
export { createThinkingNode, ThinkingNode, ThinkingGraphWithPorts } from './services/thinking-node.js';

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

type RuntimeOptions = {
  fetchImpl?: typeof fetch;
  lookupImpl?: LookupFn;
  compaction?: CompactionSettings;
  scheduleTickMs?: number;
};

type RuntimeHarness = Awaited<ReturnType<typeof openRuntimeHarness>>;

async function openRuntimeHarness(database: string, injectedModels?: Models, options?: RuntimeOptions) {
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
  await migrateLegacyWorkflows(harness);
  const mcp = createMcpBridge(`${database}.mcp.json`, registry);
  await mcp.reload();
  const extensions = createExtensionLoader(registry);
  const workspace = async () => (await harness.snapshot(WorkspaceDoc, context))!;
  return {
    harness,
    workspace,
    registry,
    runtimeThinkingGraphWithPorts,
    auth,
    providerAuth,
    credentials,
    models,
    knowledge,
    memoryConnections,
    memoryEngine,
    worldviews,
    compactionRunnerRef,
    worldviewSessionsRef,
    codemodeSandbox,
    codemodeExtension,
    toolSearchExtension,
    mcp,
    extensions,
  };
}

function createRuntimeSessions(runtime: RuntimeHarness, runs: RunAccess, options?: RuntimeOptions) {
  const {
    harness,
    workspace,
    models,
    registry,
    worldviews,
    memoryConnections,
    memoryEngine,
    compactionRunnerRef,
    worldviewSessionsRef,
    codemodeExtension,
    toolSearchExtension,
  } = runtime;
  const { start: startRun } = runs;
  const runCompactionWorkflow = createCompactionRunner(runs);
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
  return {
    sessions,
    startSessionTurn,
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
  };
}

function createRuntimeTools({ registry, memoryConnections, mcp, extensions, knowledge }: RuntimeHarness) {
  return {
    memoryConnections: () => memoryConnections.status(),
    saveMemoryConnection: (
      id: string,
      input: { backend: unknown; url: string; namespace?: string; secret?: string },
    ) => memoryConnections.save(id, input),
    deleteMemoryConnection: (id: string) => memoryConnections.remove(id),
    mcpStatus: (): McpServerStatus[] => mcp.status(),
    reloadMcp: (): Promise<McpServerStatus[]> => mcp.reload(),
    saveMcpServer: (name: string, input: { url: string; headers?: Record<string, string> }) =>
      mcp.saveServer(name, input),
    deleteMcpServer: (name: string) => mcp.removeServer(name),
    extensionsStatus: (): WorkspaceExtensionStatus[] => extensions.status(),
    loadExtensions: (cwd: string): Promise<WorkspaceExtensionStatus[]> => extensions.load(cwd),
    clearExtensions: (): WorkspaceExtensionStatus[] => extensions.clear(),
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
  };
}

export async function openRuntime(database: string, injectedModels?: Models, options?: RuntimeOptions) {
  const runtime = await openRuntimeHarness(database, injectedModels, options);
  const {
    harness,
    workspace,
    models,
    credentials,
    auth,
    providerAuth,
    registry,
    runtimeThinkingGraphWithPorts,
    mcp,
    memoryConnections,
    memoryEngine,
    worldviews,
    worldviewSessionsRef,
    codemodeSandbox,
    codemodeExtension,
    toolSearchExtension,
  } = runtime;
  const providerService = createProviderService(models, credentials, auth);
  const { health, providers } = providerService;
  const modelAccess = { models, injectedModels: Boolean(injectedModels) };
  const runs = createRunService({
    harness,
    workspace,
    ...modelAccess,
    health,
    runtimeThinkingGraphWithPorts,
  });
  const { getRunRef } = runs;
  const runAccess = { harness, workspace, start: runs.start, getRunRef };
  const workflows = await createWorkflowService({
    ...runAccess,
    ...modelAccess,
    providers,
    registry,
    mcp,
    memoryConnections,
  });
  const sessionService = createRuntimeSessions(runtime, runAccess, options);
  const { sessions, startSessionTurn } = sessionService;
  const schedules = createScheduleService(runAccess, options?.scheduleTickMs);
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
    worldviews,
    ...providerService,
    ...runs,
    ...workflows,
    ...sessionService,
    ...createRuntimeTools(runtime),
    ...createCustomTypeService({ harness, workspace }),
    ...createPublishedService(runAccess),
    ...createEvalService({ ...runAccess, ...modelAccess, providers, codemodeExtension, toolSearchExtension }),
    ...schedules.api,
    tickSchedules: async (now = Date.now()) => {
      const executed = await schedules.api.tickSchedules(now);
      await worldviewSessionsRef.current?.tickSchedules().catch(() => undefined);
      return executed;
    },
    generateDraft: (input: { prompt: string; provider?: string; model?: string }) =>
      generateWorkflowDraft(harness, models, health, Boolean(injectedModels), {
        ...input,
        excludeExtensions: [codemodeExtension, toolSearchExtension, memoryEngine.extension],
      }),
    close: async () => {
      schedules.close();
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
