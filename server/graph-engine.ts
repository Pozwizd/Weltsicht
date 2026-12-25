import type { Context } from '@earendil-works/chord/context';
import { defineTask } from '@earendil-works/pi-durable';
import type { ConversationId, TaskId, PhaseHandler } from '@earendil-works/pi-durable';
import {
  evaluateCondition,
  interpolate,
  isAttachmentNode,
  isAttachmentPort,
  isCompactionNode,
  isMemoryNode,
  nodeDefinition,
} from '../shared/workflow.js';
import type {
  Artifact,
  CanvasNode,
  Diagram,
  HumanRequest,
  Locale,
  RunState,
  RunStep,
  RunStopReason,
  StepUsage,
  StopOutcomeMode,
  ToolCallTrace,
  WorkflowStopPolicy,
} from '../shared/workflow.js';
import { runWithLocale, tr } from './locale.js';
import type { MemoryBinding } from './memory-engine.js';
import type { RunDoc, ThinkingNode } from './runtime.js';
import type { SubworkflowContextState } from './sessions.js';
import { STEP_TEXT_CHARS, STEPS_PER_RUN } from '../shared/limits.js';

type Values = { input: string; previous: string; context: string };
type EdgeValue = { status: 'pending' | 'active' | 'skipped'; artifact: Artifact | null };
type Ledger = {
  edges: Record<string, EdgeValue>;
  done: string[];
  count: number;
  iterations: Record<string, number>;
};
type Input = {
  graph: Diagram;
  input: string;
  reused: RunStep[];
  locale?: Locale;
  sessionId?: string;
  sessionConversationId?: ConversationId;
  subworkflowContext?: SubworkflowContextState;
};
type NodeResult = {
  output: string;
  context: string;
  branch: string;
  usage?: StepUsage;
  toolCalls?: ToolCallTrace[];
  entryId?: number;
};
type ChildWait = { child: TaskId<NodeResult>; nodeId: string; inputs: Artifact[] };
type Phase =
  | (Ledger & { phase: 'dispatch' })
  | (Ledger & { phase: 'result'; children: ChildWait[] })
  | (Ledger & { phase: 'human'; nodeId: string; stepId: string; inputs: Artifact[]; values: Values })
  | { phase: 'consolidate' };

function loopBodyNodes(graph: Diagram, loopLink: Diagram['links'][number]): Set<string> {
  const flowLinks = graph.links.filter((link) => !isAttachmentPort(link.targetPort));
  const forwardFromTarget = new Set<string>();
  const stackF = [loopLink.to];
  while (stackF.length) {
    const id = stackF.pop()!;
    if (forwardFromTarget.has(id)) continue;
    forwardFromTarget.add(id);
    for (const link of flowLinks) if (!link.loop && link.from === id) stackF.push(link.to);
  }
  const backwardFromSource = new Set<string>();
  const stackB = [loopLink.from];
  while (stackB.length) {
    const id = stackB.pop()!;
    if (backwardFromSource.has(id)) continue;
    backwardFromSource.add(id);
    for (const link of flowLinks) if (!link.loop && link.to === id) stackB.push(link.from);
  }
  const body = new Set<string>();
  for (const id of forwardFromTarget) if (backwardFromSource.has(id)) body.add(id);
  return body;
}

function allLoopBodyNodes(graph: Diagram): Set<string> {
  const all = new Set<string>();
  for (const link of graph.links) {
    if (!link.loop || isAttachmentPort(link.targetPort)) continue;
    for (const id of loopBodyNodes(graph, link)) all.add(id);
  }
  return all;
}

