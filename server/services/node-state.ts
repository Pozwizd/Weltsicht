import type { CompactionResult, ConversationId, PhaseHandler, TaskId, Tx } from '@earendil-works/pi-durable';
import type { CompactionStrategy } from '../../shared/session.js';
import type { CanvasNode, Locale, SessionMode, StepUsage, ToolCallTrace } from '../../shared/workflow.js';
import type { createGraphEngine } from '../graph-engine.js';
import type { createMemoryEngine, MemoryBinding } from '../memory-engine.js';
import type { SubworkflowContextState } from '../sessions.js';
import { RunDoc } from '../docs.js';
export type Values = { input: string; previous: string; context: string };
export type NodeResult = {
  output: string;
  context: string;
  branch: string;
  usage?: StepUsage;
  toolCalls?: ToolCallTrace[];
  entryId?: number;
};
export type NodeInput = {
  node: CanvasNode;
  values: Values;
  locale?: Locale;
  workflowId?: string;
  memoryBindings?: MemoryBinding[];
  runId?: string;
  compactionNode?: CanvasNode;
  sessionId?: string;
  sessionConversationId?: ConversationId;
  subworkflowContext?: SubworkflowContextState;
};
export type NodePhase =
  | { phase: 'execute' }
  | {
      phase: 'agent';
      conversationId: ConversationId;
      sessionMode?: SessionMode;
      baselineUsage?: StepUsage;
      lastEntryIdBefore?: number;
    }
  | { phase: 'wake' }
  | {
      phase: 'compact';
      childTaskId: TaskId<CompactionResult>;
      sessionConversationId: ConversationId;
      strategy: CompactionStrategy;
      compactionWorkflowId: string;
      instructions: string;
    }
  | {
      phase: 'compactWorkflow';
      graphTaskId: TaskId<unknown>;
      graphConversationId: ConversationId;
      sessionConversationId: ConversationId;
      strategy: CompactionStrategy;
      compactionWorkflowId: string;
    };

export async function completeNode(
  tx: Tx,
  conversationId: ConversationId,
  taskId: TaskId,
  result: NodeResult,
) {
  const run = await tx.doc(RunDoc, conversationId);
  const step = run.steps.find((s) => s.id === String(taskId));
  if (step) {
    step.status = 'completed';
    step.output = result.output;
    step.context = result.context;
    step.branch = result.branch;
    if (result.usage) step.usage = result.usage;
    if (result.toolCalls?.length) step.toolCalls = result.toolCalls;
    if (result.entryId) step.entryId = result.entryId;
    step.finishedAt = Date.now();
  }
  return { status: 'terminal' as const, outcome: { status: 'completed' as const, result } };
}

export async function failNode(tx: Tx, conversationId: ConversationId, taskId: TaskId, message: string) {
  const run = await tx.doc(RunDoc, conversationId);
  const step = run.steps.find((s) => s.id === String(taskId));
  if (step && step.status !== 'completed') {
    step.status = 'failed';
    step.error = message;
    step.finishedAt = Date.now();
  }
  return { status: 'terminal' as const, outcome: { status: 'failed' as const, error: { message } } };
}

type MemoryEngineHandle = ReturnType<typeof createMemoryEngine>;
export type MemoryRuntimeRef = {
  current?: MemoryEngineHandle & {
    onCycleComplete?: MemoryEngineHandle['runCycleComplete'];
  };
};
export type GraphEngineTask = ReturnType<typeof createGraphEngine>;

export type Handler<P extends NodePhase['phase']> = PhaseHandler<
  NodeInput,
  Extract<NodePhase, { phase: P }>,
  NodePhase,
  NodeResult,
  object
>;
