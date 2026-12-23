import { validateWorkflow, type Diagram } from '../../shared/workflow.js';
import { tr } from '../locale.js';
import type { ChannelRunner, ChannelTurnResult } from './manager.js';

const TURN_TIMEOUT_MS = 10 * 60_000;

/** Adapts the Weltsicht runtime (sessions and graph runs) to the channel layer. */
export function createRuntimeChannelRunner(deps: {
  workflow: (workflowId: string) => Promise<Diagram | undefined>;
  createSession: (input: { title: string; workflowId: string }) => Promise<string>;
  hasSession: (sessionId: string) => Promise<boolean>;
  startTurn: (sessionId: string, workflowId: string, input: string) => Promise<string>;
  waitRun: (runId: string) => Promise<ChannelTurnResult>;
  stopRun: (runId: string) => Promise<void>;
}): ChannelRunner {
  return {
    describeWorkflow: async (workflowId) => {
      const graph = workflowId ? await deps.workflow(workflowId) : undefined;
      if (!graph) return null;
      const issue = validateWorkflow(graph)[0];
      return {
        title: graph.title,
        sharedMemory: graph.nodes.some(
          (node) => node.type === 'agent' && node.config.sessionMode === 'shared',
        ),
        blocked: graph.nodes.some((node) => node.type === 'approval' && node.config.seconds === 0)
          ? tr('Граф с подтверждением без таймаута нельзя подключить к каналу.')
          : issue
            ? `${tr('Граф не готов к запуску')}: ${issue.message}`
            : '',
      };
    },
    createSession: deps.createSession,
    hasSession: deps.hasSession,
    runTurn: async ({ sessionId, workflowId, text, signal }) => {
      signal.throwIfAborted();
      const runId = await deps.startTurn(sessionId, workflowId, text);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;
      const interrupted = new Promise<'timeout' | 'abort'>((done) => {
        timer = setTimeout(() => done('timeout'), TURN_TIMEOUT_MS);
        onAbort = () => done('abort');
        signal.addEventListener('abort', onAbort, { once: true });
      });
      try {
        const outcome = await Promise.race([deps.waitRun(runId), interrupted]);
        if (typeof outcome !== 'string') return outcome;
        // On shutdown the durable run is left to resume; on timeout it is stopped.
        if (outcome === 'timeout') await deps.stopRun(runId).catch(() => undefined);
        return { status: 'aborted', output: '', error: tr('Превышено время ожидания ответа.') };
      } finally {
        clearTimeout(timer);
        if (onAbort) signal.removeEventListener('abort', onAbort);
      }
    },
  };
}
