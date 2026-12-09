import { NODE_DEFINITIONS, nodeDefinition, defaultInputPort, isBranchNode } from './node-registry';
export * from './node-registry';
export { layoutDiagram } from './layout';
export type ShapeKind = 'process' | 'decision' | 'terminal' | 'note';
export type NodeColor = 'sage' | 'blue' | 'amber' | 'rose' | 'slate';
export type LineStyle = 'curve' | 'straight';
export type NodeType =
  | 'input'
  | 'context'
  | 'agent'
  | 'condition'
  | 'output'
  | 'wait'
  | 'collect'
  | 'transform'
  | 'approval'
  | 'compact'
  | 'memory_canon'
  | 'memory_state'
  | 'memory_wiki'
  | 'memory_rag'
  | 'memory_experiential'
  | 'memory_custom'
  | 'compaction_sliding'
  | 'compaction_structured'
  | 'compaction_llm'
  | 'compaction_custom';
export const MEMORY_NODE_TYPES = [
  'memory_canon',
  'memory_state',
  'memory_wiki',
  'memory_rag',
  'memory_experiential',
  'memory_custom',
] as const;
export type MemoryNodeType = (typeof MEMORY_NODE_TYPES)[number];
export function isMemoryNode(type: NodeType): type is MemoryNodeType {
  return (MEMORY_NODE_TYPES as readonly string[]).includes(type);
}
export const COMPACTION_NODE_TYPES = [
  'compaction_sliding',
  'compaction_structured',
  'compaction_llm',
  'compaction_custom',
] as const;
export type CompactionNodeType = (typeof COMPACTION_NODE_TYPES)[number];
export function isCompactionNode(type: NodeType): type is CompactionNodeType {
  return (COMPACTION_NODE_TYPES as readonly string[]).includes(type);
}
export function isAttachmentNode(type: NodeType): boolean {
  return isMemoryNode(type) || isCompactionNode(type);
}
export function isAttachmentPort(targetPort: string): boolean {
  return targetPort === 'memory' || targetPort === 'compaction';
}
export const MEMORY_SLOTS = [
  'onCycleBoot',
  'onBeforeStep',
  'stepTools',
  'onAfterStep',
  'onCycleComplete',
] as const;
export type MemorySlot = (typeof MEMORY_SLOTS)[number];
export const EXTERNAL_MEMORY_BACKENDS = [
  'postgres',
  'qdrant',
  'pgvector',
  'hindsight',
  'graphiti',
  'http_webhook',
] as const;
export type ExternalMemoryBackend = (typeof EXTERNAL_MEMORY_BACKENDS)[number];
export const LOCAL_MEMORY_BACKENDS = [
  'markdown_inline',
  'markdown_file',
  'sqlite_local',
  'markdown_wiki',
  'local_bm25',
  'local_experiential',
] as const;
export type MemoryBackend = ExternalMemoryBackend | (typeof LOCAL_MEMORY_BACKENDS)[number];
export function requiresMemoryConnection(backend: MemoryBackend): backend is ExternalMemoryBackend {
  return (EXTERNAL_MEMORY_BACKENDS as readonly string[]).includes(backend);
}
export const MAX_MEMORY_PUSH_TOKENS = 2500;
export const WARN_MEMORY_PUSH_TOKENS = 1500;
export type MemoryConnectionStatus = {
  id: string;
  backend: ExternalMemoryBackend;
  url: string;
  namespace: string;
  hasSecret: boolean;
  configured: boolean;
};
export type SessionMode = 'isolated' | 'shared' | 'forked';
export type ToolExecutionModeChoice = 'direct' | 'codemode' | 'tool_search';
export const TOOL_EXECUTION_MODES: readonly ToolExecutionModeChoice[] = ['direct', 'codemode', 'tool_search'];
export type ConditionOperator = 'contains' | 'not_contains' | 'equals' | 'not_equals' | 'regex' | 'json_path';
export const CONDITION_OPERATORS: readonly ConditionOperator[] = [
  'contains',
  'not_contains',
  'equals',
  'not_equals',
  'regex',
  'json_path',
];
export type StopOutcomeMode = 'completed' | 'failed';
export type WorkflowStopPolicy = {
  maxLoops?: number;
  maxTokens?: number;
  maxDurationSeconds?: number;
  maxToolErrors?: number;
  goalOperator?: ConditionOperator;
  goalValue?: string;
  onLimit?: StopOutcomeMode;
};
export type RunStopReasonKind =
  | 'goal_reached'
  | 'max_loops'
  | 'max_tokens'
  | 'max_duration'
  | 'max_tool_errors';
export type RunStopReason = {
  kind: RunStopReasonKind;
  message: string;
};
export type NodeConfig = {
  instructions: string;
  prompt: string;
  provider: string;
  model: string;
  thinkingLevel: 'off' | 'low' | 'medium' | 'high';
  sessionMode: SessionMode;
  toolExecutionMode: ToolExecutionModeChoice;
  maxTurns: number;
  responseFormat: 'text' | 'json';
  outputSchema: string;
  yieldCheckOperator: ConditionOperator;
  yieldCheckValue: string;
  compactionStrategy: 'default' | 'prune_tools' | 'structured_memory' | 'custom_prompt' | 'workflow';
  compactionWorkflowId?: string;
  compactionReserveTokens: number;
  compactionKeepRecentTokens: number;
  compactionBackgroundTokens: number;
  compactionFlushToMemory: 'on' | 'off';
  customTypeId?: string;
  text: string;
  source: 'input' | 'previous';
  operator: ConditionOperator;
  value: string;
  seconds: number;
  maxIterations: number;
  tools: string[];
  memoryBackend: MemoryBackend;
  memoryConnectionId: string;
  memorySourcePath: string;
  memoryPushTokens: number;
  memoryRawLedger: 'on' | 'off';
  memoryStreamScope: 'dialogue' | 'repo_docs' | 'user_profile';
};
export type CanvasNode = {
  id: string;
  schemaVersion: 1;
  x: number;
  y: number;
  label: string;
  description: string;
  kind: ShapeKind;
  color: NodeColor;
  type: NodeType;
  config: NodeConfig;
};
export type CanvasLink = {
  id: string;
  from: string;
  to: string;
  label: string;
  style: LineStyle;
  dashed: boolean;
  output: 'default' | 'true' | 'false';
  targetPort: string;
  loop?: boolean;
  memorySlots?: MemorySlot[];
};
export type Diagram = {
  version: 3;
  id: string;
  title: string;
  nodes: CanvasNode[];
  links: CanvasLink[];
  stopPolicy?: WorkflowStopPolicy;
};
export type TemplateKind =
  | 'research'
  | 'decision'
  | 'starter'
  | 'perspectives'
  | 'compaction'
  | 'verify_fix'
  | 'webhook_triage'
  | 'scheduled_monitor'
  | 'codemode_research'
  | 'archetype_companion'
  | 'archetype_code_worker'
  | 'archetype_hybrid_mentor'
  | 'archetype_researcher';
export type RunStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'aborted';
export type StepStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'aborted' | 'skipped';
export type Artifact = {
  id: string;
  sourceNodeId: string;
  sourceLabel: string;
  kind: 'text' | 'bundle';
  text: string;
  context: string;
  items: Artifact[];
};
export type StepUsage = {
  input: number;
  output: number;
  reasoning: number;
  totalTokens: number;
  costTotal: number;
};
export type ToolCallTrace = {
  id: string;
  name: string;
  args: string;
  status: 'pending' | 'running' | 'sleeping' | 'waiting' | 'done';
  output: string;
  isError?: boolean;
  durationMs?: number;
};
export type KnowledgeDocSummary = {
  name: string;
  size: number;
  updatedAt: number;
};
export type ToolCatalogItem = {
  name: string;
  description: string;
  source: 'builtin' | 'coding' | 'mcp' | 'extension' | 'workflow';
};
export const SUBWORKFLOW_TOOL_PREFIX = 'workflow__';
export function subworkflowToolName(workflowId: string): string {
  return `${SUBWORKFLOW_TOOL_PREFIX}${workflowId}`;
}
export function parseSubworkflowToolName(toolName: string): string | null {
  const match = toolName.match(/^workflow__([a-zA-Z0-9_-]{1,100})$/);
  return match ? match[1] : null;
}
export type WorkspaceExtensionStatus = {
  name: string;
  file: string;
  loaded: boolean;
  toolCount: number;
  tools: string[];
  hookCount: number;
  error?: string;
};
export type McpServerStatus = {
  name: string;
  url: string;
  connected: boolean;
  toolCount: number;
  tools: string[];
  hasHeaders?: boolean;
  error?: string;
};
export type EvalAssertionType =
  | 'not_empty'
  | 'contains'
  | 'not_contains'
  | 'equals'
  | 'regex'
  | 'json_path'
  | 'json_schema'
  | 'llm_judge';
export const EVAL_ASSERTION_TYPES: readonly EvalAssertionType[] = [
  'not_empty',
  'contains',
  'not_contains',
  'equals',
  'regex',
  'json_path',
  'json_schema',
  'llm_judge',
];
export type EvalModelOverride = { provider: string; model: string };
export type EvalCase = {
  id: string;
  label: string;
  input: string;
  assertion: EvalAssertionType;
  expected: string;
  maxTokens?: number;
  maxDurationMs?: number;
  judgeProvider?: string;
  judgeModel?: string;
};
export type EvalCaseResult = {
  caseId: string;
  label: string;
  runId: string;
  passed: boolean;
  status: RunStatus;
  output: string;
  expected: string;
  assertion: EvalAssertionType;
  durationMs: number;
  totalTokens: number;
  error?: string;
  reason?: string;
  judgeVerdict?: string;
};
export type EvalBatchResult = {
  id: string;
  revision: number;
  createdAt: number;
  passedCount: number;
  totalCount: number;
  totalTokens?: number;
  totalDurationMs?: number;
  modelOverride?: EvalModelOverride;
  results: EvalCaseResult[];
};
export type WorkflowEvalSuite = {
  workflowId: string;
  cases: EvalCase[];
  batches: EvalBatchResult[];
};
export type HumanRequest = {
  id: string;
  nodeId: string;
  stepId: string;
  prompt: string;
  draft?: string;
  createdAt: number;
  expiresAt: number;
  answer: '' | 'true' | 'false';
  note: string;
  editedOutput?: string;
};
export type HumanDecision = {
  requestId: string;
  answer: 'true' | 'false';
  note: string;
  at: number;
  edited?: boolean;
  editedOutput?: string;
};
export type RunStep = {
  id: string;
  nodeId: string;
  label: string;
  type: NodeType;
  status: StepStatus;
  input: string;
  output: string;
  context: string;
  instructions: string;
  branch: string;
  error: string;
  startedAt: number;
  finishedAt: number;
  inputs?: Artifact[];
  artifact?: Artifact;
  snapshot?: CanvasNode;
  reusedFrom?: { runId: string; stepId: string };
  usage?: StepUsage;
  editedByHuman?: boolean;
  toolCalls?: ToolCallTrace[];
  entryId?: number;
  iteration?: number;
};
export type RunState = {
  id: string;
  workflowId: string;
  sessionId?: string;
  title: string;
  revision: number;
  status: RunStatus;
  input: string;
  output: string;
  error: string;
  steps: RunStep[];
  startedAt: number;
  finishedAt: number;
  taskId: string;
  graph?: Diagram;
  pending?: HumanRequest | null;
  decisions?: HumanDecision[];
  parentRunId?: string;
  restartNodeId?: string;
  usage?: StepUsage;
  stopReason?: RunStopReason;
};
export type RunSummary = Pick<
  RunState,
  'id' | 'workflowId' | 'title' | 'status' | 'input' | 'startedAt' | 'finishedAt' | 'revision'
