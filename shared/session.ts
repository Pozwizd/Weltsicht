import type { Locale } from './i18n';
import type { NodeConfig, StepUsage, ToolExecutionModeChoice } from './workflow';

export type JsonScalar = string | number | boolean | null;
export type SessionJson = JsonScalar | SessionJson[] | { [key: string]: SessionJson };

export type ToolPolicy = 'confirm' | 'auto';
export type ToolRuleEffect = 'allow' | 'confirm' | 'deny';
export type ToolPolicyRule = {
  id: string;
  tool: string;
  pattern?: string;
  effect: ToolRuleEffect;
};
export type ToolApprovalPreview =
  | {
      kind: 'diff';
      path: string;
      isNewFile?: boolean;
      hunks: { oldText: string; newText: string }[];
    }
  | {
      kind: 'command';
      shell: 'bash' | 'powershell';
      command: string;
      cwd: string;
    };
export type CompactionStrategy =
  | 'default'
  | 'prune_tools'
  | 'structured_memory'
  | 'custom_prompt'
  | 'workflow';

export type PendingToolApproval = {
  id: string;
  callId: string;
  taskId?: number;
  toolName: string;
  args: Record<string, SessionJson>;
  preview?: ToolApprovalPreview;
  createdAt: number;
};

export type SessionState = {
  id: string;
  conversationId: number;
  title: string;
  workflowId: string;
  cwd: string;
  provider: string;
  model: string;
  thinkingLevel: NodeConfig['thinkingLevel'];
  instructions: string;
  tools: string[];
  toolExecutionMode?: ToolExecutionModeChoice;
  maxTurns?: number;
  toolPolicy: ToolPolicy;
  toolRules?: ToolPolicyRule[];
  compactionStrategy: CompactionStrategy;
  compactionWorkflowId?: string;
  /** Set when the session was started from a worldview (snapshot name at creation). */
  worldviewId?: string;
  worldviewName?: string;
  parentSessionId?: string;
  forkedAtEntryId?: number;
  runIds: string[];
  pendingTool: PendingToolApproval | null;
  locale?: Locale;
  createdAt: number;
  updatedAt: number;
};

export type SessionEntryView = {
  id: number;
  kind: string;
  role: 'system' | 'user' | 'assistant' | 'toolResult' | 'compaction' | 'reset' | 'other';
  text: string;
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
  toolCalls?: { id: string; name: string; args: string }[];
  estimatedTokens: number;
  inContext: boolean;
  edited: boolean;
};

export type SessionBranchMetrics = {
  sessionId: string;
  title: string;
  parentSessionId?: string;
  forkedAtEntryId?: number;
  estimatedTokens: number;
  contextWindow: number;
  usage: StepUsage;
  entryCount: number;
  inContextCount: number;
  toolCallCount: number;
  readFiles: string[];
  modifiedFiles: string[];
  lastOutput: string;
};

export type SessionBranchComparison = {
  left: SessionBranchMetrics;
  right: SessionBranchMetrics;
  sharedPrefixCount: number;
  divergedLeft: SessionEntryView[];
  divergedRight: SessionEntryView[];
  filesDiff: {
    modifiedOnlyLeft: string[];
    modifiedOnlyRight: string[];
    modifiedBoth: string[];
    readOnlyLeft: string[];
    readOnlyRight: string[];
  };
  tokenDelta: number;
  costDelta: number;
};

export type SessionContextView = {
  sessionId: string;
  conversationId: number;
  headEntryId: number | null;
  contextWindow: number;
  estimatedTokens: number;
  compactionThresholds: {
    reserveTokens: number;
    keepRecentTokens: number;
    backgroundTokens: number;
  };
  breakdown: {
    system: number;
    user: number;
    assistant: number;
    toolResult: number;
    compaction: number;
  };
  touchedFiles: {
    read: string[];
    modified: string[];
  };
  entries: SessionEntryView[];
};

export type SessionActiveTool = {
  id: string;
  name: string;
  status: 'pending' | 'running' | 'sleeping' | 'waiting' | 'done';
  output: string;
  isError?: boolean;
};

export type SessionRunFailureView = {
  reason: string;
  detail?: string;
  recoverable: boolean;
};

export type SessionEventSnapshot = {
  session: SessionState;
  busy: boolean;
  turns?: number;
  runFailure?: SessionRunFailureView | null;
  streamingText: string;
  activeTools: SessionActiveTool[];
  usage: StepUsage;
  entries: SessionEntryView[];
  compactionRunning: boolean;
};
