/**
 * «Взгляд на мир» (Worldview): a portable, secret-free description of a cognitive architecture.
 * The file format is plain JSON (`*.weltsicht.json`). No framework or npm dependencies.
 */
import { getActiveLocale, type Locale } from './i18n';
import {
  isCompactionNode,
  isMemoryNode,
  MEMORY_SLOTS,
  defaultMemorySlots,
  parseDiagram,
  validateWorkflow,
  type Diagram,
  type MemorySlot,
} from './workflow';

export const WORLDVIEW_KIND = 'weltsicht-worldview';
export const WORLDVIEW_SCHEMA_VERSION = 1;
export const WORLDVIEW_FILE_SUFFIX = '.weltsicht.json';
/** Env variable names a worldview file may refer to. Keeps an imported file away from unrelated secrets. */
export const WORLDVIEW_ENV_PATTERN = /^WELTSICHT_MEMORY_[A-Z0-9_]{1,80}$/;
export const REDACTED = '[REDACTED]';

export const WORLDVIEW_MODULE_TYPES = ['canon', 'state', 'wiki', 'rag', 'experiential', 'custom'] as const;
export type WorldviewModuleType = (typeof WORLDVIEW_MODULE_TYPES)[number];
export const WORLDVIEW_BACKENDS = [
  'local_sqlite',
  'hindsight',
  'graphiti',
  'qdrant',
  'pgvector',
  'postgres',
  'http_webhook',
] as const;
export type WorldviewMemoryBackend = (typeof WORLDVIEW_BACKENDS)[number];
export const WORLDVIEW_STRATEGIES = ['sliding', 'structured', 'llm', 'graph'] as const;
export type WorldviewCompactionStrategy = (typeof WORLDVIEW_STRATEGIES)[number];
export const WORLDVIEW_PHASES = ['dialogue', 'reflection', 'consolidation', 'proactive'] as const;
export type WorldviewPhaseType = (typeof WORLDVIEW_PHASES)[number];
export const WORLDVIEW_CADENCES = ['every_turns', 'session_end', 'schedule', 'manual'] as const;
export type WorldviewCadenceKind = (typeof WORLDVIEW_CADENCES)[number];
export type WorldviewMode = 'chat' | 'agent';
export type WorldviewToolPolicy = 'deny' | 'confirm' | 'auto';
export type ModelHint = { provider: string; model: string };

export type WorldviewMemoryModule = {
  id: string;
  type: WorldviewModuleType;
  label: string;
  backend: WorldviewMemoryBackend;
  /** Static inline knowledge (canon text, wiki page, reference notes). */
  content: string;
  slots: MemorySlot[];
  pushTokens: number;
  namespace?: string;
  endpointEnvVar?: string;
  apiKeyEnvVar?: string;
};

export type WorldviewCompaction = {
  triggerPercent: number;
  keepRecentPercent: number;
  strategy: WorldviewCompactionStrategy;
  preCompactionMemoryFlush: boolean;
  instructions: string;
  graph?: Diagram;
};

export type WorldviewPhase = {
  type: WorldviewPhaseType;
  enabled: boolean;
  cadence: { kind: WorldviewCadenceKind; turns?: number; intervalMinutes?: number };
  prompt: string;
  /** Optional node of the cognitive graph that plays this phase. */
  nodeId?: string;
};

export type Worldview = {
  kind: typeof WORLDVIEW_KIND;
  schemaVersion: typeof WORLDVIEW_SCHEMA_VERSION;
  metadata: {
    id: string;
    name: string;
    description: string;
    author: string;
    version: string;
    tags: string[];
    locale: Locale;
    createdAt: string;
    updatedAt: string;
  };
  identity: { canon: string; openingMessage: string; rolePrompt: string };
  memory: { scopeId: string; pushBudgetTokens: number; modules: WorldviewMemoryModule[] };
  compaction: WorldviewCompaction;
  lifecycle: { phases: WorldviewPhase[] };
  cognitiveGraph?: Diagram;
  targets: {
    chat: { model?: ModelHint };
    agent: { model?: ModelHint; toolPolicy: WorldviewToolPolicy; maxTurns: number };
  };
};

export type WorldviewIssue = { level: 'error' | 'warning'; path: string; message: string };

