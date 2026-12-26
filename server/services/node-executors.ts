import {
  evaluateCondition,
  interpolate,
  isAttachmentNode,
  type Artifact,
  type CanvasNode,
  type CompactionNodeType,
  type HumanRequest,
  type MemoryNodeType,
  type NodeType,
} from '../../shared/workflow.js';
import { RunDoc } from '../docs.js';
import { startAgent } from './agent-executor.js';
import { startCompaction } from './compaction-executor.js';
import type { Handler, MemoryRuntimeRef, NodeResult, Values } from './node-state.js';

type Simple = {
  kind: 'simple';
  run: (node: CanvasNode, values: Values, inputs: readonly Artifact[]) => Partial<NodeResult>;
};
type Durable = {
  kind: 'task';
  start: (memory?: MemoryRuntimeRef) => Handler<'execute'>;
  exclusive?: (node: CanvasNode, hasSession: boolean) => boolean;
};
type Human = {
  kind: 'human';
  request: (node: CanvasNode, values: Values, stepId: string, now: number) => HumanRequest;
};
type FlowType = Exclude<NodeType, MemoryNodeType | CompactionNodeType>;
const render: Simple = {
  kind: 'simple',
  run: (node, values) => ({ output: interpolate(node.config.text, values) }),
};

const startTimer: Handler<'execute'> = async (task, runtime, ctx) => {
  await runtime.commit(async (tx) => {
    const run = await tx.doc(RunDoc, runtime.conversationId);
    const step = run.steps.find((s) => s.id === String(task.id));
    if (step) step.status = 'waiting';
    return {
      status: 'sleeping',
      until: runtime.now() + task.input.node.config.seconds * 1000,
      checkpoint: { phase: 'wake' },
    };
  }, ctx);
};

// Exhaustive for executable nodes. Attachments are consumed by their owning task.
const executors: Record<FlowType, Simple | Durable | Human> = {
  input: { kind: 'simple', run: (_, values) => ({ output: values.input }) },
  context: {
    kind: 'simple',
    run: (node, values) => ({
      context: [values.context, interpolate(node.config.text, values)].filter(Boolean).join('\n\n'),
    }),
  },
  transform: render,
  output: render,
  condition: {
    kind: 'simple',
    run: ({ config }, values) => ({
      branch: String(evaluateCondition(config.operator, values[config.source], config.value)),
    }),
  },
  collect: {
    kind: 'simple',
    run: (_, __, inputs) => ({
      output: inputs.map((item) => '### ' + item.sourceLabel + '\n' + item.text).join('\n\n'),
    }),
  },
  agent: {
    kind: 'task',
    start: startAgent,
    exclusive: (node, hasSession) => hasSession && node.config.sessionMode === 'shared',
  },
  compact: { kind: 'task', start: () => startCompaction, exclusive: () => true },
  wait: { kind: 'task', start: () => startTimer },
  approval: {
    kind: 'human',
    request: (node, values, stepId, now) => ({
      id: crypto.randomUUID(),
      nodeId: node.id,
      stepId,
      prompt: interpolate(node.config.text, values),
      draft: values.previous,
      createdAt: now,
      expiresAt: node.config.seconds ? now + node.config.seconds * 1000 : 0,
      answer: '',
      note: '',
    }),
  },
};

export function executorFor(type: NodeType) {
  return isAttachmentNode(type) ? undefined : executors[type as FlowType];
}

export function executeSimpleNode(
  node: CanvasNode,
  values: Values,
  inputs?: readonly Artifact[],
): NodeResult {
  const result = { output: values.previous, context: values.context, branch: 'default' };
  // Legacy thinking-graph checkpoints have no port inputs and used to pass these types through.
  if (!inputs && (node.type === 'transform' || node.type === 'collect')) return result;
  const executor = executorFor(node.type);
  return executor?.kind === 'simple' ? { ...result, ...executor.run(node, values, inputs ?? []) } : result;
}
