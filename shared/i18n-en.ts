import type { EnPatternRule } from './i18n';

export const EN_EXACT: Record<string, string> = {
  // === shared/node-registry.ts: ports, common fields, compaction ===
  Вход: 'Input',
  Память: 'Memory',
  Сжатие: 'Compaction',
  Результат: 'Output',
  'Политика сжатия': 'Compaction Policy',
  'Стандартная (модель)': 'Standard (Model)',
  'Свернуть выводы инструментов': 'Prune Tool Outputs',
  'Структурированная память': 'Structured Memory',
  'Свой промпт сжатия': 'Custom Compaction Prompt',
  'Граф-компрессор': 'Compressor Workflow',
  'Резерв токенов (reserveTokens)': 'Reserve Tokens (reserveTokens)',
  'Порог резерва токенов': 'Token Reserve Threshold',
  'Свежий хвост (keepRecentTokens)': 'Recent Tail (keepRecentTokens)',
  'Токенов недавнего контекста': 'Recent Context Tokens',
  'Порог фона (backgroundTokens)': 'Background Threshold (backgroundTokens)',
  'Фоновый порог сжатия': 'Background Compaction Threshold',
  'Сброс в память до сжатия': 'Flush to Memory Before Compaction',
  'Да — сохранить факты в память перед сжатием': 'Yes — save facts to memory before compaction',
  'Нет — только сжать историю': 'No — compress history only',
  'Стратегия сжатия': 'Compaction Strategy',
  'Стратегия сжатия контекста': 'Context Compaction Strategy',
  'ID графа-компрессора': 'Compressor Workflow ID',
  Да: 'Yes',
  Нет: 'No',

  // === shared/node-registry.ts: node types ===
  Задача: 'Task',
  'Входная точка графа': 'Graph entry point',
  'Текст задачи задаётся в панели запуска.': 'The task prompt is entered in the run panel.',

  Контекст: 'Context',
  'Факты и ограничения': 'Facts & Constraints',
  'Дополняет контекст, сохраняя предыдущий результат.':
    'Appends extra context while preserving the previous output.',
  'Текст контекста': 'Context Text',

  'AI-узел': 'AI Node',
  'Роль, модель и инструкция': 'Role, model & instructions',
  'Сформулируйте роль и критерии хорошего ответа. Доступен текст и собранные результаты.':
    'Define the role and quality criteria. Has access to incoming text and collected results.',
  Провайдер: 'Provider',
  'Провайдер модели': 'Model Provider',
  Модель: 'Model',
  'Глубина рассуждений': 'Reasoning Depth',
  'Выключено (быстро)': 'Off (fast)',
  Низкая: 'Low',
  Средняя: 'Medium',
  'Высокая (глубокий разбор)': 'High (deep reasoning)',
  'Режим памяти': 'Session Memory Mode',
  'Режим памяти сессии': 'Session Memory Mode',
  'Изолированный (без истории)': 'Isolated (stateless)',
  'Общая сессия (накопление)': 'Shared session (accumulating)',
  'Форк сессии (параллельно)': 'Forked session (parallel)',
  'Режим инструментов': 'Tool Execution Mode',
  'Режим вызова инструментов': 'Tool Execution Mode',
  'Прямой вызов (стандартно)': 'Direct calls (standard)',
  'Code Mode (QuickJS-скрипт)': 'Code Mode (QuickJS sandbox)',
  'Поиск инструментов (tool_search)': 'Tool Discovery (tool_search)',
  'Лимит раундов инструментов (0 — без лимита)': 'Tool Round Limit (0 = unlimited)',
  'Лимит раундов инструментов': 'Tool Round Limit',
  'Формат ответа': 'Response Format',
  'Формат ответа AI-узла': 'AI Node Response Format',
  'Свободный текст': 'Plain Text',
  'Строгий JSON': 'Strict JSON',
  'JSON Schema ответа': 'Response JSON Schema',
  'Оператор проверки ответа (onYield)': 'Output Check Operator (onYield)',
  'Оператор проверки ответа': 'Output Check Operator',
  'Ответ содержит': 'Response contains',
  'Ответ не содержит': 'Response does not contain',
  'Ответ равен': 'Response equals',
  'Ответ не равен': 'Response does not equal',
  'Ответ по Regex': 'Response matches Regex',
  'JSON-путь ответа': 'Response JSON path',
  'Условие ответа (onYield, пусто — выкл.)': 'Output Check Condition (onYield, empty = off)',
  'Условие проверки ответа': 'Output Check Condition',
  'Инструкция роли': 'Role Instructions',
  'Вход для роли': 'Role Input Prompt',
  'Шаблон входа AI-узла': 'AI Node Input Template',

  Решение: 'Decision',
  'Два направления мысли': 'Two execution branches',
  'Регистр не учитывается. Для JSON-поля укажите путь и значение, например status=done. Подключите выходы «Да» и «Нет».':
    'Case-insensitive. For JSON fields use path=value (e.g. status=done). Connect both "Yes" and "No" outputs.',
  'Что проверить': 'What to Check',
  'Источник условия': 'Condition Source',
  'Выход предыдущего узла': 'Previous node output',
  'Исходная задача': 'Original task input',
  Проверка: 'Check Operator',
  'Оператор условия': 'Condition Operator',
  Содержит: 'Contains',
  'Не содержит': 'Does not contain',
  Равно: 'Equals',
  'Не равно': 'Does not equal',
  'Регулярное выражение': 'Regular expression',
  'JSON-поле (путь=значение)': 'JSON field (path=value)',
  Значение: 'Value',
  'Значение условия': 'Condition Value',
  'Макс. итераций цикла': 'Max Loop Iterations',
  'Максимум итераций цикла': 'Max Loop Iterations',

  'Итог выбранной ветки': 'Final branch output',
  'Завершает ветку и добавляет её ответ к общему результату.':
    'Completes a branch and contributes its text to the final result.',
  'Итог ветки': 'Branch Output',
  'Шаблон результата': 'Output Template',

  Ожидание: 'Wait',
  'Сохранить и продолжить позже': 'Checkpoint & resume later',
  'Pi Durable сохраняет срок и продолжает шаг после перезапуска сервера.':
    'Pi Durable persists the deadline and resumes the step across server restarts.',
  'Ожидание, секунд': 'Wait (seconds)',
  'Длительность ожидания': 'Wait Duration',

  'Сбор результатов': 'Collect',
  'Все активные ветви → один результат': 'All active branches → single bundle',
  'Ждёт все активные входы. Пропущенные ветви не блокируют сбор. Продолжение запускается один раз; ошибка ветки останавливает запуск.':
    'Waits for all active inputs. Skipped branches never block collection. Downstream runs once; any branch failure stops the run.',
  'Результаты ветвей': 'Branch Outputs',
  'Собранные результаты': 'Collected Bundle',

  Формулировка: 'Transform',
  'Создать текст из входных данных': 'Render text from inputs',
  'Формирует промежуточный результат по шаблону без вызова модели.':
    'Formats an intermediate output from a template without calling a model.',
  'Текст результата': 'Result Text',
  'Шаблон формулировки': 'Transform Template',

  Подтверждение: 'Approval',
  'Продолжить после решения человека': 'Resume after human decision',
  'Сохраняет запрос и ждёт решения. «Да» и «Нет» — отдельные ветви. 0 секунд означает ожидание без срока; по истечении срока выбирается «Нет».':
    'Persists the request and waits for a decision. "Yes" and "No" route separate branches. 0s waits indefinitely; timeout routes to "No".',
  'Вопрос для проверки': 'Prompt for Reviewer',
  'Вопрос подтверждения': 'Approval Question',
  'Срок ответа, секунд': 'Timeout (seconds)',
  'Срок подтверждения': 'Approval Timeout',

  'Сжатие контекста': 'Compact Context',
  'Сжимает историю активной сессии': 'Compacts active session history',
  'Запускает compaction долгой сессии по выбранной стратегии и передаёт результат дальше.':
    'Runs long-session compaction with the chosen strategy and passes the result downstream.',
  'Указания для сжатия': 'Compaction Instructions',
  'Дополнительные указания сжатия': 'Additional Compaction Instructions',

  // === shared/node-registry.ts: memory modules ===
  'Конституция: SOUL.md, AGENTS.md': 'Constitution: SOUL.md, AGENTS.md',
  'Статичный Markdown без фоновых токенов и внешних подключений. Подключите к входу «Память» AI-узла (слот onCycleBoot).':
    'Static Markdown with zero background tokens and no external connection. Connect to the AI Node "Memory" port (slot onCycleBoot).',
  'Источник правил': 'Rules Source',
  'Встроенный Markdown (без подключения)': 'Inline Markdown (no connection)',
  'Локальный .md файл (без подключения)': 'Local .md file (no connection)',
  'Файл / ключ (.md)': 'File / Key (.md)',
  'Файл / ключ правил': 'Rules File / Key',
  'Текст правил (Markdown)': 'Rules Markdown Text',
  'Лимит Push-впрыска (токенов)': 'Push Injection Limit (tokens)',
  'Лимит Push-впрыска памяти': 'Memory Push Token Limit',

  'Стейт цикла и журнал raw_events': 'Loop state & raw_events ledger',
  'Точные переменные цикла и сырой журнал ходов. Работает локально в SQLite или через подключение к PostgreSQL.':
    'Exact loop variables and raw turn log. Runs locally on SQLite or via a PostgreSQL connection.',
  'Хранилище стейта': 'State Store',
  'Локальный SQLite (без подключения)': 'Local SQLite (no connection)',
  'PostgreSQL (требует подключение)': 'PostgreSQL (connection required)',
  'ID подключения (PostgreSQL)': 'Connection ID (PostgreSQL)',
  'ID подключения PostgreSQL': 'PostgreSQL Connection ID',
  'Пространство стейта': 'State Namespace',
  'Сырой журнал ходов': 'Raw Event Ledger',
  'Включён (raw_events)': 'Enabled (raw_events)',
  'Выключен (только переменные)': 'Disabled (state variables only)',

  'Живая Markdown-Wiki проекта': 'Living Markdown Project Wiki',
  'Файловая Wiki (hot.md + index.md + статьи .md) без внешних подключений. Подходит для ADR, карты кода и синтеза.':
    'File-based Wiki (hot.md + index.md + .md pages) with no external connection. Ideal for ADRs, codebase maps, and research synthesis.',
  'Формат Wiki': 'Wiki Format',
  'Локальная Markdown-Wiki (без подключения)': 'Local Markdown Wiki (no connection)',
  'Каталог Wiki': 'Wiki Directory',
  'Поток данных Wiki': 'Wiki Write Stream',
  'Документация и ADR репозитория': 'Repository Docs & ADRs',
  'Общий поток диалога': 'General Dialogue Stream',
  'Стартовый index.md (опц.)': 'Initial index.md (optional)',
  'Стартовый index.md': 'Initial index.md',
  'Лимит Push hot.md (токенов)': 'Push Limit for hot.md (tokens)',

  'Поиск по справочникам и коду': 'Reference docs & code search',
  'Быстрый Pull-поиск по документам и коду. Работает локально по BM25 либо через Qdrant / pgvector.':
    'Fast Pull search over docs and code. Runs locally via BM25 or via Qdrant / pgvector.',
  'Движок поиска': 'Search Engine',
  'Движок поиска RAG': 'RAG Search Engine',
  'Локальный BM25 по .md / базе знаний (без подключения)':
    'Local BM25 over .md / knowledge base (no connection)',
  'Qdrant Vector + Rerank (требует подключение)': 'Qdrant Vector + Rerank (connection required)',
  'PostgreSQL pgvector (требует подключение)': 'PostgreSQL pgvector (connection required)',
  'ID подключения (Qdrant/pgvector)': 'Connection ID (Qdrant/pgvector)',
  'ID подключения RAG': 'RAG Connection ID',
  'Коллекция / фильтр': 'Collection / Filter',
  'Коллекция или фильтр RAG': 'RAG Collection or Filter',
  'Лимит Push (обычно 0 — Pull)': 'Push Limit (usually 0 — Pull)',

  'Долгая память опыта: Hindsight': 'Long-term experiential memory: Hindsight',
  'Биографическая память и ментальные модели (Hindsight / Graphiti). В циклах ставьте запись на onCycleComplete и держите State & Ledger.':
    'Biographical memory & mental models (Hindsight / Graphiti). In loops, write on onCycleComplete and pair with State & Ledger.',
  'Движок опыта': 'Experiential Engine',
  'Hindsight (World / Experience — подключение)': 'Hindsight (World / Experience — connection)',
  'Graphiti (таймлайн фактов — подключение)': 'Graphiti (fact timeline — connection)',
  'Локальный банк опыта SQLite (без подключения)': 'Local SQLite Experience Bank (no connection)',
  'ID подключения': 'Connection ID',
  'ID подключения Experiential': 'Experiential Connection ID',
  'ID банка памяти (bankId)': 'Memory Bank ID (bankId)',
  'ID банка памяти': 'Memory Bank ID',
  'Поток опыта': 'Experience Stream',
  'Поток Experiential Memory': 'Experiential Memory Stream',
  'Диалог и опыт взаимодействия': 'Dialogue & Interaction Experience',
  'Предпочтения и ментальная модель человека': 'User Preferences & Mental Model',
  'Лимит Push ментальной модели': 'Mental Model Push Limit',

  'Свой тип памяти': 'Custom Memory Type',
  'Пользовательский модуль памяти': 'Custom memory module',
  'Созданный в конструкторе модуль памяти с выбранным бэкендом, HTTP Webhook или локальным хранилищем. Подключите к входу «Память» AI-узла.':
    'Builder-created memory module backed by a chosen store, HTTP Webhook, or local storage. Connect to the AI Node "Memory" port.',
  'Бэкенд памяти': 'Memory Backend',
  'Markdown / Inline (локально)': 'Markdown / Inline (local)',
  'Markdown файл (локально)': 'Markdown File (local)',
  'State & Ledger SQLite (локально)': 'State & Ledger SQLite (local)',
  'Living Wiki .md (локально)': 'Living Wiki .md (local)',
  'BM25 RAG (локально)': 'BM25 RAG (local)',
  'Локальный банк опыта SQLite': 'Local SQLite Experience Bank',
  'HTTP Webhook / Custom API (подключение)': 'HTTP Webhook / Custom API (connection)',
  'Postgres (подключение)': 'Postgres (connection)',
  'Qdrant (подключение)': 'Qdrant (connection)',
  'pgvector (подключение)': 'pgvector (connection)',
  'Hindsight (подключение)': 'Hindsight (connection)',
  'Graphiti (подключение)': 'Graphiti (connection)',
  'ID подключения памяти': 'Memory Connection ID',
  'Путь / коллекция / банк': 'Path / Collection / Bank',
  'Путь или коллекция памяти': 'Memory Path or Collection',
  'Поток записи': 'Write Stream',
  'Поток памяти': 'Memory Stream',
  'Диалог и рабочий ход': 'Dialogue & Execution Turn',
  'Документация и репозиторий': 'Documentation & Repository',
  'Профиль и предпочтения пользователя': 'User Profile & Preferences',
  'Сырой журнал шагов': 'Raw Step Ledger',
  'Вести raw_events': 'Record raw_events',
  'Да — писать raw_events': 'Yes — record raw_events',
  'Нет — только структурированный стейт': 'No — structured state only',
  'Лимит Push-впрыска': 'Push Injection Limit',
  'Шаблон / правило памяти': 'Memory Template / Rule',
  'Содержимое или правило модуля памяти': 'Memory Module Content or Rule',

  // === shared/node-registry.ts: compaction modules ===
  'Скользящее окно': 'Sliding Window',
  'Порог reserveTokens и keepRecent': 'reserveTokens & keepRecent thresholds',
  'Удерживает контекстное окно AI-узла в пределах reserveTokens и сохраняет свежий хвост диалога без лишних вызовов.':
    'Keeps the AI Node context window within reserveTokens and preserves a recent tail without extra calls.',

  'Структурированное сжатие': 'Structured Compaction',
  'Цели, решения, факты, ошибки': 'Goals, decisions, facts & errors',
  'Формирует структурированное резюме диалога или сворачивает выводы инструментов и может сбрасывать факты в память до сжатия.':
    'Builds a structured conversation summary or prunes tool outputs and can flush facts to memory before compacting.',
  'Правила и секции резюме': 'Summary Rules & Sections',
  'Правила сжатия': 'Compaction Rules',

  'LLM-суммаризатор': 'LLM Summarizer',
  'Сжатие моделью / графом': 'Model / workflow compaction',
  'Запускает модельное сжатие по вашему промпту или подключает отдельный граф-компрессор к входу «Сжатие» AI-узла.':
    'Runs model-driven compaction using your prompt or delegates to a dedicated compressor workflow attached to the AI Node.',
  'Промпт суммаризатора': 'Summarizer Prompt',

  'Свой тип сжатия': 'Custom Compaction Type',
  'Пользовательская политика сжатия': 'Custom compaction policy',
  'Созданный в конструкторе модуль политики сжатия контекста. Подключите к входу «Сжатие» AI-узла.':
    'Builder-created context compaction policy module. Connect to the AI Node "Compaction" port.',
  'Промпт / правила сжатия': 'Compaction Prompt / Rules',
  'Указания сжатия': 'Compaction Guidelines',
  'Неизвестный тип узла.': 'Unknown node type.',

  // === shared/workflow.ts: colors, defaults, validation, errors ===
  Шалфей: 'Sage',
  Голубой: 'Blue',
  Янтарный: 'Amber',
  Розовый: 'Rose',
  Серый: 'Slate',
  'Ты — аналитик. Дай ясный, обоснованный ответ на задачу. Учитывай переданный контекст.':
    'You are an analyst. Provide a clear, well-reasoned response to the task taking the provided context into account.',
  'Новый граф мышления': 'New Thinking Graph',
  'Проверьте результат и выберите, продолжать ли работу.\n\n{{previous}}':
    'Review the output and decide whether to continue.\n\n{{previous}}',
  '# Правила и инварианты агента\n- Действуй точно в рамках задачи.':
    '# Agent Rules & Invariants\n- Stay strictly within the scope of the task.',
  '# Index Wiki\n- [hot](hot.md) — актуальная карта проекта':
    '# Index Wiki\n- [hot](hot.md) — live project map',
  'Сожми историю диалога, сохранив ключевые факты, решения и открытые задачи.':
    'Compress the conversation history while preserving key facts, decisions, and open tasks.',
  'Некорректный ID пользовательского типа памяти.': 'Invalid custom memory type ID.',
  'Укажите название типа памяти.': 'Specify a name for the memory type.',
  'Некорректный цвет типа памяти.': 'Invalid memory type color.',
  'Неизвестный бэкенд пользовательского типа памяти.': 'Unknown custom memory backend.',
  'Некорректный ID подключения памяти.': 'Invalid memory connection ID.',
  'Некорректный путь источника памяти.': 'Invalid memory source path.',
  'Некорректный слот врезки памяти.': 'Invalid memory attachment slot.',
  'Выберите хотя бы один слот врезки по умолчанию.': 'Select at least one default attachment slot.',
  'Поле rawLedger должно быть on или off.': 'Field rawLedger must be on or off.',
  'Некорректный поток записи памяти.': 'Invalid memory write stream.',
  'Некорректный ID пользовательского типа сжатия.': 'Invalid custom compaction type ID.',
  'Укажите название типа сжатия.': 'Specify a name for the compaction type.',
  'Некорректный цвет типа сжатия.': 'Invalid compaction type color.',
  'Неизвестная стратегия сжатия.': 'Unknown compaction strategy.',
  'Порог reserveTokens должен быть целым числом от 1000 до 200000.':
    'reserveTokens threshold must be an integer between 1000 and 200000.',
  'Параметр keepRecentTokens должен быть целым числом от 500 до 100000.':
    'keepRecentTokens must be an integer between 500 and 100000.',
  'Параметр backgroundTokens должен быть целым числом от 0 до 200000.':
    'backgroundTokens must be an integer between 0 and 200000.',
  'Поле flushToMemory должно быть on или off.': 'Field flushToMemory must be on or off.',
  'Некорректный идентификатор графа-компрессора.': 'Invalid compressor workflow ID.',
  'Ожидался объект графа.': 'Expected a workflow object.',
  'Некорректный текст или превышена его длина.': 'Invalid text or length limit exceeded.',
  'Некорректный идентификатор.': 'Invalid identifier.',
  'Некорректные координаты.': 'Invalid coordinates.',
  'Некорректные настройки авто-остановки агента.': 'Invalid agent auto-stop policy.',
  'Стоп-сигнал агента должен быть строкой до 2000 символов.':
    'Agent stop signal must be a string up to 2000 characters.',
  'Некорректный оператор стоп-сигнала агента.': 'Invalid agent stop signal operator.',
  'Поле onLimit должно быть completed или failed.': 'Field onLimit must be completed or failed.',
  'Выберите JSON-файл графа Weltsicht версии 2 или 3.':
    'Select a Weltsicht workflow JSON file (version 2 or 3).',
  'Допускается до 200 узлов и 600 связей.': 'Maximum 200 nodes and 600 links are allowed.',
  'Идентификаторы узлов должны быть уникальны.': 'Node IDs must be unique.',
  'Неизвестный тип или цвет узла.': 'Unknown node type or color.',
  'Не поддерживается версия настроек узла.': 'Unsupported node schema version.',
  'Длительность должна быть от 0 до 86400 секунд.': 'Duration must be between 0 and 86400 seconds.',
  'Лимит итераций цикла должен быть целым числом от 1 до 50.':
    'Loop iteration limit must be an integer between 1 and 50.',
  'Лимит шагов инструментов должен быть целым числом от 0 до 50.':
    'Tool step limit must be an integer between 0 and 50.',
  'Некорректный список инструментов узла.': 'Invalid node tool list.',
  'Некорректное имя инструмента.': 'Invalid tool name.',
  'Некорректный идентификатор провайдера.': 'Invalid provider ID.',
  'Некорректный ID пользовательского типа.': 'Invalid custom type ID.',
  'Некорректная связь графа.': 'Invalid workflow link.',
  'Некорректный список слотов памяти на связи.': 'Invalid memory slot list on link.',
  'Неизвестный слот врезки памяти.': 'Unknown memory attachment slot.',
  'Связь должна соединять два разных существующих узла.': 'Link must connect two distinct existing nodes.',
  'Обратная связь цикла недоступна для модулей памяти.':
    'Loop feedback links are not allowed for memory modules.',
  'Модуль памяти подключается только к входу «Память» AI-узла.':
    'A memory module can only connect to an AI Node "Memory" port.',
  'К порту «Память» подключаются только модули памяти.':
    'Only memory modules can connect to the "Memory" port.',
  'Обратная связь цикла недоступна для модулей сжатия.':
    'Loop feedback links are not allowed for compaction modules.',
  'Модуль сжатия подключается только к входу «Сжатие» AI-узла.':
    'A compaction module can only connect to an AI Node "Compaction" port.',
  'К порту «Сжатие» подключаются только модули сжатия контекста.':
    'Only compaction modules can connect to the "Compaction" port.',
  'Указан несуществующий вход или выход узла.': 'Referenced node input or output does not exist.',
  'Тип результата не подходит для выбранного входа.':
    'Output data type is incompatible with the selected input.',
  'Эти порты уже соединены.': 'These ports are already connected.',
  'Обратная связь цикла разрешена только от узла «Решение» или «Подтверждение».':
    'Loop feedback links are only allowed from a "Decision" or "Approval" node.',
  'Обратная связь цикла не может вести в «Задача» или «Результат».':
    'Loop feedback links cannot target "Task" or "Output".',
  'Обратная связь цикла должна вести к предшествующему узлу на пути к этому решению.':
    'Loop feedback link must target an upstream node on the path to this decision.',
  'У одного узла решения допускается только одна обратная связь цикла.':
    'A decision node may have only one outgoing loop feedback link.',
  'В один узел допускается только одна обратная связь цикла.':
    'A node may receive only one incoming loop feedback link.',
  'К одному AI-узлу можно подключить только один модуль сжатия.':
    'Only one compaction module can be attached to an AI Node.',
  'Для нескольких ветвей добавьте узел «Сбор результатов».':
    'Insert a "Collect" node to merge multiple branches.',
  'Связь создаёт цикл. Для возврата используйте ветку «Решение» или «Подтверждение».':
    'This link introduces a cycle. Use a "Decision" or "Approval" loop branch instead.',
  'Граф должен содержать ровно один узел «Задача».': 'The graph must contain exactly one "Task" node.',
  'Добавьте хотя бы один узел «Результат».': 'Add at least one "Output" node.',
  'Укажите название узла.': 'Enter a node label.',
  'Подключите модуль памяти хотя бы к одному AI-узлу.': 'Connect the memory module to at least one AI Node.',
  'Подключите модуль сжатия к порту «Сжатие» AI-узла.':
    'Connect the compaction module to an AI Node "Compaction" port.',
  'Соедините узел со следующим шагом.': 'Connect this node to a downstream step.',
  'Подключите обе ветки: «Да» и «Нет».': 'Connect both "Yes" and "No" branches.',
  'Лимит итераций цикла должен быть от 1 до 50.': 'Loop iteration limit must be between 1 and 50.',
  'Лимит шагов инструментов должен быть от 0 до 50.': 'Tool step limit must be between 0 and 50.',
  'Порог reserveTokens должен быть от 1000 до 200000.':
    'reserveTokens threshold must be between 1000 and 200000.',
  'Параметр keepRecentTokens должен быть от 500 до 100000.':
    'keepRecentTokens must be between 500 and 100000.',
  'Параметр backgroundTokens должен быть от 0 до 200000.': 'backgroundTokens must be between 0 and 200000.',
  'Некорректная длительность.': 'Invalid duration.',
  'JSON Schema ответа должна быть корректным JSON-объектом.':
    'Response JSON Schema must be a valid JSON object.',
  'Регулярное выражение в проверке ответа (onYield) не должно превышать 500 символов.':
    'Output check (onYield) regex must not exceed 500 characters.',
  'Некорректное регулярное выражение в проверке ответа (onYield).':
    'Invalid regular expression in output check (onYield).',
  'Регулярное выражение в условии не должно превышать 500 символов.':
    'Condition regex must not exceed 500 characters.',
  'Некорректное регулярное выражение в условии.': 'Invalid regular expression in condition.',
  'Слишком много инструментов у одного узла (до 200).': 'Too many tools on a single node (max 200).',
  'Выберите хотя бы один слот врезки памяти на связи.':
    'Select at least one memory attachment slot on this link.',
  'Правило одного экстрактора: нельзя одновременно вести авто-запись одного потока в Living Wiki и Experiential Memory (переведите Wiki в stepTools [Pull] или разведите потоки записи).':
    'Single-extractor rule: cannot auto-write the same stream to both Living Wiki and Experiential Memory simultaneously (switch Wiki to stepTools [Pull] or separate write streams).',
  'Правило сырого следа: при подключении Experiential Memory подключите State & Ledger с включённым сырым журналом (onAfterStep).':
    'Raw-trace rule: when Experiential Memory is attached, also attach State & Ledger with raw_events logging enabled (onAfterStep).',
  'Правило цены шага: внутри цикла запись в Experiential Memory разрешена только на выходе из цикла (onCycleComplete), а не после каждого шага (onAfterStep).':
    'Step-cost rule: inside a loop, Experiential Memory writes are only permitted on loop exit (onCycleComplete), not per step (onAfterStep).',
  'Регулярное выражение стоп-условия агента не должно превышать 500 символов.':
    'Agent stop-condition regex must not exceed 500 characters.',
  'Стоп-условие агента содержит некорректное регулярное выражение.':
    'Agent stop condition contains an invalid regular expression.',
  'Модуль памяти подключён к недостижимому шагу.': 'Memory module is attached to an unreachable step.',
  'Модуль сжатия подключён к недостижимому шагу.': 'Compaction module is attached to an unreachable step.',
  'Узел не связан с входной задачей.': 'Node is not reachable from the Task input.',
  'Ответ не является корректным JSON.': 'Response is not valid JSON.',
  'Указана некорректная JSON Schema в настройках узла.': 'Invalid JSON Schema configured on the node.',
  'JSON Schema должна быть JSON-объектом.': 'JSON Schema must be a JSON object.',

  // === shared/fragments.ts ===
  'Название приёма должно содержать от 1 до 120 символов.':
    'Fragment name must be between 1 and 120 characters.',
  'Выберите существующие узлы без повторений.': 'Select existing nodes without duplicates.',

  // === shared/pi-export.ts ===
  'Выберите корректный JSON-пакет харнеса Weltsicht.': 'Select a valid Weltsicht harness bundle JSON file.',
  'Ожидается пакет харнеса Weltsicht версии 1 (weltsicht.harness-bundle).':
    'Expected a Weltsicht harness bundle v1 (weltsicht.harness-bundle).',
  'Некорректный блок session в пакете харнеса.': 'Invalid session section in harness bundle.',
  'Некорректный провайдер в пакете харнеса.': 'Invalid provider in harness bundle.',
};