export type CompactionPlan = {
  contextWindowTokens: number;
  triggerPercent: number;
  triggerTokens: number;
  keepRecentPercent: number;
  keepRecentTokens: number;
  strategy: WorldviewCompactionStrategy;
  preCompactionMemoryFlush: boolean;
  usedTokens: number;
  shouldCompact: boolean;
};

const say = (locale: Locale, ru: string, en: string) => (locale === 'en' ? en : ru);

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function str(value: unknown, limit: number, fallback = ''): string {
  return typeof value === 'string' ? value.slice(0, limit) : fallback;
}
function int(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, number));
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}
function safeId(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(value) ? value : fallback;
}
function envName(value: unknown): string | undefined {
  return typeof value === 'string' && WORLDVIEW_ENV_PATTERN.test(value) ? value : undefined;
}
function modelHint(value: unknown): ModelHint | undefined {
  const data = record(value);
  const provider = str(data['provider'], 64);
  const model = str(data['model'], 120);
  return provider && model ? { provider, model } : undefined;
}
function graph(value: unknown, locale: Locale): Diagram | undefined {
  if (value === undefined || value === null) return undefined;
  try {
    return parseDiagram(JSON.parse(JSON.stringify(value)));
  } catch (error) {
    throw new Error(
      say(locale, 'Некорректный когнитивный граф: ', 'Invalid cognitive graph: ') +
        (error instanceof Error ? error.message : String(error)),
    );
  }
}

export function defaultPhases(locale: Locale = getActiveLocale()): WorldviewPhase[] {
  return [
    {
      type: 'dialogue',
      enabled: true,
      cadence: { kind: 'every_turns', turns: 1 },
      prompt: say(
        locale,
        'Веди диалог в согласии с каноном. Сначала пойми, что на самом деле нужно собеседнику.',
        'Hold the conversation in line with the canon. First understand what the person actually needs.',
      ),
    },
    {
      type: 'reflection',
      enabled: true,
      cadence: { kind: 'every_turns', turns: 6 },
      prompt: say(
        locale,
        'Отрефлексируй последние реплики: что ты узнал о собеседнике, где отступил от канона, что изменить дальше. Кратко.',
        'Reflect on the recent turns: what you learned about the person, where you drifted from the canon, what to change next. Be brief.',
      ),
    },
    {
      type: 'consolidation',
      enabled: true,
      cadence: { kind: 'session_end' },
      prompt: say(
        locale,
        '«Сон»: сведи накопленные записи и рефлексии в короткий список устойчивых фактов и выводов без повторов.',
        '"Sleep": merge the accumulated notes and reflections into a short list of durable facts and conclusions without repeats.',
      ),
    },
    {
      type: 'proactive',
      enabled: false,
      cadence: { kind: 'manual' },
      prompt: say(
        locale,
        'Напиши собеседнику первым: один уместный вопрос или наблюдение из накопленной памяти.',
        'Write to the person first: one fitting question or observation drawn from accumulated memory.',
      ),
    },
  ];
}

export function emptyWorldview(
  locale: Locale = getActiveLocale(),
  now = new Date().toISOString(),
): Worldview {
  const id = crypto.randomUUID();
  return {
    kind: WORLDVIEW_KIND,
    schemaVersion: WORLDVIEW_SCHEMA_VERSION,
    metadata: {
      id,
      name: say(locale, 'Новый взгляд на мир', 'New worldview'),
      description: '',
      author: '',
      version: '1.0.0',
      tags: [],
      locale,
      createdAt: now,
      updatedAt: now,
    },
    identity: { canon: '', openingMessage: '', rolePrompt: '' },
    memory: { scopeId: `wv-${id}`, pushBudgetTokens: 1500, modules: [] },
    compaction: {
      triggerPercent: 70,
      keepRecentPercent: 20,
      strategy: 'structured',
      preCompactionMemoryFlush: true,
      instructions: '',
    },
    lifecycle: { phases: defaultPhases(locale) },
    targets: { chat: {}, agent: { toolPolicy: 'confirm', maxTurns: 12 } },
  };
}

