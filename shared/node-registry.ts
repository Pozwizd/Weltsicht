import { getActiveLocale, tr, type Locale } from './i18n';
import { MEMORY_BACKENDS, requiresMemoryConnection, type MemoryBackend } from './memory-backends';
import {
  isValidProviderId,
  MAX_MEMORY_PUSH_TOKENS,
  resolveMemoryConnectionId,
  type AgentConfig,
  type ApprovalConfig,
  type CompactConfig,
  type CompactionConfig,
  type ConditionConfig,
  type CustomCompactionConfig,
  type CustomMemoryConfig,
  type MemoryConfig,
  type NodeConfig,
  type StateConfig,
  type StreamMemoryConfig,
  type TextConfig,
  type WaitConfig,
} from './node-config';
import type { CanvasNode, NodeColor, ShapeKind } from './workflow';

/** Labels of the custom memory node backend selector, keyed by the shared backend list. */
export const CUSTOM_MEMORY_BACKEND_LABELS: Record<MemoryBackend, string> = {
  markdown_inline: 'Markdown / Inline (локально)',
  markdown_file: 'Markdown файл (локально)',
  sqlite_local: 'State & Ledger SQLite (локально)',
  markdown_wiki: 'Living Wiki .md (локально)',
  local_bm25: 'BM25 RAG (локально)',
  local_experiential: 'Локальный банк опыта SQLite',
  postgres: 'Postgres (через HTTP-шлюз)',
  qdrant: 'Qdrant (через HTTP-шлюз)',
  pgvector: 'pgvector (через HTTP-шлюз)',
  hindsight: 'Hindsight (подключение)',
  graphiti: 'Graphiti (подключение)',
  http_webhook: 'HTTP Webhook / Custom API (подключение)',
};

export type DataType = 'text' | 'bundle' | 'memory' | 'compaction';
export type PortDefinition = { id: string; name: string; accepts: DataType[]; multiple: boolean };
export type ConfigField<Key extends keyof NodeConfig = keyof NodeConfig> = {
  key: Exclude<Key, 'tools'>;
  name: string;
  label: string;
  editor: 'text' | 'textarea' | 'number' | 'select';
  required?: boolean;
  integer?: boolean;
  rangeError?: string;
  min?: number;
  max?: number;
  options?: { value: string; label: string }[];
};
type AddIssue = (message: string) => void;
export type NodeDefinition<Type extends string = NodeType, Config = NodeConfig> = {
  type: Type;
  version: 1;
  kind: ShapeKind;
  name: string;
  description: string;
  hint: string;
  icon: string;
  color: NodeColor;
  inputs: PortDefinition[];
  outputs: { id: 'default' | 'true' | 'false'; name: string; dataType: DataType }[];
  fields: ConfigField<keyof Config & keyof NodeConfig>[];
  defaults?: (locale: Locale) => Partial<Config>;
  validate?: (config: Config, add: AddIssue) => void;
  summary?: (config: Config, locale: Locale) => string;
};

// Keep the literal type for the registry while checking fields and hooks against this node's config.
function defineNode<Config = Record<never, never>>() {
  return <Type extends string>(definition: NodeDefinition<Type, Config>) => definition;
}

const input: PortDefinition[] = [{ id: 'input', name: 'Вход', accepts: ['text', 'bundle'], multiple: false }];
const agentInputs: PortDefinition[] = [
  { id: 'input', name: 'Вход', accepts: ['text', 'bundle'], multiple: false },
  { id: 'memory', name: 'Память', accepts: ['memory'], multiple: true },
  { id: 'compaction', name: 'Сжатие', accepts: ['compaction'], multiple: false },
];
const output = [{ id: 'default' as const, name: 'Результат', dataType: 'text' as const }];
const memoryOutput = [{ id: 'default' as const, name: 'Память', dataType: 'memory' as const }];
const compactionOutput = [
  { id: 'default' as const, name: 'Политика сжатия', dataType: 'compaction' as const },
];
const COMPACTION_STRATEGY_OPTIONS = [
  { value: 'default', label: 'Стандартная (модель)' },
  { value: 'prune_tools', label: 'Свернуть выводы инструментов' },
  { value: 'structured_memory', label: 'Структурированная память' },
  { value: 'custom_prompt', label: 'Свой промпт сжатия' },
  { value: 'workflow', label: 'Граф-компрессор' },
];
const COMPACTION_THRESHOLD_FIELDS: ConfigField<keyof CompactionConfig>[] = [
  {
    key: 'compactionReserveTokens',
    integer: true,
    rangeError: 'Порог reserveTokens должен быть от 1000 до 200000.',
    name: 'Резерв токенов (reserveTokens)',
    label: 'Порог резерва токенов',
    editor: 'number',
    min: 1000,
    max: 200000,
  },
  {
    key: 'compactionKeepRecentTokens',
    integer: true,
    rangeError: 'Параметр keepRecentTokens должен быть от 500 до 100000.',
    name: 'Свежий хвост (keepRecentTokens)',
    label: 'Токенов недавнего контекста',
    editor: 'number',
    min: 500,
    max: 100000,
  },
  {
    key: 'compactionBackgroundTokens',
    integer: true,
    rangeError: 'Параметр backgroundTokens должен быть от 0 до 200000.',
    name: 'Порог фона (backgroundTokens)',
    label: 'Фоновый порог сжатия',
    editor: 'number',
    min: 0,
    max: 200000,
  },
  {
    key: 'compactionFlushToMemory',
    name: 'Сброс в память до сжатия',
    label: 'Pre-compaction memory flush',
    editor: 'select',
    options: [
      { value: 'on', label: 'Да — сохранить факты в память перед сжатием' },
      { value: 'off', label: 'Нет — только сжать историю' },
    ],
  },
];
const COMPACTION_STRATEGY_FIELD: ConfigField<'compactionStrategy'> = {
  key: 'compactionStrategy',
  name: 'Стратегия сжатия',
  label: 'Стратегия сжатия контекста',
  editor: 'select',
  options: COMPACTION_STRATEGY_OPTIONS,
};
const COMPACTION_WORKFLOW_FIELD: ConfigField<'compactionWorkflowId'> = {
  key: 'compactionWorkflowId',
  name: 'ID графа-компрессора',
  label: 'ID графа-компрессора',
  editor: 'text',
  required: false,
  max: 100,
};
const branches = [
  { id: 'true' as const, name: 'Да', dataType: 'text' as const },
  { id: 'false' as const, name: 'Нет', dataType: 'text' as const },
];
const textField = (name: string, label: string): ConfigField<'text'> => ({
  key: 'text',
  name,
  label,
  editor: 'textarea',
  required: true,
  max: 20000,
});

