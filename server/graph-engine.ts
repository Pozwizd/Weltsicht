import { defineTask } from '@earendil-works/pi-durable';
import type { TaskId, PhaseHandler } from '@earendil-works/pi-durable';
import { interpolate, nodeDefinition } from '../shared/workflow.js';
import type { Artifact, CanvasNode, Diagram, HumanRequest, RunState, RunStep } from '../shared/workflow.js';
import type { RunDoc, ThinkingNode } from './runtime.js';

type Values = { input: string; previous: string; context: string };
type EdgeValue = { status: 'pending' | 'active' | 'skipped'; artifact: Artifact | null };
type Ledger = { edges: Record<string, EdgeValue>; done: string[]; count: number };
type Input = { graph: Diagram; input: string; reused: RunStep[] };
type NodeResult = { output: string; context: string; branch: string };
type Phase =
  | (Ledger & { phase: 'dispatch' })
  | (Ledger & { phase: 'result'; child: TaskId<NodeResult>; nodeId: string; inputs: Artifact[] })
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
  const complete = (run: RunState, stepId: string, artifact: Artifact, branch: string, now: number) => {
    const step = run.steps.find((item) => item.id === stepId)!;
    Object.assign(step, {
      status: 'completed',
      output: artifact.text,
      context: artifact.context,
      branch,
      artifact,
      finishedAt: now,
    });
    if (step.type === 'output') run.output = [run.output, artifact.text].filter(Boolean).join('\n\n');
  };
  return defineTask<Input, Phase, string>({
    name: 'weltsicht.graph-with-ports',
    version: 1,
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
          while (ledger.done.length < graph.nodes.length) {
            const node = graph.nodes.find(
              (candidate) =>
                !ledger.done.includes(candidate.id) &&
                graph.links
                  .filter((link) => link.to === candidate.id)
                  .every((link) => ledger.edges[link.id].status !== 'pending'),
            );
            if (!node) {
              run.status = 'failed';
              run.error = 'Невозможно разрешить зависимости графа.';
              run.finishedAt = runtime.now();
              return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
            }
            const inputs = graph.links
              .filter((link) => link.to === node.id)
              .flatMap((link) => (ledger.edges[link.id].artifact ? [ledger.edges[link.id].artifact!] : []));
            const values = valuesFor(task.input.input, inputs);
            if (node.type !== 'input' && !inputs.length) {
              const step = stepFor(node, crypto.randomUUID(), values, [], runtime.now());
              step.status = 'skipped';
              step.finishedAt = runtime.now();
              run.steps.push(step);
              ledger = route(graph, ledger, node.id, '', null);
              continue;
            }
            if (ledger.count >= 200) throw new Error('Превышен лимит: 200 шагов за запуск.');
            if (node.type === 'agent' || node.type === 'wait') {
              const child = await tx.createTask(
                nodeTask,
                { node, values },
                { ownership: { kind: 'task', taskId: task.id } },
              );
              run.steps.push(stepFor(node, String(child), values, inputs, runtime.now()));
              return {
                status: 'waiting',
                checkpoint: { phase: 'result', ...ledger, child, nodeId: node.id, inputs },
                on: [child],
                policy: 'allSettled',
              };
            }
            const stepId = crypto.randomUUID();
            run.steps.push(stepFor(node, stepId, values, inputs, runtime.now()));
            if (node.type === 'approval') {
              run.status = 'waiting';
              run.pending = {
                id: crypto.randomUUID(),
                nodeId: node.id,
                stepId,
                prompt: interpolate(node.config.text, values),
                createdAt: runtime.now(),
                expiresAt: node.config.seconds ? runtime.now() + node.config.seconds * 1000 : 0,
                answer: '',
                note: '',
              };
              run.steps.at(-1)!.status = 'waiting';
              return {
                status: 'running',
                checkpoint: { phase: 'human', ...ledger, nodeId: node.id, stepId, inputs, values },
              };
            }
            let output = values.previous;
            let context = values.context;
            let branch = 'default';
            if (node.type === 'input') output = values.input;
            if (node.type === 'context')
              context = [context, interpolate(node.config.text, values)].filter(Boolean).join('\n\n');
            if (node.type === 'output' || node.type === 'transform')
              output = interpolate(node.config.text, values);
            if (node.type === 'condition')
              branch = String(
                node.config.operator === 'equals'
                  ? values[node.config.source].toLocaleLowerCase() === node.config.value.toLocaleLowerCase()
                  : values[node.config.source]
                      .toLocaleLowerCase()
                      .includes(node.config.value.toLocaleLowerCase()),
              );
            if (node.type === 'collect')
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
            const artifact = artifactFor(node, output, context, inputs);
            complete(run, stepId, artifact, branch, runtime.now());
            ledger = route(graph, ledger, node.id, branch, artifact);
            // Keep the transaction short and put the resolved edges on the same commit as the step result.
            return { status: 'running', checkpoint: { phase: 'dispatch', ...ledger } };
          }
          run.output = graph.nodes
            .filter((node) => node.type === 'output')
            .flatMap((node) => {
              const step = run.steps.find((item) => item.nodeId === node.id && item.status === 'completed');
              return step?.output ? [step.output] : [];
            })
            .join('\n\n');
          run.status = 'completed';
          run.finishedAt = runtime.now();
          run.pending = null;
          return { status: 'terminal', outcome: { status: 'completed', result: run.output } };
        }, ctx);
      }),
      result: guarded<'result'>(async (task, runtime, ctx) => {
        const state = task.state.checkpoint;
        const [outcome] = await runtime.outcomes([state.child], ctx);
        await runtime.commit(async (tx) => {
          const run = await tx.doc(runDoc, runtime.conversationId);
          if (outcome.status !== 'completed') {
            run.status = 'failed';
            run.finishedAt = runtime.now();
            run.error = 'error' in outcome ? (outcome.error?.message ?? 'Ошибка шага.') : 'Шаг остановлен.';
            const step = run.steps.find((item) => item.id === String(state.child))!;
            Object.assign(step, { status: 'failed', error: run.error, finishedAt: runtime.now() });
            return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
          }
          const node = task.input.graph.nodes.find((item) => item.id === state.nodeId)!;
          if (outcome.result.output.length > 100000 || outcome.result.context.length > 100000) {
            run.status = 'failed';
            run.error = 'Превышен лимит текста шага (100 000 символов).';
            run.finishedAt = runtime.now();
            Object.assign(run.steps.find((step) => step.id === String(state.child))!, {
              status: 'failed',
              output: '',
              error: run.error,
              finishedAt: runtime.now(),
            });
            return { status: 'terminal', outcome: { status: 'failed', error: { message: run.error } } };
          }
          const artifact = artifactFor(node, outcome.result.output, outcome.result.context, state.inputs);
          complete(run, String(state.child), artifact, outcome.result.branch, runtime.now());
          return {
            status: 'running',
            checkpoint: {
              phase: 'dispatch',
              ...route(task.input.graph, state, node.id, outcome.result.branch, artifact),
            },
          };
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
                resolve({ ...pending, answer: 'false', note: 'Срок ответа истёк.' });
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
            run.decisions ??= [];
            if (!run.decisions.some((item) => item.requestId === request.id))
              run.decisions.push({ requestId: request.id, answer, note: request.note, at: runtime.now() });
            const output = state.values.previous + (request.note ? '\n\nКомментарий: ' + request.note : '');
            const artifact = artifactFor(node, output, state.values.context, state.inputs);
            complete(run, state.stepId, artifact, answer, runtime.now());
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
