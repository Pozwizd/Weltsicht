import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import type { Models } from '@earendil-works/pi-ai/models';
import type { ConversationId } from '@earendil-works/pi-durable';
import { MODEL_ID_CHARS, STEP_TEXT_CHARS } from '../../shared/limits.js';
import {
  isValidProviderId,
  parseDiagram,
  validateWorkflow,
  type Diagram,
  type EvalModelOverride,
  type RunState,
  type RuntimeHealth,
} from '../../shared/workflow.js';
import {
  RunDoc,
  WorkflowDoc,
  WorkflowHistoryDoc,
  WorkspaceDoc,
  type RunRef,
  type WorkspaceAccess,
} from '../docs.js';
import { ApiError } from '../errors.js';
import { type createGraphEngine, reusableSteps } from '../graph-engine.js';
import { currentLocale } from '../locale.js';
import { SessionDoc, type SubworkflowContextState } from '../sessions.js';

type RunDependencies = WorkspaceAccess & {
  models: Models;
  injectedModels: boolean;
  health: () => Promise<RuntimeHealth>;
  runtimeThinkingGraphWithPorts: ReturnType<typeof createGraphEngine>;
};

export type RunAccess = WorkspaceAccess & Pick<ReturnType<typeof createRunService>, 'start' | 'getRunRef'>;

function createRunStarter({
  harness,
  models,
  injectedModels,
  health,
  runtimeThinkingGraphWithPorts,
}: RunDependencies) {
  return async function startRun(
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
  ): Promise<RunState> {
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
}

export function createRunService(deps: RunDependencies) {
  const { harness, workspace } = deps;
  const getRunRef = async (runId: string) => {
    const ref = (await workspace()).runs.find((r) => r.id === runId);
    if (!ref) throw new ApiError(404, 'Запуск не найден.');
    return ref;
  };
  return {
    getRunRef,
    start: createRunStarter(deps),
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
  };
}
