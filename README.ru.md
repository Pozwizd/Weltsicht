# Weltsicht

**Язык / Language:** [English](README.md) | Русский

Визуально настраиваемый агентный харнес с открытым исходным кодом поверх **Pi Durable 1.8.0** и **Pi AI 1.8.0** (`Angular 22` + `Node.js` + `SQLite`). Проектируйте графы мышления и ограниченные циклы проверки/правок, управляйте долгими coding-сессиями с песочницей `cwd`, политиками инструментов, живым Context X-Ray, ветвлением (forks), кастомным сжатием контекста («Compaction as a Graph») и экспортируйте конфигурацию как автономный модуль `pi.dev` или запускайте без браузера через Headless CLI.

## Запуск

Требуется Node.js 22.22.3+, 24.15.0+ или 26+.

```powershell
npm ci --ignore-scripts
npm start
```

Откройте [http://127.0.0.1:4200](http://127.0.0.1:4200). Команда `npm start` поднимает Angular-интерфейс и локальный runtime-сервер (`127.0.0.1:3001`, проксируемый через `/api`).

Для автономного production/self-hosted запуска в одном процессе:

```powershell
npm run build
npm run serve
```

Сервер автоматически определяет собранный фронтенд в `dist/weltsicht/browser` (или каталог `WELTSICHT_STATIC_DIR`) и отдаёт UI и `/api` на `http://127.0.0.1:3001`.

Для быстрого старта без API-ключа выберите **«Попробовать без модели»** (или **«Структуры → Две точки зрения → общий вывод»** / **«Граф-компрессор контекста»**). Эти структуры исполняют настоящие задачи Pi Durable в SQLite без вызова внешних моделей.

## Провайдеры, подписки OAuth и API-ключи

Нажмите **«Провайдеры»** в шапке или откройте настройки **AI-узла**:

- **Подписки OAuth:** единый диалог «Провайдеры и подписки» поддерживает браузерный OAuth-вход OpenAI/ChatGPT (callback `127.0.0.1:1455` и ручной ввод URL возврата), `device_code`-потоки (например, GitHub Copilot) и пошаговые интерактивные подсказки других OAuth-провайдеров `pi-ai`.
- **Локальные API-ключи и окружение:** ключи можно сохранить прямо в UI (в локальном зашифрованном по правам доступа хранилище `credentials.ts`) либо задать в `.env` по образцу [.env.example](.env.example) (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`).
- Токены и ключи читаются только локальным сервером (`<путь SQLite>.auth/auth.json`), никогда не передаются в браузер, графы или экспортируемые пакеты. Каталог `.weltsicht/` и `.env` исключены из Git.

## Узлы, циклы и готовые структуры

20 типов узлов (`shared/node-registry.ts`):

| Узел             | Назначение                                                                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Задача           | Единственная входная точка графа (`input`).                                                                                                    |
| Контекст         | Добавляет факты и ограничения к контексту ветки.                                                                                               |
| AI-узел          | Conversation Pi Durable (провайдер/модель `pi-ai`, `thinkingLevel`, `isolated / shared / forked`, tools, JSON Schema + самоисправление).       |
| Решение          | Условное ветвление «Да» / «Нет» (`contains / not_contains / equals / not_equals / regex / json_path`) и лимит цикла `maxIterations` (`1..50`). |
| Подтверждение    | Пауза до решения человека (с редактированием черновика и опциональным возвратом в цикл).                                                       |
| Сжатие контекста | Запускает compaction активной сессии по выбранной стратегии или графу-компрессору.                                                             |
| Сбор результатов | Объединяет активные ветви в единый `bundle`-артефакт.                                                                                          |
| Формулировка     | Шаблонное преобразование текста без вызова модели (`{{input}}`, `{{previous}}`, `{{context}}`).                                                |
| Ожидание         | Долгоживущая пауза с восстановлением таймера после перезапуска SQLite.                                                                         |
| Результат        | Завершает ветку и добавляет текст в итоговый вывод графа.                                                                                      |

**Ограниченные циклы (`Verify → Fix`):** при соединении выхода узла **«Решение»** или **«Подтверждение»** с предыдущим шагом автоматически создаётся пунктирная обратная связь цикла (`loop: true`, без прямого возврата в `Задача` и `Результат`). Число повторов строго ограничено параметром **«Максимум итераций цикла»** (`1..50`), а шаги помечаются номерами итераций (`#1`, `#2`, ...).

Во вкладке **«Структуры»** доступны **13 шаблонов** (включая 4 архетипа памяти):

1. **Код → Проверка → Правка (цикл)** (`verify_fix`)
2. **Webhook-триаж инцидентов** (`webhook_triage`) — JSON Schema + `onYield` + ветвление по `json_path`
3. **Циклический монитор со стоп-политикой** (`scheduled_monitor`) — цикл перепроверки с `stopPolicy` (`maxLoops`, `maxTokens`, `goalValue`)
4. **Code Mode синтез по базе знаний** (`codemode_research`) — `toolExecutionMode: 'codemode'` + `knowledge_list/read` + `calculator` + `onYield`
5. **Две точки зрения → общий вывод** (`perspectives`)
6. **Граф-компрессор контекста** (`compaction`)
7. **Исследование → критика → синтез** (`research`)
8. **Разбор по условию** (`decision`)
9. **Первый граф** (`starter`)
10. **Архетип: Компаньон** (`archetype_companion`)
11. **Архетип: Инженерный воркер** (`archetype_code_worker`)
12. **Архетип: Гибрид Ментор** (`archetype_hybrid_mentor`)
13. **Архетип: Исследователь знаний** (`archetype_researcher`)

## Долгие сессии, Context X-Ray, ветки и инструменты

- **Сессии и coding tools:** во вкладке **«Сессия»** создаётся durable-сессия с привязкой к рабочему каталогу `cwd` и встроенными инструментами `read`, `write`, `edit`, `bash`, `powershell`, строго изолированными песочницей `cwd`.
- **Гранулярные правила (`toolRules`) и Diff Preview:** настраивайте правила `allow / confirm / deny` с приоритетом `deny`-first по имени инструмента, glob-путям и командам (включая быстрые пресеты). При паузе `beforeTool` инструмент паркуется через durable-сигнал `defineSignal` (переживая перезапуск сервера и SQLite), отображается визуальный diff для `edit`/`write` и предпросмотр команды для `bash`/`powershell`.
- **Живая лента инструментов:** в активной сессии отображается сводная лента вызовов инструментов (`toolCalls` + `activeTools`) с аргументами, статусом и выводом.
- **Compaction as a Graph и Context X-Ray:** контролируйте заполнение контекстного окна, скрывайте (`omit`) или заменяйте (`replace`) записи, а при сжатии используйте пресеты (`default`, `prune_tools`, `structured_memory`) либо **любой сохранённый граф Weltsicht** (`workflow`).
- **Дерево форков и сравнение веток:** создавайте ответвления с любого шага (`Форк`) и сравнивайте две ветки по общему префиксу, расходящимся записям, изменённым файлам и токенам/стоимости (`UsageDoc`).
- **База знаний, MCP и приёмы:** изолированная база знаний `${database}.knowledge`, `web_fetch` с защитой от SSRF, мост Streamable HTTP MCP (`${database}.mcp.json`), пакетные прогоны кейсов (`EvalSuiteDoc` во вкладке **«Проверка»**) и библиотека переиспользуемых фрагментов.

## Совместимость с `pi.dev` и Headless CLI

- **Экспорт и импорт:** в меню **«Экспорт графа»** кроме JSON и SVG доступны **TS («Расширение pi.dev»)** — генерация автономного файла `.pi-extension.ts` с `defineExtension(...)`, хуками `ToolTask` (`pi.tool`) и `CompactionTask` (`pi.compaction`) — и **PKG («Пакет харнеса»)** (`.harness.json` для переноса графа, политик и графа-компрессора без секретов и локальных путей).
- **Локальные расширения проекта:** файлы `*.mjs`, `*.js`, `*.ts` в `<cwd>/.weltsicht/extensions/` загружаются через панель **«Расширения проекта»** или CLI, добавляют кастомные `defineTool(...)` (`@earendil-works/pi-schema`) с бейджем `EXT` и изолируются от зарезервированных системных имён и инструментов.
- **Headless CLI (`server/cli.ts`):** запуск `.harness.json`, workflow JSON и встроенных шаблонов `template:<kind>` в терминале и CI:

```powershell
npm run cli -- validate examples/verify-fix.harness.json --json
npm run cli -- export examples/verify-fix.harness.json --out .weltsicht/verify-fix.pi-extension.ts
npm run cli -- run template:perspectives --input "Разобрать архитектуру" --json
```

Готовые примеры находятся в каталоге [examples/](examples/README.md).

## История версий, Published HTTP API v2, MCP-менеджер и расписания

- **История ревизий и откат (`WorkflowHistoryDoc`):** каждое сохранение графа записывает снимок в `WorkflowHistoryDoc` (до 30 версий). При снятом выделении на холсте панель **«История версий»** показывает структурный diff (`diffWorkflows`) и позволяет откатиться к любой версии в один клик (`expectedRevision`). Маршруты: `GET /api/workflows/:id/revisions`, `POST /api/workflows/:id/revisions/:rev/restore`.
- **Публикация графов как HTTP API v2 (`PublishedApiDoc`):** сохранённые графы (без узлов `approval` с `seconds: 0`) публикуются через панель **«HTTP API графа»** или `PUT /api/published/:slug` с опциональной фиксацией `pinnedRevision` и SHA-256 хешированным Bearer-токеном. Доступны синхронный (`POST /api/published/:slug/run`), асинхронный (`async: true` → `GET /api/published/:slug/runs/:runId`), потоковый SSE (`POST /api/published/:slug/stream`) и машиночитаемая схема `GET /api/published/openapi.json` (`OpenAPI 3.1.0`):

```bash
curl -X POST http://127.0.0.1:3001/api/published/starter-v1/run \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <BEARER_TOKEN>" \
  -d '{"input":"Разобрать задачу","requestId":"req-1"}'
```

- **Визуальный менеджер MCP-серверов (`PUT/DELETE /api/mcp/:name`):** кнопка **«Настроить MCP»** открывает lazy-диалог управления Streamable HTTP MCP-серверами с маскированным вводом заголовков авторизации и хранением только в `${database}.mcp.json` (без раскрытия секретов в `GET /api/mcp`).
- **Периодические расписания (`ScheduleDoc`):** панель **«Расписание запусков»** и API `/api/schedules` позволяют настраивать периодическое выполнение графов с заданным интервалом (`1..10080` мин), ставить расписания на паузу, запускать немедленно (`POST /api/schedules/:id/run`) и отслеживать историю запусков.

### Готовность агента, гибкие триггеры, авто-остановка циклов и Evals v2 (v0.6)

- **Preflight готовности агента и one-click onboarding (`GET /api/workflows/:id/preflight`):** графы и `.harness.json` анализируются на зависимости от провайдеров, MCP-серверов (`mcp__<server>__*`) и графов-компрессоров. В инспекторе и перед запуском показывается чеклист с кнопками «Подключить», открывающими нужного провайдера или MCP-менеджер с подставленным именем сервера.
- **Богатые условия, циклы до 50 итераций и JSON Schema контракт AI-узлов:** узел «Решение» поддерживает `contains`, `not_contains`, `equals`, `not_equals`, `regex` и `json_path` (`path=value`, включая блоки \`\`\`json) и `maxIterations` до `50`. AI-узел может требовать JSON / JSON Schema с автоматическим однократным самоисправлением ответа.
- **Условия завершения циклического агента (`stopPolicy`):** на уровне графа задаются `maxLoops`, `maxTokens`, `maxDurationSeconds`, `maxToolErrors`, целевой стоп-сигнал (`goalOperator` / `goalValue`) и поведение `onLimit` (`completed` / `failed`), фиксируемое в `RunState.stopReason`.
- **Гибкие триггеры расписаний и HTTP API webhook-ов:** `ScheduleDoc` поддерживает активные часы (`windowStartHour..windowEndHour`), дни недели (`activeDays`) и авто-остановку расписания по `maxRuns`, `stopOnConsecutiveFailures` или совпадению результата (`stopWhenOutputMatches`). Published HTTP API поддерживает фильтрацию входящих `payload` (`triggerOperator` / `triggerValue`) и шаблон входа (`inputTemplate` с `{{payload}}`).
- **Evals v2:** вкладка «Проверка» поддерживает `not_empty`, `contains`, `not_contains`, `equals`, `regex`, `json_path`, `json_schema`, `llm_judge`, лимиты токенов/времени на кейс, прогон по выбранной ревизии или модели-переопределению (`modelOverride`) и матрицу **A/B сравнения прогонов**.

### Нативные возможности Pi 1.8.0: Code Mode, `tool_search` и гейты генерации (v0.8)

- **Code Mode (`@earendil-works/pi-codemode`):** AI-узлы и coding-сессии поддерживают режим `codemode` — изолированную QuickJS/WASM-песочницу, в которой модель выполняет компактный JS-скрипт оркестрации инструментов (`await tools.<name>(args)`, `searchTools()`, `describeNamespace()`) и сохраняет вложенные трассировки `codemode → <tool>`.
- **Динамический поиск MCP-инструментов (`tool_search`):** подключённые MCP-серверы регистрируются как именованные `ToolNamespace` (`weltsicht-mcp:<name>`) с `deferred: true`. В режиме `tool_search` LLM получает только схему `tool_search` и подгружает нужные MCP-инструменты по BM25-запросу без раздувания начального промпта.
- **Гейты генерации (`maxTurns`, `onYield`, `continue`):** AI-узлы и сессии поддерживают лимит tool-раундов `maxTurns` (`0..50`), durable-проверку финального ответа `onYield` (JSON Schema + условные операторы с автоматическим однократным самоисправлением) и восстановление сессии после `runFailure` (`turn_limit`, `interrupted`, `model_error`) кнопкой «Продолжить генерацию» (`POST /api/sessions/:id/continue`).

### Композиция графов, Streamable HTTP MCP-сервер и специализированные шаблоны (v0.9)

- **Граф как инструмент (`workflow__<id>` с бейджем `AGENT`):** любой сохранённый граф (без интерактивного `approval` с `seconds: 0`) автоматически регистрируется в динамическом расширении `weltsicht-workflows` как инструмент `workflow__<id>`, доступный в обычном режиме, `codemode` (`await tools.workflow__<id>({ input })`) и `tool_search`. Runtime отслеживает цепочку предков (`SubworkflowCtxDoc`), защищая от прямой/косвенной рекурсии и ограничивая глубину вложенности (`MAX_SUBWORKFLOW_DEPTH = 3`).
- **Транзитивный preflight (`collectTransitiveGraphs`):** проверка готовности графа в UI и `GET /api/workflows/:id/preflight` рекурсивно обходит подключённые дочерние графы-инструменты и графы-компрессоры, собирая общие требования провайдеров, MCP-серверов и несохранённых подграфов.
- **Weltsicht как Streamable HTTP MCP-сервер:** каждый опубликованный граф доступен по протоколу MCP JSON-RPC 2.0 (`2025-03-26`) на `POST /api/published/:slug/mcp` (с проверкой того же Bearer-токена) и через единый каталог `POST /api/published/mcp`, а панель публикации выдаёт готовый MCP-конфиг (`MCP (/mcp)`).

### Визуальная архитектура памяти на холсте: 5 модулей, 4 слота и подключения (v0.10)

- **5 ортогональных модулей памяти на холсте (`shared/node-registry.ts`):** отдельные узлы в библиотеке **«МОДУЛИ ПАМЯТИ»**, которые связываются визуальными линиями с портом **«Память»** нужных AI-узлов:
  - `Canon / Rules` (`memory_canon`) — статичный Markdown (`SOUL.md`, `AGENTS.md`, `SKILL.md`) без подключения.
  - `State & Ledger` (`memory_state`) — точные переменные цикла и сырой журнал `raw_events`; хранится локально в SQLite; внешний адрес PostgreSQL — это HTTP-шлюз, который получает только копию событий (`/events`), прямые `postgres://` DSN отклоняются.
  - `Living Wiki` (`memory_wiki`) — файловая Markdown-Wiki (`index.md`, `hot.md`, `*.md` в `${database}.wiki`) без внешнего подключения.
  - `Reference RAG` (`memory_rag`) — локальный BM25 по базе знаний и Wiki (без подключения) или внешние Qdrant / `pgvector`.
  - `Experiential Memory` (`memory_experiential`) — долгая биографическая память и ментальные модели (внешние `Hindsight` / `Graphiti` или локальный банк SQLite `ExperientialBankDoc`).
- **4 стандартных слота жизненного цикла на связях (`CanvasLink.memorySlots`):** `onCycleBoot` (кэшируемая шапка), `onBeforeStep [Push]` (ограниченный авто-впрыск), `stepTools [Pull]` (инструменты `state_get/set`, `ledger_query`, `wiki_list/read/write`, `rag_search`, `hindsight_recall/retain` только связанному AI-узлу), `onAfterStep` и `onCycleComplete` (единовременная консолидация на выходе из цикла).
- **4 архетипа («Структуры») и 4 жёстких правила валидации:** архетипы **Компаньон**, **Инженерный воркер**, **Гибрид Ментор** и **Исследователь знаний**; проверка одного экстрактора диалога (`dialogue`), обязательного сырого следа `State & Ledger` при `Experiential Memory` (с авто-подключением на холсте), запрет `onAfterStep` у `Experiential Memory` внутри цикла и бюджет `onBeforeStep <= 2500` токенов.
- **Подключения памяти (`GET/PUT/DELETE /api/memory-connections`):** локальные `.md`/SQLite/BM25 узлы готовы сразу, а внешние `Hindsight`, `Graphiti`, `Qdrant`, `pgvector`, `PostgreSQL` и `http_webhook` настраиваются через **«Подключения памяти»** или чеклист **«Готовность агента»** с хранением секретов только в `${database}.memory-connections.json` на сервере.

### Конструктор типов памяти и визуальные политики сжатия контекста (v0.11)

- **Пользовательские типы памяти (`+ Тип памяти`, `memory_custom`):** визуальный конструктор в палитре для сохранения переиспользуемых модулей памяти в SQLite (`/api/custom-types/memory`), включая адаптер **HTTP Webhook / Custom API (`http_webhook`)** с автоматическими вызовами `/recall`, `/retain` и Pull-инструментами `custom_memory_query` / `custom_memory_store`.
- **Выделенный порт «Сжатие» и 3+1 политики сжатия контекста (`СЖАТИЕ КОНТЕКСТА`):** отдельные модули на холсте (`Скользящее окно` `compaction_sliding`, `Структурированное сжатие` `compaction_structured`, `LLM-суммаризатор` `compaction_llm` и свои типы `+ Тип сжатия` `compaction_custom`), подключаемые к верхнему порту **«Сжатие»** `AI-узла`. Позволяют настраивать пороги Pi Durable (`reserveTokens`, `keepRecentTokens`, `backgroundTokens`), стратегию (включая `custom_prompt` и граф-компрессор) и **Pre-Compaction Memory Flush** (сброс ключевых фактов в подключённые модули памяти до сжатия).

### Полная двуязычность RU / EN, включая системные инструкции (v0.12)

- **Мгновенный переключатель языка в UI (`RU / EN`):** кнопка в шапке (`[data-testid="lang-toggle"]`, сохраняется в `localStorage['weltsicht.locale']`, по умолчанию `ru`) без перезагрузки страницы переводит весь интерфейс, 20 типов узлов, 13 шаблонов, подсказки и сообщения валидации. Чанк английского словаря (`shared/i18n-en.ts`) загружается лениво только при выборе `EN`.
- **Локализация инструкций агентов и runtime:** системные промпты узлов, 13 готовых шаблонов (`shared/templates.ts`), промпты Draft-архитектора, обёртки задач, заголовки памяти (`onCycleBoot` / `onBeforeStep` / `onCycleComplete`), сводки сжатия контекста, проверки `onYield` и отчёты preflight переключаются на активную локаль (`X-Weltsicht-Locale` / `Accept-Language` в HTTP API).
- **Headless CLI:** поддерживает `--lang <ru|en>` и переменную окружения `WELTSICHT_LANG` (`run`, `validate`, `export`, `--help`).

## Каналы: Telegram и веб-чат

Кнопка **Каналы** в боковой панели подключает сохранённый граф к живому диалогу. Каждый чат получает свою сессию Pi; агенты с `sessionMode = shared` помнят разговор сами, остальным графам передаётся ограниченная стенограмма (0–30 ходов).

- **Telegram:** создайте бота в [@BotFather](https://t.me/BotFather), вставьте токен, нажмите «Проверить подключение». Используется long polling, публичный адрес не нужен. Команды: `/start`, `/reset`, `/status`. Ограничьте доступ списком ID чатов: при пустом списке боту может писать любой. Узнать свой ID можно, временно указав в списке `1` и написав боту: он ответит отказом с ID чата.
- **Веб-чат:** страница `/chat/<id>`, код `<iframe>` или кнопка `<script>`. В режиме `npm start` путь `/chat` проксируется на сервер.
- **Исходящие сообщения:** из панели или `POST /api/channels/<id>/send` с `{ "chatId", "text" }`.

Ограничения: сервер по-прежнему слушает только `127.0.0.1` и не имеет авторизации администратора, поэтому веб-чат виден только на этой машине. Не выставляйте `/api` наружу. Память графа общая для всех собеседников канала. Ответ на ход, прерванный перезапуском сервера, в канал не доставляется. Токен бота хранится локально в `<база>.hub`.

## Паки архетипов и приёмов

Кнопка **Паки** открывает галерею (три встроенных набора), экспорт и импорт файлов `.weltsicht-pack.json` (`schemaVersion: 1`): графы, приёмы, пользовательские типы памяти и сжатия. При экспорте вычищаются распознанные ключи и токены (проверьте тексты перед передачей: произвольный пароль в свободном тексте распознать нельзя). Импорт сначала показывает предпросмотр; конфликты решаются стратегиями `skip`, `rename`, `overwrite`.

## «Взгляд на мир»: переносимый файл `.weltsicht.json`

Кнопка **«Взгляд на мир»** в шапке открывает редактор архитектуры мышления, которая живёт отдельно от графов и сессий: канон (`SOUL.md`), первое сообщение от ИИ, модули памяти, компакция в процентах от контекстного окна (по умолчанию 70%), фазы «диалог → рефлексия → консолидация → проактивность» и, при желании, когнитивный граф. Создать можно из шаблона или из текущего графа.

Разговор можно начать прямо из редактора кнопкой **«Начать разговор»**: создаётся сессия со снимком «Взгляда на мир» (позднейшие правки её не меняют), канон целиком становится инструкцией (до 200 000 символов), первое сообщение показывается ответом ассистента, модули памяти подключаются к сессии, а пороги компакции считаются из процентов окна. Фазы `every_turns` выполняются после хода, `session_end` — при сбросе или `POST /api/sessions/:id/worldview/end`, `schedule` — планировщиком сервера; счётчик ходов и время фаз хранятся в сессии и переживают перезапуск. Стратегия `sliding` в «Взгляде на мир» означает то же, что в переносимом рантайме: ранняя часть истории отбрасывается без сводки, на её месте остаётся короткая пометка. Узел холста `compaction_sliding` по-прежнему использует стандартную сводку Pi.

Вкладка **«Экспорт и запуск»** скачивает файл без секретов (в нём только имена переменных `WELTSICHT_MEMORY_…`) и показывает, что получит чат или агент.

```bash
npm run cli -- worldview validate me.weltsicht.json
npm run cli -- worldview chat me.weltsicht.json                      # диалог в терминале, /exit — завершить
npm run cli -- worldview chat me.weltsicht.json --input "Привет"
npm run cli -- worldview agent me.weltsicht.json --input "Задача"    # с графом из файла; --approve-all разрешает инструменты
npm run cli -- worldview check-memory me.weltsicht.json
npm run cli -- worldview compile me.weltsicht.json --mode chat --json  # для окружений не на TypeScript
```

Модель берётся из файла или из `--provider`/`--model`; ключи и подписки — из переменных окружения или из подключённых в UI провайдеров.

В коде:

```ts
import { createPiCompletion, loadWorldviewFromFile } from './server/worldview-loader.js';

const bundle = await loadWorldviewFromFile('./me.weltsicht.json', { mode: 'chat' }); // или 'agent'
const chat = bundle.createChatSession(await createPiCompletion({ model: bundle.modelHint }));
console.log((await chat.start()).openingMessage);
console.log((await chat.send('Привет')).reply);
await chat.end();
bundle.close();
```

`shared/worldview.ts` и `shared/worldview-runtime.ts` не зависят от Angular и npm-пакетов: папку `shared/` можно перенести в свой проект и передать в `createChatSession` собственную функцию `complete`.

Что важно знать:

- Внешняя память вызывается по HTTP(S) (`POST /recall`, `POST /retain`); ошибки возвращаются в `diagnostics`, прямые DSN не поддерживаются.
- Расписание фаз запускает ваше окружение вызовом `session.tick()` в живой сессии.
- Вне Weltsicht CLI граф не исполняется сам: `bundle.cognitiveGraph` отдаётся вашему циклу. Стратегия компакции «граф» в переносимом рантайме берёт инструкции AI-узлов графа как инструкцию сводки.

## Три переносимых формата файлов

| Файл                   | Что переносит                             | Когда использовать              |
| ---------------------- | ----------------------------------------- | ------------------------------- |
| `.weltsicht.json`      | канон, память, компакцию, фазы, один граф | передать «характер» собеседника |
| `.harness.json`        | граф, политики и граф-компрессор          | запустить задачу в CLI или CI   |
| `.weltsicht-pack.json` | несколько графов, приёмов и своих типов   | поделиться библиотекой          |

Новых форматов не добавляйте: расширяйте один из этих трёх.

## Проверки и структура репозитория

```powershell
npm run format
npm run check
npm run test:runtime
npm run test:e2e
npm run build
```

- `shared/`: `workflow.ts`, `node-registry.ts`, `node-config.ts`, `i18n.ts`, `i18n-en.ts`, `templates.ts`, `layout.ts`, `session.ts`, `tool-policy.ts`, `pi-export.ts`, `fragments.ts`, `memory-protocol.ts`, `memory-client.ts`, `worldview.ts`, `worldview-runtime.ts`.
- `server/`: `graph-engine.ts` (durable DAG + ограниченные циклы), `runtime.ts`, `docs.ts`, `routes/` (14 HTTP-маршрутов), `services/` (13 сервисов и исполнителей узлов), `sessions.ts`, `memory-engine.ts`, `memory-connections.ts`, `locale.ts`, `extensions.ts`, `provider-auth.ts`, `credentials.ts`, `tools.ts`, `mcp-bridge.ts`, `draft-generator.ts`, `published-mcp.ts`, `http.ts` (API + статика SPA), `cli.ts`.
- `src/app/`: редактор холста, signal-сторы, `I18nService` и lazy-панели на `@defer` (`worldview-panel`, `custom-type-builder`, `runner-panel`, `workflow-ops-panel`, `memory-connections`, `providers-auth`, `mcp-manager`, `pack-gallery`, `channels-panel`, `session-panel`, `session-tree`, `context-xray`, `eval-panel`, `run-comparison`, `run-step`).
- `examples/`: переносимый пакет [examples/verify-fix.harness.json](examples/verify-fix.harness.json) и расширение [examples/extensions/project-info.mjs](examples/extensions/project-info.mjs).

## Лицензия и участие

- Лицензия: [GNU AGPL-3.0](LICENSE) (`AGPL-3.0-only`)
- Руководство контрибьютора: [CONTRIBUTING.md](CONTRIBUTING.md)
- Архитектурный контракт: [docs/architecture/thinking-graph-v3.md](docs/architecture/thinking-graph-v3.md).
