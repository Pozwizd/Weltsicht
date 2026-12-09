import type { NodeColor, NodeConfig, NodeType, ShapeKind } from './workflow';

export type DataType = 'text' | 'bundle';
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
const output = [{ id: 'default' as const, name: 'Результат', dataType: 'text' as const }];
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
    inputs: input,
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
];

export function nodeDefinition(type: NodeType): NodeDefinition {
  const definition = NODE_DEFINITIONS.find((item) => item.type === type);
  if (!definition) throw new Error('Неизвестный тип узла.');
  return definition;
}
export const isBranchNode = (type: NodeType) =>
  nodeDefinition(type).outputs.some((port) => port.id === 'true');
export const defaultInputPort = (type: NodeType) => nodeDefinition(type).inputs[0]?.id ?? 'input';