function parseModule(raw: unknown, index: number, locale: Locale): WorldviewMemoryModule {
  const data = record(raw);
  const type = data['type'] as WorldviewModuleType;
  const backend = (data['backend'] ?? 'local_sqlite') as WorldviewMemoryBackend;
  if (!WORLDVIEW_MODULE_TYPES.includes(type))
    throw new Error(say(locale, 'Неизвестный тип модуля памяти.', 'Unknown memory module type.'));
  if (!WORLDVIEW_BACKENDS.includes(backend))
    throw new Error(say(locale, 'Неизвестный backend памяти.', 'Unknown memory backend.'));
  const rawSlots = Array.isArray(data['slots']) ? data['slots'] : [];
  const slots = MEMORY_SLOTS.filter((slot) => rawSlots.includes(slot));
  const endpointEnvVar = envName(data['endpointEnvVar']);
  const apiKeyEnvVar = envName(data['apiKeyEnvVar']);
  const namespace = str(data['namespace'], 120);
  return {
    id: safeId(data['id'], `module-${index + 1}`),
    type,
    label: str(data['label'], 120) || type,
    backend,
    content: str(data['content'], 100_000),
    slots,
    pushTokens: int(data['pushTokens'], 0, 20_000, 500),
    ...(namespace ? { namespace } : {}),
    ...(endpointEnvVar ? { endpointEnvVar } : {}),
    ...(apiKeyEnvVar ? { apiKeyEnvVar } : {}),
  };
}