>;
export type SavedWorkflow = { workflow: Diagram; revision: number; updatedAt: number };
export type WorkflowRevisionSnapshot = {
  revision: number;
  savedAt: number;
  title: string;
  nodeCount: number;
  linkCount: number;
  restoredFrom?: number;
  workflow: Diagram;
};
export type WorkflowDiff = {
  titleChanged: boolean;
  addedNodes: { id: string; label: string; type: NodeType }[];
  removedNodes: { id: string; label: string; type: NodeType }[];
  changedNodes: { id: string; label: string; type: NodeType; fields: string[] }[];
  addedLinks: number;
  removedLinks: number;
  changedLinks: number;
  stopPolicyChanged?: boolean;
};
export type PublishedEndpoint = {
  slug: string;
  workflowId: string;
  title: string;
  pinnedRevision: number | null;
  requireAuth: boolean;
  hasToken: boolean;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  callCount: number;
  lastCalledAt?: number;
  triggerOperator?: ConditionOperator;
  triggerValue?: string;
  inputTemplate?: string;
};
export type PublishEndpointResult = {
  endpoint: PublishedEndpoint;
  token?: string;
};
export type PublishedRunStepSummary = {
  id: string;
  nodeId: string;
  label: string;
  type: NodeType;
  status: StepStatus;
  iteration?: number;
  output: string;
  error?: string;
};
export type PublishedRunResponse = {
  slug: string;
  runId: string;
  workflowId: string;
  revision: number;
  status: RunStatus;
  output: string;
  error?: string;
  usage?: StepUsage;
  stopReason?: RunStopReason;
  skipped?: boolean;
  skipReason?: string;
  steps: PublishedRunStepSummary[];
};
export type WorkflowSchedule = {
  id: string;
  workflowId: string;
  title: string;
  input: string;
  intervalMinutes: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  nextRunAt: number;
  lastRunAt?: number;
  lastRunId?: string;
  lastStatus?: RunStatus;
  lastError?: string;
  runCount: number;
  activeDays?: number[];
  windowStartHour?: number;
  windowEndHour?: number;
  maxRuns?: number;
  stopOnConsecutiveFailures?: number;
  consecutiveFailures?: number;
  stopOutputOperator?: ConditionOperator;
  stopWhenOutputMatches?: string;
  stoppedReason?: 'max_runs' | 'consecutive_failures' | 'goal_reached';
};
export type ProviderAuthMethod = 'none' | 'api_key' | 'chatgpt' | 'oauth';
export type ProviderSummary = {
  id: string;
  name: string;
  configured: boolean;
  method: ProviderAuthMethod;
  storedCredential?: 'oauth' | 'api_key' | null;
  supportsOAuth: boolean;
  oauthName?: string;
  supportsApiKey: boolean;
  modelCount: number;
};
export type ProviderModelInfo = {
  id: string;
  name: string;
  provider: string;
  contextWindow: number;
  maxTokens: number;
  reasoning: boolean;
  available: boolean;
};
export type OpenAILogin = {
  id: string;
  status: 'starting' | 'waiting' | 'exchanging' | 'completed' | 'failed' | 'cancelled';
  url: string;
  userCode?: string;
  message: string;
  error: string;
  prompt: {
    id: string;
    type: 'manual_code' | 'text' | 'secret' | 'select';
    message: string;
    placeholder: string;
    options: { id: string; label: string }[];
  } | null;
};
export type OpenAIAuthStatus = {
  connected: boolean;
  method: 'none' | 'api_key' | 'chatgpt';
  storedCredential?: 'oauth' | 'api_key' | null;
  subscription: boolean;
  login: OpenAILogin | null;
};
export type ProviderAuthStatus = {
  connected: boolean;
  method: ProviderAuthMethod;
  storedCredential?: 'oauth' | 'api_key' | null;
  subscription: boolean;
  login: OpenAILogin | null;
};
export type RuntimeHealth = {
  runtime: 'pi-durable';
  version: string;
  storage: 'sqlite';
  providers: { id: string; configured: boolean; method: ProviderAuthMethod }[];
};
export type ValidationIssue = { nodeId: string | null; message: string };

export const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function isValidProviderId(value: string): boolean {
  return PROVIDER_ID_PATTERN.test(value);
}

export type CustomMemoryTypeSpec = {
  id: string;
  name: string;
  description: string;
  color: NodeColor;
  backend: MemoryBackend;
  connectionId: string;
  sourcePath: string;
  defaultSlots: MemorySlot[];
  pushTokens: number;
  rawLedger: 'on' | 'off';
  streamScope: 'dialogue' | 'repo_docs' | 'user_profile';
  templateText: string;
  createdAt: number;
  updatedAt: number;
};
export type CustomCompactionTypeSpec = {
  id: string;
  name: string;
  description: string;
  color: NodeColor;
  strategy: 'default' | 'prune_tools' | 'structured_memory' | 'custom_prompt' | 'workflow';
  reserveTokens: number;
  keepRecentTokens: number;
  backgroundTokens: number;
  flushToMemory: 'on' | 'off';
  compactionWorkflowId: string;
  promptText: string;
  createdAt: number;
  updatedAt: number;
};

export const NODE_W = 208;
export const NODE_H = 104;
export const WORLD_W = 4800;
export const WORLD_H = 3200;
export const STORAGE_KEY = 'weltsicht.thinking.v2';
export const NODE_TYPES = NODE_DEFINITIONS;
export const COLORS: { id: NodeColor; name: string; hex: string; fill: string }[] = [
  { id: 'sage', name: 'Шалфей', hex: '#c6e991', fill: '#263526' },
  { id: 'blue', name: 'Голубой', hex: '#95c6ef', fill: '#223240' },
  { id: 'amber', name: 'Янтарный', hex: '#e7c381', fill: '#3b3324' },
  { id: 'rose', name: 'Розовый', hex: '#dda6bb', fill: '#3b2933' },
  { id: 'slate', name: 'Серый', hex: '#b1bcb7', fill: '#2b3330' },
];
export function resolveMemoryConnectionId(node: Pick<CanvasNode, 'config'>): string {
  return node.config.memoryConnectionId.trim() || `${node.config.memoryBackend}-default`;
}
export function defaultMemorySlots(type: MemoryNodeType, backend?: MemoryBackend): MemorySlot[] {
  if (type === 'memory_canon') return ['onCycleBoot'];
  if (type === 'memory_state') return ['onBeforeStep', 'stepTools', 'onAfterStep'];
  if (type === 'memory_wiki') return ['onCycleBoot', 'stepTools', 'onCycleComplete'];
  if (type === 'memory_rag') return ['stepTools'];
  if (type === 'memory_custom') {
    if (backend === 'markdown_inline' || backend === 'markdown_file') return ['onCycleBoot'];
    if (backend === 'sqlite_local' || backend === 'postgres')
      return ['onBeforeStep', 'stepTools', 'onAfterStep'];
    if (backend === 'markdown_wiki') return ['onCycleBoot', 'stepTools', 'onCycleComplete'];
    if (backend === 'local_bm25' || backend === 'qdrant' || backend === 'pgvector') return ['stepTools'];
    return ['onBeforeStep', 'stepTools', 'onCycleComplete'];
  }
  return ['onBeforeStep', 'stepTools', 'onCycleComplete'];
}
const SLOT_SHORT_LABELS: Record<MemorySlot, string> = {
  onCycleBoot: 'Boot',
  onBeforeStep: 'Push',
  stepTools: 'Pull',
  onAfterStep: 'Write',
  onCycleComplete: 'Idle',
};
export function formatMemorySlotsLabel(slots: readonly MemorySlot[]): string {
  return slots.map((slot) => SLOT_SHORT_LABELS[slot]).join(' · ');
}
export function defaultConfig(): NodeConfig {
  return {
    instructions: 'Ты — аналитик. Дай ясный, обоснованный ответ на задачу. Учитывай переданный контекст.',
    prompt: '{{previous}}',
    provider: 'openai',
    model: 'gpt-6-sol',
    thinkingLevel: 'off',
    sessionMode: 'isolated',
    toolExecutionMode: 'direct',
    maxTurns: 0,
    responseFormat: 'text',
    outputSchema: '',
    yieldCheckOperator: 'contains',
    yieldCheckValue: '',
    compactionStrategy: 'default',
    compactionWorkflowId: '',
    compactionReserveTokens: 16384,
    compactionKeepRecentTokens: 20000,
    compactionBackgroundTokens: 0,
    compactionFlushToMemory: 'on',
    text: '',
    source: 'previous',
    operator: 'contains',
    value: '',
    seconds: 5,
    maxIterations: 3,
    tools: [],
    memoryBackend: 'markdown_inline',
    memoryConnectionId: '',
    memorySourcePath: '',
    memoryPushTokens: 500,
    memoryRawLedger: 'on',
    memoryStreamScope: 'dialogue',
  };
}
export function emptyDiagram(): Diagram {
  return { version: 3, id: crypto.randomUUID(), title: 'Новый граф мышления', nodes: [], links: [] };
}
export function makeNode(type: NodeType, x: number, y: number, label?: string): CanvasNode {
  const definition = NODE_TYPES.find((item) => item.type === type)!;
  const config = defaultConfig();
  if (type === 'output' || type === 'transform') config.text = '{{previous}}';
  if (type === 'approval') {
    config.text = 'Проверьте результат и выберите, продолжать ли работу.\n\n{{previous}}';
    config.seconds = 0;
  }
  if (type === 'compact') {
    config.compactionStrategy = 'structured_memory';
    config.text = '';
  }
  if (type === 'memory_canon') {
    config.memoryBackend = 'markdown_inline';
    config.memorySourcePath = 'SOUL.md';
    config.memoryPushTokens = 0;
    config.text = '# Правила и инварианты агента\n- Действуй точно в рамках задачи.';
  } else if (type === 'memory_state') {
    config.memoryBackend = 'sqlite_local';
    config.memoryRawLedger = 'on';
    config.memoryPushTokens = 500;
  } else if (type === 'memory_wiki') {
    config.memoryBackend = 'markdown_wiki';
    config.memorySourcePath = 'project-wiki';
    config.memoryStreamScope = 'repo_docs';
    config.memoryPushTokens = 400;
    config.text = '# Index Wiki\n- [hot](hot.md) — актуальная карта проекта';
  } else if (type === 'memory_rag') {
    config.memoryBackend = 'local_bm25';
    config.memoryPushTokens = 0;
  } else if (type === 'memory_experiential') {
    config.memoryBackend = 'hindsight';
    config.memoryConnectionId = 'hindsight-main';
    config.memorySourcePath = 'default-bank';
    config.memoryStreamScope = 'user_profile';
    config.memoryPushTokens = 600;
  } else if (type === 'memory_custom') {
    config.memoryBackend = 'http_webhook';
    config.memoryPushTokens = 400;
  } else if (type === 'compaction_sliding') {
    config.compactionStrategy = 'default';
    config.compactionReserveTokens = 16384;
    config.compactionKeepRecentTokens = 20000;
    config.compactionBackgroundTokens = 0;
    config.compactionFlushToMemory = 'on';
  } else if (type === 'compaction_structured') {
    config.compactionStrategy = 'structured_memory';
    config.compactionReserveTokens = 16384;
    config.compactionKeepRecentTokens = 20000;
    config.compactionBackgroundTokens = 0;
    config.compactionFlushToMemory = 'on';
  } else if (type === 'compaction_llm') {
    config.compactionStrategy = 'custom_prompt';
    config.compactionReserveTokens = 16384;
    config.compactionKeepRecentTokens = 20000;
    config.compactionBackgroundTokens = 0;
    config.compactionFlushToMemory = 'on';
    config.text = 'Сожми историю диалога, сохранив ключевые факты, решения и открытые задачи.';
  } else if (type === 'compaction_custom') {
    config.compactionStrategy = 'custom_prompt';
    config.compactionReserveTokens = 16384;
    config.compactionKeepRecentTokens = 20000;
    config.compactionBackgroundTokens = 0;
    config.compactionFlushToMemory = 'on';
  }
  return {
    id: crypto.randomUUID(),
    schemaVersion: definition.version,
    x,
    y,
    label: label ?? definition.name,
    description: '',
    kind: definition.kind,
    color: definition.color,
    type,
    config,
  };
}
export function makeLink(
  from: string,
  to: string,
  output: CanvasLink['output'] = 'default',
  targetPort = 'input',
): CanvasLink {
  return {
    id: crypto.randomUUID(),
    from,
    to,
    label: output === 'true' ? 'Да' : output === 'false' ? 'Нет' : '',
    style: 'curve',
    dashed: false,
    output,
    targetPort,
  };
}
export function makeMemoryLink(
  from: string,
  to: string,
  sourceType: MemoryNodeType,
  slots?: MemorySlot[],
  backend?: MemoryBackend,
): CanvasLink {
  const resolved = slots ? [...new Set(slots)] : defaultMemorySlots(sourceType, backend);
  return {
    id: crypto.randomUUID(),
    from,
    to,
    label: formatMemorySlotsLabel(resolved),
    style: 'curve',
    dashed: true,
    output: 'default',
    targetPort: 'memory',
    memorySlots: resolved,
  };
}
export function makeCompactionLink(from: string, to: string, label = 'Сжатие'): CanvasLink {
  return {
    id: crypto.randomUUID(),
    from,
    to,
    label,
    style: 'curve',
    dashed: true,
    output: 'default',
    targetPort: 'compaction',
  };
}