export const EN_PATTERNS: EnPatternRule[] = [
  {
    match: /^Лимит Push-впрыска должен быть(?: целым числом)? от 0 до (\d+)(?: токенов)?\.$/,
    replace: (_, max) => `Push injection limit must be an integer between 0 and ${max} tokens.`,
  },
  {
    match: /^Поле (.+) должно быть целым числом от 0 до (\d+)\.$/,
    replace: (_, key, max) => `Field ${key} must be an integer between 0 and ${max}.`,
  },
  {
    match: /^Некорректное значение настройки: (.+)$/,
    replace: (_, name) => `Invalid setting value: ${name}`,
  },
  {
    match: /^Заполните поле «(.+)»\.$/,
    replace: (_, name) => `Fill in field "${name}".`,
  },
  {
    match: /^Проверьте поле «(.+)»\.$/,
    replace: (_, name) => `Check field "${name}".`,
  },
  {
    match: /^Слишком длинное значение «(.+)»\.$/,
    replace: (_, name) => `Value too long for "${name}".`,
  },
  {
    match: /^Некорректное имя инструмента: (.+)$/,
    replace: (_, tool) => `Invalid tool name: ${tool}`,
  },
  {
    match:
      /^Правило Push-бюджета: суммарный авто-впрыск onBeforeStep \((\d+) ток\.\) превышает лимит (\d+) токенов — переведите часть модулей в stepTools \[Pull\]\.$/,
    replace: (_, budget, limit) =>
      `Push-budget rule: total onBeforeStep injection (${budget} tokens) exceeds limit (${limit} tokens) — move some modules to stepTools [Pull].`,
  },
  {
    match: /^Поле (.+) должно быть JSON-объектом\.$/,
    replace: (_, path) => `Field ${path} must be a JSON object.`,
  },
  {
    match: /^Поле (.+) должно быть массивом\.$/,
    replace: (_, path) => `Field ${path} must be an array.`,
  },
  {
    match: /^Поле (.+) должно быть строкой\.$/,
    replace: (_, path) => `Field ${path} must be a string.`,
  },
  {
    match: /^Поле (.+) должно быть числом\.$/,
    replace: (_, path) => `Field ${path} must be a number.`,
  },
  {
    match: /^Поле (.+) должно быть целым числом\.$/,
    replace: (_, path) => `Field ${path} must be an integer.`,
  },
  {
    match: /^Поле (.+) должно быть булевым значением\.$/,
    replace: (_, path) => `Field ${path} must be a boolean.`,
  },
  {
    match: /^Поле (.+) не входит в допустимые значения enum\.$/,
    replace: (_, path) => `Field ${path} is not among allowed enum values.`,
  },
  {
    match: /^Отсутствует обязательное поле «(.+)»\.$/,
    replace: (_, key) => `Missing required field "${key}".`,
  },
  {
    match: /^Подключите ключ или OAuth для провайдера (.+)\.$/,
    replace: (_, label) => `Configure an API key or OAuth for provider ${label}.`,
  },
  {
    match: /^Добавьте и подключите MCP-сервер «(.+)»\.$/,
    replace: (_, name) => `Add and connect MCP server "${name}".`,
  },
  {
    match: /^MCP-сервер «(.+)» недоступен(: .*|\.)$/,
    replace: (_, name, tail) => `MCP server "${name}" is unavailable${tail}`,
  },
  {
    match: /^Граф сжатия: (.+)$/,
    replace: (_, id) => `Compressor graph: ${id}`,
  },
  {
    match: /^Сохраните граф-компрессор «(.+)» в библиотеке\.$/,
    replace: (_, id) => `Save compressor workflow "${id}" to the library.`,
  },
  {
    match: /^Дочерний граф: (.+)$/,
    replace: (_, id) => `Sub-workflow: ${id}`,
  },
  {
    match: /^Сохраните дочерний граф-агент «(.+)» в библиотеке\.$/,
    replace: (_, id) => `Save sub-workflow agent "${id}" to the library.`,
  },
  {
    match: /^Память \((.+)\): (.+)$/,
    replace: (_, backend, id) => `Memory (${backend}): ${id}`,
  },
  {
    match: /^Подключение памяти «(.+)» настроено для (.+), требуется (.+)\.$/,
    replace: (_, id, actual, req) =>
      `Memory connection "${id}" is configured for ${actual}, requires ${req}.`,
  },
  {
    match: /^Настройте подключение памяти «(.+)» \((.+)\)\.$/,
    replace: (_, id, backend) => `Configure memory connection "${id}" (${backend}).`,
  },
];
