import type { NodeColor, NodeConfig, NodeType, ShapeKind } from './workflow';

export type DataType = 'text' | 'bundle' | 'memory';
export type PortDefinition = { id: string; name: string; accepts: DataType[]; multiple: boolean };
export type ConfigField = {
  key: Exclude<keyof NodeConfig, 'tools'>;
  name: string;
  label: string;
  editor: 'text' | 'textarea' | 'number' | 'select';
  required?: boolean;
  min?: number;
  max?: number;
  options?: { value: string; label: string }[];
};
export type NodeDefinition = {
  type: NodeType;
  version: 1;
  kind: ShapeKind;
  name: string;
  description: string;
  hint: string;
  icon: string;
  color: NodeColor;
  inputs: PortDefinition[];
  outputs: { id: 'default' | 'true' | 'false'; name: string; dataType: DataType }[];
  fields: ConfigField[];
};
const input: PortDefinition[] = [{ id: 'input', name: 'Вход', accepts: ['text', 'bundle'], multiple: false }];
const agentInputs: PortDefinition[] = [
  { id: 'input', name: 'Вход', accepts: ['text', 'bundle'], multiple: false },
  { id: 'memory', name: 'Память', accepts: ['memory'], multiple: true },
];
const output = [{ id: 'default' as const, name: 'Результат', dataType: 'text' as const }];
const memoryOutput = [{ id: 'default' as const, name: 'Память', dataType: 'memory' as const }];
const branches = [
  { id: 'true' as const, name: 'Да', dataType: 'text' as const },
  { id: 'false' as const, name: 'Нет', dataType: 'text' as const },
];
const textField = (name: string, label: string): ConfigField => ({
  key: 'text',
  name,
  label,
  editor: 'textarea',
  required: true,
  max: 20000,
});

export const NODE_DEFINITIONS: NodeDefinition[] = [
  {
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
  },
  {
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
    fields: [textField('Факты и ограничения', 'Текст контекста')],
  },
  {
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
  },
  {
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
        name: 'Макс. итераций цикла',
        label: 'Максимум итераций цикла',
        editor: 'number',
        min: 1,
        max: 50,
      },
    ],
  },
  {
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
    fields: [textField('Итог ветки', 'Шаблон результата')],
  },
  {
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
    fields: [
      {
        key: 'seconds',
        name: 'Ожидание, секунд',
        label: 'Длительность ожидания',
        editor: 'number',
        max: 86400,
      },
    ],
  },
  {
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
  },
  {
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
    fields: [textField('Текст результата', 'Шаблон формулировки')],
  },
  {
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
        name: 'Макс. итераций цикла',
        label: 'Максимум итераций цикла',
        editor: 'number',
        min: 1,
        max: 50,
      },
    ],
  },
  {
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
  },
  {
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
      {
        key: 'memoryPushTokens',
        name: 'Лимит Push-впрыска (токенов)',
        label: 'Лимит Push-впрыска памяти',
        editor: 'number',
        min: 0,
        max: 2500,
      },
    ],
  },
  {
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
    fields: [
      {
        key: 'memoryBackend',
        name: 'Хранилище стейта',
        label: 'Хранилище стейта',
        editor: 'select',
        options: [
          { value: 'sqlite_local', label: 'Локальный SQLite (без подключения)' },
          { value: 'postgres', label: 'PostgreSQL (требует подключение)' },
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
      {
        key: 'memoryPushTokens',
        name: 'Лимит Push-впрыска (токенов)',
        label: 'Лимит Push-впрыска памяти',
        editor: 'number',
        min: 0,
        max: 2500,
      },
    ],
  },
  {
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
      {
        key: 'memoryPushTokens',
        name: 'Лимит Push hot.md (токенов)',
        label: 'Лимит Push-впрыска памяти',
        editor: 'number',
        min: 0,
        max: 2500,
      },
    ],
  },
  {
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
    fields: [
      {
        key: 'memoryBackend',
        name: 'Движок поиска',
        label: 'Движок поиска RAG',
        editor: 'select',
        options: [
          { value: 'local_bm25', label: 'Локальный BM25 по .md / базе знаний (без подключения)' },
          { value: 'qdrant', label: 'Qdrant Vector + Rerank (требует подключение)' },
          { value: 'pgvector', label: 'PostgreSQL pgvector (требует подключение)' },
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
      {
        key: 'memoryPushTokens',
        name: 'Лимит Push (обычно 0 — Pull)',
        label: 'Лимит Push-впрыска памяти',
        editor: 'number',
        min: 0,
        max: 2500,
      },
    ],
  },
  {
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
      {
        key: 'memoryPushTokens',
        name: 'Лимит Push ментальной модели',
        label: 'Лимит Push-впрыска памяти',
        editor: 'number',
        min: 0,
        max: 2500,
      },
    ],
  },
];

export function nodeDefinition(type: NodeType): NodeDefinition {
  const definition = NODE_DEFINITIONS.find((item) => item.type === type);
  if (!definition) throw new Error('Неизвестный тип узла.');
  return definition;
}
export const isBranchNode = (type: NodeType) =>
  nodeDefinition(type).outputs.some((port) => port.id === 'true');
export const defaultInputPort = (type: NodeType) => nodeDefinition(type).inputs[0]?.id ?? 'input';