const ALL_MEMORY_BACKENDS: readonly MemoryBackend[] = [...LOCAL_MEMORY_BACKENDS, ...EXTERNAL_MEMORY_BACKENDS];
const ALL_COMPACTION_STRATEGIES = [
  'default',
  'prune_tools',
  'structured_memory',
  'custom_prompt',
  'workflow',
] as const;

export function parseCustomMemoryType(raw: unknown): CustomMemoryTypeSpec {
  const src = object(raw);
  const specId = id(src['id'] ?? crypto.randomUUID());
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(specId)) {
    throw new Error('Некорректный ID пользовательского типа памяти.');
  }
  const name = text(src['name'], 80).trim();
  if (!name) throw new Error('Укажите название типа памяти.');
  const description = text(src['description'] ?? '', 240).trim();
  const colorRaw = String(src['color'] ?? 'blue');
  if (!COLORS.some((c) => c.id === colorRaw)) throw new Error('Некорректный цвет типа памяти.');
  const backendRaw = String(src['backend'] ?? 'http_webhook');
  if (!(ALL_MEMORY_BACKENDS as readonly string[]).includes(backendRaw)) {
    throw new Error('Неизвестный бэкенд пользовательского типа памяти.');
  }
  const connectionId = text(src['connectionId'] ?? '', 80).trim();
  if (connectionId && !/^[a-zA-Z0-9_-]{1,80}$/.test(connectionId)) {
    throw new Error('Некорректный ID подключения памяти.');
  }
  const sourcePath = text(src['sourcePath'] ?? '', 120).trim();
  if (sourcePath && (sourcePath.includes('..') || sourcePath.includes('\0'))) {
    throw new Error('Некорректный путь источника памяти.');
  }
  const rawSlots = Array.isArray(src['defaultSlots'])
    ? src['defaultSlots']
    : defaultMemorySlots('memory_custom', backendRaw as MemoryBackend);
  const slots = new Set<MemorySlot>();
  for (const s of rawSlots) {
    if (typeof s !== 'string' || !(MEMORY_SLOTS as readonly string[]).includes(s)) {
      throw new Error('Некорректный слот врезки памяти.');
    }
    slots.add(s as MemorySlot);
  }
  if (!slots.size) throw new Error('Выберите хотя бы один слот врезки по умолчанию.');
  const pushTokens = Number(src['pushTokens'] ?? 400);
  if (!Number.isInteger(pushTokens) || pushTokens < 0 || pushTokens > MAX_MEMORY_PUSH_TOKENS) {
    throw new Error(`Лимит Push-впрыска должен быть от 0 до ${MAX_MEMORY_PUSH_TOKENS} токенов.`);
  }
  const rawLedgerRaw = String(src['rawLedger'] ?? 'on');
  if (rawLedgerRaw !== 'on' && rawLedgerRaw !== 'off') {
    throw new Error('Поле rawLedger должно быть on или off.');
  }
  const streamScopeRaw = String(src['streamScope'] ?? 'dialogue');
  if (streamScopeRaw !== 'dialogue' && streamScopeRaw !== 'repo_docs' && streamScopeRaw !== 'user_profile') {
    throw new Error('Некорректный поток записи памяти.');
  }
  const templateText = text(src['templateText'] ?? '', 20000);
  const now = Date.now();
  return {
    id: specId,
    name,
    description,
    color: colorRaw as NodeColor,
    backend: backendRaw as MemoryBackend,
    connectionId,
    sourcePath,
    defaultSlots: [...slots],
    pushTokens,
    rawLedger: rawLedgerRaw,
    streamScope: streamScopeRaw,
    templateText,
    createdAt:
      typeof src['createdAt'] === 'number' && Number.isFinite(src['createdAt']) ? src['createdAt'] : now,
    updatedAt:
      typeof src['updatedAt'] === 'number' && Number.isFinite(src['updatedAt']) ? src['updatedAt'] : now,
  };
}

export function parseCustomCompactionType(raw: unknown): CustomCompactionTypeSpec {
  const src = object(raw);
  const specId = id(src['id'] ?? crypto.randomUUID());
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(specId)) {
    throw new Error('Некорректный ID пользовательского типа сжатия.');
  }
  const name = text(src['name'], 80).trim();
  if (!name) throw new Error('Укажите название типа сжатия.');
  const description = text(src['description'] ?? '', 240).trim();
  const colorRaw = String(src['color'] ?? 'rose');
  if (!COLORS.some((c) => c.id === colorRaw)) throw new Error('Некорректный цвет типа сжатия.');
  const strategyRaw = String(src['strategy'] ?? 'custom_prompt');
  if (!(ALL_COMPACTION_STRATEGIES as readonly string[]).includes(strategyRaw)) {
    throw new Error('Неизвестная стратегия сжатия.');
  }
  const reserveTokens = Number(src['reserveTokens'] ?? 16384);
  if (!Number.isInteger(reserveTokens) || reserveTokens < 1000 || reserveTokens > 200000) {
    throw new Error('Порог reserveTokens должен быть целым числом от 1000 до 200000.');
  }
  const keepRecentTokens = Number(src['keepRecentTokens'] ?? 20000);
  if (!Number.isInteger(keepRecentTokens) || keepRecentTokens < 500 || keepRecentTokens > 100000) {
    throw new Error('Параметр keepRecentTokens должен быть целым числом от 500 до 100000.');
  }
  const backgroundTokens = Number(src['backgroundTokens'] ?? 0);
  if (!Number.isInteger(backgroundTokens) || backgroundTokens < 0 || backgroundTokens > 200000) {
    throw new Error('Параметр backgroundTokens должен быть целым числом от 0 до 200000.');
  }
  const flushRaw = String(src['flushToMemory'] ?? 'on');
  if (flushRaw !== 'on' && flushRaw !== 'off') {
    throw new Error('Поле flushToMemory должно быть on или off.');
  }
  const compactionWorkflowId = text(src['compactionWorkflowId'] ?? '', 100).trim();
  if (compactionWorkflowId && !/^[a-zA-Z0-9_-]{1,100}$/.test(compactionWorkflowId)) {
    throw new Error('Некорректный идентификатор графа-компрессора.');
  }
  const promptText = text(src['promptText'] ?? '', 20000);
  const now = Date.now();
  return {
    id: specId,
    name,
    description,
    color: colorRaw as NodeColor,
    strategy: strategyRaw as CustomCompactionTypeSpec['strategy'],
    reserveTokens,
    keepRecentTokens,
    backgroundTokens,
    flushToMemory: flushRaw,
    compactionWorkflowId,
    promptText,
    createdAt:
      typeof src['createdAt'] === 'number' && Number.isFinite(src['createdAt']) ? src['createdAt'] : now,
    updatedAt:
      typeof src['updatedAt'] === 'number' && Number.isFinite(src['updatedAt']) ? src['updatedAt'] : now,
  };
}

export function instantiateCustomMemoryNode(spec: CustomMemoryTypeSpec, x: number, y: number): CanvasNode {
  const node = makeNode('memory_custom', x, y, spec.name);
  node.color = spec.color;
  node.description = spec.description;
  node.config.memoryBackend = spec.backend;
  node.config.memoryConnectionId = spec.connectionId;
  node.config.memorySourcePath = spec.sourcePath;
  node.config.memoryPushTokens = spec.pushTokens;
  node.config.memoryRawLedger = spec.rawLedger;
  node.config.memoryStreamScope = spec.streamScope;
  node.config.text = spec.templateText;
  node.config.customTypeId = spec.id;
  return node;
}

