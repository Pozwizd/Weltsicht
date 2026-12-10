import type {
  AgentReadinessReport,
  ConditionOperator,
  CustomCompactionTypeSpec,
  CustomMemoryTypeSpec,
  Diagram,
  EvalCase,
  EvalModelOverride,
  ExternalMemoryBackend,
  KnowledgeDocSummary,
  McpServerStatus,
  MemoryConnectionStatus,
  NodeConfig,
  OpenAILogin,
  ProviderAuthStatus,
  ProviderModelInfo,
  ProviderSummary,
  PublishedEndpoint,
  PublishEndpointResult,
  RunState,
  RunSummary,
  RuntimeHealth,
  SavedWorkflow,
  ToolCatalogItem,
  ToolExecutionModeChoice,
  WorkspaceExtensionStatus,
  WorkflowEvalSuite,
  WorkflowRevisionSnapshot,
  WorkflowSchedule,
} from '../../shared/workflow';
import { getActiveLocale, tr } from './diagram.model';
import type { HarnessBundle } from '../../shared/pi-export';
import type {
  CompactionStrategy,
  SessionBranchComparison,
  SessionContextView,
  SessionJson,
  SessionState,
  ToolPolicy,
  ToolPolicyRule,
} from '../../shared/session';

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers);
  if (options?.body !== undefined && !headers.has('content-type'))
    headers.set('content-type', 'application/json');
  if (!headers.has('x-weltsicht-locale')) {
    headers.set('x-weltsicht-locale', getActiveLocale());
  }
  const response = await fetch(`/api${path}`, {
    ...options,
    headers,
    signal: options?.signal ?? AbortSignal.timeout(15000),
  });
  const data = await response
    .json()
    .catch(() => ({ error: tr('Сервер исполнения вернул некорректный ответ.') }));
  if (!response.ok) throw new Error(data.error ?? `${tr('Ошибка')} ${response.status}`);
  return data as T;
}
export const runtimeApi = {
  health: () => api<RuntimeHealth>('/health'),
  providers: () => api<ProviderSummary[]>('/providers'),
  providerModels: (id: string) => api<ProviderModelInfo[]>(`/providers/${encodeURIComponent(id)}/models`),
  providerAuthStatus: (providerId: string) =>
    api<ProviderAuthStatus>(`/auth/${encodeURIComponent(providerId)}`),
  providerAuthLogin: (providerId: string) =>
    api<OpenAILogin>(`/auth/${encodeURIComponent(providerId)}/login`, { method: 'POST', body: '{}' }),
  providerAuthAnswer: (providerId: string, id: string, promptId: string, value: string) =>
    api<{ ok: boolean }>(`/auth/${encodeURIComponent(providerId)}/answer`, {
      method: 'POST',
      body: JSON.stringify({ id, promptId, value }),
    }),
  providerAuthCancel: (providerId: string, id: string) =>
    api<ProviderAuthStatus>(`/auth/${encodeURIComponent(providerId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  providerAuthLogout: (providerId: string) =>
    api<ProviderAuthStatus>(`/auth/${encodeURIComponent(providerId)}/logout`, { method: 'POST', body: '{}' }),
  providerAuthSetApiKey: (providerId: string, apiKey: string) =>
    api<ProviderAuthStatus>(`/auth/${encodeURIComponent(providerId)}/api-key`, {
      method: 'POST',
      body: JSON.stringify({ apiKey }),
    }),
  tools: () => api<ToolCatalogItem[]>('/tools'),
  mcpStatus: () => api<McpServerStatus[]>('/mcp'),
  reloadMcp: () => api<McpServerStatus[]>('/mcp/reload', { method: 'POST', body: '{}' }),
  saveMcpServer: (name: string, payload: { url: string; headers?: Record<string, string> }) =>
    api<McpServerStatus[]>(`/mcp/${encodeURIComponent(name)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteMcpServer: (name: string) =>
    api<McpServerStatus[]>(`/mcp/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  extensions: () => api<WorkspaceExtensionStatus[]>('/extensions'),
  loadExtensions: (cwd: string) =>
    api<WorkspaceExtensionStatus[]>('/extensions/load', { method: 'POST', body: JSON.stringify({ cwd }) }),
  clearExtensions: () => api<WorkspaceExtensionStatus[]>('/extensions/clear', { method: 'POST', body: '{}' }),
  exportSessionTs: (id: string) =>
    api<{ filename: string; content: string; bundle: HarnessBundle }>(
      `/sessions/${encodeURIComponent(id)}/export-ts`,
    ),
  knowledge: () => api<KnowledgeDocSummary[]>('/knowledge'),
  saveKnowledge: (name: string, content: string) =>
    api<KnowledgeDocSummary>('/knowledge', {
      method: 'POST',
      body: JSON.stringify({ name, content }),
    }),
  deleteKnowledge: (name: string) => api(`/knowledge/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  memoryConnections: () => api<MemoryConnectionStatus[]>('/memory-connections'),
  saveMemoryConnection: (
    id: string,
    payload: { backend: ExternalMemoryBackend; url: string; namespace?: string; secret?: string },
  ) =>
    api<MemoryConnectionStatus[]>(`/memory-connections/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteMemoryConnection: (id: string) =>
    api<MemoryConnectionStatus[]>(`/memory-connections/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  list: () => api<SavedWorkflow[]>('/workflows'),
  save: (workflow: Diagram, revision: number) =>
    api<SavedWorkflow>(`/workflows/${workflow.id}`, {
      method: 'PUT',
      body: JSON.stringify({ workflow, revision }),
    }),
  workflowRevisions: (id: string) =>
    api<WorkflowRevisionSnapshot[]>(`/workflows/${encodeURIComponent(id)}/revisions`),
  preflightWorkflow: (id: string) =>
    api<AgentReadinessReport>(`/workflows/${encodeURIComponent(id)}/preflight`),
  restoreWorkflowRevision: (id: string, revision: number, expectedRevision?: number) =>
    api<SavedWorkflow>(`/workflows/${encodeURIComponent(id)}/revisions/${revision}/restore`, {
      method: 'POST',
      body: JSON.stringify(expectedRevision !== undefined ? { expectedRevision } : {}),
    }),
  published: () => api<PublishedEndpoint[]>('/published'),
  publishWorkflow: (
    slug: string,
    payload: {
      workflowId: string;
      pinnedRevision?: number | null;
      requireAuth?: boolean;
      rotateToken?: boolean;
      enabled?: boolean;
      triggerOperator?: ConditionOperator;
      triggerValue?: string;
      inputTemplate?: string;
    },
  ) =>
    api<PublishEndpointResult>(`/published/${encodeURIComponent(slug)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  unpublishWorkflow: (slug: string) =>
    api<{ ok: boolean }>(`/published/${encodeURIComponent(slug)}`, { method: 'DELETE' }),
  schedules: (workflowId?: string) =>
    api<WorkflowSchedule[]>(
      workflowId ? `/schedules?workflowId=${encodeURIComponent(workflowId)}` : '/schedules',
    ),
  createSchedule: (payload: {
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
  }) =>
    api<WorkflowSchedule>('/schedules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSchedule: (
    id: string,
    payload: {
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
    },
  ) =>
    api<WorkflowSchedule>(`/schedules/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteSchedule: (id: string) =>
    api<{ ok: boolean }>(`/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  runScheduleNow: (id: string) =>
    api<{ schedule: WorkflowSchedule; run: RunState }>(`/schedules/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      signal: AbortSignal.timeout(60000),
      body: '{}',
    }),
  deleteWorkflow: (id: string) => api(`/workflows/${id}`, { method: 'DELETE' }),
  draft: (prompt: string, provider?: string, model?: string) =>
    api<Diagram>('/workflows/draft', {
      method: 'POST',
      signal: AbortSignal.timeout(90000),
      body: JSON.stringify({ prompt, ...(provider ? { provider } : {}), ...(model ? { model } : {}) }),
    }),
  start: (id: string, revision: number, input: string, requestId: string) =>
    api<RunState>(`/workflows/${id}/runs`, {
      method: 'POST',
      body: JSON.stringify({ revision, input, requestId }),
    }),
  runs: (id: string) => api<RunSummary[]>(`/workflows/${id}/runs`),
  stop: (id: string) => api(`/runs/${id}/stop`, { method: 'POST', body: '{}' }),
  replay: (id: string, nodeId: string, revision: number, requestId: string) =>
    api<RunState>(`/runs/${id}/replay`, {
      method: 'POST',
      body: JSON.stringify({ nodeId, revision, requestId }),
    }),
  answer: (id: string, requestId: string, answer: 'true' | 'false', note: string, output?: string) =>
    api<RunState>(`/runs/${id}/answer`, {
      method: 'POST',
      body: JSON.stringify({ requestId, answer, note, ...(output !== undefined ? { output } : {}) }),
    }),
  evalsGet: (workflowId: string) => api<WorkflowEvalSuite>(`/workflows/${workflowId}/evals`),
  evalsSave: (workflowId: string, cases: EvalCase[]) =>
    api<WorkflowEvalSuite>(`/workflows/${workflowId}/evals`, {
      method: 'PUT',
      body: JSON.stringify({ cases }),
    }),
  evalsRun: (workflowId: string, revision: number, modelOverride?: EvalModelOverride) =>
    api<WorkflowEvalSuite>(`/workflows/${workflowId}/evals/run`, {
      method: 'POST',
      signal: AbortSignal.timeout(120000),
      body: JSON.stringify({ revision, ...(modelOverride ? { modelOverride } : {}) }),
    }),
  sessions: () => api<SessionState[]>('/sessions'),
  createSession: (body: {
    title?: string;
    workflowId?: string;
    cwd?: string;
    provider?: string;
    model?: string;
    thinkingLevel?: NodeConfig['thinkingLevel'];
    instructions?: string;
    tools?: string[];
    toolExecutionMode?: ToolExecutionModeChoice;
    maxTurns?: number;
    toolPolicy?: ToolPolicy;
    toolRules?: ToolPolicyRule[];
    compactionStrategy?: CompactionStrategy;
    compactionWorkflowId?: string;
  }) => api<SessionState>('/sessions', { method: 'POST', body: JSON.stringify(body) }),
  getSession: (id: string) => api<SessionState>(`/sessions/${encodeURIComponent(id)}`),
  updateSession: (
    id: string,
    body: Partial<{
      title: string;
      workflowId: string;
      cwd: string;
      provider: string;
      model: string;
      thinkingLevel: NodeConfig['thinkingLevel'];
      instructions: string;
      tools: string[];
      toolExecutionMode: ToolExecutionModeChoice;
      maxTurns: number;
      toolPolicy: ToolPolicy;
      toolRules: ToolPolicyRule[];
      compactionStrategy: CompactionStrategy;
      compactionWorkflowId: string;
    }>,
  ) =>
    api<SessionState>(`/sessions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteSession: (id: string) =>
    api<{ ok: boolean }>(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  startSessionTurn: (
    id: string,
    body: { input: string; workflowId?: string; revision?: number; requestId?: string },
  ) =>
    api<RunState>(`/sessions/${encodeURIComponent(id)}/turns`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  steerSession: (id: string, content: string, mode: 'steer' | 'followUp' = 'steer') =>
    api<{ submissionId: string; session: SessionState }>(`/sessions/${encodeURIComponent(id)}/steer`, {
      method: 'POST',
      body: JSON.stringify({ content, mode }),
    }),
  continueSession: (id: string) =>
    api<{ submissionId: string; session: SessionState }>(`/sessions/${encodeURIComponent(id)}/continue`, {
      method: 'POST',
      body: '{}',
    }),
  abortSession: (id: string) =>
    api<SessionState>(`/sessions/${encodeURIComponent(id)}/abort`, { method: 'POST', body: '{}' }),
  resetSession: (id: string, handoff?: string) =>
    api<SessionState>(`/sessions/${encodeURIComponent(id)}/reset`, {
      method: 'POST',
      body: JSON.stringify({ ...(handoff ? { handoff } : {}) }),
    }),
  forkSession: (id: string, at: number, title?: string) =>
    api<SessionState>(`/sessions/${encodeURIComponent(id)}/fork`, {
      method: 'POST',
      body: JSON.stringify({ at, ...(title ? { title } : {}) }),
    }),
  compactSession: (
    id: string,
    body?: { instructions?: string; strategy?: CompactionStrategy; compactionWorkflowId?: string },
  ) =>
    api<{ compacted: boolean; strategy: CompactionStrategy; context: SessionContextView }>(
      `/sessions/${encodeURIComponent(id)}/compact`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(60000),
        body: JSON.stringify(body ?? {}),
      },
    ),
  sessionContext: (id: string) => api<SessionContextView>(`/sessions/${encodeURIComponent(id)}/context`),
  editSessionContext: (id: string, body: { target: number; action: 'omit' | 'replace'; text?: string }) =>
    api<SessionContextView>(`/sessions/${encodeURIComponent(id)}/context/edit`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  decideSessionTool: (
    id: string,
    body: {
      approvalId: string;
      decision: 'allow' | 'allow_session' | 'deny';
      args?: Record<string, SessionJson>;
      reason?: string;
    },
  ) =>
    api<SessionState>(`/sessions/${encodeURIComponent(id)}/tool-decision`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  compareSessions: (id: string, otherId: string) =>
    api<SessionBranchComparison>(
      `/sessions/${encodeURIComponent(id)}/compare?other=${encodeURIComponent(otherId)}`,
    ),
  customTypes: () =>
    api<{ memoryTypes: CustomMemoryTypeSpec[]; compactionTypes: CustomCompactionTypeSpec[] }>(
      '/custom-types',
    ),
  saveCustomMemoryType: (spec: CustomMemoryTypeSpec) =>
    api<CustomMemoryTypeSpec>('/custom-types/memory', {
      method: 'POST',
      body: JSON.stringify(spec),
    }),
  deleteCustomMemoryType: (id: string) =>
    api<{ deleted: true; id: string }>(`/custom-types/memory/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  saveCustomCompactionType: (spec: CustomCompactionTypeSpec) =>
    api<CustomCompactionTypeSpec>('/custom-types/compaction', {
      method: 'POST',
      body: JSON.stringify(spec),
    }),
  deleteCustomCompactionType: (id: string) =>
    api<{ deleted: true; id: string }>(`/custom-types/compaction/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};