/** Parses untrusted JSON (string or object). Unknown fields are dropped. */
export function parseWorldview(raw: unknown, uiLocale: Locale = getActiveLocale()): Worldview {
  let value = raw;
  if (typeof raw === 'string') {
    if (raw.length > 4_000_000)
      throw new Error(say(uiLocale, 'Файл превышает 4 МБ.', 'The file exceeds 4 MB.'));
    try {
      value = JSON.parse(raw.replace(/^\uFEFF/, ''));
    } catch {
      throw new Error(say(uiLocale, 'Некорректный JSON.', 'Invalid JSON.'));
    }
  }
  const data = record(value);
  if (data['kind'] !== WORLDVIEW_KIND)
    throw new Error(
      say(
        uiLocale,
        'Это не файл «Взгляда на мир» (ожидается kind: "weltsicht-worldview").',
        'This is not a worldview file (expected kind: "weltsicht-worldview").',
      ),
    );
  if (data['schemaVersion'] !== WORLDVIEW_SCHEMA_VERSION)
    throw new Error(
      say(uiLocale, 'Не поддерживается версия схемы файла.', 'Unsupported worldview schema version.'),
    );
  const meta = record(data['metadata']);
  const locale: Locale = meta['locale'] === 'en' ? 'en' : 'ru';
  const base = emptyWorldview(locale);
  const identity = record(data['identity']);
  const memory = record(data['memory']);
  const compaction = record(data['compaction']);
  const lifecycle = record(data['lifecycle']);
  const targets = record(data['targets']);
  const chat = record(targets['chat']);
  const agent = record(targets['agent']);

  const rawModules = Array.isArray(memory['modules']) ? memory['modules'] : [];
  if (rawModules.length > 40)
    throw new Error(
      say(uiLocale, 'Допускается до 40 модулей памяти.', 'Up to 40 memory modules are allowed.'),
    );
  const modules = rawModules.map((item, index) => parseModule(item, index, uiLocale));
  if (new Set(modules.map((item) => item.id)).size !== modules.length)
    throw new Error(
      say(
        uiLocale,
        'Идентификаторы модулей памяти должны быть уникальны.',
        'Memory module ids must be unique.',
      ),
    );

  const rawPhases = Array.isArray(lifecycle['phases']) ? lifecycle['phases'].map(record) : [];
  const defaults = defaultPhases(locale);
  // Keep the order given in the file; append missing phases disabled.
  const ordered = [
    ...rawPhases
      .map((item) => item['type'])
      .filter((t): t is WorldviewPhaseType => WORLDVIEW_PHASES.includes(t as WorldviewPhaseType)),
    ...WORLDVIEW_PHASES,
  ].filter((type, index, all) => all.indexOf(type) === index);
  const phases = ordered.map((type): WorldviewPhase => {
    const fallback = defaults.find((item) => item.type === type)!;
    const item = rawPhases.find((phase) => phase['type'] === type);
    if (!item) return { ...fallback, enabled: rawPhases.length ? false : fallback.enabled };
    const cadence = record(item['cadence']);
    const kind = oneOf(cadence['kind'], WORLDVIEW_CADENCES, fallback.cadence.kind);
    const nodeId = str(item['nodeId'], 120);
    return {
      type,
      enabled: item['enabled'] === true,
      cadence: {
        kind,
        ...(kind === 'every_turns'
          ? { turns: int(cadence['turns'], 1, 1000, fallback.cadence.turns ?? 1) }
          : {}),
        ...(kind === 'schedule'
          ? { intervalMinutes: int(cadence['intervalMinutes'], 1, 525_600, 1440) }
          : {}),
      },
      prompt: str(item['prompt'], 20_000, fallback.prompt),
      ...(nodeId ? { nodeId } : {}),
    };
  });

  const triggerPercent = int(compaction['triggerPercent'], 30, 95, 70);
  const compactionGraph = graph(compaction['graph'], uiLocale);
  const cognitiveGraph = graph(data['cognitiveGraph'], uiLocale);
  const chatModel = modelHint(chat['model']);
  const agentModel = modelHint(agent['model']);
  const id = safeId(meta['id'], base.metadata.id);
  return {
    kind: WORLDVIEW_KIND,
    schemaVersion: WORLDVIEW_SCHEMA_VERSION,
    metadata: {
      id,
      name: str(meta['name'], 160).trim(),
      description: str(meta['description'], 4000),
      author: str(meta['author'], 160),
      version: str(meta['version'], 40) || '1.0.0',
      tags: (Array.isArray(meta['tags']) ? meta['tags'] : [])
        .filter((tag): tag is string => typeof tag === 'string' && Boolean(tag.trim()))
        .slice(0, 20)
        .map((tag) => tag.trim().slice(0, 60)),
      locale,
      createdAt: str(meta['createdAt'], 40) || base.metadata.createdAt,
      updatedAt: str(meta['updatedAt'], 40) || base.metadata.updatedAt,
    },
    identity: {
      canon: str(identity['canon'], 200_000),
      openingMessage: str(identity['openingMessage'], 20_000),
      rolePrompt: str(identity['rolePrompt'], 20_000),
    },
    memory: {
      scopeId: safeId(memory['scopeId'], `wv-${id}`.slice(0, 80)),
      pushBudgetTokens: int(memory['pushBudgetTokens'], 0, 50_000, 1500),
      modules,
    },
    compaction: {
      triggerPercent,
      keepRecentPercent: int(compaction['keepRecentPercent'], 5, triggerPercent - 5, 20),
      strategy: oneOf(compaction['strategy'], WORLDVIEW_STRATEGIES, 'structured'),
      preCompactionMemoryFlush: compaction['preCompactionMemoryFlush'] !== false,
      instructions: str(compaction['instructions'], 20_000),
      ...(compactionGraph ? { graph: compactionGraph } : {}),
    },
    lifecycle: { phases },
    ...(cognitiveGraph ? { cognitiveGraph } : {}),
    targets: {
      chat: { ...(chatModel ? { model: chatModel } : {}) },
      agent: {
        ...(agentModel ? { model: agentModel } : {}),
        toolPolicy: oneOf(agent['toolPolicy'], ['deny', 'confirm', 'auto'] as const, 'confirm'),
        maxTurns: int(agent['maxTurns'], 0, 50, 12),
      },
    },
  };
}

const SECRET_KEY = /(api[-_]?key|secret|passw(or)?d|authorization|credential|cookie|private[-_]?key|token)$/i;
const SECRET_VALUES: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g,
  /(?<=\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@"']+:[^\s/@"']+(?=@)/gi,
];

function redact(value: unknown, key: string, count: { n: number }): unknown {
  if (typeof value === 'string') {
    if (!value) return value;
    if (/EnvVar$/.test(key)) {
      if (WORLDVIEW_ENV_PATTERN.test(value)) return value;
      count.n++;
      return undefined;
    }
    if (SECRET_KEY.test(key) && value !== REDACTED) {
      count.n++;
      return REDACTED;
    }
    let text = value;
    for (const pattern of SECRET_VALUES)
      text = text.replace(pattern, () => {
        count.n++;
        return REDACTED;
      });
    return text;
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, key, count));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .map(([name, item]) => [name, redact(item, name, count)] as const)
        .filter(([, item]) => item !== undefined),
    );
  return value;
}