export function instantiateCustomCompactionNode(
  spec: CustomCompactionTypeSpec,
  x: number,
  y: number,
): CanvasNode {
  const node = makeNode('compaction_custom', x, y, spec.name);
  node.color = spec.color;
  node.description = spec.description;
  node.config.compactionStrategy = spec.strategy;
  node.config.compactionReserveTokens = spec.reserveTokens;
  node.config.compactionKeepRecentTokens = spec.keepRecentTokens;
  node.config.compactionBackgroundTokens = spec.backgroundTokens;
  node.config.compactionFlushToMemory = spec.flushToMemory;
  node.config.compactionWorkflowId = spec.compactionWorkflowId;
  node.config.text = spec.promptText;
  node.config.customTypeId = spec.id;
  return node;
}
export function templateDiagram(type: TemplateKind): Diagram {
  const workflow = emptyDiagram();
  if (type === 'starter') {
    workflow.title = 'Первый граф';
    workflow.nodes = [
      makeNode('input', 100, 240),
      makeNode('context', 440, 240),
      makeNode('output', 780, 240),
    ];
    workflow.nodes[1].config.text = 'Посмотри на задачу с нескольких сторон. Отделяй факты от предположений.';
    workflow.nodes[2].config.text = 'Задача: {{input}}\n\nКонтекст:\n{{context}}';
    workflow.links = [
      makeLink(workflow.nodes[0].id, workflow.nodes[1].id),
      makeLink(workflow.nodes[1].id, workflow.nodes[2].id),
    ];
  } else if (type === 'research') {
    workflow.title = 'Исследование → критика → синтез';
    workflow.nodes = [
      makeNode('input', 80, 240),
      makeNode('agent', 400, 240, 'Исследователь'),
      makeNode('agent', 720, 240, 'Критик'),
      makeNode('agent', 1040, 240, 'Синтез'),
      makeNode('output', 1360, 240),
    ];
    workflow.nodes[1].config.instructions =
      'Исследуй задачу: перечисли известные факты, неизвестное и возможные подходы. Не выдавай предположения за проверенные факты.';
    workflow.nodes[2].color = 'amber';
    workflow.nodes[2].config.instructions =
      'Проверь предложенный анализ. Найди слабые места, противоречия и пропущенные альтернативы. Предложи улучшения.';
    workflow.nodes[2].config.prompt = 'Исходная задача: {{input}}\n\nАнализ:\n{{previous}}';
    workflow.nodes[3].color = 'blue';
    workflow.nodes[3].config.instructions =
      'Сформулируй итоговый ответ, учитывая задачу и замечания критика. Укажи ограничения и конкретные следующие действия.';
    workflow.nodes[3].config.prompt = 'Задача: {{input}}\n\nКритика:\n{{previous}}';
    workflow.links = workflow.nodes
      .slice(0, -1)
      .map((node, i) => makeLink(node.id, workflow.nodes[i + 1].id));
  } else if (type === 'perspectives') {
    workflow.title = 'Две точки зрения → общий вывод';
    workflow.nodes = [
      makeNode('input', 80, 260),
      makeNode('transform', 390, 140, 'Возможности'),
      makeNode('transform', 390, 380, 'Риски'),
      makeNode('collect', 710, 260),
      makeNode('output', 1030, 260),
    ];
    workflow.nodes[1].config.text = 'Возможности и желаемый результат:\n{{input}}';
    workflow.nodes[2].config.text = 'Риски и предположения, которые нужно проверить:\n{{input}}';
    workflow.links = [
      makeLink(workflow.nodes[0].id, workflow.nodes[1].id),
      makeLink(workflow.nodes[0].id, workflow.nodes[2].id),
      makeLink(workflow.nodes[1].id, workflow.nodes[3].id, 'default', 'items'),
      makeLink(workflow.nodes[2].id, workflow.nodes[3].id, 'default', 'items'),
      makeLink(workflow.nodes[3].id, workflow.nodes[4].id),
    ];
  } else if (type === 'compaction') {
    workflow.title = 'Граф-компрессор контекста';
    workflow.nodes = [
      makeNode('input', 80, 260, 'Срез истории'),
      makeNode('transform', 390, 140, 'Цели и решения'),
      makeNode('transform', 390, 380, 'Файлы и открытые вопросы'),
      makeNode('collect', 710, 260, 'Сборка памяти'),
      makeNode('output', 1030, 260, 'Сжатое резюме'),
    ];
    workflow.nodes[1].config.text = '## Цели и принятые решения\nИзвлечено из среза истории:\n{{input}}';
    workflow.nodes[2].config.text =
      '## Артефакты и следующие шаги\nПроверьте упомянутые файлы и незавершённые шаги из среза выше.';
    workflow.nodes[4].config.text = '# Сжатая память сессии\n\n{{previous}}';
    workflow.links = [
      makeLink(workflow.nodes[0].id, workflow.nodes[1].id),
      makeLink(workflow.nodes[0].id, workflow.nodes[2].id),
      makeLink(workflow.nodes[1].id, workflow.nodes[3].id, 'default', 'items'),
      makeLink(workflow.nodes[2].id, workflow.nodes[3].id, 'default', 'items'),
      makeLink(workflow.nodes[3].id, workflow.nodes[4].id),
    ];
  } else if (type === 'verify_fix') {
    workflow.title = 'Код → Проверка → Правка (цикл)';
    const taskNode = makeNode('input', 80, 240, 'Задача');
    const impl = makeNode('agent', 380, 240, 'Исполнитель');
    impl.config.sessionMode = 'shared';
    impl.config.instructions =
      'Реализуй задачу или исправь замечания предыдущей проверки. Кратко перечисли изменения.';
    impl.config.prompt = 'Задача: {{input}}\n\nКонтекст и замечания:\n{{previous}}';
    const review = makeNode('agent', 680, 240, 'Ревьюер / Тесты');
    review.color = 'blue';
    review.config.sessionMode = 'shared';
    review.config.instructions =
      'Проверь решение. Если всё готово — начни ответ со слова PASS. Если нужны правки — напиши FAIL и список замечаний.';
    review.config.prompt = 'Исходная задача: {{input}}\n\nРезультат на проверку:\n{{previous}}';
    const cond = makeNode('condition', 980, 240, 'Проверка пройдена?');
    cond.config.source = 'previous';
    cond.config.operator = 'contains';
    cond.config.value = 'PASS';
    cond.config.maxIterations = 3;
    const out = makeNode('output', 1300, 140, 'Готовый результат');
    out.config.text = '{{previous}}';
    workflow.nodes = [taskNode, impl, review, cond, out];
    workflow.links = [
      makeLink(taskNode.id, impl.id),
      makeLink(impl.id, review.id),
      makeLink(review.id, cond.id),
      makeLink(cond.id, out.id, 'true'),
      { ...makeLink(cond.id, impl.id, 'false'), loop: true, dashed: true, label: 'Нет · повтор' },
    ];
  } else if (type === 'webhook_triage') {
    workflow.title = 'Webhook-триаж инцидентов';
    const evt = makeNode('input', 80, 240, 'Событие webhook');
    const clf = makeNode('agent', 390, 240, 'Классификатор инцидента');
    clf.config.responseFormat = 'json';
    clf.config.outputSchema =
      '{"type":"object","required":["severity","summary","action"],"properties":{"severity":{"type":"string","enum":["critical","warning","info"]},"summary":{"type":"string"},"action":{"type":"string"}}}';
    clf.config.yieldCheckOperator = 'json_path';
    clf.config.yieldCheckValue = 'summary';
    clf.config.maxTurns = 4;
    clf.config.instructions =
      'Оцени входящее webhook-событие. Верни JSON {"severity":"critical|warning|info","summary":"...","action":"..."}.';
    clf.config.prompt = 'Событие: {{input}}';
    const gate = makeNode('condition', 710, 240, 'Критичный инцидент?');
    gate.config.source = 'previous';
    gate.config.operator = 'json_path';
    gate.config.value = 'severity=critical';
    const escalate = makeNode('output', 1050, 110, 'Экстренная эскалация');
    escalate.color = 'rose';
    escalate.config.text = 'КРИТИЧНЫЙ ИНЦИДЕНТ:\n{{previous}}';
    const normal = makeNode('output', 1050, 360, 'Штатный журнал');
    normal.config.text = 'Штатная обработка:\n{{previous}}';
    workflow.nodes = [evt, clf, gate, escalate, normal];
    workflow.links = [
      makeLink(evt.id, clf.id),
      makeLink(clf.id, gate.id),
      makeLink(gate.id, escalate.id, 'true'),
      makeLink(gate.id, normal.id, 'false'),
    ];
  } else if (type === 'scheduled_monitor') {
    workflow.title = 'Циклический монитор со стоп-политикой';
    workflow.stopPolicy = normalizeStopPolicy({
      maxLoops: 4,
      maxTokens: 30000,
      maxDurationSeconds: 180,
      maxToolErrors: 3,
      goalOperator: 'contains',
      goalValue: 'STATUS: OK',
      onLimit: 'completed',
    });
    const goal = makeNode('input', 80, 240, 'Цель мониторинга');
    const checker = makeNode('agent', 390, 240, 'Агент проверки');
    checker.config.sessionMode = 'shared';
    checker.config.maxTurns = 5;
    checker.config.tools = ['fetch_url'];
    checker.config.instructions =
      'Проверь указанный ресурс или сервис. Если всё в порядке, верни "STATUS: OK" и краткую сводку. Если есть проблема, укажи "STATUS: RETRY" и детали.';
    checker.config.prompt = 'Цель: {{input}}\n\nПредыдущая проверка:\n{{previous}}';
    const cond = makeNode('condition', 710, 240, 'Статус в норме?');
    cond.config.source = 'previous';
    cond.config.operator = 'contains';
    cond.config.value = 'STATUS: OK';
    cond.config.maxIterations = 3;
    const out = makeNode('output', 1050, 140, 'Отчёт монитора');
    out.config.text = '{{previous}}';
    workflow.nodes = [goal, checker, cond, out];
    workflow.links = [
      makeLink(goal.id, checker.id),
      makeLink(checker.id, cond.id),
      makeLink(cond.id, out.id, 'true'),
      { ...makeLink(cond.id, checker.id, 'false'), loop: true, dashed: true, label: 'Нет · повтор' },
    ];
  } else if (type === 'codemode_research') {
    workflow.title = 'Code Mode синтез по базе знаний';
    const req = makeNode('input', 80, 240, 'Исследовательский запрос');
    const analyst = makeNode('agent', 400, 240, 'Code Mode Аналитик');
    analyst.color = 'blue';
    analyst.config.toolExecutionMode = 'codemode';
    analyst.config.maxTurns = 4;
    analyst.config.tools = ['knowledge_list', 'knowledge_read', 'calculator'];
    analyst.config.yieldCheckOperator = 'contains';
    analyst.config.yieldCheckValue = 'Вывод:';
    analyst.config.instructions =
      'Используй Code Mode (`await tools.knowledge_list()`, `knowledge_read()`, `calculator()`), чтобы за один-два шага собрать факты и сформулировать ответ, начинающийся или содержащий секцию "Вывод:".';
    analyst.config.prompt = 'Запрос: {{input}}';
    const out = makeNode('output', 740, 240, 'Синтезированный отчёт');
    out.config.text = '{{previous}}';
    workflow.nodes = [req, analyst, out];
    workflow.links = [makeLink(req.id, analyst.id), makeLink(analyst.id, out.id)];
  } else if (type === 'archetype_companion') {
    workflow.title = 'Архетип: Личность / Компаньон';
    const msgIn = makeNode('input', 80, 240, 'Сообщение');
    const canon = makeNode('memory_canon', 80, 60, 'Canon (SOUL.md)');
    canon.config.memorySourcePath = 'SOUL.md';
    canon.config.text =
      '# Характер\n- Помни тон общения, договорённости и эволюцию контекста.\n- Не дублируй сухие заметки в духе wiki.';
    const state = makeNode('memory_state', 340, 60, 'State & Ledger (сцена)');
    state.config.memoryPushTokens = 500;
    const exp = makeNode('memory_experiential', 600, 60, 'Experiential (Hindsight)');
    exp.config.memoryBackend = 'hindsight';
    exp.config.memoryStreamScope = 'dialogue';
    exp.config.memoryPushTokens = 700;
    const companion = makeNode('agent', 400, 240, 'Личность / Компаньон');
    companion.config.sessionMode = 'shared';
    companion.config.instructions =
      'Ты — внимательный персональный собеседник. Учитывай инварианты Canon, текущую сцену из State и ментальные модели опыта.';
    companion.config.prompt = '{{input}}';
    const out = makeNode('output', 740, 240, 'Ответ собеседника');
    out.config.text = '{{previous}}';
    workflow.nodes = [msgIn, canon, state, exp, companion, out];
    workflow.links = [
      makeLink(msgIn.id, companion.id),
      makeMemoryLink(canon.id, companion.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, companion.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(exp.id, companion.id, 'memory_experiential', [
        'onBeforeStep',
        'stepTools',
        'onCycleComplete',
      ]),
      makeLink(companion.id, out.id),
    ];
  } else if (type === 'archetype_code_worker') {
    workflow.title = 'Архетип: Инженерный воркер';
    const taskIn = makeNode('input', 80, 250, 'Инженерная задача');
    const canon = makeNode('memory_canon', 80, 70, 'Canon (AGENTS.md)');
    canon.config.memorySourcePath = 'AGENTS.md';
    canon.config.text =
      '# Код-стайл и проверки\n- Перед выводом PASS проверь тесты и типы.\n- Истина — в текущей ветке и диффах.';
    const wiki = makeNode('memory_wiki', 360, 70, 'Living Wiki (ADR проекта)');
    wiki.config.memoryStreamScope = 'repo_docs';
    wiki.config.memoryPushTokens = 400;
    const state = makeNode('memory_state', 640, 70, 'State & Ledger (итерации)');
    state.config.memoryPushTokens = 500;
    const planner = makeNode('agent', 360, 250, 'Planner');
    planner.config.instructions =
      'Изучи карту репозитория в Living Wiki и сформулируй минимальный план изменений.';
    planner.config.prompt = 'Задача: {{input}}';
    const editor = makeNode('agent', 660, 250, 'Edit & Verify');
    editor.color = 'blue';
    editor.config.sessionMode = 'shared';
    editor.config.instructions =
      'Реализуй правку или исправь замечания предыдущего прогона. Если все тесты и проверки пройдены — начни ответ с PASS, иначе FAIL и список блокеров.';
    editor.config.prompt = 'Задача: {{input}}\n\nПлан / замечания:\n{{previous}}';
    const cond = makeNode('condition', 960, 250, 'Тесты PASS?');
    cond.config.source = 'previous';
    cond.config.operator = 'contains';
    cond.config.value = 'PASS';
    cond.config.maxIterations = 4;
    const out = makeNode('output', 1260, 140, 'Патч готов');
    out.config.text = '{{previous}}';
    workflow.nodes = [taskIn, canon, wiki, state, planner, editor, cond, out];
    workflow.links = [
      makeLink(taskIn.id, planner.id),
      makeLink(planner.id, editor.id),
      makeLink(editor.id, cond.id),
      makeLink(cond.id, out.id, 'true'),
      { ...makeLink(cond.id, editor.id, 'false'), loop: true, dashed: true, label: 'Нет · повтор' },
      makeMemoryLink(canon.id, planner.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(wiki.id, planner.id, 'memory_wiki', ['onCycleBoot', 'stepTools']),
      makeMemoryLink(canon.id, editor.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, editor.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(wiki.id, editor.id, 'memory_wiki', ['onCycleComplete']),
    ];
  } else if (type === 'archetype_hybrid_mentor') {
    workflow.title = 'Архетип: Гибрид Ментор (Личность + Код)';
    workflow.stopPolicy = normalizeStopPolicy({
      maxLoops: 3,
      maxTokens: 40000,
      onLimit: 'completed',
    });
    const req = makeNode('input', 80, 260, 'Запрос ученика');
    const canon = makeNode('memory_canon', 80, 70, 'Canon (Правила ментора)');
    canon.config.memorySourcePath = 'SOUL.md';
    canon.config.text =
      '# Ментор\n- Объясняй шаг за шагом.\n- Не смешивай профиль ученика с документацией репозитория.';
    const state = makeNode('memory_state', 340, 70, 'State & Ledger (шаг урока)');
    state.config.memoryPushTokens = 450;
    const exp = makeNode('memory_experiential', 600, 70, 'Experiential (опыт человека)');
    exp.config.memoryBackend = 'hindsight';
    exp.config.memoryStreamScope = 'user_profile';
    exp.config.memoryPushTokens = 550;
    const wiki = makeNode('memory_wiki', 860, 70, 'Living Wiki (устройство репо)');
    wiki.config.memoryStreamScope = 'repo_docs';
    wiki.config.memoryPushTokens = 0;
    const rag = makeNode('memory_rag', 1120, 70, 'Reference RAG (учебники)');
    rag.config.memoryBackend = 'local_bm25';
    const mentor = makeNode('agent', 460, 260, 'Ментор / Напарник');
    mentor.config.sessionMode = 'shared';
    mentor.config.instructions =
      'Помоги по проекту: личный стиль и договорённости бери из Experiential, код/ADR — через Living Wiki и RAG, прогресс пиши в State.';
    mentor.config.prompt = '{{input}}';
    const out = makeNode('output', 820, 260, 'Ответ ментора');
    out.config.text = '{{previous}}';
    workflow.nodes = [req, canon, state, exp, wiki, rag, mentor, out];
    workflow.links = [
      makeLink(req.id, mentor.id),
      makeLink(mentor.id, out.id),
      makeMemoryLink(canon.id, mentor.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, mentor.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(exp.id, mentor.id, 'memory_experiential', [
        'onBeforeStep',
        'stepTools',
        'onCycleComplete',
      ]),
      makeMemoryLink(wiki.id, mentor.id, 'memory_wiki', ['stepTools', 'onCycleComplete']),
      makeMemoryLink(rag.id, mentor.id, 'memory_rag', ['stepTools']),
    ];
  } else if (type === 'archetype_researcher') {
    workflow.title = 'Архетип: Исследователь знаний';
    const req = makeNode('input', 80, 250, 'Тема исследования');
    const canon = makeNode('memory_canon', 80, 70, 'Canon (Критерии фактов)');
    canon.config.memorySourcePath = 'AGENTS.md';
    canon.config.text =
      '# Правила исследования\n- Любой тезис подтверждай источником из RAG.\n- Проверенные выводы фиксируй в Living Wiki.';
    const state = makeNode('memory_state', 340, 70, 'State & Ledger (гипотезы)');
    state.config.memoryPushTokens = 450;
    const rag = makeNode('memory_rag', 600, 70, 'Reference RAG (корпус)');
    rag.config.memoryBackend = 'local_bm25';
    const wiki = makeNode('memory_wiki', 860, 70, 'Living Wiki (синтез)');
    wiki.config.memoryStreamScope = 'repo_docs';
    wiki.config.memoryPushTokens = 350;
    const search = makeNode('agent', 360, 250, 'Search & Extract');
    search.config.instructions =
      'Найди релевантные источники через Reference RAG и сохрани проверенные факты для синтеза.';
    search.config.prompt = 'Тема: {{input}}\n\nПредыдущие замечания:\n{{previous}}';
    const synth = makeNode('agent', 680, 250, 'Synthesize & Critique');
    synth.color = 'blue';
    synth.config.instructions =
      'Собери синтез в Living Wiki с цитатами. Если источников достаточно — начни ответ с VERIFIED, иначе NEED_MORE и перечисли пробелы.';
    synth.config.prompt = 'Тема: {{input}}\n\nСобранные факты:\n{{previous}}';
    const gate = makeNode('condition', 980, 250, 'Достаточно фактов?');
    gate.config.source = 'previous';
    gate.config.operator = 'contains';
    gate.config.value = 'VERIFIED';
    gate.config.maxIterations = 3;
    const out = makeNode('output', 1280, 140, 'Итоговый отчёт');
    out.config.text = '{{previous}}';
    workflow.nodes = [req, canon, state, rag, wiki, search, synth, gate, out];
    workflow.links = [
      makeLink(req.id, search.id),
      makeLink(search.id, synth.id),
      makeLink(synth.id, gate.id),
      makeLink(gate.id, out.id, 'true'),
      { ...makeLink(gate.id, search.id, 'false'), loop: true, dashed: true, label: 'Нет · повтор' },
      makeMemoryLink(canon.id, search.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, search.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      makeMemoryLink(rag.id, search.id, 'memory_rag', ['stepTools']),
      makeMemoryLink(canon.id, synth.id, 'memory_canon', ['onCycleBoot']),
      makeMemoryLink(state.id, synth.id, 'memory_state', ['onBeforeStep', 'onAfterStep']),
      makeMemoryLink(wiki.id, synth.id, 'memory_wiki', ['onBeforeStep', 'stepTools', 'onCycleComplete']),
    ];
  } else {
    workflow.title = 'Разбор по условию';
    workflow.nodes = [
      makeNode('input', 100, 260),
      makeNode('condition', 440, 260),
      makeNode('output', 820, 100, 'Нужен анализ'),
      makeNode('output', 820, 420, 'Прямой ответ'),
    ];
    workflow.nodes[1].config.source = 'input';
    workflow.nodes[1].config.value = '?';
    workflow.nodes[2].config.text = 'В задаче есть вопрос. Уточните исходные данные: {{input}}';
    workflow.nodes[3].config.text = 'Задача принята: {{input}}';
    workflow.links = [
      makeLink(workflow.nodes[0].id, workflow.nodes[1].id),
      makeLink(workflow.nodes[1].id, workflow.nodes[2].id, 'true'),
      makeLink(workflow.nodes[1].id, workflow.nodes[3].id, 'false'),
    ];
  }
  return workflow;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ожидался объект графа.');
  return value as Record<string, unknown>;
}
function text(value: unknown, limit: number): string {
  if (typeof value !== 'string' || value.length > limit)
    throw new Error('Некорректный текст или превышена его длина.');
  return value;
}
function id(value: unknown): string {
  const result = text(value, 100);
  if (!/^[a-zA-Z0-9_-]+$/.test(result)) throw new Error('Некорректный идентификатор.');
  return result;
}
function coordinate(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Некорректные координаты.');
  return Math.max(0, Math.min(max, value));
}
export function normalizeStopPolicy(raw: unknown): WorkflowStopPolicy | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Некорректные настройки авто-остановки агента.');
  }
  const src = raw as Record<string, unknown>;
  const policy: WorkflowStopPolicy = {};
  const intField = (key: 'maxLoops' | 'maxTokens' | 'maxDurationSeconds' | 'maxToolErrors', max: number) => {
    const val = src[key];
    if (val === undefined || val === null || val === '') return;
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0 || val > max) {
      throw new Error(`Поле ${key} должно быть целым числом от 0 до ${max}.`);
    }
    if (val > 0) policy[key] = val;
  };
  intField('maxLoops', 200);
  intField('maxTokens', 10_000_000);
  intField('maxDurationSeconds', 86_400);
  intField('maxToolErrors', 50);

  const goalValueRaw = src['goalValue'];
  if (goalValueRaw !== undefined && goalValueRaw !== null) {
    if (typeof goalValueRaw !== 'string' || goalValueRaw.length > 2000) {
      throw new Error('Стоп-сигнал агента должен быть строкой до 2000 символов.');
    }
    if (goalValueRaw.trim()) {
      policy.goalValue = goalValueRaw.trim();
      const op = src['goalOperator'] ?? 'contains';
      if (typeof op !== 'string' || !CONDITION_OPERATORS.includes(op as ConditionOperator)) {
        throw new Error('Некорректный оператор стоп-сигнала агента.');
      }
      policy.goalOperator = op as ConditionOperator;
    }
  }

  const hasLimits =
    policy.maxLoops !== undefined ||
    policy.maxTokens !== undefined ||
    policy.maxDurationSeconds !== undefined ||
    policy.maxToolErrors !== undefined ||
    policy.goalValue !== undefined;
  if (!hasLimits) return undefined;

  if (src['onLimit'] !== undefined && src['onLimit'] !== null) {
    if (src['onLimit'] !== 'completed' && src['onLimit'] !== 'failed') {
      throw new Error('Поле onLimit должно быть completed или failed.');
    }
    policy.onLimit = src['onLimit'];
  }
  return policy;
}

export function isWithinScheduleWindow(
  schedule: Pick<WorkflowSchedule, 'activeDays' | 'windowStartHour' | 'windowEndHour'>,
  nowMs: number,
): boolean {
  const date = new Date(nowMs);
  if (schedule.activeDays?.length && schedule.activeDays.length < 7) {
    if (!schedule.activeDays.includes(date.getDay())) return false;
  }
  if (
    schedule.windowStartHour !== undefined &&
    schedule.windowEndHour !== undefined &&
    schedule.windowStartHour !== schedule.windowEndHour
  ) {
    const hour = date.getHours();
    const start = schedule.windowStartHour;
    const end = schedule.windowEndHour;
    if (start < end) {
      if (hour < start || hour >= end) return false;
    } else if (hour < start && hour >= end) {
      return false;
    }
  }
  return true;
}

export function parseDiagram(value: unknown): Diagram {
  const data = object(value);
  const legacy = data['version'] === 2;
  if ((!legacy && data['version'] !== 3) || !Array.isArray(data['nodes']) || !Array.isArray(data['links']))
    throw new Error('Выберите JSON-файл графа Weltsicht версии 2 или 3.');
  if (data['nodes'].length > 200 || data['links'].length > 600)
    throw new Error('Допускается до 200 узлов и 600 связей.');
  const ids = new Set<string>();
  const nodes = data['nodes'].map((raw): CanvasNode => {
    const n = object(raw);
    const nodeId = id(n['id']);
    if (ids.has(nodeId)) throw new Error('Идентификаторы узлов должны быть уникальны.');
    ids.add(nodeId);
    const definition = NODE_TYPES.find((item) => item.type === n['type']);
    const color = COLORS.find((item) => item.id === n['color']);
    if (!definition || !color) throw new Error('Неизвестный тип или цвет узла.');
    if (!legacy && n['schemaVersion'] !== definition.version)
      throw new Error('Не поддерживается версия настроек узла.');
    const rawConfig = object(n['config']);
    const config = defaultConfig();
    for (const key of Object.keys(config) as (keyof NodeConfig)[]) {
      const field = definition.fields.find((item) => item.key === key);
      const value = rawConfig[key] ?? config[key];
      if (key === 'seconds') {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 86400)
          throw new Error('Длительность должна быть от 0 до 86400 секунд.');
        config.seconds = value;
      } else if (key === 'maxIterations') {
        if (rawConfig['maxIterations'] !== undefined) {
          if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 50)
            throw new Error('Лимит итераций цикла должен быть целым числом от 1 до 50.');
          config.maxIterations = value;
        }
      } else if (key === 'maxTurns') {
        if (rawConfig['maxTurns'] !== undefined) {
          if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 50)
            throw new Error('Лимит шагов инструментов должен быть целым числом от 0 до 50.');
          config.maxTurns = value;
        }
      } else if (key === 'compactionReserveTokens') {
        if (rawConfig['compactionReserveTokens'] !== undefined) {
          if (typeof value !== 'number' || !Number.isInteger(value) || value < 1000 || value > 200000)
            throw new Error('Порог reserveTokens должен быть целым числом от 1000 до 200000.');
          config.compactionReserveTokens = value;
        }
      } else if (key === 'compactionKeepRecentTokens') {
        if (rawConfig['compactionKeepRecentTokens'] !== undefined) {
          if (typeof value !== 'number' || !Number.isInteger(value) || value < 500 || value > 100000)
            throw new Error('Параметр keepRecentTokens должен быть целым числом от 500 до 100000.');
          config.compactionKeepRecentTokens = value;
        }
      } else if (key === 'compactionBackgroundTokens') {
        if (rawConfig['compactionBackgroundTokens'] !== undefined) {
          if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 200000)
            throw new Error('Параметр backgroundTokens должен быть целым числом от 0 до 200000.');
          config.compactionBackgroundTokens = value;
        }
      } else if (key === 'memoryPushTokens') {
        if (rawConfig['memoryPushTokens'] !== undefined) {
          if (
            typeof value !== 'number' ||
            !Number.isInteger(value) ||
            value < 0 ||
            value > MAX_MEMORY_PUSH_TOKENS
          )
            throw new Error(`Лимит Push-впрыска должен быть целым числом от 0 до ${MAX_MEMORY_PUSH_TOKENS}.`);
          config.memoryPushTokens = value;
        }
      } else if (key === 'tools') {
        if (rawConfig['tools'] === undefined) {
          config.tools = [];
        } else {
          if (!Array.isArray(rawConfig['tools']) || rawConfig['tools'].length > 200)
            throw new Error('Некорректный список инструментов узла.');
          const seen = new Set<string>();
          for (const entry of rawConfig['tools']) {
            if (typeof entry !== 'string' || !/^[a-zA-Z0-9_.:-]{1,120}$/.test(entry))
              throw new Error('Некорректное имя инструмента.');
            seen.add(entry);
          }
          config.tools = [...seen];
        }
      } else {
        const parsed = text(
          value,
          field?.max ??
            (key === 'model' ? 150 : key === 'value' ? 2000 : key === 'compactionWorkflowId' ? 100 : 20000),
        );
        if (definition.type === 'agent' && key === 'provider' && !isValidProviderId(parsed))
          throw new Error('Некорректный идентификатор провайдера.');
        if (key === 'compactionWorkflowId' && parsed && !/^[a-zA-Z0-9_-]{1,100}$/.test(parsed))
          throw new Error('Некорректный идентификатор графа-компрессора.');
        if (key === 'memoryConnectionId' && parsed && !/^[a-zA-Z0-9_-]{1,80}$/.test(parsed))
          throw new Error('Некорректный ID подключения памяти.');
        if (key === 'memorySourcePath' && parsed && (parsed.includes('..') || parsed.includes('\0')))
          throw new Error('Некорректный путь источника памяти.');
        if (field?.options && !field.options.some((option) => option.value === parsed))
          throw new Error('Некорректное значение настройки: ' + field.name);
        Object.assign(config, { [key]: parsed });
      }
    }
    if (rawConfig['customTypeId'] !== undefined) {
      const customTypeId = text(rawConfig['customTypeId'], 80).trim();
      if (customTypeId) {
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(customTypeId)) {
          throw new Error('Некорректный ID пользовательского типа.');
        }
        config.customTypeId = customTypeId;
      }
    }
    return {
      id: nodeId,
      schemaVersion: definition.version,
      x: coordinate(n['x'], WORLD_W - NODE_W),
      y: coordinate(n['y'], WORLD_H - NODE_H),
      label: text(n['label'], 120),
      description: text(n['description'], 1000),
      kind: definition.kind,
      color: color.id,
      type: definition.type,
      config,
    };
  });
  const linkIds = new Set<string>();
  const links = data['links'].map((raw): CanvasLink => {
    const link = object(raw);
    const linkId = id(link['id']);
    const from = id(link['from']);
    const to = id(link['to']);
    if (
      linkIds.has(linkId) ||
      !ids.has(from) ||
      !ids.has(to) ||
      from === to ||
      !['default', 'true', 'false'].includes(String(link['output'])) ||
      !['curve', 'straight'].includes(String(link['style'])) ||
      typeof link['dashed'] !== 'boolean' ||
      (link['loop'] !== undefined && typeof link['loop'] !== 'boolean')
    )
      throw new Error('Некорректная связь графа.');
    linkIds.add(linkId);
    const targetPort = legacy
      ? defaultInputPort(nodes.find((node) => node.id === to)!.type)
      : id(link['targetPort']);
    let memorySlots: MemorySlot[] | undefined;
    if (link['memorySlots'] !== undefined) {
      if (!Array.isArray(link['memorySlots'])) throw new Error('Некорректный список слотов памяти на связи.');
      const seenSlots = new Set<MemorySlot>();
      for (const slot of link['memorySlots']) {
        if (typeof slot !== 'string' || !(MEMORY_SLOTS as readonly string[]).includes(slot))
          throw new Error('Неизвестный слот врезки памяти.');
        seenSlots.add(slot as MemorySlot);
      }
      memorySlots = [...seenSlots];
    } else if (targetPort === 'memory') {
      const sourceNode = nodes.find((node) => node.id === from);
      if (sourceNode && isMemoryNode(sourceNode.type)) {
        memorySlots = defaultMemorySlots(sourceNode.type, sourceNode.config.memoryBackend);
      }
    }
    return {
      id: linkId,
      from,
      to,
      label: text(link['label'], 120),
      style: link['style'] as LineStyle,
      dashed: link['dashed'],
      output: link['output'] as CanvasLink['output'],
      targetPort,
      ...(link['loop'] ? { loop: true } : {}),
      ...(memorySlots ? { memorySlots } : {}),
    };
  });
  const stopPolicy = normalizeStopPolicy(data['stopPolicy']);
  return {
    version: 3,
    id: id(data['id']),
    title: text(data['title'], 120),
    nodes,
    links,
    ...(stopPolicy ? { stopPolicy } : {}),
  };
}

