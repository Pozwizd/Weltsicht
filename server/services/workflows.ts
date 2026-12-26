import { BACKGROUND_CONTEXT as context, withoutAbortSignal } from '@earendil-works/chord/context';
import type { Models } from '@earendil-works/pi-ai/models';
import { defineExtension, defineTool, type Harness, type Registry } from '@earendil-works/pi-durable';
import { obj, str } from '@earendil-works/pi-schema';
import { extractFragment, type WorkflowFragment } from '../../shared/fragments.js';
import { RUN_INPUT_CHARS } from '../../shared/limits.js';
import {
  collectTransitiveGraphs,
  evaluateAgentReadiness,
  extractAgentRequirements,
  parseDiagram,
  subworkflowToolName,
  validateWorkflow,
  type AgentReadinessReport,
  type Diagram,
  type McpServerStatus,
  type MemoryConnectionStatus,
  type ProviderSummary,
  type SavedWorkflow,
  type WorkflowRevisionSnapshot,
} from '../../shared/workflow.js';
import {
  PublishedApiDoc,
  RunDoc,
  ScheduleDoc,
  WorkflowDoc,
  WorkflowHistoryDoc,
  WorkspaceDoc,
  type WorkflowIndexItem,
  type WorkspaceAccess,
} from '../docs.js';
import { ApiError } from '../errors.js';
import { tr } from '../locale.js';
import {
  type CompactionWorkflowRunner,
  formatCompressorInput,
  MAX_SUBWORKFLOW_DEPTH,
  SubworkflowCtxDoc,
} from '../sessions.js';
import type { RunAccess } from './runs.js';

export const WORKFLOW_TOOLS_EXTENSION = 'weltsicht-workflows';

type WorkflowDependencies = RunAccess & {
  registry: Registry;
  models: Models;
  injectedModels: boolean;
  providers: () => Promise<ProviderSummary[]>;
  mcp: { status: () => McpServerStatus[] };
  memoryConnections: { status: () => MemoryConnectionStatus[] };
};

export async function migrateLegacyWorkflows(harness: Harness) {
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
}

async function syncWorkflowTools({
  harness,
  workspace,
  start: startRun,
  getRunRef,
  registry,
}: WorkflowDependencies): Promise<void> {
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
                  text: tr('Нельзя вызвать граф с интерактивным подтверждением без таймаута как инструмент.'),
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
            const finalRun = await harness.snapshot(RunDoc, ref.conversationId, withoutAbortSignal(toolCtx));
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
}

export function createCompactionRunner({
  harness,
  workspace,
  start: startRun,
  getRunRef,
}: RunAccess): CompactionWorkflowRunner {
  return async (workflowId, messages, instructions, runCtx) => {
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
}

function createFragmentService({ harness, workspace }: WorkspaceAccess) {
  return {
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
  };
}

function createWorkflowPreflight({
  harness,
  workspace,
  models,
  injectedModels,
  providers,
  mcp,
  memoryConnections,
}: WorkflowDependencies) {
  return async (workflowId: string): Promise<AgentReadinessReport> => {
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
  };
}

export async function createWorkflowService(deps: WorkflowDependencies) {
  const { harness, workspace } = deps;
  await syncWorkflowTools(deps);
  return {
    ...createFragmentService(deps),
    preflightWorkflow: createWorkflowPreflight(deps),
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
      await syncWorkflowTools(deps);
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
      await syncWorkflowTools(deps);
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
      await syncWorkflowTools(deps);
    },
  };
}
