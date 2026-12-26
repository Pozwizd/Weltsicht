import { defineTask } from '@earendil-works/pi-durable';
import { STEP_TEXT_CHARS } from '../../shared/limits.js';
import { createGraphEngine } from '../graph-engine.js';
import { RunDoc } from '../docs.js';
import { runWithLocale, tr } from '../locale.js';
import { GenerationGuardDoc, SubworkflowCtxDoc } from '../sessions.js';
import { finishAgent } from './agent-executor.js';
import { finishCompaction, finishWorkflow } from './compaction-executor.js';
import { executorFor, executeSimpleNode } from './node-executors.js';
import {
  completeNode,
  type GraphEngineTask,
  type MemoryRuntimeRef,
  type NodeInput,
  type NodePhase,
  type NodeResult,
} from './node-state.js';
export type { GraphEngineTask, MemoryRuntimeRef, Values, NodeResult } from './node-state.js';
export function createThinkingNode(
  memoryRef?: MemoryRuntimeRef,
  graphTaskRef?: { current?: GraphEngineTask },
): ReturnType<typeof defineTask<NodeInput, NodePhase, NodeResult>> {
  return defineTask<NodeInput, NodePhase, NodeResult>({
    name: 'weltsicht.thinking-node',
    version: 2,
    migrate: (rawInput, rawCheckpoint) => ({
      input: rawInput as NodeInput,
      checkpoint: rawCheckpoint as NodePhase,
    }),
    initial: () => ({ phase: 'execute' }),
    phases: {
      execute: async (task, runtime, ctx) =>
        runWithLocale(task.input.locale, async () => {
          const { node, values } = task.input;
          const executor = executorFor(node.type);
          if (executor?.kind === 'task') return executor.start(memoryRef)(task, runtime, ctx);
          const result = executeSimpleNode(node, values);
          if (result.context.length > STEP_TEXT_CHARS || result.output.length > STEP_TEXT_CHARS)
            throw new Error(tr('Превышен лимит текста одного шага (100 000 символов).'));
          await runtime.commit((tx) => completeNode(tx, runtime.conversationId, task.id, result), ctx);
        }),
      agent: finishAgent(memoryRef),
      compact: finishCompaction(() => graphTaskRef?.current ?? ThinkingGraphWithPorts),
      compactWorkflow: finishWorkflow,
      wake: (task, runtime, ctx) =>
        runtime.commit(
          (tx) =>
            completeNode(tx, runtime.conversationId, task.id, {
              output: task.input.values.previous,
              context: task.input.values.context,
              branch: 'default',
            }),
          ctx,
        ),
    },
    abort: (task, runtime, ctx) =>
      runtime.commit(async (tx) => {
        if (task.state.checkpoint.phase === 'agent' && task.state.checkpoint.sessionMode === 'shared') {
          const guard = await tx.doc(GenerationGuardDoc, task.state.checkpoint.conversationId);
          guard.active = false;
          const subCtx = await tx.doc(SubworkflowCtxDoc, task.state.checkpoint.conversationId);
          subCtx.ancestors = [];
          subCtx.depth = 0;
        }
        const run = await tx.doc(RunDoc, runtime.conversationId);
        const step = run.steps.find((s) => s.id === String(task.id));
        if (step && step.status !== 'completed') {
          step.status = 'aborted';
          step.finishedAt = Date.now();
        }
        return { status: 'terminal', outcome: { status: 'aborted' } };
      }, ctx),
  });
}

export const ThinkingNode = createThinkingNode();
export const ThinkingGraphWithPorts = createGraphEngine(RunDoc, ThinkingNode);