/** How many secret-looking values the raw input holds (including fields the parser drops). */
export function countSecrets(raw: unknown): number {
  const count = { n: 0 };
  redact(typeof raw === 'string' ? safeJson(raw) : raw, '', count);
  return count.n;
}
function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Strips keys, tokens and credentials. Returns a clean copy and the number of redacted values. */
export function sanitizeWorldviewForExport(worldview: Worldview): { worldview: Worldview; redacted: number } {
  const count = { n: 0 };
  const clean = redact(worldview, '', count) as Worldview;
  return { worldview: parseWorldview(clean), redacted: count.n };
}

export function validateWorldview(
  worldview: Worldview,
  locale: Locale = getActiveLocale(),
): WorldviewIssue[] {
  const issues: WorldviewIssue[] = [];
  const add = (level: WorldviewIssue['level'], path: string, ru: string, en: string) =>
    issues.push({ level, path, message: say(locale, ru, en) });
  if (!worldview.metadata.name.trim()) add('error', 'metadata.name', 'Укажите название.', 'Specify a name.');
  if (!worldview.identity.canon.trim())
    add('error', 'identity.canon', 'Канон (SOUL.md) пуст.', 'The canon (SOUL.md) is empty.');
  for (const module of worldview.memory.modules) {
    const path = `memory.modules.${module.id}`;
    if (module.backend !== 'local_sqlite' && !module.endpointEnvVar)
      add(
        'error',
        path,
        `Модуль «${module.label}»: укажите имя переменной окружения с URL (WELTSICHT_MEMORY_…).`,
        `Module "${module.label}": name the environment variable that holds the URL (WELTSICHT_MEMORY_…).`,
      );
    if (!module.slots.length && !module.content.trim())
      add(
        'warning',
        path,
        `Модуль «${module.label}» не подключён ни к одному слоту.`,
        `Module "${module.label}" is not attached to any slot.`,
      );
  }
  const pushed = worldview.memory.modules.reduce((sum, item) => sum + item.pushTokens, 0);
  if (pushed > worldview.memory.pushBudgetTokens)
    add(
      'warning',
      'memory.pushBudgetTokens',
      'Сумма push-токенов модулей превышает общий бюджет: контекст будет обрезан.',
      'Module push tokens exceed the shared budget: context will be truncated.',
    );
  if (
    worldview.compaction.strategy === 'graph' &&
    !worldview.compaction.graph &&
    !worldview.compaction.instructions
  )
    add(
      'warning',
      'compaction',
      'Стратегия «граф» без графа и инструкции: будет использована стандартная сводка.',
      'Graph strategy without a graph or instructions: a default summary will be used.',
    );
  if (worldview.cognitiveGraph)
    for (const issue of validateWorkflow(worldview.cognitiveGraph, locale))
      issues.push({ level: 'warning', path: 'cognitiveGraph', message: issue.message });
  return issues;
}

export function resolveCompactionPlan(
  policy: WorldviewCompaction,
  contextWindowTokens: number,
  usedTokens = 0,
): CompactionPlan {
  if (!Number.isFinite(contextWindowTokens) || contextWindowTokens < 1000)
    throw new Error('contextWindowTokens must be at least 1000');
  const triggerTokens = Math.floor((contextWindowTokens * policy.triggerPercent) / 100);
  return {
    contextWindowTokens,
    triggerPercent: policy.triggerPercent,
    triggerTokens,
    keepRecentPercent: policy.keepRecentPercent,
    keepRecentTokens: Math.floor((contextWindowTokens * policy.keepRecentPercent) / 100),
    strategy: policy.strategy,
    preCompactionMemoryFlush: policy.preCompactionMemoryFlush,
    usedTokens,
    shouldCompact: usedTokens >= triggerTokens,
  };
}