const memoryPushField = (name: string): ConfigField<'memoryPushTokens'> => ({
  key: 'memoryPushTokens',
  name,
  label: 'Лимит Push-впрыска памяти',
  editor: 'number',
  min: 0,
  max: MAX_MEMORY_PUSH_TOKENS,
  integer: true,
  rangeError: `Лимит Push-впрыска должен быть от 0 до ${MAX_MEMORY_PUSH_TOKENS} токенов.`,
});

function validateMemory(config: MemoryConfig, add: AddIssue): void {
  if (config.memoryConnectionId && !/^[a-zA-Z0-9_-]{1,80}$/.test(config.memoryConnectionId))
    add('Некорректный ID подключения памяти.');
  if (
    config.memorySourcePath &&
    (config.memorySourcePath.includes('..') || config.memorySourcePath.includes('\0'))
  )
    add('Некорректный путь источника памяти.');
}

function validateCompaction(config: Pick<CompactConfig, 'compactionWorkflowId'>, add: AddIssue): void {
  if (config.compactionWorkflowId && !/^[a-zA-Z0-9_-]{1,100}$/.test(config.compactionWorkflowId))
    add('Некорректный идентификатор графа-компрессора.');
}

function compactionSummary(config: CompactionConfig): string {
  const strategy = config.compactionStrategy ?? 'default';
  const flushTag = config.compactionFlushToMemory === 'off' ? '' : ' · flush';
  return `${strategy} · ${config.compactionReserveTokens}/${config.compactionKeepRecentTokens}${flushTag}`;
}

