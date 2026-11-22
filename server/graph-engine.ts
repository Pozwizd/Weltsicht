import { defineTask } from '@earendil-works/pi-durable';
import type { ConversationId, TaskId, PhaseHandler } from '@earendil-works/pi-durable';
import { interpolate, nodeDefinition } from '../shared/workflow.js';
import type {
  Artifact,
  CanvasNode,
  Diagram,
  HumanRequest,
  RunState,
  RunStep,
  StepUsage,
  ToolCallTrace,
} from '../shared/workflow.js';
import type { RunDoc, ThinkingNode } from './runtime.js';

type Values = { input: string; previous: string; context: string };
type EdgeValue = { status: 'pending' | 'active' | 'skipped'; artifact: Artifact | null };
type Ledger = { edges: Record<string, EdgeValue>; done: string[]; count: number };
type Input = {
  graph: Diagram;
  input: string;
  reused: RunStep[];
  sessionId?: string;
  sessionConversationId?: ConversationId;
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
  | (Ledger & { phase: 'human'; nodeId: string; stepId: string; inputs: Artifact[]; values: Values });

function route(
  graph: Diagram,
  ledger: Ledger,
  nodeId: string,
  branch: string,
  artifact: Artifact | null,
): Ledger {
  const edges = { ...ledger.edges };
  for (const link of graph.links.filter((edge) => edge.from === nodeId)) {
    edges[link.id] =
      artifact && link.output === branch
        ? { status: 'active', artifact }
        : { status: 'skipped', artifact: null };
  }
  return { edges, done: [...ledger.done, nodeId], count: ledger.count + 1 };
}
function artifactFor(node: CanvasNode, output: string, context: string, inputs: Artifact[]): Artifact {
  if (output.length > 100000 || context.length > 100000)
    throw new Error('Превышен лимит текста шага (100 000 символов).');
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
function stepFor(node: CanvasNode, stepId: string, values: Values, inputs: Artifact[], now: number): RunStep {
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

// Each run has its own durable ledger. Every edge is resolved exactly once, including inactive branches.
// A collector is runnable only after all its predecessors resolve, and consumes all active inputs once.
export function createGraphEngine(runDoc: typeof RunDoc, nodeTask: typeof ThinkingNode) {
  const guarded =
    <P extends Phase['phase']>(
      handler: PhaseHandler<Input, Extract<Phase, { phase: P }>, Phase, string, object>,
    ): typeof handler =>
    async (task, runtime, ctx) => {
      try {
        await handler(task, runtime, ctx);
      } catch (error) {
        if (runtime.signal.aborted) throw error;
        await runtime.commit(async (tx) => {
          const run = await tx.doc(runDoc, runtime.conversationId);
          run.status = 'failed';
          run.pending = null;
          run.finishedAt = runtime.now();
          run.error = error instanceof Error ? error.message : 'Ошибка исполнения графа.';
          for (const step of run.steps)
            if (step.status === 'running' || step.status === 'waiting')
              Object.assign(step, { status: 'failed', error: run.error, finishedAt: runtime.now() });
          return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
        }, ctx);
      }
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
    version: 3,
    migrate: (rawInput, rawCheckpoint, fromVersion) => {
      const checkpoint = rawCheckpoint as Record<string, unknown>;
      if (fromVersion === 1 && checkpoint['phase'] === 'result' && !('children' in checkpoint)) {
        return {
          input: rawInput as Input,
          checkpoint: {
            edges: checkpoint['edges'] as Record<string, EdgeValue>,
            done: checkpoint['done'] as string[],
            count: checkpoint['count'] as number,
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
      return { input: rawInput as Input, checkpoint: rawCheckpoint as Phase };
    },
    initial: ({ graph, reused }) => {
      let ledger: Ledger = {
        edges: Object.fromEntries(
          graph.links.map((link) => [link.id, { status: 'pending', artifact: null }]),
        ),
        done: [],
        count: 0,
      };
      for (const step of reused)
        ledger = route(graph, ledger, step.nodeId, step.branch, step.artifact ?? null);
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
          };
          const graph = task.input.graph;
          const inputsFor = (nodeId: string) =>
            graph.links
              .filter((link) => link.to === nodeId)
              .flatMap((link) => (ledger.edges[link.id].artifact ? [ledger.edges[link.id].artifact!] : []));
          while (ledger.done.length < graph.nodes.length) {
            const ready = graph.nodes.filter(
              (candidate) =>
                !ledger.done.includes(candidate.id) &&
                graph.links
                  .filter((link) => link.to === candidate.id)
                  .every((link) => ledger.edges[link.id].status !== 'pending'),
            );
            if (!ready.length) {
              run.status = 'failed';
              run.error = 'Невозможно разрешить зависимости графа.';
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
                const step = stepFor(nextFast, crypto.randomUUID(), values, [], runtime.now());
                step.status = 'skipped';
                step.finishedAt = runtime.now();
                run.steps.push(step);
                ledger = route(graph, ledger, nextFast.id, '', null);
                continue;
              }
              if (ledger.count >= 200) throw new Error('Превышен лимит: 200 шагов за запуск.');
              const stepId = crypto.randomUUID();
              run.steps.push(stepFor(nextFast, stepId, values, inputs, runtime.now()));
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
                  nextFast.config.operator === 'equals'
                    ? values[nextFast.config.source].toLocaleLowerCase() ===
                        nextFast.config.value.toLocaleLowerCase()
                    : values[nextFast.config.source]
                        .toLocaleLowerCase()
                        .includes(nextFast.config.value.toLocaleLowerCase()),
                );
              if (nextFast.type === 'collect')
                output = inputs.map((item) => '### ' + item.sourceLabel + '\n' + item.text).join('\n\n');
              if (output.length > 100000 || context.length > 100000) {
                run.status = 'failed';
                run.error = 'Превышен лимит текста шага (100 000 символов).';
                run.finishedAt = runtime.now();
                Object.assign(run.steps.at(-1)!, {
                  status: 'failed',
                  input: run.steps.at(-1)!.input.slice(0, 100000),
                  error: run.error,
                  finishedAt: runtime.now(),
                });
                return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
              }
              const artifact = artifactFor(nextFast, output, context, inputs);
              complete(run, stepId, artifact, branch, runtime.now());
              ledger = route(graph, ledger, nextFast.id, branch, artifact);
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
              if (ledger.count + batch.length > 200) throw new Error('Превышен лимит: 200 шагов за запуск.');
              const children: ChildWait[] = [];
              for (const node of batch) {
                const inputs = inputsFor(node.id);
                const values = valuesFor(task.input.input, inputs);
                const child = await tx.createTask(
                  nodeTask,
                  {
                    node,
                    values,
                    ...(task.input.sessionId ? { sessionId: task.input.sessionId } : {}),
                    ...(task.input.sessionConversationId
                      ? { sessionConversationId: task.input.sessionConversationId }
                      : {}),
                  },
                  { ownership: { kind: 'task', taskId: task.id } },
                );
                run.steps.push(stepFor(node, String(child), values, inputs, runtime.now()));
                children.push({ child, nodeId: node.id, inputs });
              }
              return {
                status: 'waiting',
                checkpoint: { phase: 'result', ...ledger, children },
                on: children.map((item) => item.child),
                policy: 'failFast',
              };
            }
            if (ledger.count >= 200) throw new Error('Превышен лимит: 200 шагов за запуск.');
            const humanNode = ready.find((candidate) => candidate.type === 'approval')!;
            const inputs = inputsFor(humanNode.id);
            const values = valuesFor(task.input.input, inputs);
            const stepId = crypto.randomUUID();
            run.steps.push(stepFor(humanNode, stepId, values, inputs, runtime.now()));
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
              const step = run.steps.find((item) => item.nodeId === node.id && item.status === 'completed');
              return step?.output ? [step.output] : [];
            })
            .join('\n\n');
          const usage = sumRunUsage(run.steps);
          if (usage) run.usage = usage;
          run.status = 'completed';
          run.finishedAt = runtime.now();
          run.pending = null;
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
          };
          let failureError = '';
          let abortedError = '';
          for (let index = 0; index < state.children.length; index++) {
            const item = state.children[index];
            const outcome = outcomes[index];
            const step = run.steps.find((entry) => entry.id === String(item.child));
            if (outcome.status !== 'completed') {
              const message =
                outcome.status === 'aborted'
                  ? 'Шаг остановлен.'
                  : 'error' in outcome
                    ? (outcome.error?.message ?? 'Ошибка шага.')
                    : 'Шаг остановлен.';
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
            if (outcome.result.output.length > 100000 || outcome.result.context.length > 100000) {
              const message = 'Превышен лимит текста шага (100 000 символов).';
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
            ledger = route(task.input.graph, ledger, node.id, outcome.result.branch, artifact);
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
          return { status: 'running', checkpoint: { phase: 'dispatch', ...ledger } };
        }, ctx);
      }),
      human: guarded<'human'>(async (task, runtime, ctx) => {
        const state = task.state.checkpoint;
        const watch = await runtime.watchDoc(runDoc, runtime.conversationId, ctx);
        if (!watch?.value?.pending) throw new Error('Потерян сохранённый запрос подтверждения.');
        let stopTimer: (() => void) | undefined;
        let abort: (() => void) | undefined;
        try {
          const request = await new Promise<HumanRequest>((resolve, reject) => {
            const inspect = (value: Readonly<RunState> | null) => {
              const pending = value?.pending;
              if (!pending || pending.stepId !== state.stepId) {
                reject(new Error('Запрос подтверждения уже закрыт.'));
                return;
              }
              if (pending.answer) resolve(structuredClone(pending));
              else if (pending.expiresAt && runtime.now() >= pending.expiresAt)
                resolve({ ...pending, answer: 'false', note: 'Срок ответа истёк.', editedOutput: undefined });
            };
            abort = () => reject(runtime.signal.reason ?? new Error('Ожидание остановлено.'));
            runtime.signal.addEventListener('abort', abort, { once: true });
            if (runtime.signal.aborted) {
              abort();
              return;
            }
            const deadline = watch.value!.pending!.expiresAt;
            if (deadline)
              stopTimer = runtime.setTimer(() => inspect(watch.value), Math.max(0, deadline - runtime.now()));
            watch.start(async (value) => inspect(value));
            inspect(watch.value);
            void watch.closed.then(() => {
              if (!runtime.signal.aborted) reject(new Error('Наблюдение за подтверждением закрыто.'));
            });
          });
          await runtime.commit(async (tx) => {
            const run = await tx.doc(runDoc, runtime.conversationId);
            const node = task.input.graph.nodes.find((item) => item.id === state.nodeId)!;
            if (!run.pending || run.pending.id !== request.id)
              throw new Error('Запрос подтверждения изменился.');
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
            const output = baseText + (request.note ? '\n\nКомментарий: ' + request.note : '');
            const artifact = artifactFor(node, output, state.values.context, state.inputs);
            complete(run, state.stepId, artifact, answer, runtime.now());
            if (edited) run.steps.find((item) => item.id === state.stepId)!.editedByHuman = true;
            run.pending = null;
            run.status = 'running';
            return {
              status: 'running',
              checkpoint: { phase: 'dispatch', ...route(task.input.graph, state, node.id, answer, artifact) },
            };
          }, ctx);
        } finally {
          stopTimer?.();
          if (abort) runtime.signal.removeEventListener('abort', abort);
          await watch.stop();
        }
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
    throw new Error('Выбранный шаг отсутствует в снимке запуска или текущем графе.');
  const previous = source.graph;
  const signature = (node: CanvasNode, diagram: Diagram) =>
    JSON.stringify({
      type: node.type,
      version: node.schemaVersion,
      label: node.label,
      config: node.config,
      incoming: diagram.links
        .filter((link) => link.to === node.id)
        .map(({ id, from, output, targetPort }) => ({ id, from, output, targetPort }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    });
  const dirty = new Set([restartNodeId]);
  for (const node of graph.nodes) {
    const before = previous.nodes.find((item) => item.id === node.id);
    const step = source.steps.find((item) => item.nodeId === node.id);
    if (
      node.type === 'approval' ||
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
      if (dirty.has(edge.from) && !dirty.has(edge.to)) {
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