export function collectLoopBodyNodes(graph: Diagram): Set<string> {
  const flowLinks = graph.links.filter((item) => !isAttachmentPort(item.targetPort));
  const all = new Set<string>();
  for (const loopLink of flowLinks) {
    if (!loopLink.loop) continue;
    const forwardFromTarget = new Set<string>();
    const stackF = [loopLink.to];
    while (stackF.length) {
      const nodeId = stackF.pop()!;
      if (forwardFromTarget.has(nodeId)) continue;
      forwardFromTarget.add(nodeId);
      for (const l of flowLinks) if (!l.loop && l.from === nodeId) stackF.push(l.to);
    }
    const backwardFromSource = new Set<string>();
    const stackB = [loopLink.from];
    while (stackB.length) {
      const nodeId = stackB.pop()!;
      if (backwardFromSource.has(nodeId)) continue;
      backwardFromSource.add(nodeId);
      for (const l of flowLinks) if (!l.loop && l.to === nodeId) stackB.push(l.from);
    }
    for (const nodeId of forwardFromTarget) {
      if (backwardFromSource.has(nodeId)) all.add(nodeId);
    }
  }
  return all;
}

export function connectionIssue(graph: Diagram, link: CanvasLink): string | null {
  const source = graph.nodes.find((node) => node.id === link.from);
  const target = graph.nodes.find((node) => node.id === link.to);
  if (!source || !target || source.id === target.id)
    return 'Связь должна соединять два разных существующих узла.';
  if (isMemoryNode(source.type)) {
    if (link.loop) return 'Обратная связь цикла недоступна для модулей памяти.';
    if (target.type !== 'agent' || link.targetPort !== 'memory')
      return 'Модуль памяти подключается только к входу «Память» AI-узла.';
  } else if (link.targetPort === 'memory') {
    return 'К порту «Память» подключаются только модули памяти.';
  }
  if (isCompactionNode(source.type)) {
    if (link.loop) return 'Обратная связь цикла недоступна для модулей сжатия.';
    if (target.type !== 'agent' || link.targetPort !== 'compaction')
      return 'Модуль сжатия подключается только к входу «Сжатие» AI-узла.';
  } else if (link.targetPort === 'compaction') {
    return 'К порту «Сжатие» подключаются только модули сжатия контекста.';
  }
  const output = nodeDefinition(source.type).outputs.find((port) => port.id === link.output);
  const input = nodeDefinition(target.type).inputs.find((port) => port.id === link.targetPort);
  if (!output || !input) return 'Указан несуществующий вход или выход узла.';
  if (!input.accepts.includes(output.dataType)) return 'Тип результата не подходит для выбранного входа.';
  const others = graph.links.filter(
    (item) => item.id !== link.id && item.to === link.to && item.targetPort === link.targetPort,
  );
  const otherForward = others.filter((item) => !item.loop);
  const otherLoops = others.filter((item) => item.loop);
  if (others.some((item) => item.from === link.from && item.output === link.output))
    return 'Эти порты уже соединены.';

  const reachesForward = (startId: string, goalId: string): boolean => {
    const visited = new Set<string>();
    const stack = [startId];
    while (stack.length) {
      const nodeId = stack.pop()!;
      if (nodeId === goalId) return true;
      if (visited.has(nodeId)) continue;
      visited.add(nodeId);
      for (const item of graph.links) {
        if (!item.loop && !isAttachmentPort(item.targetPort) && item.id !== link.id && item.from === nodeId)
          stack.push(item.to);
      }
    }
    return false;
  };

  if (link.loop) {
    if (!isBranchNode(source.type))
      return 'Обратная связь цикла разрешена только от узла «Решение» или «Подтверждение».';
    if (target.type === 'input' || target.type === 'output')
      return 'Обратная связь цикла не может вести в «Задача» или «Результат».';
    if (!reachesForward(target.id, source.id))
      return 'Обратная связь цикла должна вести к предшествующему узлу на пути к этому решению.';
    if (graph.links.some((item) => item.id !== link.id && item.from === link.from && item.loop))
      return 'У одного узла решения допускается только одна обратная связь цикла.';
    if (otherLoops.length) return 'В один узел допускается только одна обратная связь цикла.';
    return null;
  }

  if (!input.multiple && otherForward.length) {
    return link.targetPort === 'compaction'
      ? 'К одному AI-узлу можно подключить только один модуль сжатия.'
      : 'Для нескольких ветвей добавьте узел «Сбор результатов».';
  }
  if (reachesForward(target.id, source.id))
    return 'Связь создаёт цикл. Для возврата используйте ветку «Решение» или «Подтверждение».';
  return null;
}

