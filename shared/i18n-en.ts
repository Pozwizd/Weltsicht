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

  // === server/tools.ts & server/memory-engine.ts ===
  'Допустимы только имена файлов .md, .txt, .json или .csv без путей и скрытых префиксов.':
    'Only .md, .txt, .json, or .csv filenames without paths or hidden prefixes are allowed.',
  'Каталог базы знаний недоступен.': 'Knowledge base directory is unavailable.',
  'Недопустимый путь к документу базы знаний.': 'Invalid path to knowledge base document.',
  'Символические ссылки и каталоги в базе знаний запрещены.':
    'Symbolic links and directories are forbidden in the knowledge base.',
  'Содержимое документа не должно быть пустым.': 'Document contents must not be empty.',
  'Размер документа превышает лимит 500 КБ.': 'Document size exceeds the 500 KB limit.',
  'Некорректный URL.': 'Invalid URL.',
  'Разрешены только публичные HTTPS-адреса.': 'Only public HTTPS URLs are allowed.',
  'URL не должен содержать учётные данные.': 'URL must not contain credentials.',
  'Обращение к локальным хостам запрещено.': 'Requests to local hosts are forbidden.',
  'Обращение к внутренним IP-диапазонам запрещено.': 'Requests to private IP ranges are forbidden.',
  'Адрес разрешается в локальную или недоступную сеть.':
    'Address resolves to a local or unreachable network.',
  '[обрезано до 64 КБ]': '[truncated to 64 KB]',
  'Показывает список файлов, доступных в локальной базе знаний проекта Weltsicht.':
    'Lists files available in the local Weltsicht project knowledge base.',
  'База знаний пока пуста.': 'Knowledge base is empty.',
  байт: 'bytes',
  'Читает содержимое указанного документа из локальной базы знаний по точному имени файла.':
    'Reads the contents of a specified document from the local knowledge base by exact filename.',
  'Ошибка чтения файла.': 'Error reading file.',
  'Загружает текстовое содержимое или JSON по публичной HTTPS-ссылке.':
    'Fetches text or JSON content from a public HTTPS URL.',
  'Не удалось загрузить страницу.': 'Failed to fetch page.',
  'Допустимы только безопасные имена .md файлов без подкаталогов.':
    'Only safe .md filenames without subdirectories are allowed.',
  'Файл Living Wiki не должен превышать 500 КБ.': 'Living Wiki file must not exceed 500 KB.',
  '# Инициализация памяти (onCycleBoot)': '# Memory Initialization (onCycleBoot)',
  Переменные: 'Variables',
  'Последние события': 'Recent events',
  '## Память шага (onBeforeStep · Push)': '## Step Memory (onBeforeStep · Push)',
  'Укажите непустой поисковый запрос.': 'Provide a non-empty search query.',
  'Совпадений в локальной базе и Wiki не найдено.': 'No matches found in the local knowledge base or Wiki.',
  'Хранилище опыта недоступно.': 'Experience store is unavailable.',
  'State & Ledger не подключён.': 'State & Ledger is not connected.',
  'State & Ledger недоступен.': 'State & Ledger is unavailable.',
  Сохранено: 'Saved',
  'Журнал raw_events пока пуст.': 'The raw_events ledger is currently empty.',
  'Living Wiki не подключена.': 'Living Wiki is not connected.',
  '(Wiki пуста)': '(Wiki is empty)',
  'Ошибка записи Wiki.': 'Error writing Wiki file.',
  'Reference RAG не подключён.': 'Reference RAG is not connected.',
  'Experiential Memory не подключена.': 'Experiential Memory is not connected.',
  'Релевантного опыта пока не найдено.': 'No relevant experiential memory found yet.',
  'Пользовательский Webhook памяти не подключён.': 'Custom memory webhook is not connected.',
  'Данных не найдено.': 'No data found.',
  'Сброс перед сжатием': 'Pre-compaction Flush',
  Итог: 'Outcome',
  '(пусто)': '(empty)',
  Шагов: 'Steps',
  Цикл: 'Cycle',
  'Завершение цикла': 'Cycle Complete',

  // === server/draft-generator.ts ===
  'Модель вернула ответ не в формате JSON.': 'Model returned a non-JSON response.',
  'Граф должен содержать от 1 до 150 узлов.': 'Graph must contain between 1 and 150 nodes.',
  'Некорректный список связей графа.': 'Invalid workflow link list.',
  'Каждый узел должен быть объектом.': 'Each node must be an object.',
  'State & Ledger (страховка)': 'State & Ledger (guard)',
  'Подключите провайдера (например, ChatGPT или API-ключ в .env), чтобы собрать граф по описанию.':
    'Connect a provider (e.g. ChatGPT or an API key in .env) to draft a workflow from description.',
  'Опишите задачу текстом от 1 до 10 000 символов.': 'Describe the task in text up to 10,000 characters.',
  'Модель не ответила.': 'Model did not respond.',
  'Модель вернула пустой ответ.': 'Model returned an empty response.',
  'Некорректный JSON графа.': 'Invalid workflow JSON.',

  // === server/http.ts ===
  'Файл превышает 5 МБ.': 'Payload exceeds 5 MB limit.',
  'Ожидался application/json.': 'Expected application/json content type.',
  'Некорректный JSON.': 'Invalid JSON.',
  'Метод не поддерживается.': 'Method not allowed.',
  'Некорректный путь.': 'Invalid path.',
  'Доступ к пути запрещён.': 'Path access forbidden.',
  'Каталог статических файлов не найден.': 'Static assets directory not found.',
  'Файл не найден.': 'File not found.',
  'API доступен только через локальный адрес.': 'API is only accessible via loopback address.',
  'Недопустимый источник запроса.': 'Forbidden request origin.',
  'API-маршрут не найден.': 'API route not found.',
  'Неизвестный провайдер.': 'Unknown provider.',
  'Некорректный ответ авторизации.': 'Invalid authorization response.',
  'Не указан вход для отмены.': 'Missing login ID to cancel.',
  'Укажите API-ключ.': 'Provide an API key.',
  'Укажите URL MCP-сервера.': 'Provide the MCP server URL.',
  'Поле headers должно быть объектом.': 'Field headers must be an object.',
  'Значения headers должны быть строками.': 'Header values must be strings.',
  'Укажите backend и url подключения памяти.': 'Provide memory connection backend and url.',
  'Укажите путь к рабочему каталогу (cwd).': 'Provide the working directory path (cwd).',
  'Укажите имя файла и текстовое содержимое документа.': 'Provide the filename and plain text content.',
  'Укажите название и выбранные узлы.': 'Provide a title and selected nodes.',
  'Некорректный граф приёма.': 'Invalid fragment workflow.',
  'Опишите задачу текстом.': 'Describe the task in plain text.',
  'Некорректная модель.': 'Invalid model.',
  'Некорректный граф.': 'Invalid workflow.',
  'Некорректная версия или идентификатор графа.': 'Invalid workflow version or ID.',
  'Некорректный номер версии графа.': 'Invalid workflow revision number.',
  'Ожидался массив cases.': 'Expected an array of cases.',
  'Укажите сохранённую версию графа.': 'Specify a saved workflow revision.',
  'Некорректное поле modelOverride.': 'Invalid modelOverride field.',
  'Укажите задачу, версию графа и уникальный requestId.':
    'Provide task input, workflow revision, and unique requestId.',
  'Укажите шаг, версию и requestId повтора.': 'Provide nodeId, revision, and unique replay requestId.',
  'Укажите запрос, решение и комментарий.': 'Provide approval requestId, decision, and note.',
  'Укажите входной текст хода сессии до 20 000 символов.':
    'Provide session turn input text up to 20,000 characters.',
  'Некорректный requestId.': 'Invalid requestId.',
  'Укажите текст сообщения.': 'Provide message text.',
  'Укажите номер записи (at) для форка.': 'Specify entry ID (at) to fork from.',
  'Укажите target EntryId и action (omit | replace).': 'Specify targetEntryId and action (omit | replace).',
  'Укажите approvalId и decision.': 'Provide approvalId and decision.',
  'Укажите идентификатор второй ветки (other).': 'Provide the second branch ID (other).',
  'Укажите идентификатор графа (workflowId).': 'Provide workflowId.',
  'Укажите входной текст (input).': 'Provide input text.',
  'Укажите входной текст (input) или payload.': 'Provide input text or payload.',
  'Укажите workflowId и входную задачу (input).': 'Provide workflowId and task input.',
  'Укажите числовой интервал (intervalMinutes).': 'Provide numeric intervalMinutes.',
  'Ошибка сервера исполнения.': 'Runtime server error.',

  // === server/runtime.ts, server/graph-engine.ts, server/sessions.ts ===
  'Контекст задачи': 'Task context',
  'ВАЖНО: Верни итоговый ответ СТРОГО в формате валидного JSON без пояснений вне JSON.':
    'IMPORTANT: Return your final response STRICTLY as valid JSON without commentary outside JSON.',
  'Схема ответа (JSON Schema)': 'Response Schema (JSON Schema)',
  'Для стратегии «Граф-компрессор» укажите ID сохранённого графа.':
    'For "Compressor Workflow" strategy, specify a saved workflow ID.',
  'Превышен лимит текста одного шага (100 000 символов).':
    'Step text size exceeded limit (100,000 characters).',
  'Превышен лимит текста шага (100 000 символов).': 'Step text size exceeded limit (100,000 characters).',
  'Не найдена сохранённая сессия AI-узла.': 'Saved AI Node session not found.',
  'Нет ответа модели': 'No model response',
  'Модель завершила шаг без текстового ответа.': 'Model finished the step without text output.',
  'Сжатие остановлено.': 'Compaction aborted.',
  'Ошибка сжатия контекста.': 'Context compaction failed.',
  'Граф-компрессор не найден. Сохраните его в библиотеке.':
    'Compressor workflow not found. Save it to the library first.',
  'Некорректный граф-компрессор.': 'Invalid compressor workflow.',
  'Граф-компрессор не может содержать узлы подтверждения человеком.':
    'Compressor workflow cannot contain human approval nodes.',
  'Граф-компрессор остановлен.': 'Compressor workflow aborted.',
  'Граф-компрессор завершился без текстового резюме.': 'Compressor workflow finished without a summary text.',
  'Превышен лимит: 200 исполненных шагов за запуск.': 'Execution limit exceeded: 200 executed steps per run.',
  'Превышен лимит: 200 шагов за запуск.': 'Execution limit exceeded: 200 steps per run.',
  'Шаг остановлен.': 'Step aborted.',
  'Ошибка шага.': 'Step failed.',
  'Невозможно разрешить зависимости графа.': 'Unable to resolve workflow dependencies.',
  'Достигнуто стоп-условие агента по ответу.': 'Agent response stop condition reached.',
  'Потерян сохранённый запрос подтверждения.': 'Persisted approval request lost.',
  'Запрос подтверждения уже закрыт.': 'Approval request already closed.',
  'Срок ответа истёк.': 'Approval timeout expired.',
  'Ожидание остановлено.': 'Wait aborted.',
  'Наблюдение за подтверждением закрыто.': 'Approval watch closed.',
  'Запрос подтверждения изменился.': 'Approval request changed.',
  Комментарий: 'Note',
  'Выбранный шаг отсутствует в снимке запуска или текущем графе.':
    'Selected step is missing from the parent run snapshot or current graph.',
  'Запуск не найден.': 'Run not found.',
  'Некорректная модель переопределения прогона.': 'Invalid run modelOverride.',
  'Этот идентификатор запуска уже использован с другими данными.':
    'This requestId was already used with a different payload.',
  'Сначала сохраните граф.': 'Save the workflow first.',
  'Версия графа изменилась. Сохраните текущий черновик.':
    'Workflow revision changed. Save your current draft first.',
  'Закреплённая версия графа не найдена в истории.': 'Pinned workflow revision not found in history.',
  'Исходный запуск не найден.': 'Source run not found.',
  'Дождитесь завершения или остановите исходный запуск.':
    'Wait for the source run to finish or abort it first.',
  'Для повтора используется исходная задача.': 'Replay must use the original task input.',
  'Повтор недоступен.': 'Replay unavailable.',
  'Подключите ChatGPT через настройки OpenAI или задайте OPENAI_API_KEY в серверном .env.':
    'Connect ChatGPT via OpenAI settings or set OPENAI_API_KEY in server .env.',
  'Добавьте ANTHROPIC_API_KEY в серверный .env.': 'Set ANTHROPIC_API_KEY in server .env.',
  'Укажите входной текст до 20 000 символов.': 'Provide input text up to 20,000 characters.',
  'Нельзя вызвать граф с интерактивным подтверждением без таймаута как инструмент.':
    'Cannot call a workflow with unlimited-timeout approval as a tool.',
  '(пустой результат)': '(empty result)',
  'Сохранённые графы-агенты Weltsicht': 'Saved Weltsicht Sub-workflows',
  'Укажите сохранённый граф для запуска хода сессии.': 'Specify a saved workflow for the session turn.',
  'Некорректный адрес API (slug).': 'Invalid API endpoint slug.',
  'Опубликованный endpoint не найден.': 'Published endpoint not found.',
  'Опубликованный endpoint временно отключён.': 'Published endpoint is temporarily disabled.',
  'Требуется корректный Bearer-токен в заголовке Authorization.':
    'A valid Bearer token is required in the Authorization header.',
  'Некорректный идентификатор запроса (requestId).': 'Invalid requestId.',
  'Связанный граф не найден.': 'Linked workflow not found.',
  'Событие отфильтровано условием webhook-триггера.': 'Event filtered out by webhook trigger.',
  'Этот запланированный запуск уже выполняется.': 'This scheduled run is already in progress.',
  'Расписание не найдено.': 'Schedule not found.',
  'Ошибка запуска по расписанию.': 'Scheduled execution failed.',
  'Некорректный идентификатор графа.': 'Invalid workflow ID.',
  'Граф не найден.': 'Workflow not found.',
  'Некорректный тип памяти.': 'Invalid memory type.',
  'Некорректный тип сжатия.': 'Invalid compaction type.',
  'Связанный граф сессии не найден.': 'Linked session workflow not found.',
  'Некорректный приём.': 'Invalid fragment.',
  'Сохранено 200 приёмов. Удалите ненужные.': 'Limit of 200 saved fragments reached. Delete unused ones.',
  'Граф изменён в другой вкладке. Откройте сохранённую версию или экспортируйте свой черновик.':
    'Workflow modified in another tab. Open the saved version or export your draft.',
  'Граф изменён в другой вкладке. Обновите историю перед откатом.':
    'Workflow modified in another tab. Refresh history before restoring.',
  'Указанная версия графа не найдена в истории.': 'Specified revision not found in history.',
  'Сначала остановите активный запуск этого графа.': 'Abort the active run of this workflow first.',
  'Некорректный идентификатор расписания.': 'Invalid schedule ID.',
  'Интервал должен быть от 1 до 10080 минут.': 'Interval must be between 1 and 10080 minutes.',
  'Дни недели должны быть числами от 0 до 6.': 'Active days must be integers between 0 and 6.',
  'Укажите оба часа активного окна (начало и конец).':
    'Specify both start and end hours for the active window.',
  'Максимум запусков расписания должен быть от 1 до 10000.': 'Schedule maxRuns must be between 1 and 10000.',
  'Лимит ошибок подряд должен быть от 1 до 20.': 'Consecutive failure limit must be between 1 and 20.',
  'Условие авто-остановки расписания не должно превышать 500 символов.':
    'Schedule auto-stop condition must not exceed 500 characters.',
  'Некорректный оператор авто-остановки расписания.': 'Invalid schedule auto-stop operator.',
  'Некорректное регулярное выражение авто-остановки расписания.': 'Invalid schedule auto-stop regex.',
  'Нельзя создать расписание для графа с узлом подтверждения без таймаута.':
    'Cannot schedule a workflow containing an unlimited-timeout approval node.',
  'Достигнут лимит 100 расписаний.': 'Limit of 100 schedules reached.',
  'Это расписание привязано к другому графу.': 'This schedule belongs to a different workflow.',
  'Сервер исполнения завершает работу.': 'Runtime server is shutting down.',
  'Некорректный адрес API (slug): используйте 2–64 латинских символа, цифры, дефис или подчёркивание.':
    'Invalid slug: use 2-64 lowercase letters, digits, hyphens, or underscores.',
  'Некорректный номер закреплённой версии графа.': 'Invalid pinned workflow revision.',
  'Условие webhook-триггера не должно превышать 500 символов.':
    'Webhook trigger condition must not exceed 500 characters.',
  'Некорректный оператор webhook-триггера.': 'Invalid webhook trigger operator.',
  'Некорректное регулярное выражение webhook-триггера.': 'Invalid webhook trigger regex.',
  'Шаблон входа webhook не должен превышать 4000 символов.':
    'Webhook input template must not exceed 4000 characters.',
  'Нельзя опубликовать HTTP API для графа с узлом подтверждения без таймаута.':
    'Cannot publish HTTP API for a workflow with an unlimited-timeout approval node.',
  'Этот адрес API (slug) уже занят другим графом.': 'This API slug is already claimed by another workflow.',
  'Запуск не найден для этого опубликованного API.': 'Run not found for this published API endpoint.',
  'Локальный HTTP API и Streamable HTTP MCP опубликованных графов Weltsicht.':
    'Local HTTP API and Streamable HTTP MCP for published Weltsicht workflows.',
  'Допускается до 20 тестовых случаев в наборе.': 'Maximum 20 test cases allowed per eval suite.',
  'Некорректный тестовый случай.': 'Invalid eval test case.',
  'Указанная версия графа не найдена. Сохраните текущий черновик.':
    'Specified workflow revision not found. Save your current draft.',
  'Пакетная проверка невозможна для графов с узлом подтверждения человеком без таймаута.':
    'Batch eval cannot run on workflows with an unlimited-timeout approval node.',
  'Добавьте хотя бы один тестовый случай перед запуском проверки.':
    'Add at least one test case before running evals.',
  'LLM-судья не смог оценить ответ.': 'LLM judge failed to evaluate the response.',
  'LLM-судья вернул пустой ответ.': 'LLM judge returned an empty response.',
  'LLM-судья вернул некорректный JSON.': 'LLM judge returned invalid JSON.',
  'LLM-судья должен вернуть JSON-объект {"pass":boolean,"reason":string}.':
    'LLM judge must return a JSON object {"pass":boolean,"reason":string}.',
  'Получен пустой ответ.': 'Empty response received.',
  'Не прошёл оценку LLM-судьи.': 'Failed LLM judge evaluation.',
  'Текст слишком длинный.': 'Text is too long.',
  'Для этого запроса уже сохранён другой ответ.':
    'A different decision is already recorded for this approval request.',
  'Комментарий слишком длинный.': 'Note is too long.',

  // === server/sessions.ts ===
  'Новая сессия': 'New Session',
  форк: 'fork',
  Прочитаны: 'Read',
  Изменены: 'Modified',
  '[Сжатие: prune_tools]': '[Compaction: prune_tools]',
  Указания: 'Instructions',
  Ошибка: 'Error',
  '## Цели и ограничения': '## Goals & Constraints',
  '- Нет явных пользовательских целей.': '- No explicit user goals recorded.',
  '## Прочитанные и изменённые файлы': '## Read & Modified Files',
  '- Файлы не затрагивались.': '- No files touched.',
  '## Ключевые результаты': '## Key Outcomes',
  '- Промежуточных итогов нет.': '- No intermediate outcomes.',
  '## Дополнительные указания': '## Additional Instructions',
  '[Сводка сессии]': '[Session Summary]',
  '[Фокус сжатия]': '[Compaction Focus]',
  '[Пустой срез истории]': '[Empty history slice]',
  'Рабочий каталог (cwd) сессии не задан.': 'Session working directory (cwd) is not configured.',
  'Вызов инструмента отклонён пользователем.': 'Tool call rejected by user.',
  'Ожидает подтверждения пользователя (активная сессия недоступна).':
    'Awaiting user approval (active session unavailable).',
  'Не выбран граф-компрессор для сжатия контекста.':
    'No compressor workflow selected for context compaction.',
  'Исполнитель графа-компрессора недоступен.': 'Compressor workflow runner is unavailable.',
  'Некорректный путь рабочего каталога (cwd).': 'Invalid working directory path (cwd).',
  'Некорректный список инструментов сессии.': 'Invalid session tools list.',
  'Некорректная политика инструментов (ожидалось confirm или auto).':
    'Invalid tool policy (expected confirm or auto).',
  'Список правил инструментов должен содержать до 50 записей.':
    'Tool rules list may contain at most 50 rules.',
  'Некорректное правило политики инструментов.': 'Invalid tool policy rule.',
  'Некорректное имя инструмента в правиле.': 'Invalid tool name in policy rule.',
  'Действие правила должно быть allow, confirm или deny.': 'Rule effect must be allow, confirm, or deny.',
  'Некорректный паттерн правила (до 300 символов).': 'Invalid rule pattern (up to 300 characters).',
  'Некорректный или дублирующийся идентификатор правила.': 'Invalid or duplicate rule ID.',
  'Некорректная глубина рассуждений.': 'Invalid thinking level.',
  'Некорректный режим инструментов сессии.': 'Invalid session tool execution mode.',
  'Лимит раундов инструментов (maxTurns) должен быть от 0 до 50.':
    'Tool turn limit (maxTurns) must be between 0 and 50.',
  'Некорректный идентификатор сессии.': 'Invalid session ID.',
  'Сессия не найдена.': 'Session not found.',
  'Связанная беседа сессии не найдена.': 'Linked session conversation not found.',
  'Укажите модель.': 'Specify a model.',
  'Укажите текст сообщения до 50 000 символов.': 'Provide message text up to 50,000 characters.',
  'Некорректный режим доставки сообщения.': 'Invalid message delivery mode.',
  'Сессия уже выполняет запрос.': 'Session is already processing a request.',
  'Укажите корректный идентификатор записи (at) для ветвления.':
    'Provide a valid entry ID (at) to fork from.',
  'Укажите корректный target EntryId.': 'Provide a valid targetEntryId.',
  'Допустимы действия omit или replace.': 'Allowed actions are omit or replace.',
  'Для действия replace укажите заменяющий текст.': 'Provide replacement text for replace action.',
  'Целевая запись не найдена в активном контексте.': 'Target entry not found in active context.',
  'Выберите сохранённый граф-компрессор для сжатия контекста.':
    'Select a saved compressor workflow for context compaction.',
  'Запрос подтверждения инструмента уже закрыт или устарел.':
    'Tool approval request already closed or expired.',
  'Некорректное решение по инструменту.': 'Invalid tool approval decision.',
  'Некорректный идентификатор ветки сессии.': 'Invalid session branch ID.',
  'Выберите две разные ветки сессии для сравнения.': 'Select two different session branches to compare.',

  // === server/auth, credentials, extensions, mcp-bridge, memory-connections, published-mcp, cli ===
  'Не удалось определить владельца хранилища авторизации.': 'Failed to determine credential store owner.',
  'Повреждено локальное хранилище авторизации.': 'Local credential store is corrupted.',
  'Хранилище авторизации занято другим процессом.': 'Credential store is locked by another process.',
  'Укажите рабочий каталог (cwd) для загрузки расширений.':
    'Provide working directory (cwd) to load extensions.',
  'Не удалось прочитать каталог расширений рабочего пространства.':
    'Failed to read workspace extensions directory.',
  'Путь расширения выходит за пределы .weltsicht/extensions.':
    'Extension path escapes .weltsicht/extensions.',
  'Модуль должен экспортировать расширение Pi Durable с полем name.':
    'Module must export a Pi Durable extension with a name field.',
  'Ошибка загрузки расширения.': 'Extension load failed.',
  'Некорректный URL MCP-сервера.': 'Invalid MCP server URL.',
  'URL MCP-сервера не должен содержать учётные данные.': 'MCP server URL must not contain credentials.',
  'HTTP для MCP разрешён только для локального адреса (127.0.0.1 или localhost).':
    'Plain HTTP for MCP is only allowed on 127.0.0.1 or localhost.',
  'Поддерживаются только HTTPS или локальные HTTP MCP-серверы.':
    'Only HTTPS or local HTTP MCP servers are supported.',
  'Пустой SSE-ответ MCP-сервера.': 'Empty SSE response from MCP server.',
  'Некорректный JSON-RPC ответ MCP-сервера.': 'Invalid JSON-RPC response from MCP server.',
  'Конфигурация MCP должна быть JSON-объектом.': 'MCP config must be a JSON object.',
  'Поле servers в конфигурации MCP должно быть объектом.': 'MCP config servers field must be an object.',
  'Ошибка вызова MCP-инструмента.': 'MCP tool call failed.',
  'Не удалось подключиться к MCP-серверу.': 'Failed to connect to MCP server.',
  'Ошибка чтения конфигурации MCP.': 'Error reading MCP configuration.',
  'Некорректная конфигурация MCP.': 'Invalid MCP configuration.',
  'Недопустимое имя MCP-сервера (1–40 символов: латиница, цифры, _ или -).':
    'Invalid MCP server name (1-40 chars: letters, digits, _, or -).',
  'Допускается не более 20 заголовков авторизации.': 'At most 20 authorization headers allowed.',
  'Некорректное имя HTTP-заголовка.': 'Invalid HTTP header name.',
  'Некорректное значение HTTP-заголовка.': 'Invalid HTTP header value.',
  'Достигнут лимит 30 MCP-серверов.': 'Limit of 30 MCP servers reached.',
  'Недопустимое имя MCP-сервера.': 'Invalid MCP server name.',
  'MCP-сервер не найден.': 'MCP server not found.',
  'Некорректный URL подключения памяти.': 'Invalid memory connection URL.',
  'HTTP(S) URL подключения памяти не должен содержать учётные данные.':
    'HTTP(S) memory connection URL must not contain credentials.',
  'HTTP для подключения памяти разрешён только на 127.0.0.1 или localhost.':
    'Plain HTTP for memory connections is only allowed on 127.0.0.1 or localhost.',
  'Поддерживаются только HTTPS, локальный HTTP (127.0.0.1/localhost) или postgres:// DSN.':
    'Only HTTPS, local HTTP (127.0.0.1/localhost), or postgres:// DSN are supported.',
  'Конфигурация подключений памяти должна быть JSON-объектом.':
    'Memory connections config must be a JSON object.',
  'Поле connections должно быть объектом.': 'Field connections must be an object.',
  'ID подключения памяти: используйте 1–80 символов [a-zA-Z0-9_-].':
    'Memory connection ID: use 1-80 chars [a-zA-Z0-9_-].',
  'Укажите корректный внешний backend памяти.': 'Specify a valid external memory backend.',
  'Укажите URL или DSN подключения (до 500 символов).':
    'Provide connection URL or DSN (up to 500 characters).',
  'Некорректный URL подключения.': 'Invalid connection URL.',
  'Достигнут лимит 30 подключений памяти.': 'Limit of 30 memory connections reached.',
  'Неожиданный адрес авторизации OpenAI.': 'Unexpected OpenAI authorization URL.',
  'Провайдер OpenAI не поддерживает вход через ChatGPT.':
    'OpenAI provider does not support ChatGPT OAuth login.',
  'Подготовка входа в ChatGPT…': 'Preparing ChatGPT sign-in…',
  'Время входа истекло.': 'Sign-in timed out.',
  'Завершите вход и разрешите использование плана ChatGPT в окне OpenAI.':
    'Complete sign-in and allow ChatGPT subscription access in the OpenAI window.',
  'Завершение авторизации…': 'Completing authorization…',
  'Не предоставлено разрешение на использование подписки ChatGPT.':
    'Permission to use ChatGPT subscription was not granted.',
  'ChatGPT подключён. AI-узлы OpenAI используют вашу подписку.':
    'ChatGPT connected. OpenAI AI Nodes will use your subscription.',
  'Вход отменён или время ожидания истекло.': 'Sign-in cancelled or timed out.',
  'Порт 1455 занят другим входом. Завершите его и повторите попытку.':
    'Port 1455 is busy with another sign-in flow. Finish it and try again.',
  'Не удалось подключить ChatGPT. Повторите вход и предоставьте доступ к использованию плана.':
    'Failed to connect ChatGPT. Retry sign-in and allow subscription access.',
  'Вход завершён.': 'Sign-in finished.',
  'Ввод отменён.': 'Input cancelled.',
  'Если возврат не сработал, вставьте полный адрес localhost из адресной строки окна OpenAI.':
    'If redirect did not complete, paste the full localhost URL from the OpenAI window address bar.',
  'Этот запрос ввода уже завершён. Обновите статус входа.':
    'This input prompt already completed. Refresh login status.',
  'Укажите корректный ответ авторизации.': 'Provide a valid authorization response.',
  'Неожиданный адрес авторизации провайдера.': 'Unexpected provider authorization URL.',
  'Укажите корректный API-ключ.': 'Provide a valid API key.',
  'актуальная версия': 'latest revision',
  'Входная задача или запрос для графа-агента.': 'Input task or query for the workflow agent.',
  'Опциональный JSON-объект события webhook.': 'Optional webhook event JSON object.',
  'Ожидался корректный JSON-RPC 2.0 запрос.': 'Expected a valid JSON-RPC 2.0 request.',
  'Ожидался JSON-RPC 2.0 запрос с полем method.': 'Expected a JSON-RPC 2.0 request with method.',
  'Укажите имя инструмента в params.name.': 'Specify tool name in params.name.',
  'Параметр arguments должен быть JSON-объектом.': 'Parameter arguments must be a JSON object.',
  'Укажите строковый параметр arguments.input или arguments.payload.':
    'Provide string arguments.input or arguments.payload.',
  'Укажите входную задачу через --input "<текст>" или --input-file <path>.':
    'Specify input task via --input "<text>" or --input-file <path>.',
  'Граф содержит узел «Подтверждение» без таймаута — интерактивное подтверждение недоступно в headless-режиме.':
    'Workflow contains an Approval node without timeout — interactive approval is unavailable in headless mode.',
  'Интерактивное подтверждение инструмента недоступно в headless-режиме (используйте --approve-all или правило allow).':
    'Interactive tool approval is unavailable in headless mode (use --approve-all or an allow rule).',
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

  // === server/ CLI, runtime, sessions, tools, MCP, auth patterns ===
  {
    match: /^Документ «(.+)» не найден\.$/,
    replace: (_, name) => `Document "${name}" not found.`,
  },
  {
    match: /^Документ «(.+)» недоступен\.$/,
    replace: (_, name) => `Document "${name}" is unavailable.`,
  },
  {
    match: /^Документ «(.+)» превышает 500 КБ\.$/,
    replace: (_, name) => `Document "${name}" exceeds 500 KB.`,
  },
  {
    match: /^Достигнут лимит базы знаний: (\d+) файлов\.$/,
    replace: (_, max) => `Knowledge base limit reached: ${max} files.`,
  },
  {
    match: /^Ошибка загрузки: HTTP (.+)$/,
    replace: (_, status) => `Fetch error: HTTP ${status}`,
  },
  {
    match: /^# Living Wiki \((.+)\)\n- \[hot\]\(hot\.md\) — актуальная сводка проекта$/,
    replace: (_, label) => `# Living Wiki (${label})\n- [hot](hot.md) — live project summary`,
  },
  {
    match: /^Файл (.+) обновлён \((\d+) символов\)\.$/,
    replace: (_, name, len) => `File ${name} updated (${len} characters).`,
  },
  {
    match: /^Подключение(?: RAG)? «(.+)» не настроено\.$/,
    replace: (_, id) => `Connection "${id}" is not configured.`,
  },
  {
    match: /^Сохранено в Webhook \((.+)\)\.$/,
    replace: (_, id) => `Saved to Webhook (${id}).`,
  },
  {
    match: /^Не удалось отправить запись в Webhook \((.+)\)\.$/,
    replace: (_, id) => `Failed to send entry to Webhook (${id}).`,
  },
  {
    match: /^RAG-сервер (.+) не вернул результатов или недоступен\.$/,
    replace: (_, id) => `RAG server ${id} returned no results or is unavailable.`,
  },
  {
    match: /^Факт сохранён в ([^ ]+) \((.+)\)\.$/,
    replace: (_, backend, id) => `Fact saved to ${backend} (${id}).`,
  },
  {
    match: /^Факт сохранён в локальный банк опыта «(.+)»\.$/,
    replace: (_, bankId) => `Fact saved to local experience bank "${bankId}".`,
  },
  {
    match: /^\(переменная «(.+)» не задана\)$/,
    replace: (_, key) => `(variable "${key}" is not set)`,
  },
  {
    match: /^Страница Wiki «(.+)» не найдена\.$/,
    replace: (_, path) => `Wiki page "${path}" not found.`,
  },
  {
    match: /^Повторяющийся идентификатор узла: (.+)$/,
    replace: (_, id) => `Duplicate node ID: ${id}`,
  },
  {
    match: /^Неизвестный тип узла: (.+)$/,
    replace: (_, type) => `Unknown node type: ${type}`,
  },
  {
    match: /^Не удалось собрать корректный граф: (.+)$/,
    replace: (_, details) => `Failed to build a valid workflow: ${details}`,
  },
  {
    match: /^Достигнут общий лимит циклов агента \((\d+)\)\.$/,
    replace: (_, max) => `Global agent loop limit reached (${max}).`,
  },
  {
    match: /^Достигнут лимит итераций цикла \((\d+)\) в узле «(.+)»\.$/,
    replace: (_, limit, label) => `Loop iteration limit (${limit}) reached at node "${label}".`,
  },
  {
    match: /^Достигнут лимит времени работы агента \((\d+) с\)\.$/,
    replace: (_, sec) => `Agent duration limit reached (${sec}s).`,
  },
  {
    match: /^Достигнут бюджет токенов агента \((\d+) \/ (\d+)\)\.$/,
    replace: (_, used, max) => `Agent token budget reached (${used} / ${max}).`,
  },
  {
    match: /^Превышен лимит ошибок инструментов \((\d+) \/ (\d+)\)\.$/,
    replace: (_, errs, max) => `Agent tool error limit exceeded (${errs} / ${max}).`,
  },
  {
    match: /^Превышен лимит раундов инструментов AI-узла \(maxTurns: (.+)\)\.$/,
    replace: (_, limit) => `AI Node tool turn limit exceeded (maxTurns: ${limit}).`,
  },
  {
    match: /^Ответ AI-узла нарушает JSON-контракт: (.+)$/,
    replace: (_, err) => `AI Node response violates JSON contract: ${err}`,
  },
  {
    match: /^Ответ AI-узла не прошёл проверку onYield \((.+)\)\.$/,
    replace: (_, cond) => `AI Node output failed onYield check (${cond}).`,
  },
  {
    match:
      /^Ответ нарушает требуемый JSON-формат \((.+)\)\. Верни ТОЛЬКО исправленный валидный JSON без комментариев\.$/,
    replace: (_, err) =>
      `Response violates the required JSON format (${err}). Return ONLY valid corrected JSON with no commentary.`,
  },
  {
    match: /^Ответ не прошёл проверку условия \((.+)\)\. Исправь ответ с учётом этого требования\.$/,
    replace: (_, cond) =>
      `Response failed output check (${cond}). Revise your response to satisfy this requirement.`,
  },
  {
    match: /^Шаг завершён: (.+)$/,
    replace: (_, status) => `Step ended with status: ${status}`,
  },
  {
    match: /^Неизвестный провайдер: (.+)\.$/,
    replace: (_, p) => `Unknown provider: ${p}.`,
  },
  {
    match: /^Настройте доступ для провайдера (.+) \(API-ключ в \.env или OAuth\)\.$/,
    replace: (_, p) => `Configure credentials for provider ${p} (API key in .env or OAuth).`,
  },
  {
    match: /^Обнаружен рекурсивный вызов графа-агента \((.+)\)\.$/,
    replace: (_, chain) => `Recursive sub-workflow call detected (${chain}).`,
  },
  {
    match: /^Превышена максимальная глубина вложенных графов-агентов \((\d+)\)\.$/,
    replace: (_, max) => `Maximum nested sub-workflow depth exceeded (${max}).`,
  },
  {
    match: /^Дочерний граф «(.+)» не найден\.$/,
    replace: (_, id) => `Sub-workflow "${id}" not found.`,
  },
  {
    match: /^Дочерний граф «(.+)» завершился со статусом (.+)\.$/,
    replace: (_, id, status) => `Sub-workflow "${id}" ended with status ${status}.`,
  },
  {
    match: /^Ошибка запуска дочернего графа «(.+)»\.$/,
    replace: (_, id) => `Failed to run sub-workflow "${id}".`,
  },
  {
    match: /^Запустить сохранённый граф Weltsicht «(.+)» \(узлов: (\d+)\)\.$/,
    replace: (_, title, count) => `Run saved Weltsicht workflow "${title}" (${count} nodes).`,
  },
  {
    match: /^Путь выходит за пределы рабочего каталога сессии \((.+)\)\.$/,
    replace: (_, cwd) => `Path escapes session working directory (${cwd}).`,
  },
  {
    match: /^Изменённый путь выходит за пределы рабочего каталога \((.+)\)\.$/,
    replace: (_, cwd) => `Edited path escapes working directory (${cwd}).`,
  },
  {
    match: /^Вызов (.+) запрещён правилом политики(.*)$/,
    replace: (_, tool, note) => `Call to ${tool} is denied by policy rule${note}`,
  },
  {
    match: /^Рабочий каталог \(cwd\) не существует(?: или не является папкой)?: (.+)$/,
    replace: (_, dir) => `Working directory (cwd) does not exist or is not a directory: ${dir}`,
  },
  {
    match: /^(.+) должен быть целым числом от 0 до 23\.$/,
    replace: (_, label) => `${label} must be an integer between 0 and 23.`,
  },
  {
    match: /^Кейс (\d+): укажите входной текст до 20 000 символов\.$/,
    replace: (_, n) => `Case ${n}: provide input text up to 20,000 characters.`,
  },
  {
    match: /^Кейс (\d+): неизвестный тип проверки\.$/,
    replace: (_, n) => `Case ${n}: unknown assertion type.`,
  },
  {
    match: /^Кейс (\d+): ожидаемое значение превышает 8000 символов\.$/,
    replace: (_, n) => `Case ${n}: expected value exceeds 8000 characters.`,
  },
  {
    match: /^Кейс (\d+): укажите ожидаемое значение или критерий проверки\.$/,
    replace: (_, n) => `Case ${n}: provide expected value or evaluation rubric.`,
  },
  {
    match: /^Кейс (\d+): регулярное выражение не должно превышать 500 символов\.$/,
    replace: (_, n) => `Case ${n}: regex must not exceed 500 characters.`,
  },
  {
    match: /^Кейс (\d+): некорректное регулярное выражение\.$/,
    replace: (_, n) => `Case ${n}: invalid regular expression.`,
  },
  {
    match: /^Кейс (\d+): JSON Schema должна быть корректным JSON-объектом\.$/,
    replace: (_, n) => `Case ${n}: JSON Schema must be a valid JSON object.`,
  },
  {
    match: /^Кейс (\d+): лимит токенов должен быть от 1 до 10 000 000\.$/,
    replace: (_, n) => `Case ${n}: token limit must be between 1 and 10,000,000.`,
  },
  {
    match: /^Кейс (\d+): лимит длительности должен быть от 1 до 3 600 000 мс\.$/,
    replace: (_, n) => `Case ${n}: duration limit must be between 1 and 3,600,000 ms.`,
  },
  {
    match: /^Кейс (\d+): некорректный провайдер LLM-судьи\.$/,
    replace: (_, n) => `Case ${n}: invalid LLM judge provider.`,
  },
  {
    match: /^Кейс (\d+): имя модели LLM-судьи превышает 150 символов\.$/,
    replace: (_, n) => `Case ${n}: LLM judge model name exceeds 150 characters.`,
  },
  {
    match: /^Подключите провайдера (.+) для оценки LLM-судьи\.$/,
    replace: (_, p) => `Configure provider ${p} for LLM judge evaluation.`,
  },
  {
    match: /^Запуск завершился со статусом (.+)\.$/,
    replace: (_, status) => `Run finished with status ${status}.`,
  },
  {
    match: /^Ответ не удовлетворяет правилу «(.+)»\.$/,
    replace: (_, assertion) => `Output failed assertion "${assertion}".`,
  },
  {
    match: /^Превышен бюджет токенов кейса \((\d+) > (\d+)\)\.$/,
    replace: (_, used, max) => `Case token budget exceeded (${used} > ${max}).`,
  },
  {
    match: /^Превышен лимит времени кейса \((\d+) мс > (\d+) мс\)\.$/,
    replace: (_, used, max) => `Case duration limit exceeded (${used} ms > ${max} ms).`,
  },
  {
    match: /^Имя расширения "(.+)" зарезервировано системой\.$/,
    replace: (_, name) => `Extension name "${name}" is reserved by the system.`,
  },
  {
    match: /^Расширение "(.+)" уже загружено из другого файла\.$/,
    replace: (_, name) => `Extension "${name}" is already loaded from another file.`,
  },
  {
    match: /^Инструмент "(.+)" конфликтует с системным инструментом\.$/,
    replace: (_, tool) => `Tool "${tool}" conflicts with a built-in tool.`,
  },
  {
    match: /^Недопустимое имя MCP-сервера: (.+)$/,
    replace: (_, name) => `Invalid MCP server name: ${name}`,
  },
  {
    match: /^Некорректное описание MCP-сервера «(.+)»\.$/,
    replace: (_, name) => `Invalid MCP server definition "${name}".`,
  },
  {
    match: /^Некорректные headers для MCP-сервера «(.+)»\.$/,
    replace: (_, name) => `Invalid headers for MCP server "${name}".`,
  },
  {
    match: /^MCP-сервер ([^ ]+) \((\d+) инстр\.\)$/,
    replace: (_, name, count) => `MCP server ${name} (${count} tools)`,
  },
  {
    match: /^Инструменты MCP-сервера «(.+)» \((.+)\)\.$/,
    replace: (_, name, url) => `Tools of MCP server "${name}" (${url}).`,
  },
  {
    match: /^Протокол (.+) поддерживается только для PostgreSQL \/ pgvector\.$/,
    replace: (_, proto) => `Protocol ${proto} is only supported for PostgreSQL / pgvector.`,
  },
  {
    match: /^Недопустимый ID подключения памяти: (.+)$/,
    replace: (_, id) => `Invalid memory connection ID: ${id}`,
  },
  {
    match: /^Некорректное описание подключения памяти «(.+)»\.$/,
    replace: (_, id) => `Invalid memory connection definition "${id}".`,
  },
  {
    match: /^Неизвестный backend памяти для «(.+)»\.$/,
    replace: (_, id) => `Unknown memory backend for "${id}".`,
  },
  {
    match: /^Подключение памяти «(.+)» не найдено\.$/,
    replace: (_, id) => `Memory connection "${id}" not found.`,
  },
  {
    match: /^Провайдер (.+) не поддерживает OAuth-вход\.$/,
    replace: (_, p) => `Provider ${p} does not support OAuth sign-in.`,
  },
  {
    match: /^Провайдер (.+) не поддерживает авторизацию по API-ключу\.$/,
    replace: (_, p) => `Provider ${p} does not support API key authentication.`,
  },
  {
    match: /^Подготовка входа в (.+)…$/,
    replace: (_, label) => `Preparing sign-in for ${label}…`,
  },
  {
    match: /^Завершите вход в окне (.+)\.$/,
    replace: (_, label) => `Complete sign-in in the ${label} window.`,
  },
  {
    match: /^Откройте страницу авторизации и введите код (.+)\.$/,
    replace: (_, code) => `Open the authorization page and enter code ${code}.`,
  },
  {
    match: /^(.+) подключён\.$/,
    replace: (_, label) => `${label} connected.`,
  },
  {
    match: /^Не удалось подключить (.+)\. Повторите попытку\.$/,
    replace: (_, label) => `Failed to connect ${label}. Please try again.`,
  },
  {
    match: /^Запустить опубликованный граф Weltsicht «(.+)» \((.+)\)\.$/,
    replace: (_, title, ver) => `Run published Weltsicht workflow "${title}" (${ver}).`,
  },
  {
    match: /^Инструмент «(.+)» не найден на этом MCP endpoint \(доступен «(.+)»\)\.$/,
    replace: (_, tool, avail) => `Tool "${tool}" not found on this MCP endpoint (available: "${avail}").`,
  },
  {
    match: /^Опубликованный граф завершился со статусом (.+)\.$/,
    replace: (_, status) => `Published workflow ended with status ${status}.`,
  },
  {
    match: /^Метод MCP не поддерживается: (.+)$/,
    replace: (_, method) => `Unsupported MCP method: ${method}`,
  },
  {
    match: /^Неизвестная команда "(.+)"\. Ожидается: run, validate или export\.$/,
    replace: (_, cmd) => `Unknown command "${cmd}". Expected: run, validate, or export.`,
  },
  {
    match: /^Флаг (.+) требует значение\.$/,
    replace: (_, flag) => `Flag ${flag} requires a value.`,
  },
  {
    match: /^Неизвестный флаг "(.+)"\.$/,
    replace: (_, flag) => `Unknown flag "${flag}".`,
  },
  {
    match: /^Лишний позиционный аргумент: "(.+)"\.$/,
    replace: (_, arg) => `Unexpected positional argument: "${arg}".`,
  },
  {
    match: /^Неизвестный шаблон "(.+)"\. Доступны: (.+)\.$/,
    replace: (_, kind, avail) => `Unknown template "${kind}". Available: ${avail}.`,
  },
  {
    match: /^Не удалось прочитать файл "(.+)": (.+)$/,
    replace: (_, path, msg) => `Failed to read file "${path}": ${msg}`,
  },
  {
    match: /^Файл "(.+)" содержит некорректный JSON\.$/,
    replace: (_, path) => `File "${path}" contains invalid JSON.`,
  },
  {
    match: /^Укажите <target> для команды (.+)\.$/,
    replace: (_, cmd) => `Specify <target> for the ${cmd} command.`,
  },
  {
    match: /^OK: (.+) \((\d+) узлов\)$/,
    replace: (_, title, count) => `OK: ${title} (${count} nodes)`,
  },
  {
    match: /^Экспортировано расширение pi\.dev: (.+)$/,
    replace: (_, path) => `Exported pi.dev extension: ${path}`,
  },
  {
    match: /^Не удалось прочитать файл входа: (.+)$/,
    replace: (_, msg) => `Failed to read input file: ${msg}`,
  },
  {
    match: /^Запуск завершился со статусом: (.+)$/,
    replace: (_, status) => `Run ended with status: ${status}`,
  },
];