const definitions = [
  defineNode()({
    type: 'input',
    version: 1,
    kind: 'terminal',
    name: 'Задача',
    description: 'Входная точка графа',
    hint: 'Текст задачи задаётся в панели запуска.',
    icon: 'arrow',
    color: 'sage',
    inputs: [],
    outputs: output,
    fields: [],
  }),
  defineNode<TextConfig>()({
    type: 'context',
    version: 1,
    kind: 'note',
    name: 'Контекст',
    description: 'Факты и ограничения',
    hint: 'Дополняет контекст, сохраняя предыдущий результат.',
    icon: 'note',
    color: 'blue',
    inputs: input,
    outputs: output,
    summary: (config, locale) => tr(config.text ? 'Контекст настроен' : 'Добавьте контекст', locale),
    fields: [textField('Факты и ограничения', 'Текст контекста')],
  }),
  defineNode<AgentConfig>()({
    type: 'agent',
    version: 1,
    kind: 'process',
    name: 'AI-узел',
    description: 'Роль, модель и инструкция',
    hint: 'Сформулируйте роль и критерии хорошего ответа. Доступен текст и собранные результаты.',
    icon: 'spark',
    color: 'sage',
    inputs: agentInputs,
    outputs: output,
    validate(config, add) {
      if (!isValidProviderId(config.provider)) add('Некорректный идентификатор провайдера.');
      if (config.outputSchema?.trim()) {
        try {
          const schema: unknown = JSON.parse(config.outputSchema);
          if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
            add('JSON Schema ответа должна быть корректным JSON-объектом.');
          }
        } catch {
          add('JSON Schema ответа должна быть корректным JSON-объектом.');
        }
      }
      if (config.yieldCheckOperator === 'regex' && config.yieldCheckValue?.trim()) {
        if (config.yieldCheckValue.length > 500) {
          add('Регулярное выражение в проверке ответа (onYield) не должно превышать 500 символов.');
        } else {
          try {
            new RegExp(config.yieldCheckValue, 'i');
          } catch {
            add('Некорректное регулярное выражение в проверке ответа (onYield).');
          }
        }
      }
    },
    summary(config) {
      const modeSuffix =
        config.toolExecutionMode === 'codemode'
          ? ' · Code Mode'
          : config.toolExecutionMode === 'tool_search'
            ? ' · tool_search'
            : '';
      return `${config.provider} / ${config.model}${modeSuffix}`;
    },
    fields: [
      {
        key: 'provider',
        name: 'Провайдер',
        label: 'Провайдер модели',
        editor: 'select',
        required: true,
        max: 64,
      },
      { key: 'model', name: 'Модель', label: 'Модель', editor: 'text', required: true, max: 150 },
      {
        key: 'thinkingLevel',
        name: 'Глубина рассуждений',
        label: 'Глубина рассуждений',
        editor: 'select',
        options: [
          { value: 'off', label: 'Выключено (быстро)' },
          { value: 'low', label: 'Низкая' },
          { value: 'medium', label: 'Средняя' },
          { value: 'high', label: 'Высокая (глубокий разбор)' },
        ],
      },
      {
        key: 'sessionMode',
        name: 'Режим памяти',
        label: 'Режим памяти сессии',
        editor: 'select',
        options: [
          { value: 'isolated', label: 'Изолированный (без истории)' },
          { value: 'shared', label: 'Общая сессия (накопление)' },
          { value: 'forked', label: 'Форк сессии (параллельно)' },
        ],
      },
      {
        key: 'toolExecutionMode',
        name: 'Режим инструментов',
        label: 'Режим вызова инструментов',
        editor: 'select',
        options: [
          { value: 'direct', label: 'Прямой вызов (стандартно)' },
          { value: 'codemode', label: 'Code Mode (QuickJS-скрипт)' },
          { value: 'tool_search', label: 'Поиск инструментов (tool_search)' },
        ],
      },
      {
        key: 'maxTurns',
        rangeError: 'Лимит шагов инструментов должен быть от 0 до 50.',
        name: 'Лимит раундов инструментов (0 — без лимита)',
        label: 'Лимит раундов инструментов',
        editor: 'number',
        min: 0,
        max: 50,
      },
      {
        key: 'responseFormat',
        name: 'Формат ответа',
        label: 'Формат ответа AI-узла',
        editor: 'select',
        options: [
          { value: 'text', label: 'Свободный текст' },
          { value: 'json', label: 'Строгий JSON' },
        ],
      },
      {
        key: 'outputSchema',
        name: 'JSON Schema ответа',
        label: 'JSON Schema ответа',
        editor: 'textarea',
        required: false,
        max: 10000,
      },
      {
        key: 'yieldCheckOperator',
        name: 'Оператор проверки ответа (onYield)',
        label: 'Оператор проверки ответа',
        editor: 'select',
        options: [
          { value: 'contains', label: 'Ответ содержит' },
          { value: 'not_contains', label: 'Ответ не содержит' },
          { value: 'equals', label: 'Ответ равен' },
          { value: 'not_equals', label: 'Ответ не равен' },
          { value: 'regex', label: 'Ответ по Regex' },
          { value: 'json_path', label: 'JSON-путь ответа' },
        ],
      },
      {
        key: 'yieldCheckValue',
        name: 'Условие ответа (onYield, пусто — выкл.)',
        label: 'Условие проверки ответа',
        editor: 'text',
        required: false,
        max: 1000,
      },
      {
        key: 'instructions',
        name: 'Инструкция роли',
        label: 'Инструкция роли',
        editor: 'textarea',
        required: true,
        max: 20000,
      },
      {
        key: 'prompt',
        name: 'Вход для роли',
        label: 'Шаблон входа AI-узла',
        editor: 'textarea',
        required: true,
        max: 20000,
      },
    ],
  }),
  defineNode<ConditionConfig>()({
    type: 'condition',
    version: 1,
    kind: 'decision',
    name: 'Решение',
    description: 'Два направления мысли',
    hint: 'Регистр не учитывается. Для JSON-поля укажите путь и значение, например status=done. Подключите выходы «Да» и «Нет».',
    icon: 'branch',
    color: 'amber',
    inputs: input,
    outputs: branches,
    validate(config, add) {
      if (config.operator !== 'regex' || !config.value.trim()) return;
      if (config.value.length > 500) {
        add('Регулярное выражение в условии не должно превышать 500 символов.');
      } else {
        try {
          new RegExp(config.value, 'i');
        } catch {
          add('Некорректное регулярное выражение в условии.');
        }
      }
    },
    summary: (config, locale) =>
      config.value
        ? `${tr(config.operator === 'contains' ? 'Содержит' : 'Равно', locale)}: ${config.value}`
        : tr('Настройте условие', locale),
    fields: [
      {
        key: 'source',
        name: 'Что проверить',
        label: 'Источник условия',
        editor: 'select',
        options: [
          { value: 'previous', label: 'Выход предыдущего узла' },
          { value: 'input', label: 'Исходная задача' },
        ],
      },
      {
        key: 'operator',
        name: 'Проверка',
        label: 'Оператор условия',
        editor: 'select',
        options: [
          { value: 'contains', label: 'Содержит' },
          { value: 'not_contains', label: 'Не содержит' },
          { value: 'equals', label: 'Равно' },
          { value: 'not_equals', label: 'Не равно' },
          { value: 'regex', label: 'Регулярное выражение' },
          { value: 'json_path', label: 'JSON-поле (путь=значение)' },
        ],
      },
      {
        key: 'value',
        name: 'Значение',
        label: 'Значение условия',
        editor: 'text',
        required: true,
        max: 2000,
      },
      {
        key: 'maxIterations',
        integer: true,
        rangeError: 'Лимит итераций цикла должен быть от 1 до 50.',
        name: 'Макс. итераций цикла',
        label: 'Максимум итераций цикла',
        editor: 'number',
        min: 1,
        max: 50,
      },
    ],
  }),
  defineNode<TextConfig>()({
    type: 'output',
    version: 1,
    kind: 'terminal',
    name: 'Результат',
    description: 'Итог выбранной ветки',
    hint: 'Завершает ветку и добавляет её ответ к общему результату.',
    icon: 'check',
    color: 'rose',
    inputs: input,
    outputs: [],
    defaults: () => ({ text: '{{previous}}' }),
    fields: [textField('Итог ветки', 'Шаблон результата')],
  }),
  defineNode<WaitConfig>()({
    type: 'wait',
    version: 1,
    kind: 'process',
    name: 'Ожидание',
    description: 'Сохранить и продолжить позже',
    hint: 'Pi Durable сохраняет срок и продолжает шаг после перезапуска сервера.',
    icon: 'clock',
    color: 'slate',
    inputs: input,
    outputs: output,
    summary: (config, locale) => `${config.seconds} ${tr('сек. · с восстановлением', locale)}`,
    fields: [
      {
        key: 'seconds',
        name: 'Ожидание, секунд',
        label: 'Длительность ожидания',
        editor: 'number',
        max: 86400,
      },
    ],
  }),
  defineNode()({
    type: 'collect',
    version: 1,
    kind: 'process',
    name: 'Сбор результатов',
    description: 'Все активные ветви → один результат',
    hint: 'Ждёт все активные входы. Пропущенные ветви не блокируют сбор. Продолжение запускается один раз; ошибка ветки останавливает запуск.',
    icon: 'layers',
    color: 'blue',
    inputs: [{ id: 'items', name: 'Результаты ветвей', accepts: ['text', 'bundle'], multiple: true }],
    outputs: [{ id: 'default', name: 'Собранные результаты', dataType: 'bundle' }],
    fields: [],
  }),
  defineNode<TextConfig>()({
    type: 'transform',
    version: 1,
    kind: 'note',
    name: 'Формулировка',
    description: 'Создать текст из входных данных',
    hint: 'Формирует промежуточный результат по шаблону без вызова модели.',
    icon: 'note',
    color: 'slate',
    inputs: input,
    outputs: output,
    defaults: () => ({ text: '{{previous}}' }),
    fields: [textField('Текст результата', 'Шаблон формулировки')],
  }),
  defineNode<ApprovalConfig>()({
    type: 'approval',
    version: 1,
    kind: 'decision',
    name: 'Подтверждение',
    description: 'Продолжить после решения человека',
    hint: 'Сохраняет запрос и ждёт решения. «Да» и «Нет» — отдельные ветви. 0 секунд означает ожидание без срока; по истечении срока выбирается «Нет».',
    icon: 'check',
    color: 'amber',
    inputs: input,
    outputs: branches,
    defaults: (locale) => ({
      text: tr('Проверьте результат и выберите, продолжать ли работу.\n\n{{previous}}', locale),
      seconds: 0,
    }),
    fields: [
      textField('Вопрос для проверки', 'Вопрос подтверждения'),
      {
        key: 'seconds',
        name: 'Срок ответа, секунд',
        label: 'Срок подтверждения',
        editor: 'number',
        max: 86400,
      },
      {
        key: 'maxIterations',
        integer: true,
        rangeError: 'Лимит итераций цикла должен быть от 1 до 50.',
        name: 'Макс. итераций цикла',
        label: 'Максимум итераций цикла',
        editor: 'number',
        min: 1,
        max: 50,
      },
    ],
  }),
  defineNode<CompactConfig>()({
    type: 'compact',
    version: 1,
    kind: 'process',
    name: 'Сжатие контекста',
    description: 'Сжимает историю активной сессии',
    hint: 'Запускает compaction долгой сессии по выбранной стратегии и передаёт результат дальше.',
    icon: 'layers',
    color: 'slate',
    inputs: input,
    outputs: output,
    defaults: () => ({ compactionStrategy: 'structured_memory', text: '' }),
    validate: validateCompaction,
    summary(config, locale) {
      const strategy = config.compactionStrategy;
      if (strategy === 'prune_tools') return tr('Свернуть инструменты', locale);
      if (strategy === 'structured_memory') return tr('Структурированная память', locale);
      if (strategy === 'workflow') return tr('Граф-компрессор', locale);
      return tr('Стандартное сжатие', locale);
    },
    fields: [
      {
        key: 'compactionStrategy',
        name: 'Стратегия сжатия',
        label: 'Стратегия сжатия контекста',
        editor: 'select',
        options: [
          { value: 'default', label: 'Стандартная (модель)' },
          { value: 'prune_tools', label: 'Свернуть выводы инструментов' },
          { value: 'structured_memory', label: 'Структурированная память' },
          { value: 'custom_prompt', label: 'Свой промпт сжатия' },
          { value: 'workflow', label: 'Граф-компрессор' },
        ],
      },
      {
        key: 'compactionWorkflowId',
        name: 'ID графа-компрессора',
        label: 'ID графа-компрессора',
        editor: 'text',
        required: false,
        max: 100,
      },
      {
        key: 'text',
        name: 'Указания для сжатия',
        label: 'Дополнительные указания сжатия',
        editor: 'textarea',
        required: false,
        max: 20000,
      },
    ],
  }),
  defineNode<MemoryConfig & TextConfig>()({
    type: 'memory_canon',
    version: 1,
    kind: 'note',
    name: 'Canon / Rules',
    description: 'Конституция: SOUL.md, AGENTS.md',
    hint: 'Статичный Markdown без фоновых токенов и внешних подключений. Подключите к входу «Память» AI-узла (слот onCycleBoot).',
    icon: 'note',
    color: 'sage',
    inputs: [],
    outputs: memoryOutput,
    defaults: (locale) => ({
      memoryBackend: 'markdown_inline',
      memorySourcePath: 'SOUL.md',
      memoryPushTokens: 0,
      text: tr('# Правила и инварианты агента\n- Действуй точно в рамках задачи.', locale),
    }),
    validate: validateMemory,
    summary: (config, locale) =>
      config.memoryBackend === 'markdown_file'
        ? `${tr('MD-файл', locale)} · ${config.memorySourcePath || 'SOUL.md'}`
        : tr('Markdown · без подключения', locale),
    fields: [
      {
        key: 'memoryBackend',
        name: 'Источник правил',
        label: 'Источник правил',
        editor: 'select',
        options: [
          { value: 'markdown_inline', label: 'Встроенный Markdown (без подключения)' },
          { value: 'markdown_file', label: 'Локальный .md файл (без подключения)' },
        ],
      },
      {
        key: 'memorySourcePath',
        name: 'Файл / ключ (.md)',
        label: 'Файл / ключ правил',
        editor: 'text',
        required: false,
        max: 200,
      },
      {
        key: 'text',
        name: 'Текст правил (Markdown)',
        label: 'Текст правил (Markdown)',
        editor: 'textarea',
        required: false,
        max: 20000,
      },
      memoryPushField('Лимит Push-впрыска (токенов)'),
    ],
  }),
  defineNode<StateConfig>()({
    type: 'memory_state',
    version: 1,
    kind: 'note',
    name: 'State & Ledger',
    description: 'Стейт цикла и журнал raw_events',
    hint: 'Точные переменные цикла и сырой журнал ходов. Работает локально в SQLite или через подключение к PostgreSQL.',
    icon: 'layers',
    color: 'amber',
    inputs: [],
    outputs: memoryOutput,
    defaults: () => ({ memoryBackend: 'sqlite_local', memoryRawLedger: 'on', memoryPushTokens: 500 }),
    validate: validateMemory,
    summary: (config, locale) =>
      config.memoryBackend === 'postgres'
        ? `PostgreSQL · ${resolveMemoryConnectionId({ config })}`
        : `SQLite · ${config.memoryRawLedger === 'off' ? tr('стейт', locale) : 'raw_events'}`,
    fields: [
      {
        key: 'memoryBackend',
        name: 'Хранилище стейта',
        label: 'Хранилище стейта',
        editor: 'select',
        options: [
          { value: 'sqlite_local', label: 'Локальный SQLite (без подключения)' },
          { value: 'postgres', label: 'PostgreSQL (через HTTP-шлюз)' },
        ],
      },
      {
        key: 'memoryConnectionId',
        name: 'ID подключения (PostgreSQL)',
        label: 'ID подключения PostgreSQL',
        editor: 'text',
        required: false,
        max: 80,
      },
      {
        key: 'memorySourcePath',
        name: 'Пространство стейта',
        label: 'Пространство стейта',
        editor: 'text',
        required: false,
        max: 120,
      },
      {
        key: 'memoryRawLedger',
        name: 'Сырой журнал ходов',
        label: 'Сырой журнал ходов',
        editor: 'select',
        options: [
          { value: 'on', label: 'Включён (raw_events)' },
          { value: 'off', label: 'Выключен (только переменные)' },
        ],
      },
      memoryPushField('Лимит Push-впрыска (токенов)'),
    ],
  }),
  defineNode<StreamMemoryConfig & TextConfig>()({
    type: 'memory_wiki',
    version: 1,
    kind: 'note',
    name: 'Living Wiki',
    description: 'Живая Markdown-Wiki проекта',
    hint: 'Файловая Wiki (hot.md + index.md + статьи .md) без внешних подключений. Подходит для ADR, карты кода и синтеза.',
    icon: 'note',
    color: 'blue',
    inputs: [],
    outputs: memoryOutput,
    defaults: (locale) => ({
      memoryBackend: 'markdown_wiki',
      memorySourcePath: 'project-wiki',
      memoryStreamScope: 'repo_docs',
      memoryPushTokens: 400,
      text: tr('# Index Wiki\n- [hot](hot.md) — актуальная карта проекта', locale),
    }),
    validate: validateMemory,
    summary: (config) => `Markdown-Wiki · ${config.memorySourcePath || 'wiki/'}`,
    fields: [
      {
        key: 'memoryBackend',
        name: 'Формат Wiki',
        label: 'Формат Wiki',
        editor: 'select',
        options: [{ value: 'markdown_wiki', label: 'Локальная Markdown-Wiki (без подключения)' }],
      },
      {
        key: 'memorySourcePath',
        name: 'Каталог Wiki',
        label: 'Каталог Wiki',
        editor: 'text',
        required: false,
        max: 120,
      },
      {
        key: 'memoryStreamScope',
        name: 'Поток данных Wiki',
        label: 'Поток данных Wiki',
        editor: 'select',
        options: [
          { value: 'repo_docs', label: 'Документация и ADR репозитория' },
          { value: 'dialogue', label: 'Общий поток диалога' },
        ],
      },
      {
        key: 'text',
        name: 'Стартовый index.md (опц.)',
        label: 'Стартовый index.md',
        editor: 'textarea',
        required: false,
        max: 20000,
      },
      memoryPushField('Лимит Push hot.md (токенов)'),
    ],
  }),
  defineNode<MemoryConfig>()({
    type: 'memory_rag',
    version: 1,
    kind: 'note',
    name: 'Reference RAG',
    description: 'Поиск по справочникам и коду',
    hint: 'Быстрый Pull-поиск по документам и коду. Работает локально по BM25 либо через Qdrant / pgvector.',
    icon: 'search',
    color: 'slate',
    inputs: [],
    outputs: memoryOutput,
    defaults: () => ({ memoryBackend: 'local_bm25', memoryPushTokens: 0 }),
    validate: validateMemory,
    summary: (config, locale) =>
      !requiresMemoryConnection(config.memoryBackend)
        ? tr('BM25 · без подключения', locale)
        : `${config.memoryBackend} · ${resolveMemoryConnectionId({ config })}`,
    fields: [
      {
        key: 'memoryBackend',
        name: 'Движок поиска',
        label: 'Движок поиска RAG',
        editor: 'select',
        options: [
          { value: 'local_bm25', label: 'Локальный BM25 по .md / базе знаний (без подключения)' },
          { value: 'qdrant', label: 'Qdrant Vector + Rerank (через HTTP-шлюз)' },
          { value: 'pgvector', label: 'PostgreSQL pgvector (через HTTP-шлюз)' },
        ],
      },
      {
        key: 'memoryConnectionId',
        name: 'ID подключения (Qdrant/pgvector)',
        label: 'ID подключения RAG',
        editor: 'text',
        required: false,
        max: 80,
      },
      {
        key: 'memorySourcePath',
        name: 'Коллекция / фильтр',
        label: 'Коллекция или фильтр RAG',
        editor: 'text',
        required: false,
        max: 120,
      },
      memoryPushField('Лимит Push (обычно 0 — Pull)'),
    ],
  }),
  defineNode<StreamMemoryConfig>()({
    type: 'memory_experiential',
    version: 1,
    kind: 'note',
    name: 'Experiential Memory',
    description: 'Долгая память опыта: Hindsight',
    hint: 'Биографическая память и ментальные модели (Hindsight / Graphiti). В циклах ставьте запись на onCycleComplete и держите State & Ledger.',
    icon: 'spark',
    color: 'rose',
    inputs: [],
    outputs: memoryOutput,
    defaults: () => ({
      memoryBackend: 'hindsight',
      memoryConnectionId: 'hindsight-main',
      memorySourcePath: 'default-bank',
      memoryStreamScope: 'user_profile',
      memoryPushTokens: 600,
    }),
    validate: validateMemory,
    summary: (config, locale) =>
      !requiresMemoryConnection(config.memoryBackend)
        ? tr('SQLite опыт · без подключения', locale)
        : `${config.memoryBackend} · ${resolveMemoryConnectionId({ config })}`,
    fields: [
      {
        key: 'memoryBackend',
        name: 'Движок опыта',
        label: 'Движок опыта',
        editor: 'select',
        options: [
          { value: 'hindsight', label: 'Hindsight (World / Experience — подключение)' },
          { value: 'graphiti', label: 'Graphiti (таймлайн фактов — подключение)' },
          { value: 'local_experiential', label: 'Локальный банк опыта SQLite (без подключения)' },
        ],
      },
      {
        key: 'memoryConnectionId',
        name: 'ID подключения',
        label: 'ID подключения Experiential',
        editor: 'text',
        required: false,
        max: 80,
      },
      {
        key: 'memorySourcePath',
        name: 'ID банка памяти (bankId)',
        label: 'ID банка памяти',
        editor: 'text',
        required: false,
        max: 120,
      },
      {
        key: 'memoryStreamScope',
        name: 'Поток опыта',
        label: 'Поток Experiential Memory',
        editor: 'select',
        options: [
          { value: 'dialogue', label: 'Диалог и опыт взаимодействия' },
          { value: 'user_profile', label: 'Предпочтения и ментальная модель человека' },
        ],
      },
      memoryPushField('Лимит Push ментальной модели'),
    ],
  }),
  defineNode<CustomMemoryConfig>()({
    type: 'memory_custom',
    version: 1,
    kind: 'note',
    name: 'Свой тип памяти',
    description: 'Пользовательский модуль памяти',
    hint: 'Созданный в конструкторе модуль памяти с выбранным бэкендом, HTTP Webhook или локальным хранилищем. Подключите к входу «Память» AI-узла.',
    icon: 'spark',
    color: 'blue',
    inputs: [],
    outputs: memoryOutput,
    defaults: () => ({ memoryBackend: 'http_webhook', memoryPushTokens: 400 }),
    validate: validateMemory,
    summary: (config, locale) =>
      requiresMemoryConnection(config.memoryBackend)
        ? `${config.memoryBackend} · ${resolveMemoryConnectionId({ config })}`
        : `${config.memoryBackend} · ${tr('свой', locale)}`,
    fields: [
      {
        key: 'memoryBackend',
        name: 'Бэкенд памяти',
        label: 'Бэкенд памяти',
        editor: 'select',
        options: MEMORY_BACKENDS.map((value) => ({ value, label: CUSTOM_MEMORY_BACKEND_LABELS[value] })),
      },
      {
        key: 'memoryConnectionId',
        name: 'ID подключения',
        label: 'ID подключения памяти',
        editor: 'text',
        required: false,
        max: 80,
      },
      {
        key: 'memorySourcePath',
        name: 'Путь / коллекция / банк',
        label: 'Путь или коллекция памяти',
        editor: 'text',
        required: false,
        max: 120,
      },
      {
        key: 'memoryStreamScope',
        name: 'Поток записи',
        label: 'Поток памяти',
        editor: 'select',
        options: [
          { value: 'dialogue', label: 'Диалог и рабочий ход' },
          { value: 'repo_docs', label: 'Документация и репозиторий' },
          { value: 'user_profile', label: 'Профиль и предпочтения пользователя' },
        ],
      },
      {
        key: 'memoryRawLedger',
        name: 'Сырой журнал шагов',
        label: 'Вести raw_events',
        editor: 'select',
        options: [
          { value: 'on', label: 'Да — писать raw_events' },
          { value: 'off', label: 'Нет — только структурированный стейт' },
        ],
      },
      memoryPushField('Лимит Push-впрыска'),
      {
        key: 'text',
        name: 'Шаблон / правило памяти',
        label: 'Содержимое или правило модуля памяти',
        editor: 'textarea',
        required: false,
        max: 20000,
      },
    ],
  }),
  defineNode<CompactionConfig>()({
    type: 'compaction_sliding',
    version: 1,
    kind: 'note',
    name: 'Скользящее окно',
    description: 'Порог reserveTokens и keepRecent',
    hint: 'Удерживает контекстное окно AI-узла в пределах reserveTokens и сохраняет свежий хвост диалога без лишних вызовов.',
    icon: 'layers',
    color: 'slate',
    inputs: [],
    outputs: compactionOutput,
    defaults: () => ({ compactionStrategy: 'default' }),
    validate: validateCompaction,
    summary: compactionSummary,
    fields: [...COMPACTION_THRESHOLD_FIELDS],
  }),
  defineNode<CompactionConfig & TextConfig>()({
    type: 'compaction_structured',
    version: 1,
    kind: 'note',
    name: 'Структурированное сжатие',
    description: 'Цели, решения, факты, ошибки',
    hint: 'Формирует структурированное резюме диалога или сворачивает выводы инструментов и может сбрасывать факты в память до сжатия.',
    icon: 'layers',
    color: 'sage',
    inputs: [],
    outputs: compactionOutput,
    defaults: () => ({ compactionStrategy: 'structured_memory' }),
    validate: validateCompaction,
    summary: compactionSummary,
    fields: [
      COMPACTION_STRATEGY_FIELD,
      ...COMPACTION_THRESHOLD_FIELDS,
      {
        key: 'text',
        name: 'Правила и секции резюме',
        label: 'Правила сжатия',
        editor: 'textarea',
        required: false,
        max: 20000,
      },
    ],
  }),
  defineNode<CompactionConfig & TextConfig>()({
    type: 'compaction_llm',
    version: 1,
    kind: 'note',
    name: 'LLM-суммаризатор',
    description: 'Сжатие моделью / графом',
    hint: 'Запускает модельное сжатие по вашему промпту или подключает отдельный граф-компрессор к входу «Сжатие» AI-узла.',
    icon: 'layers',
    color: 'amber',
    inputs: [],
    outputs: compactionOutput,
    defaults: (locale) => ({
      compactionStrategy: 'custom_prompt',
      text: tr('Сожми историю диалога, сохранив ключевые факты, решения и открытые задачи.', locale),
    }),
    validate: validateCompaction,
    summary: compactionSummary,
    fields: [
      COMPACTION_STRATEGY_FIELD,
      ...COMPACTION_THRESHOLD_FIELDS,
      COMPACTION_WORKFLOW_FIELD,
      {
        key: 'text',
        name: 'Промпт суммаризатора',
        label: 'Промпт суммаризатора',
        editor: 'textarea',
        required: false,
        max: 20000,
      },
    ],
  }),
  defineNode<CustomCompactionConfig>()({
    type: 'compaction_custom',
    version: 1,
    kind: 'note',
    name: 'Свой тип сжатия',
    description: 'Пользовательская политика сжатия',
    hint: 'Созданный в конструкторе модуль политики сжатия контекста. Подключите к входу «Сжатие» AI-узла.',
    icon: 'layers',
    color: 'rose',
    inputs: [],
    outputs: compactionOutput,
    defaults: () => ({ compactionStrategy: 'custom_prompt' }),
    validate: validateCompaction,
    summary: compactionSummary,
    fields: [
      COMPACTION_STRATEGY_FIELD,
      ...COMPACTION_THRESHOLD_FIELDS,
      COMPACTION_WORKFLOW_FIELD,
      {
        key: 'text',
        name: 'Промпт / правила сжатия',
        label: 'Указания сжатия',
        editor: 'textarea',
        required: false,
        max: 20000,
      },
    ],
  }),
];

