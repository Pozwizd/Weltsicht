import { computed, DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import type {
  CustomCompactionTypeSpec,
  CustomMemoryTypeSpec,
  EvalCase,
  EvalModelOverride,
  ExternalMemoryBackend,
  KnowledgeDocSummary,
  McpServerStatus,
  MemoryConnectionStatus,
  OpenAIAuthStatus,
  ProviderModelInfo,
  ProviderSummary,
  RunState,
  RunSummary,
  RuntimeHealth,
  SavedWorkflow,
  ToolCatalogItem,
  WorkspaceExtensionStatus,
  WorkflowEvalSuite,
} from './diagram.model';
import { configureDefaultModel } from '../../shared/defaults';
import type { WorkflowFragment } from '../../shared/fragments';
import { api, runtimeApi } from './runtime-client';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';

@Injectable()
export class RunExecutionStore {
  private readonly i18n = inject(I18nService);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly destroyRef = inject(DestroyRef);
  private stream: EventSource | null = null;
  private pendingRequest: { id: string; workflowId: string; revision: number; input: string } | null = null;
  private pendingReplay: { id: string; runId: string; nodeId: string; revision: number } | null = null;
  private readonly inflightModels = new Map<string, Promise<ProviderModelInfo[]>>();

  readonly health = signal<RuntimeHealth | null>(null);
  readonly openaiMethod = computed<OpenAIAuthStatus['method']>(() => {
    const method = this.health()?.providers.find((provider) => provider.id === 'openai')?.method;
    return method === 'chatgpt' || method === 'api_key' ? method : 'none';
  });
  readonly providers = signal<ProviderSummary[]>([]);
  readonly modelsByProvider = signal<Record<string, ProviderModelInfo[]>>({});
  readonly serverError = signal('');
  readonly library = signal<SavedWorkflow[]>([]);
  readonly fragments = signal<WorkflowFragment[]>([]);
  readonly availableTools = signal<ToolCatalogItem[]>([]);
  readonly knowledgeDocs = signal<KnowledgeDocSummary[]>([]);
  readonly mcpServers = signal<McpServerStatus[]>([]);
  readonly memoryConnections = signal<MemoryConnectionStatus[]>([]);
  readonly customMemoryTypes = signal<CustomMemoryTypeSpec[]>([]);
  readonly customCompactionTypes = signal<CustomCompactionTypeSpec[]>([]);
  readonly workspaceExtensions = signal<WorkspaceExtensionStatus[]>([]);
  readonly evalSuite = signal<WorkflowEvalSuite | null>(null);
  readonly evalBusy = signal(false);
  readonly evalError = signal('');
  readonly saveBusy = signal(false);
  readonly runBusy = signal(false);
  readonly runnerOpen = signal(false);
  readonly runInput = signal('');
  readonly runState = signal<RunState | null>(null);
  readonly runHistory = signal<RunSummary[]>([]);
  readonly runId = signal('');
  readonly runTab = signal<
    'trace' | 'result' | 'history' | 'compare' | 'eval' | 'session' | 'tree' | 'context'
  >('trace');
  readonly comparisonRun = signal<RunState | null>(null);
  readonly showSkipped = signal(false);
  readonly decisionNote = signal('');
  readonly decisionDraft = signal('');
  readonly decisionBusy = signal(false);
  readonly decisionError = signal('');
  private lastPendingId = '';
  readonly visibleSteps = computed(() =>
    (this.runState()?.steps ?? []).filter((step) => this.showSkipped() || step.status !== 'skipped'),
  );
  readonly streamConnected = signal(false);
  readonly activeStep = signal('');
  readonly running = computed(() => ['running', 'waiting'].includes(this.runState()?.status ?? ''));
  readonly currentStep = computed(() => {
    const steps = this.visibleSteps();
    return steps.find((step) => step.id === this.activeStep()) ?? steps.at(-1);
  });

  constructor() {
    this.destroyRef.onDestroy(() => this.stream?.close());
    effect(() => {
      this.docStore.setPersistedRunId(this.runId());
    });
    effect(() => {
      const pending = this.runState()?.pending;
      if (pending && pending.id !== this.lastPendingId) {
        this.lastPendingId = pending.id;
        this.decisionDraft.set(pending.draft ?? '');
      } else if (!pending) {
        this.lastPendingId = '';
      }
    });
  }

  resetDecisionDraft(): void {
    this.decisionDraft.set(this.runState()?.pending?.draft ?? '');
  }

  async loadProviderModels(providerId: string): Promise<ProviderModelInfo[]> {
    if (!providerId) return [];
    const cached = this.modelsByProvider()[providerId];
    if (cached) return cached;
    let pending = this.inflightModels.get(providerId);
    if (!pending) {
      pending = runtimeApi
        .providerModels(providerId)
        .then((items) => {
          this.modelsByProvider.update((all) => ({ ...all, [providerId]: items }));
          return items;
        })
        .catch(() => [])
        .finally(() => this.inflightModels.delete(providerId));
      this.inflightModels.set(providerId, pending);
    }
    return pending;
  }

  async refreshRuntime(): Promise<void> {
    try {
      const health = await runtimeApi.health();
      this.health.set(health);
      configureDefaultModel(health.defaultModel);
      this.library.set(await runtimeApi.list());
      this.fragments.set(await api<WorkflowFragment[]>('/fragments'));
      const [providers, tools, knowledge, mcp, memConns, extensions, customTypes] = await Promise.all([
        runtimeApi.providers().catch(() => []),
        runtimeApi.tools().catch(() => []),
        runtimeApi.knowledge().catch(() => []),
        runtimeApi.mcpStatus().catch(() => []),
        runtimeApi.memoryConnections().catch(() => []),
        runtimeApi.extensions().catch(() => []),
        runtimeApi.customTypes().catch(() => ({ memoryTypes: [], compactionTypes: [] })),
      ]);
      this.providers.set(providers);
      this.modelsByProvider.set({});
      this.inflightModels.clear();
      this.availableTools.set(tools);
      this.knowledgeDocs.set(knowledge);
      this.mcpServers.set(mcp);
      this.memoryConnections.set(memConns);
      this.workspaceExtensions.set(extensions);
      this.customMemoryTypes.set(customTypes.memoryTypes);
      this.customCompactionTypes.set(customTypes.compactionTypes);
      this.serverError.set('');
      const runId = this.runId();
      if (runId && !this.stream) {
        try {
          this.streamRun(await api<RunState>(`/runs/${runId}`));
        } catch {
          this.runId.set('');
          this.runState.set(null);
        }
      }
    } catch {
      this.health.set(null);
      this.serverError.set(this.i18n.t('Сервер Pi Durable недоступен. Черновик доступен локально.'));
    }
  }

  async refreshTools(): Promise<void> {
    this.availableTools.set(await runtimeApi.tools().catch(() => []));
  }

  async saveMemoryConnection(
    id: string,
    payload: { backend: ExternalMemoryBackend; url: string; namespace?: string; secret?: string },
  ): Promise<void> {
    this.memoryConnections.set(await runtimeApi.saveMemoryConnection(id, payload));
  }

  async deleteMemoryConnection(id: string): Promise<void> {
    this.memoryConnections.set(await runtimeApi.deleteMemoryConnection(id));
  }

  async saveCustomMemoryType(spec: CustomMemoryTypeSpec): Promise<CustomMemoryTypeSpec> {
    const saved = await runtimeApi.saveCustomMemoryType(spec);
    this.customMemoryTypes.update((all) => [saved, ...all.filter((item) => item.id !== saved.id)]);
    return saved;
  }

  async deleteCustomMemoryType(id: string): Promise<void> {
    await runtimeApi.deleteCustomMemoryType(id);
    this.customMemoryTypes.update((all) => all.filter((item) => item.id !== id));
  }

  async saveCustomCompactionType(spec: CustomCompactionTypeSpec): Promise<CustomCompactionTypeSpec> {
    const saved = await runtimeApi.saveCustomCompactionType(spec);
    this.customCompactionTypes.update((all) => [saved, ...all.filter((item) => item.id !== saved.id)]);
    return saved;
  }

  async deleteCustomCompactionType(id: string): Promise<void> {
    await runtimeApi.deleteCustomCompactionType(id);
    this.customCompactionTypes.update((all) => all.filter((item) => item.id !== id));
  }

  async saveWorkflow(): Promise<SavedWorkflow | undefined> {
    this.docStore.finishConfigEdit();
    if (this.saveBusy()) return undefined;
    const graph = structuredClone(this.docStore.diagram());
    const revision = this.docStore.revision();
    if (!this.docStore.dirty() && revision) {
      const saved = this.library().find(
        (item) => item.workflow.id === graph.id && item.revision === revision,
      );
      if (saved) return saved;
    }
    this.saveBusy.set(true);
    try {
      const saved = await runtimeApi.save(graph, this.docStore.revisions()[graph.id] ?? 0);
      this.docStore.markSaved(saved);
      this.library.update((all) => [saved, ...all.filter((item) => item.workflow.id !== graph.id)]);
      void this.refreshTools();
      this.serverError.set('');
      return saved;
    } finally {
      this.saveBusy.set(false);
    }
  }

  async deleteWorkflow(id: string): Promise<void> {
    await runtimeApi.deleteWorkflow(id);
    this.library.update((all) => all.filter((item) => item.workflow.id !== id));
    void this.refreshTools();
    this.docStore.markDeleted(id);
  }

  async saveFragment(nodeIds: string[], title: string): Promise<WorkflowFragment> {
    this.docStore.finishConfigEdit();
    const graph = structuredClone(this.docStore.diagram());
    const saved = await api<WorkflowFragment>('/fragments', {
      method: 'POST',
      body: JSON.stringify({ graph, nodeIds, title }),
    });
    this.fragments.update((all) => [saved, ...all]);
    return saved;
  }

  async deleteFragment(id: string): Promise<void> {
    await api(`/fragments/${id}`, { method: 'DELETE' });
    this.fragments.update((all) => all.filter((item) => item.id !== id));
  }

  async saveKnowledgeDoc(name: string, content: string): Promise<KnowledgeDocSummary> {
    const saved = await runtimeApi.saveKnowledge(name, content);
    this.knowledgeDocs.update((all) => [saved, ...all.filter((doc) => doc.name !== saved.name)]);
    return saved;
  }

  async deleteKnowledgeDoc(name: string): Promise<void> {
    await runtimeApi.deleteKnowledge(name);
    this.knowledgeDocs.update((all) => all.filter((doc) => doc.name !== name));
  }

  async reloadMcp(): Promise<McpServerStatus[]> {
    const status = await runtimeApi.reloadMcp();
    this.mcpServers.set(status);
    this.availableTools.set(await runtimeApi.tools().catch(() => []));
    return status;
  }

  async saveMcpServer(
    name: string,
    url: string,
    headers?: Record<string, string>,
  ): Promise<McpServerStatus[]> {
    const status = await runtimeApi.saveMcpServer(name, { url, ...(headers ? { headers } : {}) });
    this.mcpServers.set(status);
    this.availableTools.set(await runtimeApi.tools().catch(() => []));
    return status;
  }

  async deleteMcpServer(name: string): Promise<McpServerStatus[]> {
    const status = await runtimeApi.deleteMcpServer(name);
    this.mcpServers.set(status);
    this.availableTools.set(await runtimeApi.tools().catch(() => []));
    return status;
  }

  async loadExtensions(cwd: string): Promise<WorkspaceExtensionStatus[]> {
    const status = await runtimeApi.loadExtensions(cwd);
    this.workspaceExtensions.set(status);
    this.availableTools.set(await runtimeApi.tools().catch(() => []));
    return status;
  }

  async clearExtensions(): Promise<WorkspaceExtensionStatus[]> {
    const status = await runtimeApi.clearExtensions();
    this.workspaceExtensions.set(status);
    this.availableTools.set(await runtimeApi.tools().catch(() => []));
    return status;
  }

  async refreshEvals(): Promise<void> {
    this.evalError.set('');
    try {
      this.evalSuite.set(await runtimeApi.evalsGet(this.docStore.diagram().id));
    } catch {
      this.evalSuite.set({ workflowId: this.docStore.diagram().id, cases: [], batches: [] });
    }
  }

  async saveEvalCases(cases: EvalCase[]): Promise<WorkflowEvalSuite> {
    this.evalError.set('');
    const saved = await runtimeApi.evalsSave(this.docStore.diagram().id, cases);
    this.evalSuite.set(saved);
    return saved;
  }

  async runEvalSuite(
    payload?: EvalCase[] | { cases?: EvalCase[]; revision?: number; modelOverride?: EvalModelOverride },
  ): Promise<WorkflowEvalSuite | undefined> {
    if (this.evalBusy() || this.saveBusy()) return undefined;
    const cases = Array.isArray(payload) ? payload : payload?.cases;
    const requestedRevision = Array.isArray(payload) ? undefined : payload?.revision;
    const modelOverride = Array.isArray(payload) ? undefined : payload?.modelOverride;
    this.evalBusy.set(true);
    this.evalError.set('');
    try {
      const saved = await this.saveWorkflow();
      if (!saved) return undefined;
      if (cases) await this.saveEvalCases(cases);
      const targetRevision = requestedRevision && requestedRevision > 0 ? requestedRevision : saved.revision;
      const result = await runtimeApi.evalsRun(saved.workflow.id, targetRevision, modelOverride);
      this.evalSuite.set(result);
      void this.refreshRuns();
      return result;
    } catch (error) {
      this.evalError.set(
        error instanceof Error ? error.message : this.i18n.t('Не удалось выполнить проверку.'),
      );
      throw error;
    } finally {
      this.evalBusy.set(false);
    }
  }

  async refreshRuns(): Promise<void> {
    try {
      this.runHistory.set(await runtimeApi.runs(this.docStore.diagram().id));
    } catch {
      this.runHistory.set([]);
    }
  }

  async startRun(): Promise<RunState | undefined> {
    if (this.running() || this.runBusy() || this.saveBusy()) return undefined;
    const input = this.runInput().trim();
    if (!input) return undefined;
    this.runBusy.set(true);
    try {
      const saved = await this.saveWorkflow();
      if (!saved) return undefined;
      if (
        !this.pendingRequest ||
        this.pendingRequest.workflowId !== saved.workflow.id ||
        this.pendingRequest.revision !== saved.revision ||
        this.pendingRequest.input !== input
      )
        this.pendingRequest = {
          id: crypto.randomUUID(),
          workflowId: saved.workflow.id,
          revision: saved.revision,
          input,
        };
      const run = await runtimeApi.start(saved.workflow.id, saved.revision, input, this.pendingRequest.id);
      this.pendingRequest = null;
      this.attachRun(run);
      return run;
    } finally {
      this.runBusy.set(false);
    }
  }

  async replayFrom(nodeId: string): Promise<RunState | undefined> {
    const parent = this.runState();
    if (!parent || this.running() || this.runBusy() || this.saveBusy()) return undefined;
    this.runBusy.set(true);
    try {
      const saved = await this.saveWorkflow();
      if (!saved) return undefined;
      if (
        !this.pendingReplay ||
        this.pendingReplay.runId !== parent.id ||
        this.pendingReplay.nodeId !== nodeId ||
        this.pendingReplay.revision !== saved.revision
      )
        this.pendingReplay = { id: crypto.randomUUID(), runId: parent.id, nodeId, revision: saved.revision };
      const next = await runtimeApi.replay(parent.id, nodeId, saved.revision, this.pendingReplay.id);
      this.pendingReplay = null;
      this.comparisonRun.set(parent);
      this.attachRun(next);
      return next;
    } finally {
      this.runBusy.set(false);
    }
  }

  async showRun(id: string): Promise<void> {
    this.streamRun(await api<RunState>(`/runs/${id}`));
    this.runTab.set('trace');
  }

  async stopRun(): Promise<void> {
    const run = this.runState();
    if (!run || !['running', 'waiting'].includes(run.status)) return;
    await runtimeApi.stop(run.id);
  }

  async compareWith(id: string): Promise<void> {
    if (!id) {
      this.comparisonRun.set(null);
      return;
    }
    this.comparisonRun.set(await api<RunState>(`/runs/${id}`));
  }

  async answerHuman(answer: 'true' | 'false'): Promise<void> {
    const run = this.runState();
    const request = run?.pending;
    if (!run || !request || request.answer || this.decisionBusy()) return;
    this.decisionBusy.set(true);
    this.decisionError.set('');
    try {
      await runtimeApi.answer(run.id, request.id, answer, this.decisionNote(), this.decisionDraft());
      this.decisionNote.set('');
      this.decisionDraft.set('');
    } catch (error) {
      this.decisionError.set(
        error instanceof Error ? error.message : this.i18n.t('Не удалось сохранить решение.'),
      );
    } finally {
      this.decisionBusy.set(false);
    }
  }

  attachRun(run: RunState): void {
    this.streamRun(run);
    this.runTab.set('trace');
    this.activeStep.set('');
    this.runnerOpen.set(true);
    void this.refreshRuns();
  }

  private streamRun(run: RunState): void {
    if (this.comparisonRun()?.id === run.id) this.comparisonRun.set(null);
    this.stream?.close();
    this.stream = null;
    this.runState.set(run);
    this.runId.set(run.id);
    this.streamConnected.set(true);
    if (!['running', 'waiting'].includes(run.status)) return;
    const stream = new EventSource(`/api/runs/${run.id}/events`);
    this.stream = stream;
    stream.onmessage = (event) => {
      if (this.stream !== stream) return;
      try {
        const next = JSON.parse(event.data) as RunState;
        this.runState.set(next);
        this.streamConnected.set(true);
        if (!['running', 'waiting'].includes(next.status)) {
          stream.close();
          this.stream = null;
          void this.refreshRuns();
        }
      } catch {
        this.streamConnected.set(false);
      }
    };
    stream.onerror = () => this.streamConnected.set(false);
  }
}