export function validateWorkflow(graph: Diagram): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (nodeId: string | null, message: string) => {
    if (!issues.some((item) => item.nodeId === nodeId && item.message === message))
      issues.push({ nodeId, message });
  };
  const inputs = graph.nodes.filter((node) => node.type === 'input');
  if (inputs.length !== 1) add(null, 'Граф должен содержать ровно один узел «Задача».');
  if (!graph.nodes.some((node) => node.type === 'output'))
    add(null, 'Добавьте хотя бы один узел «Результат».');
  for (const node of graph.nodes) {
    const definition = nodeDefinition(node.type);
    const outgoing = graph.links.filter((link) => link.from === node.id);
    if (!node.label.trim()) add(node.id, 'Укажите название узла.');
    if (node.schemaVersion !== definition.version) add(node.id, 'Не поддерживается версия настроек узла.');
    if (isMemoryNode(node.type)) {
      const hasAgentTarget = outgoing.some(
        (link) =>
          link.targetPort === 'memory' && graph.nodes.some((n) => n.id === link.to && n.type === 'agent'),
      );
      if (!hasAgentTarget) add(node.id, 'Подключите модуль памяти хотя бы к одному AI-узлу.');
    } else if (isCompactionNode(node.type)) {
      const hasAgentTarget = outgoing.some(
        (link) =>
          link.targetPort === 'compaction' && graph.nodes.some((n) => n.id === link.to && n.type === 'agent'),
      );
      if (!hasAgentTarget) add(node.id, 'Подключите модуль сжатия к порту «Сжатие» AI-узла.');
    } else if (definition.outputs.length && !outgoing.some((link) => !isAttachmentPort(link.targetPort))) {
      add(node.id, 'Соедините узел со следующим шагом.');
    }
    if (
      isBranchNode(node.type) &&
      !definition.outputs.every((port) => outgoing.some((link) => link.output === port.id))
    )
      add(node.id, 'Подключите обе ветки: «Да» и «Нет».');
    for (const field of definition.fields) {
      const value = node.config[field.key];
      if (field.required && (typeof value !== 'string' || !value.trim()))
        add(node.id, 'Заполните поле «' + field.name + '».');
      if (field.options && !field.options.some((option) => option.value === value))
        add(node.id, 'Проверьте поле «' + field.name + '».');
      if (
        field.editor === 'number' &&
        (typeof value !== 'number' ||
          !Number.isFinite(value) ||
          value < (field.min ?? 0) ||
          value > (field.max ?? 86400) ||
          ((field.key === 'maxIterations' ||
            field.key === 'memoryPushTokens' ||
            field.key === 'compactionReserveTokens' ||
            field.key === 'compactionKeepRecentTokens' ||
            field.key === 'compactionBackgroundTokens') &&
            !Number.isInteger(value)))
      )
        add(
          node.id,
          field.key === 'maxIterations'
            ? 'Лимит итераций цикла должен быть от 1 до 50.'
            : field.key === 'maxTurns'
              ? 'Лимит шагов инструментов должен быть от 0 до 50.'
              : field.key === 'memoryPushTokens'
                ? `Лимит Push-впрыска должен быть от 0 до ${MAX_MEMORY_PUSH_TOKENS} токенов.`
                : field.key === 'compactionReserveTokens'
                  ? 'Порог reserveTokens должен быть от 1000 до 200000.'
                  : field.key === 'compactionKeepRecentTokens'
                    ? 'Параметр keepRecentTokens должен быть от 500 до 100000.'
                    : field.key === 'compactionBackgroundTokens'
                      ? 'Параметр backgroundTokens должен быть от 0 до 200000.'
                      : 'Некорректная длительность.',
        );
      if (typeof value === 'string' && value.length > (field.max ?? 20000))
        add(node.id, 'Слишком длинное значение «' + field.name + '».');
    }
    if (isMemoryNode(node.type)) {
      if (node.config.memoryConnectionId && !/^[a-zA-Z0-9_-]{1,80}$/.test(node.config.memoryConnectionId))
        add(node.id, 'Некорректный ID подключения памяти.');
      if (
        node.config.memorySourcePath &&
        (node.config.memorySourcePath.includes('..') || node.config.memorySourcePath.includes('\0'))
      )
        add(node.id, 'Некорректный путь источника памяти.');
    }
    if (node.type === 'agent' && !isValidProviderId(node.config.provider))
      add(node.id, 'Некорректный идентификатор провайдера.');
    if (node.type === 'agent' && node.config.outputSchema?.trim()) {
      try {
        const schemaObj: unknown = JSON.parse(node.config.outputSchema);
        if (!schemaObj || typeof schemaObj !== 'object' || Array.isArray(schemaObj)) {
          add(node.id, 'JSON Schema ответа должна быть корректным JSON-объектом.');
        }
      } catch {
        add(node.id, 'JSON Schema ответа должна быть корректным JSON-объектом.');
      }
    }
    if (
      node.type === 'agent' &&
      node.config.yieldCheckOperator === 'regex' &&
      node.config.yieldCheckValue?.trim()
    ) {
      if (node.config.yieldCheckValue.length > 500) {
        add(node.id, 'Регулярное выражение в проверке ответа (onYield) не должно превышать 500 символов.');
      } else {
        try {
          new RegExp(node.config.yieldCheckValue, 'i');
        } catch {
          add(node.id, 'Некорректное регулярное выражение в проверке ответа (onYield).');
        }
      }
    }
    if (node.type === 'condition' && node.config.operator === 'regex' && node.config.value.trim()) {
      if (node.config.value.length > 500) {
        add(node.id, 'Регулярное выражение в условии не должно превышать 500 символов.');
      } else {
        try {
          new RegExp(node.config.value, 'i');
        } catch {
          add(node.id, 'Некорректное регулярное выражение в условии.');
        }
      }
    }
    if (
      (node.type === 'compact' || isCompactionNode(node.type)) &&
      node.config.compactionWorkflowId &&
      !/^[a-zA-Z0-9_-]{1,100}$/.test(node.config.compactionWorkflowId)
    )
      add(node.id, 'Некорректный идентификатор графа-компрессора.');
    if (node.config.tools.length > 200) add(node.id, 'Слишком много инструментов у одного узла (до 200).');
    for (const toolName of node.config.tools) {
      if (!/^[a-zA-Z0-9_.:-]{1,120}$/.test(toolName)) {
        add(node.id, 'Некорректное имя инструмента: ' + toolName);
        break;
      }
    }
  }
  for (const link of graph.links) {
    const issue = connectionIssue(graph, link);
    if (issue) add(link.to, issue);
    if (link.targetPort === 'memory' && (!link.memorySlots || !link.memorySlots.length)) {
      add(link.from, 'Выберите хотя бы один слот врезки памяти на связи.');
    }
  }
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const loopBodyIds = collectLoopBodyNodes(graph);
  const agentNodes = graph.nodes.filter((node) => node.type === 'agent');
  const incomingMemoryFor = (agentId: string) =>
    graph.links
      .filter((link) => link.to === agentId && link.targetPort === 'memory')
      .map((link) => ({
        link,
        mem: nodeById.get(link.from),
        slots: link.memorySlots ?? [],
      }))
      .filter((entry): entry is { link: CanvasLink; mem: CanvasNode; slots: MemorySlot[] } =>
        Boolean(entry.mem && isMemoryNode(entry.mem.type)),
      );
  const graphHasStateLedger = agentNodes.some((agent) =>
    incomingMemoryFor(agent.id).some(
      ({ mem, slots }) =>
        mem.type === 'memory_state' && mem.config.memoryRawLedger !== 'off' && slots.includes('onAfterStep'),
    ),
  );
  const checkSingleExtractor = (
    bindings: { mem: CanvasNode; slots: MemorySlot[] }[],
    targetNodeId: string,
  ) => {
    const wikiWriteScopes = new Set<string>();
    const expWriteScopes = new Set<string>();
    for (const { mem, slots } of bindings) {
      const autoWrite = slots.includes('onAfterStep') || slots.includes('onCycleComplete');
      if (!autoWrite) continue;
      if (mem.type === 'memory_wiki') wikiWriteScopes.add(mem.config.memoryStreamScope || 'repo_docs');
      if (mem.type === 'memory_experiential') expWriteScopes.add(mem.config.memoryStreamScope || 'dialogue');
    }
    for (const scope of wikiWriteScopes) {
      if (expWriteScopes.has(scope)) {
        add(
          targetNodeId,
          'Правило одного экстрактора: нельзя одновременно вести авто-запись одного потока в Living Wiki и Experiential Memory (переведите Wiki в stepTools [Pull] или разведите потоки записи).',
        );
        break;
      }
    }
  };
  const sharedBindings: { mem: CanvasNode; slots: MemorySlot[] }[] = [];
  for (const agent of agentNodes) {
    const bindings = incomingMemoryFor(agent.id);
    if (agent.config.sessionMode === 'shared') sharedBindings.push(...bindings);
    // 1. Single dialogue extractor per agent
    checkSingleExtractor(bindings, agent.id);
    // 2. Raw ledger requirement whenever Experiential Memory is attached
    const expBindings = bindings.filter(({ mem }) => mem.type === 'memory_experiential');
    if (expBindings.length) {
      const agentHasLedger = bindings.some(
        ({ mem, slots }) =>
          mem.type === 'memory_state' &&
          mem.config.memoryRawLedger !== 'off' &&
          slots.includes('onAfterStep'),
      );
      if (!agentHasLedger && !graphHasStateLedger) {
        for (const { mem } of expBindings) {
          add(
            mem.id,
            'Правило сырого следа: при подключении Experiential Memory подключите State & Ledger с включённым сырым журналом (onAfterStep).',
          );
        }
      }
    }
    // 3. Step cost rule: no per-step Hindsight onAfterStep inside cyclic loops
    if (loopBodyIds.has(agent.id) && expBindings.some(({ slots }) => slots.includes('onAfterStep'))) {
      add(
        agent.id,
        'Правило цены шага: внутри цикла запись в Experiential Memory разрешена только на выходе из цикла (onCycleComplete), а не после каждого шага (onAfterStep).',
      );
    }
    // 4. Push budget rule: sum of onBeforeStep memoryPushTokens <= MAX_MEMORY_PUSH_TOKENS
    const pushBudget = bindings.reduce(
      (sum, { mem, slots }) =>
        slots.includes('onBeforeStep') ? sum + Math.max(0, mem.config.memoryPushTokens || 0) : sum,
      0,
    );
    if (pushBudget > MAX_MEMORY_PUSH_TOKENS) {
      add(
        agent.id,
        `Правило Push-бюджета: суммарный авто-впрыск onBeforeStep (${pushBudget} ток.) превышает лимит ${MAX_MEMORY_PUSH_TOKENS} токенов — переведите часть модулей в stepTools [Pull].`,
      );
    }
  }
  const firstShared = agentNodes.find((agent) => agent.config.sessionMode === 'shared');
  if (firstShared && sharedBindings.length) {
    checkSingleExtractor(sharedBindings, firstShared.id);
  }
  if (graph.stopPolicy?.goalOperator === 'regex' && graph.stopPolicy.goalValue?.trim()) {
    if (graph.stopPolicy.goalValue.length > 500) {
      add(null, 'Регулярное выражение стоп-условия агента не должно превышать 500 символов.');
    } else {
      try {
        new RegExp(graph.stopPolicy.goalValue, 'i');
      } catch {
        add(null, 'Стоп-условие агента содержит некорректное регулярное выражение.');
      }
    }
  }
  if (inputs.length === 1) {
    const reached = new Set<string>();
    const visit = (nodeId: string) => {
      if (reached.has(nodeId)) return;
      reached.add(nodeId);
      for (const link of graph.links.filter(
        (item) => item.from === nodeId && !isAttachmentPort(item.targetPort),
      ))
        visit(link.to);
    };
    visit(inputs[0].id);
    for (const node of graph.nodes) {
      if (isMemoryNode(node.type)) {
        const links = graph.links.filter((l) => l.from === node.id && l.targetPort === 'memory');
        if (links.length && !links.some((l) => reached.has(l.to))) {
          add(node.id, 'Модуль памяти подключён к недостижимому шагу.');
        }
      } else if (isCompactionNode(node.type)) {
        const links = graph.links.filter((l) => l.from === node.id && l.targetPort === 'compaction');
        if (links.length && !links.some((l) => reached.has(l.to))) {
          add(node.id, 'Модуль сжатия подключён к недостижимому шагу.');
        }
      } else if (!reached.has(node.id)) {
        add(node.id, 'Узел не связан с входной задачей.');
      }
    }
  }
  return issues;
}