type RegisteredNode = (typeof definitions)[number];
export type NodeType = RegisteredNode['type'];
type DefinitionFor<Type extends NodeType> = Extract<RegisteredNode, { type: Type }>;
type ConfigOf<Definition> = Definition extends NodeDefinition<string, infer Config> ? Config : never;
export type NodeConfigFor<Type extends NodeType> = ConfigOf<DefinitionFor<Type>>;
export const NODE_DEFINITIONS: NodeDefinition[] = definitions;

export function nodeSummary(node: CanvasNode, locale: Locale = getActiveLocale()): string {
  const definition = nodeDefinition(node.type);
  return definition.summary?.(node.config, locale) ?? tr(definition.description, locale);
}

export function nodeDefinition<Type extends NodeType>(type: Type, locale?: Locale): DefinitionFor<Type>;
export function nodeDefinition(type: NodeType, locale?: Locale): NodeDefinition {
  const definition = NODE_DEFINITIONS.find((item) => item.type === type);
  if (!definition) throw new Error(tr('Неизвестный тип узла.', locale));
  return locale ? localizeNodeDefinition(definition, locale) : definition;
}

export function localizeNodeDefinition(
  definition: NodeDefinition,
  locale: Locale = getActiveLocale(),
): NodeDefinition {
  if (locale === 'ru') return definition;
  return {
    ...definition,
    name: tr(definition.name, locale),
    description: tr(definition.description, locale),
    hint: tr(definition.hint, locale),
    inputs: definition.inputs.map((port) => ({ ...port, name: tr(port.name, locale) })),
    outputs: definition.outputs.map((port) => ({ ...port, name: tr(port.name, locale) })),
    fields: definition.fields.map((field) => ({
      ...field,
      name: tr(field.name, locale),
      label: tr(field.label, locale),
      rangeError: field.rangeError && tr(field.rangeError, locale),
      options: field.options?.map((opt) => ({ ...opt, label: tr(opt.label, locale) })),
    })),
  };
}
export const isBranchNode = (type: NodeType) =>
  nodeDefinition(type).outputs.some((port) => port.id === 'true');
export const defaultInputPort = (type: NodeType) => nodeDefinition(type).inputs[0]?.id ?? 'input';