function route(
  graph: Diagram,
  ledger: Ledger,
  nodeId: string,
  branch: string,
  artifact: Artifact | null,
  stopPolicy?: WorkflowStopPolicy,
): { ledger: Ledger; limitExceeded?: string } {
  const edges = { ...ledger.edges };
  const iterations = { ...(ledger.iterations ?? {}) };
  const flowLinks = graph.links.filter((edge) => !isAttachmentPort(edge.targetPort));
  for (const link of flowLinks) {
    if (link.loop && link.to === nodeId && edges[link.id]?.status === 'active') {
      edges[link.id] = { status: 'pending', artifact: null };
    }
  }
  const loopEdge = artifact
    ? flowLinks.find((edge) => edge.from === nodeId && edge.output === branch && edge.loop)
    : undefined;
  if (loopEdge) {
    if (stopPolicy?.maxLoops) {
      const totalUsed = Object.values(iterations).reduce((acc, count) => acc + count, 0);
      if (totalUsed + 1 >= stopPolicy.maxLoops) {
        return {
          ledger: { ...ledger, edges, iterations },
          limitExceeded: tr(`Достигнут общий лимит циклов агента (${stopPolicy.maxLoops}).`),
        };
      }
    }
    const node = graph.nodes.find((item) => item.id === nodeId);
    const limit = Math.max(1, Math.min(50, Math.floor(node?.config.maxIterations ?? 3)));
    const used = iterations[nodeId] ?? 0;
    if (used + 1 >= limit) {
      return {
        ledger: { ...ledger, edges, iterations },
        limitExceeded: tr(`Достигнут лимит итераций цикла (${limit}) в узле «${node?.label ?? nodeId}».`),
      };
    }
    const body = loopBodyNodes(graph, loopEdge);
    iterations[nodeId] = used + 1;
    for (const edge of flowLinks) {
      if (!edge.loop && body.has(edge.from)) {
        edges[edge.id] = { status: 'pending', artifact: null };
      } else if (edge.loop && body.has(edge.from) && edge.id !== loopEdge.id) {
        edges[edge.id] = { status: 'pending', artifact: null };
        delete iterations[edge.from];
      }
    }
    edges[loopEdge.id] = { status: 'active', artifact };
    return {
      ledger: {
        edges,
        done: ledger.done.filter((id) => !body.has(id)),
        count: ledger.count + 1,
        iterations,
      },
    };
  }
  for (const link of flowLinks.filter((edge) => edge.from === nodeId)) {
    edges[link.id] =
      artifact && link.output === branch
        ? { status: 'active', artifact }
        : { status: 'skipped', artifact: null };
  }
  return {
    ledger: { edges, done: [...ledger.done, nodeId], count: ledger.count + 1, iterations },
  };
}
function artifactFor(node: CanvasNode, output: string, context: string, inputs: Artifact[]): Artifact {
  if (output.length > STEP_TEXT_CHARS || context.length > STEP_TEXT_CHARS)
    throw new Error(tr('Превышен лимит текста шага (100 000 символов).'));
  return {
    id: crypto.randomUUID(),
    sourceNodeId: node.id,
    sourceLabel: node.label,
    kind: node.type === 'collect' ? 'bundle' : 'text',
    text: output,
    context,
    items: node.type === 'collect' ? inputs.map((item) => ({ ...item, items: [] })) : [],
  };
}
function valuesFor(input: string, inputs: Artifact[]): Values {
  return {
    input,
    previous: inputs[0]?.text ?? input,
    context: [...new Set(inputs.map((item) => item.context).filter(Boolean))].join('\n\n'),
  };
}
function stepFor(
  node: CanvasNode,
  stepId: string,
  values: Values,
  inputs: Artifact[],
  now: number,
  iteration?: number,
): RunStep {
  return {
    id: stepId,
    nodeId: node.id,
    label: node.label,
    type: node.type,
    status: 'running',
    input:
      node.type === 'agent'
        ? interpolate(node.config.prompt, values)
        : node.type === 'collect'
          ? inputs.map((item) => '### ' + item.sourceLabel + '\n' + item.text).join('\n\n')
          : values.previous,
    output: '',
    context: values.context,
    instructions: node.type === 'agent' ? node.config.instructions : '',
    branch: '',
    error: '',
    startedAt: now,
    finishedAt: 0,
    inputs,
    snapshot: structuredClone(node),
    ...(iteration ? { iteration } : {}),
  };
}

function sumRunUsage(steps: RunStep[]): StepUsage | undefined {
  const totals: StepUsage = { input: 0, output: 0, reasoning: 0, totalTokens: 0, costTotal: 0 };
  let counted = false;
  for (const step of steps) {
    if (step.reusedFrom || !step.usage) continue;
    counted = true;
    totals.input += step.usage.input;
    totals.output += step.usage.output;
    totals.reasoning += step.usage.reasoning;
    totals.totalTokens += step.usage.totalTokens;
    totals.costTotal = Number((totals.costTotal + step.usage.costTotal).toFixed(6));
  }
  return counted ? totals : undefined;
}

export type GraphEngineHooksRef = {
  current?: {
    onCycleComplete?: (graph: Diagram, run: Readonly<RunState>, ctx: Context) => Promise<void>;
  };
};