export function interpolate(
  template: string,
  values: { input: string; previous: string; context: string },
): string {
  return template.replace(
    /\{\{\s*(input|previous|context)\s*\}\}/g,
    (_, key: keyof typeof values) => values[key],
  );
}

export function extractJsonCandidate(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

export function evaluateCondition(
  operator: ConditionOperator,
  rawSource: string,
  rawExpected: string,
): boolean {
  if (operator === 'contains') {
    return rawSource.toLocaleLowerCase().includes(rawExpected.toLocaleLowerCase());
  }
  if (operator === 'not_contains') {
    return !rawSource.toLocaleLowerCase().includes(rawExpected.toLocaleLowerCase());
  }
  if (operator === 'equals') {
    return rawSource.toLocaleLowerCase() === rawExpected.toLocaleLowerCase();
  }
  if (operator === 'not_equals') {
    return rawSource.toLocaleLowerCase() !== rawExpected.toLocaleLowerCase();
  }
  if (operator === 'regex') {
    if (!rawExpected.trim() || rawExpected.length > 500) return false;
    try {
      return new RegExp(rawExpected, 'i').test(rawSource.slice(0, 50_000));
    } catch {
      return false;
    }
  }
  if (operator === 'json_path') {
    let doc: unknown;
    try {
      doc = JSON.parse(extractJsonCandidate(rawSource));
    } catch {
      return false;
    }
    const eqIdx = rawExpected.indexOf('=');
    const pathStr = (eqIdx >= 0 ? rawExpected.slice(0, eqIdx) : rawExpected).trim();
    const expectedVal = eqIdx >= 0 ? rawExpected.slice(eqIdx + 1).trim() : undefined;
    if (!pathStr) return false;
    let current: unknown = doc;
    for (const seg of pathStr.split('.').filter(Boolean)) {
      if (FORBIDDEN_PATH_SEGMENTS.has(seg)) return false;
      if (Array.isArray(current)) {
        const idx = Number(seg);
        if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return false;
        current = current[idx];
      } else if (current && typeof current === 'object') {
        const rec = current as Record<string, unknown>;
        if (!Object.hasOwn(rec, seg)) return false;
        current = rec[seg];
      } else {
        return false;
      }
    }
    if (expectedVal === undefined) return Boolean(current);
    const actualStr =
      current === null || current === undefined
        ? String(current)
        : typeof current === 'object'
          ? JSON.stringify(current)
          : String(current);
    return actualStr.toLocaleLowerCase() === expectedVal.toLocaleLowerCase();
  }
  return false;
}

function checkJsonSchemaNode(
  value: unknown,
  schema: Record<string, unknown>,
  pathLabel: string,
): string | null {
  const expectedType = schema['type'];
  if (typeof expectedType === 'string') {
    if (expectedType === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) {
      return `Поле ${pathLabel} должно быть JSON-объектом.`;
    }
    if (expectedType === 'array' && !Array.isArray(value)) {
      return `Поле ${pathLabel} должно быть массивом.`;
    }
    if (expectedType === 'string' && typeof value !== 'string') {
      return `Поле ${pathLabel} должно быть строкой.`;
    }
    if (expectedType === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
      return `Поле ${pathLabel} должно быть числом.`;
    }
    if (expectedType === 'integer' && (typeof value !== 'number' || !Number.isInteger(value))) {
      return `Поле ${pathLabel} должно быть целым числом.`;
    }
    if (expectedType === 'boolean' && typeof value !== 'boolean') {
      return `Поле ${pathLabel} должно быть булевым значением.`;
    }
  }
  if (Array.isArray(schema['enum']) && !schema['enum'].some((item) => item === value)) {
    return `Поле ${pathLabel} не входит в допустимые значения enum.`;
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    if (Array.isArray(schema['required'])) {
      for (const reqKey of schema['required']) {
        if (typeof reqKey === 'string' && !Object.hasOwn(rec, reqKey)) {
          return `Отсутствует обязательное поле «${reqKey}».`;
        }
      }
    }
    const props = schema['properties'];
    if (props && typeof props === 'object' && !Array.isArray(props)) {
      for (const [propKey, propSchema] of Object.entries(props as Record<string, unknown>)) {
        if (
          Object.hasOwn(rec, propKey) &&
          propSchema &&
          typeof propSchema === 'object' &&
          !Array.isArray(propSchema)
        ) {
          const err = checkJsonSchemaNode(
            rec[propKey],
            propSchema as Record<string, unknown>,
            `${pathLabel}.${propKey}`,
          );
          if (err) return err;
        }
      }
    }
  }
  if (
    Array.isArray(value) &&
    schema['items'] &&
    typeof schema['items'] === 'object' &&
    !Array.isArray(schema['items'])
  ) {
    const itemSchema = schema['items'] as Record<string, unknown>;
    for (let i = 0; i < value.length; i++) {
      const err = checkJsonSchemaNode(value[i], itemSchema, `${pathLabel}[${i}]`);
      if (err) return err;
    }
  }
  return null;
}

export function validateJsonOutput(
  rawOutput: string,
  rawSchema: string,
): { ok: true; normalized: string } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonCandidate(rawOutput));
  } catch {
    return { ok: false, error: 'Ответ не является корректным JSON.' };
  }
  if (rawSchema.trim()) {
    let schemaObj: unknown;
    try {
      schemaObj = JSON.parse(rawSchema);
    } catch {
      return { ok: false, error: 'Указана некорректная JSON Schema в настройках узла.' };
    }
    if (!schemaObj || typeof schemaObj !== 'object' || Array.isArray(schemaObj)) {
      return { ok: false, error: 'JSON Schema должна быть JSON-объектом.' };
    }
    const err = checkJsonSchemaNode(parsed, schemaObj as Record<string, unknown>, '$');
    if (err) return { ok: false, error: err };
  }
  return { ok: true, normalized: JSON.stringify(parsed, null, 2) };
}

