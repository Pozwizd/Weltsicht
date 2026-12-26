import type { MemoryBackend } from './memory-backends';

export type SessionMode = 'isolated' | 'shared' | 'forked';
export type ToolExecutionModeChoice = 'direct' | 'codemode' | 'tool_search';
export type ConditionOperator = 'contains' | 'not_contains' | 'equals' | 'not_equals' | 'regex' | 'json_path';

export type AgentConfig = {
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
  tools: string[];
};
export type TextConfig = { text: string };
export type WaitConfig = { seconds: number };
export type ApprovalConfig = TextConfig & WaitConfig & { maxIterations: number };
export type ConditionConfig = {
  source: 'input' | 'previous';
  operator: ConditionOperator;
  value: string;
  maxIterations: number;
};

type CompactionStrategyConfig = {
  compactionStrategy: 'default' | 'prune_tools' | 'structured_memory' | 'custom_prompt' | 'workflow';
  compactionWorkflowId?: string;
};
export type CompactConfig = CompactionStrategyConfig & TextConfig;
export type CompactionConfig = CompactionStrategyConfig & {
  compactionReserveTokens: number;
  compactionKeepRecentTokens: number;
  compactionBackgroundTokens: number;
  compactionFlushToMemory: 'on' | 'off';
};
export type CustomCompactionConfig = CompactionConfig & TextConfig & { customTypeId?: string };

export type MemoryConfig = {
  memoryBackend: MemoryBackend;
  memoryConnectionId: string;
  memorySourcePath: string;
  memoryPushTokens: number;
};
export type StateConfig = MemoryConfig & { memoryRawLedger: 'on' | 'off' };
export type StreamMemoryConfig = MemoryConfig & {
  memoryStreamScope: 'dialogue' | 'repo_docs' | 'user_profile';
};
export type CustomMemoryConfig = StateConfig & StreamMemoryConfig & TextConfig & { customTypeId?: string };

/** v2/v3 diagrams persist a flat config, including fields inactive for the current node type. */
export type NodeConfig = AgentConfig &
  ConditionConfig &
  ApprovalConfig &
  CustomMemoryConfig &
  CustomCompactionConfig;

export const MAX_MEMORY_PUSH_TOKENS = 2500;
export const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function isValidProviderId(value: string): boolean {
  return PROVIDER_ID_PATTERN.test(value);
}

export function resolveMemoryConnectionId(node: { config: MemoryConfig }): string {
  return node.config.memoryConnectionId.trim() || `${node.config.memoryBackend}-default`;
}