// Each run has its own durable ledger. Every edge is resolved exactly once, including inactive branches.
// A collector is runnable only after all its predecessors resolve, and consumes all active inputs once.
export function createGraphEngine(
  runDoc: typeof RunDoc,
  nodeTask: typeof ThinkingNode,
  hooksRef?: GraphEngineHooksRef,
) {
  const guarded =
    <P extends Phase['phase']>(
      handler: PhaseHandler<Input, Extract<Phase, { phase: P }>, Phase, string, object>,
    ): typeof handler =>
    async (task, runtime, ctx) =>
      runWithLocale(task.input.locale, async () => {
        try {
          await handler(task, runtime, ctx);
        } catch (error) {
          if (runtime.signal.aborted) throw error;
          await runtime.commit(async (tx) => {
            const run = await tx.doc(runDoc, runtime.conversationId);
            run.status = 'failed';
            run.pending = null;
            run.finishedAt = runtime.now();
            run.error = tr(error instanceof Error ? error.message : 'Ошибка исполнения графа.');
            for (const step of run.steps)
              if (step.status === 'running' || step.status === 'waiting')
                Object.assign(step, { status: 'failed', error: run.error, finishedAt: runtime.now() });
            return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
          }, ctx);
        }
      });
  const collectFinalOutput = (run: RunState, fallbackNonOutput = false): string => {
    const fromOutputs = run.steps
      .filter((step) => step.type === 'output' && step.status === 'completed')
      .reduce((acc, step) => {
        if (!step.output) return acc;
        acc.set(step.nodeId, step.output);
        return acc;
      }, new Map<string, string>());
    if (fromOutputs.size) return [...fromOutputs.values()].join('\n\n');
    if (!fallbackNonOutput) return '';
    return (
      run.steps
        .filter(
          (step) =>
            step.status === 'completed' &&
            step.type !== 'input' &&
            step.type !== 'condition' &&
            step.output.trim().length > 0,
        )
        .at(-1)?.output ?? ''
    );
  };
  const hasCycleCompleteHooks = (graph: Diagram): boolean =>
    Boolean(
      hooksRef?.current?.onCycleComplete &&
        graph.links.some(
          (link) => link.targetPort === 'memory' && (link.memorySlots ?? []).includes('onCycleComplete'),
        ),
    );
  const finishWithStopReason = (
    run: RunState,
    graph: Diagram,
    policy: WorkflowStopPolicy | undefined,
    reason: RunStopReason,
    now: number,
    forceStatus?: StopOutcomeMode,
  ) => {
    const usage = sumRunUsage(run.steps);
    if (usage) run.usage = usage;
    const mode: StopOutcomeMode = forceStatus ?? policy?.onLimit ?? 'completed';
    run.stopReason = reason;
    run.finishedAt = now;
    run.pending = null;
    for (const step of run.steps) {
      if (step.status === 'running' || step.status === 'waiting') {
        Object.assign(step, { status: 'skipped', finishedAt: now });
      }
    }
    const output = collectFinalOutput(run, mode === 'completed');
    if (output) run.output = output;
    if (mode === 'completed') {
      run.error = '';
      if (hasCycleCompleteHooks(graph)) {
        run.status = 'running';
        return { status: 'running' as const, checkpoint: { phase: 'consolidate' as const } };
      }
      run.status = 'completed';
      return { status: 'terminal' as const, outcome: { status: 'completed' as const, result: run.output } };
    }
    run.status = 'failed';
    run.error = reason.message;
    return {
      status: 'terminal' as const,
      outcome: { status: 'failed' as const, error: { message: reason.message } },
    };
  };
  const complete = (
    run: RunState,
    stepId: string,
    artifact: Artifact,
    branch: string,
    now: number,
    usage?: StepUsage,
    toolCalls?: ToolCallTrace[],
    entryId?: number,
  ) => {
    const step = run.steps.find((item) => item.id === stepId)!;
    Object.assign(step, {
      status: 'completed',
      output: artifact.text,
      context: artifact.context,
      branch,
      artifact,
      finishedAt: now,
      ...(usage ? { usage } : {}),
      ...(toolCalls?.length ? { toolCalls } : {}),
      ...(entryId ? { entryId } : {}),
    });
    if (step.type === 'output') run.output = [run.output, artifact.text].filter(Boolean).join('\n\n');
  };
  return defineTask<Input, Phase, string>({
    name: 'weltsicht.graph-with-ports',
    version: 4,
    migrate: (rawInput, rawCheckpoint, fromVersion) => {
      const checkpoint = rawCheckpoint as Record<string, unknown>;
      if (fromVersion === 1 && checkpoint['phase'] === 'result' && !('children' in checkpoint)) {
        return {
          input: rawInput as Input,
          checkpoint: {
            edges: checkpoint['edges'] as Record<string, EdgeValue>,
            done: checkpoint['done'] as string[],
            count: checkpoint['count'] as number,
            iterations: {},
            phase: 'result',
            children: [
              {
                child: checkpoint['child'] as TaskId<NodeResult>,
                nodeId: checkpoint['nodeId'] as string,
                inputs: checkpoint['inputs'] as Artifact[],
              },
            ],
          },
        };
      }
      return {
        input: rawInput as Input,
        checkpoint: {
          ...checkpoint,
          iterations: (checkpoint['iterations'] as Record<string, number> | undefined) ?? {},
        } as Phase,
      };
    },
    initial: ({ graph, reused }) => {
      let ledger: Ledger = {
        edges: Object.fromEntries(
          graph.links
            .filter((link) => !isAttachmentPort(link.targetPort))
            .map((link) => [link.id, { status: 'pending', artifact: null }]),
        ),
        done: [],
        count: 0,
        iterations: {},
      };
      for (const step of reused)
        ledger = route(graph, ledger, step.nodeId, step.branch, step.artifact ?? null).ledger;
      return { phase: 'dispatch', ...ledger };
    },
    phases: {
      dispatch: guarded<'dispatch'>(async (task, runtime, ctx) => {
        await runtime.commit(async (tx) => {
          const run = await tx.doc(runDoc, runtime.conversationId);
          let ledger: Ledger = {
            edges: structuredClone(task.state.checkpoint.edges),
            done: [...task.state.checkpoint.done],
            count: task.state.checkpoint.count,
            iterations: { ...(task.state.checkpoint.iterations ?? {}) },
          };
          const graph = task.input.graph;
          const flowNodes = graph.nodes.filter((node) => !isAttachmentNode(node.type));
          const flowLinks = graph.links.filter((link) => !isAttachmentPort(link.targetPort));
          const loopNodes = allLoopBodyNodes(graph);
          const nextIteration = (nodeId: string) =>
            loopNodes.has(nodeId) ? run.steps.filter((item) => item.nodeId === nodeId).length + 1 : undefined;
          const inputsFor = (nodeId: string) => {
            const activeLoops = flowLinks.filter(
              (link) => link.loop && link.to === nodeId && ledger.edges[link.id]?.status === 'active',
            );
            if (activeLoops.length) {
              return activeLoops.flatMap((link) =>
                ledger.edges[link.id].artifact ? [ledger.edges[link.id].artifact!] : [],
              );
            }
            return flowLinks
              .filter((link) => !link.loop && link.to === nodeId)
              .flatMap((link) => (ledger.edges[link.id].artifact ? [ledger.edges[link.id].artifact!] : []));
          };
          const policy = graph.stopPolicy;
          while (ledger.done.length < flowNodes.length) {
            if (
              policy?.maxDurationSeconds &&
              runtime.now() - run.startedAt >= policy.maxDurationSeconds * 1000
            ) {
              return finishWithStopReason(
                run,
                graph,
                policy,
                {
                  kind: 'max_duration',
                  message: tr(`Достигнут лимит времени работы агента (${policy.maxDurationSeconds} с).`),
                },
                runtime.now(),
              );
            }
            const ready = flowNodes.filter((candidate) => {
              if (ledger.done.includes(candidate.id)) return false;
              const hasActiveLoop = flowLinks.some(
                (link) => link.loop && link.to === candidate.id && ledger.edges[link.id]?.status === 'active',
              );
              if (hasActiveLoop) return true;
              return flowLinks
                .filter((link) => !link.loop && link.to === candidate.id)
                .every((link) => ledger.edges[link.id].status !== 'pending');
            });
            if (!ready.length) {
              run.status = 'failed';
              run.error = tr('Невозможно разрешить зависимости графа.');
              run.finishedAt = runtime.now();
              return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
            }
            const nextFast = ready.find((candidate) => {
              const inputs = inputsFor(candidate.id);
              return (
                (candidate.type !== 'input' && !inputs.length) ||
                !['agent', 'wait', 'approval', 'compact'].includes(candidate.type)
              );
            });
            if (nextFast) {
              const inputs = inputsFor(nextFast.id);
              const values = valuesFor(task.input.input, inputs);
              if (nextFast.type !== 'input' && !inputs.length) {
                const step = stepFor(
                  nextFast,
                  crypto.randomUUID(),
                  values,
                  [],
                  runtime.now(),
                  nextIteration(nextFast.id),
                );
                step.status = 'skipped';
                step.finishedAt = runtime.now();
                run.steps.push(step);
                ledger = route(graph, ledger, nextFast.id, '', null).ledger;
                continue;
              }
              if (ledger.count >= STEPS_PER_RUN) throw new Error(tr('Превышен лимит: 200 шагов за запуск.'));
              const stepId = crypto.randomUUID();
              run.steps.push(
                stepFor(nextFast, stepId, values, inputs, runtime.now(), nextIteration(nextFast.id)),
              );
              let output = values.previous;
              let context = values.context;
              let branch = 'default';
              if (nextFast.type === 'input') output = values.input;
              if (nextFast.type === 'context')
                context = [context, interpolate(nextFast.config.text, values)].filter(Boolean).join('\n\n');
              if (nextFast.type === 'output' || nextFast.type === 'transform')
                output = interpolate(nextFast.config.text, values);
              if (nextFast.type === 'condition')
                branch = String(
                  evaluateCondition(
                    nextFast.config.operator,
                    values[nextFast.config.source],
                    nextFast.config.value,
                  ),
                );
              if (nextFast.type === 'collect')
                output = inputs.map((item) => '### ' + item.sourceLabel + '\n' + item.text).join('\n\n');
              if (output.length > STEP_TEXT_CHARS || context.length > STEP_TEXT_CHARS) {
                run.status = 'failed';
                run.error = tr('Превышен лимит текста шага (100 000 символов).');
                run.finishedAt = runtime.now();
                Object.assign(run.steps.at(-1)!, {
                  status: 'failed',
                  input: run.steps.at(-1)!.input.slice(0, STEP_TEXT_CHARS),
                  error: run.error,
                  finishedAt: runtime.now(),
                });
                return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
              }
              const artifact = artifactFor(nextFast, output, context, inputs);
              complete(run, stepId, artifact, branch, runtime.now());
              if (
                nextFast.type === 'transform' &&
                policy?.goalValue?.trim() &&
                evaluateCondition(policy.goalOperator ?? 'contains', output, policy.goalValue)
              ) {
                return finishWithStopReason(
                  run,
                  graph,
                  policy,
                  { kind: 'goal_reached', message: tr('Достигнуто стоп-условие агента по ответу.') },
                  runtime.now(),
                  'completed',
                );
              }
              const routed = route(graph, ledger, nextFast.id, branch, artifact, policy);
              if (routed.limitExceeded) {
                if (policy) {
                  return finishWithStopReason(
                    run,
                    graph,
                    policy,
                    { kind: 'max_loops', message: routed.limitExceeded },
                    runtime.now(),
                  );
                }
                const usage = sumRunUsage(run.steps);
                if (usage) run.usage = usage;
                run.status = 'failed';
                run.error = routed.limitExceeded;
                run.finishedAt = runtime.now();
                run.pending = null;
                return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
              }
              ledger = routed.ledger;
              // Keep the transaction short and put the resolved edges on the same commit as the step result.
              return { status: 'running', checkpoint: { phase: 'dispatch', ...ledger } };
            }
            const asyncNodes = ready.filter(
              (candidate) =>
                candidate.type === 'agent' || candidate.type === 'wait' || candidate.type === 'compact',
            );
            if (asyncNodes.length) {
              const sessionMutating = asyncNodes.find(
                (node) =>
                  (node.type === 'agent' &&
                    node.config.sessionMode === 'shared' &&
                    Boolean(task.input.sessionConversationId)) ||
                  node.type === 'compact',
              );
              const batch = sessionMutating ? [sessionMutating] : asyncNodes;
              if (ledger.count + batch.length > STEPS_PER_RUN)
                throw new Error(tr('Превышен лимит: 200 шагов за запуск.'));
              const children: ChildWait[] = [];
              for (const node of batch) {
                const inputs = inputsFor(node.id);
                const values = valuesFor(task.input.input, inputs);
                const memoryBindings: MemoryBinding[] = graph.links
                  .filter((l) => l.to === node.id && l.targetPort === 'memory')
                  .flatMap((l) => {
                    const src = graph.nodes.find((n) => n.id === l.from);
                    return src && isMemoryNode(src.type)
                      ? [
                          {
                            node: JSON.parse(JSON.stringify(src)) as CanvasNode,
                            slots: [...(l.memorySlots ?? [])],
                          },
                        ]
                      : [];
                  });
                const compactionSource = graph.links
                  .filter((l) => l.to === node.id && l.targetPort === 'compaction')
                  .map((l) => graph.nodes.find((n) => n.id === l.from))
                  .find((src) => Boolean(src && isCompactionNode(src.type)));
                const compactionNode = compactionSource
                  ? (JSON.parse(JSON.stringify(compactionSource)) as CanvasNode)
                  : undefined;
                const child = await tx.createTask(
                  nodeTask,
                  {
                    node,
                    values,
                    workflowId: graph.id,
                    runId: run.id,
                    ...(task.input.locale ? { locale: task.input.locale } : {}),
                    ...(memoryBindings.length ? { memoryBindings } : {}),
                    ...(compactionNode ? { compactionNode } : {}),
                    ...(task.input.sessionId ? { sessionId: task.input.sessionId } : {}),
                    ...(task.input.sessionConversationId
                      ? { sessionConversationId: task.input.sessionConversationId }
                      : {}),
                    ...(task.input.subworkflowContext
                      ? { subworkflowContext: task.input.subworkflowContext }
                      : {}),
                  },
                  { ownership: { kind: 'task', taskId: task.id } },
                );
                run.steps.push(
                  stepFor(node, String(child), values, inputs, runtime.now(), nextIteration(node.id)),
                );
                children.push({ child, nodeId: node.id, inputs });
              }
              return {
                status: 'waiting',
                checkpoint: { phase: 'result', ...ledger, children },
                on: children.map((item) => item.child),
                policy: 'failFast',
              };
            }
            if (ledger.count >= STEPS_PER_RUN) throw new Error(tr('Превышен лимит: 200 шагов за запуск.'));
            const humanNode = ready.find((candidate) => candidate.type === 'approval')!;
            const inputs = inputsFor(humanNode.id);
            const values = valuesFor(task.input.input, inputs);
            const stepId = crypto.randomUUID();
            run.steps.push(
              stepFor(humanNode, stepId, values, inputs, runtime.now(), nextIteration(humanNode.id)),
            );
            run.status = 'waiting';
            run.pending = {
              id: crypto.randomUUID(),
              nodeId: humanNode.id,
              stepId,
              prompt: interpolate(humanNode.config.text, values),
              draft: values.previous,
              createdAt: runtime.now(),
              expiresAt: humanNode.config.seconds ? runtime.now() + humanNode.config.seconds * 1000 : 0,
              answer: '',
              note: '',
            };
            run.steps.at(-1)!.status = 'waiting';
            return {
              status: 'running',
              checkpoint: { phase: 'human', ...ledger, nodeId: humanNode.id, stepId, inputs, values },
            };
          }
          run.output = graph.nodes
            .filter((node) => node.type === 'output')
            .flatMap((node) => {
              const step = run.steps
                .filter((item) => item.nodeId === node.id && item.status === 'completed')
                .at(-1);
              return step?.output ? [step.output] : [];
            })
            .join('\n\n');
          const usage = sumRunUsage(run.steps);
          if (usage) run.usage = usage;
          run.finishedAt = runtime.now();
          run.pending = null;
          if (hasCycleCompleteHooks(graph)) {
            run.status = 'running';
            return { status: 'running', checkpoint: { phase: 'consolidate' } };
          }
          run.status = 'completed';
          return { status: 'terminal', outcome: { status: 'completed', result: run.output } };
        }, ctx);
      }),
      result: guarded<'result'>(async (task, runtime, ctx) => {
        const state = task.state.checkpoint;
        const outcomes = await runtime.outcomes(
          state.children.map((item) => item.child),
          ctx,
        );
        await runtime.commit(async (tx) => {
          const run = await tx.doc(runDoc, runtime.conversationId);
          let ledger: Ledger = {
            edges: structuredClone(state.edges),
            done: [...state.done],
            count: state.count,
            iterations: { ...(state.iterations ?? {}) },
          };
          const policy = task.input.graph.stopPolicy;
          let failureError = '';
          let abortedError = '';
          let goalStopReached = false;
          for (let index = 0; index < state.children.length; index++) {
            const item = state.children[index];
            const outcome = outcomes[index];
            const step = run.steps.find((entry) => entry.id === String(item.child));
            if (outcome.status !== 'completed') {
              const message =
                outcome.status === 'aborted'
                  ? tr('Шаг остановлен.')
                  : 'error' in outcome
                    ? tr(outcome.error?.message ?? 'Ошибка шага.')
                    : tr('Шаг остановлен.');
              if (step && step.status !== 'completed')
                Object.assign(step, {
                  status: outcome.status === 'aborted' ? 'aborted' : 'failed',
                  error: outcome.status === 'aborted' ? '' : message,
                  finishedAt: step.finishedAt || runtime.now(),
                });
              if (outcome.status === 'aborted') abortedError ||= message;
              else failureError ||= message;
              continue;
            }
            const node = task.input.graph.nodes.find((entry) => entry.id === item.nodeId)!;
            if (
              outcome.result.output.length > STEP_TEXT_CHARS ||
              outcome.result.context.length > STEP_TEXT_CHARS
            ) {
              const message = tr('Превышен лимит текста шага (100 000 символов).');
              if (step)
                Object.assign(step, {
                  status: 'failed',
                  output: '',
                  error: message,
                  finishedAt: runtime.now(),
                });
              failureError ||= message;
              continue;
            }
            const artifact = artifactFor(node, outcome.result.output, outcome.result.context, item.inputs);
            complete(
              run,
              String(item.child),
              artifact,
              outcome.result.branch,
              runtime.now(),
              outcome.result.usage,
              outcome.result.toolCalls,
              outcome.result.entryId,
            );
            if (
              node.type === 'agent' &&
              policy?.goalValue?.trim() &&
              evaluateCondition(policy.goalOperator ?? 'contains', outcome.result.output, policy.goalValue)
            ) {
              goalStopReached = true;
            }
            const routed = route(task.input.graph, ledger, node.id, outcome.result.branch, artifact, policy);
            if (routed.limitExceeded) {
              if (policy && !failureError && !abortedError) {
                return finishWithStopReason(
                  run,
                  task.input.graph,
                  policy,
                  { kind: 'max_loops', message: routed.limitExceeded },
                  runtime.now(),
                );
              }
              failureError ||= routed.limitExceeded;
            }
            ledger = routed.ledger;
          }
          const usage = sumRunUsage(run.steps);
          if (usage) run.usage = usage;
          const error = failureError || abortedError;
          if (error) {
            run.status = 'failed';
            run.finishedAt = runtime.now();
            run.error = error;
            return { status: 'terminal', outcome: { status: 'failed', error: { message: error } } };
          }
          if (goalStopReached) {
            return finishWithStopReason(
              run,
              task.input.graph,
              policy,
              { kind: 'goal_reached', message: tr('Достигнуто стоп-условие агента по ответу.') },
              runtime.now(),
              'completed',
            );
          }
          const flowNodeCount = task.input.graph.nodes.filter((node) => !isMemoryNode(node.type)).length;
          if (ledger.done.length < flowNodeCount && policy) {
            if (
              policy.maxDurationSeconds &&
              runtime.now() - run.startedAt >= policy.maxDurationSeconds * 1000
            ) {
              return finishWithStopReason(
                run,
                task.input.graph,
                policy,
                {
                  kind: 'max_duration',
                  message: tr(`Достигнут лимит времени работы агента (${policy.maxDurationSeconds} с).`),
                },
                runtime.now(),
              );
            }
            if (policy.maxTokens && (usage?.totalTokens ?? 0) >= policy.maxTokens) {
              return finishWithStopReason(
                run,
                task.input.graph,
                policy,
                {
                  kind: 'max_tokens',
                  message: tr(
                    `Достигнут бюджет токенов агента (${usage?.totalTokens ?? 0} / ${policy.maxTokens}).`,
                  ),
                },
                runtime.now(),
              );
            }
            if (policy.maxToolErrors) {
              const toolErrors = run.steps.reduce(
                (acc, s) => acc + (s.toolCalls?.filter((t) => t.isError).length ?? 0),
                0,
              );
              if (toolErrors >= policy.maxToolErrors) {
                return finishWithStopReason(
                  run,
                  task.input.graph,
                  policy,
                  {
                    kind: 'max_tool_errors',
                    message: tr(
                      `Превышен лимит ошибок инструментов (${toolErrors} / ${policy.maxToolErrors}).`,
                    ),
                  },
                  runtime.now(),
                );
              }
            }
          }
          return { status: 'running', checkpoint: { phase: 'dispatch', ...ledger } };
        }, ctx);
      }),
      human: guarded<'human'>(async (task, runtime, ctx) => {
        const state = task.state.checkpoint;
        const watch = await runtime.watchDoc(runDoc, runtime.conversationId, ctx);
        if (!watch?.value?.pending) throw new Error(tr('Потерян сохранённый запрос подтверждения.'));
        let stopTimer: (() => void) | undefined;
        let abort: (() => void) | undefined;
        try {
          const request = await new Promise<HumanRequest>((resolve, reject) => {
            const inspect = (value: Readonly<RunState> | null) => {
              const pending = value?.pending;
              if (!pending || pending.stepId !== state.stepId) {
                reject(new Error(tr('Запрос подтверждения уже закрыт.')));
                return;
              }
              if (pending.answer) resolve(structuredClone(pending));
              else if (pending.expiresAt && runtime.now() >= pending.expiresAt)
                resolve({
                  ...pending,
                  answer: 'false',
                  note: tr('Срок ответа истёк.'),
                  editedOutput: undefined,
                });
            };
            abort = () => reject(runtime.signal.reason ?? new Error(tr('Ожидание остановлено.')));
            runtime.signal.addEventListener('abort', abort, { once: true });
            if (runtime.signal.aborted) {
              abort();
              return;
            }
            const deadline = watch.value!.pending!.expiresAt;
            if (deadline)
              stopTimer = runtime.setTimer(() => inspect(watch.value), Math.max(0, deadline - runtime.now()));
            watch.start(async (call) => {
              if (call.kind === 'value') inspect(call.retired ? null : call.value);
            });
            inspect(watch.value);
            void watch.closed.then(() => {
              if (!runtime.signal.aborted) reject(new Error(tr('Наблюдение за подтверждением закрыто.')));
            });
          });
          await runtime.commit(async (tx) => {
            const run = await tx.doc(runDoc, runtime.conversationId);
            const node = task.input.graph.nodes.find((item) => item.id === state.nodeId)!;
            if (!run.pending || run.pending.id !== request.id)
              throw new Error(tr('Запрос подтверждения изменился.'));
            const answer = request.answer || 'false';
            const edited =
              request.editedOutput !== undefined &&
              request.editedOutput !== (request.draft ?? state.values.previous);
            run.decisions ??= [];
            if (!run.decisions.some((item) => item.requestId === request.id))
              run.decisions.push({
                requestId: request.id,
                answer,
                note: request.note,
                at: runtime.now(),
                ...(edited ? { edited: true, editedOutput: request.editedOutput } : {}),
              });
            const baseText =
              request.editedOutput !== undefined ? request.editedOutput : state.values.previous;
            const output = baseText + (request.note ? `\n\n${tr('Комментарий')}: ` + request.note : '');
            const artifact = artifactFor(node, output, state.values.context, state.inputs);
            complete(run, state.stepId, artifact, answer, runtime.now());
            if (edited) run.steps.find((item) => item.id === state.stepId)!.editedByHuman = true;
            run.pending = null;
            const routed = route(
              task.input.graph,
              state,
              node.id,
              answer,
              artifact,
              task.input.graph.stopPolicy,
            );
            if (routed.limitExceeded) {
              if (task.input.graph.stopPolicy) {
                return finishWithStopReason(
                  run,
                  task.input.graph,
                  task.input.graph.stopPolicy,
                  { kind: 'max_loops', message: routed.limitExceeded },
                  runtime.now(),
                );
              }
              const usage = sumRunUsage(run.steps);
              if (usage) run.usage = usage;
              run.status = 'failed';
              run.error = routed.limitExceeded;
              run.finishedAt = runtime.now();
              return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
            }
            run.status = 'running';
            return {
              status: 'running',
              checkpoint: { phase: 'dispatch', ...routed.ledger },
            };
          }, ctx);
        } finally {
          stopTimer?.();
          if (abort) runtime.signal.removeEventListener('abort', abort);
          await watch.stop();
        }
      }),
      consolidate: guarded<'consolidate'>(async (task, runtime, ctx) => {
        const snap = await runtime.snapshot(runDoc, runtime.conversationId, ctx);
        if (snap && hooksRef?.current?.onCycleComplete) {
          await hooksRef.current.onCycleComplete(task.input.graph, snap, ctx).catch(() => undefined);
        }
        await runtime.commit(async (tx) => {
          const run = await tx.doc(runDoc, runtime.conversationId);
          run.status = 'completed';
          run.error = '';
          run.pending = null;
          if (!run.finishedAt) run.finishedAt = runtime.now();
          return { status: 'terminal', outcome: { status: 'completed', result: run.output } };
        }, ctx);
      }),
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(async (tx) => {
        const run = await tx.doc(runDoc, runtime.conversationId);
        run.status = 'aborted';
        run.pending = null;
        run.finishedAt = runtime.now();
        for (const step of run.steps)
          if (step.status === 'running' || step.status === 'waiting') {
            step.status = 'aborted';
            step.finishedAt = runtime.now();
          }
        return { status: 'terminal', outcome: { status: 'aborted' } };
      }, ctx),
  });
}

// Reuse is opt-in, scoped to an immutable parent run, and invalidated transitively by every semantic edit.
export function reusableSteps(graph: Diagram, source: RunState, restartNodeId: string): RunStep[] {
  if (
    !source.graph ||
    !source.graph.nodes.some((node) => node.id === restartNodeId) ||
    !graph.nodes.some((node) => node.id === restartNodeId)
  )
    throw new Error(tr('Выбранный шаг отсутствует в снимке запуска или текущем графе.'));
  const previous = source.graph;
  const loopDirty = new Set([...allLoopBodyNodes(graph), ...allLoopBodyNodes(previous)]);
  const signature = (node: CanvasNode, diagram: Diagram) =>
    JSON.stringify({
      type: node.type,
      version: node.schemaVersion,
      label: node.label,
      config: node.config,
      incoming: diagram.links
        .filter((link) => link.to === node.id)
        .map(({ id, from, output, targetPort, loop, memorySlots }) => ({
          id,
          from,
          output,
          targetPort,
          loop: Boolean(loop),
          memorySlots: memorySlots ?? null,
          memConfig: isAttachmentPort(targetPort)
            ? (diagram.nodes.find((n) => n.id === from)?.config ?? null)
            : null,
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    });
  const dirty = new Set([restartNodeId]);
  for (const node of graph.nodes.filter((item) => !isAttachmentNode(item.type))) {
    const before = previous.nodes.find((item) => item.id === node.id);
    const matchingSteps = source.steps.filter((item) => item.nodeId === node.id);
    const step = matchingSteps[0];
    if (
      node.type === 'approval' ||
      loopDirty.has(node.id) ||
      matchingSteps.length > 1 ||
      !before ||
      signature(node, graph) !== signature(before, previous) ||
      !step ||
      !['completed', 'skipped'].includes(step.status) ||
      (step.status === 'completed' && !step.artifact)
    )
      dirty.add(node.id);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of graph.links)
      if (!edge.loop && !isAttachmentPort(edge.targetPort) && dirty.has(edge.from) && !dirty.has(edge.to)) {
        dirty.add(edge.to);
        changed = true;
      }
  }
  return source.steps
    .filter((step) => graph.nodes.some((node) => node.id === step.nodeId) && !dirty.has(step.nodeId))
    .map((step) => ({
      ...structuredClone(step),
      id: crypto.randomUUID(),
      startedAt: Date.now(),
      finishedAt: Date.now(),
      reusedFrom: { runId: source.id, stepId: step.id },
    }));
}