export function diffWorkflows(before: Diagram, after: Diagram): WorkflowDiff {
  const beforeNodes = new Map(before.nodes.map((node) => [node.id, node]));
  const afterNodes = new Map(after.nodes.map((node) => [node.id, node]));
  const addedNodes: WorkflowDiff['addedNodes'] = [];
  const removedNodes: WorkflowDiff['removedNodes'] = [];
  const changedNodes: WorkflowDiff['changedNodes'] = [];

  for (const [id, node] of afterNodes) {
    const prev = beforeNodes.get(id);
    if (!prev) {
      addedNodes.push({ id: node.id, label: node.label, type: node.type });
      continue;
    }
    const fields: string[] = [];
    if (prev.type !== node.type) fields.push('type');
    if (prev.label !== node.label) fields.push('label');
    if (prev.description !== node.description) fields.push('description');
    for (const key of Object.keys(node.config) as (keyof NodeConfig)[]) {
      if (JSON.stringify(prev.config[key]) !== JSON.stringify(node.config[key])) {
        fields.push(String(key));
      }
    }
    if (fields.length) {
      changedNodes.push({ id: node.id, label: node.label, type: node.type, fields });
    }
  }

  for (const [id, node] of beforeNodes) {
    if (!afterNodes.has(id)) {
      removedNodes.push({ id: node.id, label: node.label, type: node.type });
    }
  }

  const beforeLinks = new Map(before.links.map((link) => [link.id, link]));
  const afterLinks = new Map(after.links.map((link) => [link.id, link]));
  let addedLinks = 0;
  let removedLinks = 0;
  let changedLinks = 0;

  for (const [id, link] of afterLinks) {
    const prev = beforeLinks.get(id);
    if (!prev) {
      addedLinks += 1;
    } else if (
      prev.from !== link.from ||
      prev.to !== link.to ||
      prev.output !== link.output ||
      prev.targetPort !== link.targetPort ||
      prev.label !== link.label ||
      Boolean(prev.loop) !== Boolean(link.loop) ||
      JSON.stringify(prev.memorySlots ?? null) !== JSON.stringify(link.memorySlots ?? null)
    ) {
      changedLinks += 1;
    }
  }

  for (const id of beforeLinks.keys()) {
    if (!afterLinks.has(id)) removedLinks += 1;
  }

  const stopPolicyChanged =
    JSON.stringify(before.stopPolicy ?? null) !== JSON.stringify(after.stopPolicy ?? null);

  return {
    titleChanged: before.title !== after.title,
    addedNodes,
    removedNodes,
    changedNodes,
    addedLinks,
    removedLinks,
    changedLinks,
    ...(stopPolicyChanged ? { stopPolicyChanged: true } : {}),
  };
}

export type AgentRequirements = {
  providers: string[];
  mcpServers: string[];
  knowledgeToolsUsed: boolean;
  codingToolsUsed: boolean;
  compactionWorkflowIds: string[];
  subworkflowIds: string[];
  memoryConnections: { id: string; backend: ExternalMemoryBackend; label: string }[];
};
export type AgentReadinessIssue = {
  kind: 'provider' | 'mcp' | 'compaction_workflow' | 'subworkflow' | 'memory_connection';
  targetId: string;
  label: string;
  message: string;
};
export type AgentReadinessReport = {
  ready: boolean;
  requirements: AgentRequirements;
  missing: AgentReadinessIssue[];
};

const CODING_TOOL_SET = new Set(['read', 'write', 'edit', 'bash', 'powershell']);
const KNOWLEDGE_TOOL_SET = new Set(['knowledge_read', 'knowledge_list']);

export function extractAgentRequirements(
  graph: Diagram,
  extraGraphs: Diagram[] = [],
  extraSession?: { provider?: string; tools?: string[] },
): AgentRequirements {
  const providers = new Set<string>();
  const mcpServers = new Set<string>();
  const compactionWorkflowIds = new Set<string>();
  const subworkflowIds = new Set<string>();
  const memoryConnections = new Map<string, { id: string; backend: ExternalMemoryBackend; label: string }>();
  let knowledgeToolsUsed = false;
  let codingToolsUsed = false;

  const inspectTool = (toolName: string) => {
    const mcpMatch = toolName.match(/^mcp__([a-zA-Z0-9_-]{1,40})__/);
    if (mcpMatch) mcpServers.add(mcpMatch[1]);
    const subId = parseSubworkflowToolName(toolName);
    if (subId) subworkflowIds.add(subId);
    if (KNOWLEDGE_TOOL_SET.has(toolName)) knowledgeToolsUsed = true;
    if (CODING_TOOL_SET.has(toolName)) codingToolsUsed = true;
  };

  for (const wf of [graph, ...extraGraphs]) {
    for (const node of wf.nodes) {
      if (node.type === 'agent') {
        const prov = node.config.provider.trim();
        if (prov && isValidProviderId(prov)) providers.add(prov);
        for (const toolName of node.config.tools) inspectTool(toolName);
      } else if (
        (node.type === 'compact' || isCompactionNode(node.type)) &&
        node.config.compactionStrategy === 'workflow'
      ) {
        const compId = node.config.compactionWorkflowId?.trim();
        if (compId) compactionWorkflowIds.add(compId);
      } else if (isMemoryNode(node.type) && requiresMemoryConnection(node.config.memoryBackend)) {
        const connId = resolveMemoryConnectionId(node);
        if (!memoryConnections.has(connId)) {
          memoryConnections.set(connId, {
            id: connId,
            backend: node.config.memoryBackend,
            label: node.label || node.config.memoryBackend,
          });
        }
      }
    }
  }
  if (extraSession?.provider && isValidProviderId(extraSession.provider)) {
    providers.add(extraSession.provider);
  }
  for (const toolName of extraSession?.tools ?? []) {
    inspectTool(toolName);
  }

  return {
    providers: [...providers],
    mcpServers: [...mcpServers],
    knowledgeToolsUsed,
    codingToolsUsed,
    compactionWorkflowIds: [...compactionWorkflowIds],
    subworkflowIds: [...subworkflowIds],
    memoryConnections: [...memoryConnections.values()],
  };
}

export function collectTransitiveGraphs(
  root: Diagram,
  lookup: (workflowId: string) => Diagram | undefined,
): Diagram[] {
  const visited = new Set<string>([root.id]);
  const queue: Diagram[] = [root];
  const extras: Diagram[] = [];
  while (queue.length) {
    const current = queue.shift()!;
    const reqs = extractAgentRequirements(current);
    for (const depId of [...reqs.compactionWorkflowIds, ...reqs.subworkflowIds]) {
      if (visited.has(depId)) continue;
      visited.add(depId);
      const dep = lookup(depId);
      if (dep) {
        extras.push(dep);
        queue.push(dep);
      }
    }
  }
  return extras;
}

export function evaluateAgentReadiness(
  graph: Diagram,
  env: {
    providers: Pick<ProviderSummary, 'id' | 'name' | 'configured'>[];
    mcpServers: Pick<McpServerStatus, 'name' | 'connected' | 'error'>[];
    memoryConnections?: Pick<MemoryConnectionStatus, 'id' | 'backend' | 'configured'>[];
    savedWorkflowIds?: string[];
    extraGraphs?: Diagram[];
  },
): AgentReadinessReport {
  const requirements = extractAgentRequirements(graph, env.extraGraphs ?? []);
  const missing: AgentReadinessIssue[] = [];

  for (const providerId of requirements.providers) {
    const info = env.providers.find((item) => item.id === providerId);
    if (!info || !info.configured) {
      const label = info?.name ?? providerId;
      missing.push({
        kind: 'provider',
        targetId: providerId,
        label,
        message: `Подключите ключ или OAuth для провайдера ${label}.`,
      });
    }
  }

  for (const serverName of requirements.mcpServers) {
    const srv = env.mcpServers.find((item) => item.name === serverName);
    if (!srv) {
      missing.push({
        kind: 'mcp',
        targetId: serverName,
        label: `MCP: ${serverName}`,
        message: `Добавьте и подключите MCP-сервер «${serverName}».`,
      });
    } else if (!srv.connected) {
      missing.push({
        kind: 'mcp',
        targetId: serverName,
        label: `MCP: ${serverName}`,
        message: `MCP-сервер «${serverName}» недоступен${srv.error ? ': ' + srv.error : '.'}`,
      });
    }
  }

  if (env.savedWorkflowIds) {
    for (const wfId of requirements.compactionWorkflowIds) {
      if (!env.savedWorkflowIds.includes(wfId) && !(env.extraGraphs ?? []).some((item) => item.id === wfId)) {
        missing.push({
          kind: 'compaction_workflow',
          targetId: wfId,
          label: `Граф сжатия: ${wfId}`,
          message: `Сохраните граф-компрессор «${wfId}» в библиотеке.`,
        });
      }
    }
    for (const wfId of requirements.subworkflowIds) {
      if (!env.savedWorkflowIds.includes(wfId) && !(env.extraGraphs ?? []).some((item) => item.id === wfId)) {
        missing.push({
          kind: 'subworkflow',
          targetId: wfId,
          label: `Дочерний граф: ${wfId}`,
          message: `Сохраните дочерний граф-агент «${wfId}» в библиотеке.`,
        });
      }
    }
  }

  if (env.memoryConnections !== undefined) {
    for (const reqConn of requirements.memoryConnections) {
      const conn = env.memoryConnections.find((item) => item.id === reqConn.id);
      if (!conn || !conn.configured || conn.backend !== reqConn.backend) {
        missing.push({
          kind: 'memory_connection',
          targetId: reqConn.id,
          label: `Память (${reqConn.backend}): ${reqConn.id}`,
          message:
            conn && conn.backend !== reqConn.backend
              ? `Подключение памяти «${reqConn.id}» настроено для ${conn.backend}, требуется ${reqConn.backend}.`
              : `Настройте подключение памяти «${reqConn.id}» (${reqConn.backend}).`,
        });
      }
    }
  }

  return {
    ready: missing.length === 0,
    requirements,
    missing,
  };
}
