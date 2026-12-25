/**
 * «Взгляд на мир» inside live sessions: the immutable per-session snapshot document and the
 * mapping from worldview fields to session settings (plan, table 5.1).
 */
import { defineDoc } from '@earendil-works/pi-durable';
import type { CompactionStrategy, ToolPolicy, ToolPolicyRule } from '../shared/session.js';
import { compileSystemPrompt } from '../shared/worldview-runtime.js';
import type {
  Worldview,
  WorldviewCompactionStrategy,
  WorldviewMode,
  WorldviewPhaseType,
} from '../shared/worldview.js';

export type SessionWorldviewState = {
  /** Empty `worldviewId` means the session is not backed by a worldview. */
  worldviewId: string;
  name: string;
  mode: WorldviewMode;
  /** Immutable copy taken when the session was created (or forked). */
  snapshot: Worldview | null;
  turnCount: number;
  /** Session start; schedule phases count their interval from here until they first run. */
  startedAt: number;
  lastRunAt: Partial<Record<WorldviewPhaseType, number>>;
  reflections: string[];
  ended: boolean;
  phaseRuns: { type: WorldviewPhaseType; at: number; ok: boolean; output: string; error?: string }[];
};

export const SessionWorldviewDoc = defineDoc<SessionWorldviewState>({
  kind: 'weltsicht.session-worldview',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  // A forked conversation starts with the parent's snapshot and phase state.
  fork: 'current',
  initial: () => ({
    worldviewId: '',
    name: '',
    mode: 'chat',
    snapshot: null,
    turnCount: 0,
    startedAt: 0,
    lastRunAt: {},
    reflections: [],
    ended: false,
    phaseRuns: [],
  }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});

/**
 * `sliding` in a worldview means what the portable runtime does: old history is dropped and no
 * summary is written (a short marker stays in its place). The canvas node `compaction_sliding`
 * keeps its own meaning (standard Pi summary) and is not changed here.
 */
export const SLIDING_MARKER = '[Weltsicht] Скользящее окно: ранняя часть диалога отброшена без сводки.';

export function sessionStrategyFor(strategy: WorldviewCompactionStrategy): CompactionStrategy {
  switch (strategy) {
    case 'sliding':
      return 'default';
    case 'structured':
      return 'structured_memory';
    case 'llm':
      return 'custom_prompt';
    case 'graph':
      // The worldview embeds its compressor graph instead of naming a saved workflow,
      // so sessions summarize with the graph's agent instructions (or the default ones).
      return 'custom_prompt';
  }
}

export type WorldviewSessionSettings = {
  instructions: string;
  openingMessage: string;
  provider?: string;
  model?: string;
  maxTurns: number;
  toolPolicy: ToolPolicy;
  toolRules: ToolPolicyRule[];
  compactionStrategy: CompactionStrategy;
  compaction: { enabled: true; reserveTokens: number; keepRecentTokens: number };
  sliding: boolean;
};

export function worldviewInstructions(worldview: Worldview, mode: WorldviewMode): string {
  const opening = worldview.identity.openingMessage.trim();
  const base = compileSystemPrompt(worldview, mode);
  if (!opening) return base;
  const label = worldview.metadata.locale === 'en' ? 'Opening message' : 'Первое сообщение';
  return `${base}\n\n## ${label}\n${opening}`;
}

export function worldviewSessionSettings(
  worldview: Worldview,
  mode: WorldviewMode,
  contextWindow: number,
): WorldviewSessionSettings {
  const hint = worldview.targets[mode].model ?? worldview.targets[mode === 'chat' ? 'agent' : 'chat'].model;
  const policy = worldview.targets.agent.toolPolicy;
  const window = contextWindow >= 1000 ? contextWindow : 128_000;
  const { triggerPercent, keepRecentPercent } = worldview.compaction;
  return {
    instructions: worldviewInstructions(worldview, mode),
    openingMessage: worldview.identity.openingMessage.trim(),
    ...(hint ? { provider: hint.provider, model: hint.model } : {}),
    maxTurns: worldview.targets.agent.maxTurns,
    toolPolicy: policy === 'auto' ? 'auto' : 'confirm',
    toolRules: policy === 'deny' ? [{ id: 'worldview-deny-all', tool: '*', effect: 'deny' }] : [],
    compactionStrategy: sessionStrategyFor(worldview.compaction.strategy),
    compaction: {
      enabled: true,
      reserveTokens: Math.round(window * (1 - triggerPercent / 100)),
      keepRecentTokens: Math.round((window * keepRecentPercent) / 100),
    },
    sliding: worldview.compaction.strategy === 'sliding',
  };
}
