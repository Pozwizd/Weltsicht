import type {
  Diagram,
  EvalCase,
  KnowledgeDocSummary,
  McpServerStatus,
  RunState,
  RunSummary,
  RuntimeHealth,
  SavedWorkflow,
  ToolCatalogItem,
  WorkflowEvalSuite,
} from '../../shared/workflow';

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers);
  if (options?.body !== undefined && !headers.has('content-type'))
    headers.set('content-type', 'application/json');
  const response = await fetch(`/api${path}`, {
    ...options,
    headers,
    signal: options?.signal ?? AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({ error: 'Сервер исполнения вернул некорректный ответ.' }));
  if (!response.ok) throw new Error(data.error ?? `Ошибка ${response.status}`);
  return data as T;
}
export const runtimeApi = {
  health: () => api<RuntimeHealth>('/health'),
  tools: () => api<ToolCatalogItem[]>('/tools'),
  mcpStatus: () => api<McpServerStatus[]>('/mcp'),
  reloadMcp: () => api<McpServerStatus[]>('/mcp/reload', { method: 'POST', body: '{}' }),
  knowledge: () => api<KnowledgeDocSummary[]>('/knowledge'),
  saveKnowledge: (name: string, content: string) =>
    api<KnowledgeDocSummary>('/knowledge', {
      method: 'POST',
      body: JSON.stringify({ name, content }),
    }),
  deleteKnowledge: (name: string) => api(`/knowledge/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  list: () => api<SavedWorkflow[]>('/workflows'),
  save: (workflow: Diagram, revision: number) =>
    api<SavedWorkflow>(`/workflows/${workflow.id}`, {
      method: 'PUT',
      body: JSON.stringify({ workflow, revision }),
    }),
  deleteWorkflow: (id: string) => api(`/workflows/${id}`, { method: 'DELETE' }),
  draft: (prompt: string, provider?: 'openai' | 'anthropic', model?: string) =>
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
  evalsRun: (workflowId: string, revision: number) =>
    api<WorkflowEvalSuite>(`/workflows/${workflowId}/evals/run`, {
      method: 'POST',
      signal: AbortSignal.timeout(120000),
      body: JSON.stringify({ revision }),
    }),
};