export function worldviewFileName(worldview: Worldview): string {
  const slug = worldview.metadata.name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'worldview'}${WORLDVIEW_FILE_SUFFIX}`;
}

/** Builds a worldview from a canvas graph: canon, memory, compaction and the graph itself. */
export function worldviewFromDiagram(source: Diagram, locale: Locale = getActiveLocale()): Worldview {
  const diagram = parseDiagram(JSON.parse(JSON.stringify(source)));
  const base = emptyWorldview(locale);
  const agents = diagram.nodes.filter((node) => node.type === 'agent');
  const canonNodes = diagram.nodes.filter((node) => node.type === 'memory_canon' && node.config.text.trim());
  const canon = [
    ...canonNodes.map((node) => node.config.text.trim()),
    ...agents
      .filter((node) => node.config.instructions.trim())
      .map((node) => `## ${node.label}\n${node.config.instructions.trim()}`),
  ].join('\n\n');

  const modules: WorldviewMemoryModule[] = diagram.nodes
    .filter((node) => isMemoryNode(node.type))
    .map((node, index) => {
      const config = node.config;
      const links = diagram.links.filter((link) => link.from === node.id && link.targetPort === 'memory');
      const slots = new Set<MemorySlot>(links.flatMap((link) => link.memorySlots ?? []));
      if (!links.some((link) => link.memorySlots))
        for (const slot of defaultMemorySlots(
          node.type as Parameters<typeof defaultMemorySlots>[0],
          config.memoryBackend,
        ))
          slots.add(slot);
      const external = (WORLDVIEW_BACKENDS as readonly string[]).includes(config.memoryBackend);
      const connection = (config.memoryConnectionId || config.memoryBackend)
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_');
      return {
        id: `module-${index + 1}`,
        type: node.type.replace('memory_', '') as WorldviewModuleType,
        label: node.label,
        backend: external ? (config.memoryBackend as WorldviewMemoryBackend) : 'local_sqlite',
        content: config.text,
        slots: MEMORY_SLOTS.filter((slot) => slots.has(slot)),
        pushTokens: config.memoryPushTokens,
        ...(external
          ? {
              endpointEnvVar: `WELTSICHT_MEMORY_${connection}_URL`,
              apiKeyEnvVar: `WELTSICHT_MEMORY_${connection}_KEY`,
            }
          : {}),
      };
    });

  const compactionNode = diagram.nodes.find((node) => isCompactionNode(node.type));
  const compactingAgent = agents.find((node) => node.config.compactionStrategy !== 'default');
  const compactionSource = compactionNode ?? compactingAgent;
  const strategyMap: Record<string, WorldviewCompactionStrategy> = {
    prune_tools: 'sliding',
    structured_memory: 'structured',
    custom_prompt: 'llm',
    workflow: 'graph',
  };
  let strategy: WorldviewCompactionStrategy = base.compaction.strategy;
  if (compactionNode?.type === 'compaction_sliding') strategy = 'sliding';
  else if (compactionNode?.type === 'compaction_structured') strategy = 'structured';
  else if (compactionNode?.type === 'compaction_llm') strategy = 'llm';
  else if (compactionSource) strategy = strategyMap[compactionSource.config.compactionStrategy] ?? strategy;

  const first = agents[0];
  const hint = first ? { provider: first.config.provider, model: first.config.model } : undefined;
  return parseWorldview({
    ...base,
    metadata: {
      ...base.metadata,
      name: diagram.title || base.metadata.name,
      description: say(
        locale,
        `Создан из графа «${diagram.title}».`,
        `Created from the graph "${diagram.title}".`,
      ),
    },
    identity: {
      canon,
      openingMessage: '',
      rolePrompt: first ? first.label : '',
    },
    memory: { ...base.memory, modules },
    compaction: {
      ...base.compaction,
      strategy,
      preCompactionMemoryFlush: compactionSource
        ? compactionSource.config.compactionFlushToMemory !== 'off'
        : true,
      instructions: strategy === 'llm' && compactionSource ? compactionSource.config.text : '',
    },
    cognitiveGraph: diagram,
    targets: {
      chat: { ...(hint ? { model: hint } : {}) },
      agent: {
        ...(hint ? { model: hint } : {}),
        toolPolicy: 'confirm',
        maxTurns: first?.config.maxTurns || base.targets.agent.maxTurns,
      },
    },
  });
}
