# Участие в разработке Weltsicht (Contributing)

**Язык / Language:** Русский | [English](CONTRIBUTING.en.md)

Спасибо за интерес к **Weltsicht**! Ниже описан рабочий процесс, архитектура и обязательные проверки качества перед отправкой изменений.

## Требования

- **Node.js:** `22.22.3+`, `24.15.0+` или `26+` (согласно `engines` в `package.json`).
- **npm:** для установки зависимостей и запуска скриптов.

```powershell
npm ci --ignore-scripts
npm start
```

Локальный dev-режим поднимает Angular UI на `http://127.0.0.1:4200` и runtime-сервер на `127.0.0.1:3001` (проксируется через `/api`).

Доступные команды:

- `npm start` — запуск фронтенда и runtime-сервера для разработки.
- `npm run start:server` — только backend-сервер исполнения (`server/main.ts`).
- `npm run cli -- <command>` — безбраузерный CLI (`run`, `validate`, `export`).

## Обязательные проверки перед PR / коммитом

Все изменения должны проходить полный набор проверок с нулевым кодом возврата и без предупреждений бюджета сборки:

```powershell
npm run format
npm run check
npm run test:runtime
npx ng build
npm run test:e2e
```

Перед первым запуском `npm run test:e2e` на новой машине установите Chromium для Playwright:

```powershell
npx playwright install --with-deps chromium
```

## Структура репозитория

- `shared/` — чистые изоморфные схемы, парсер/валидатор графа, реестр 20 узлов (`node-registry.ts`), DAG-раскладка (`layout.ts`), структурный diff (`diffWorkflows`), политики инструментов (`tool-policy.ts`) и экспорт `pi.dev` / `HarnessBundle` (`pi-export.ts`).
- `server/` — детерминированное durable-ядро графа (`graph-engine.ts`), runtime Pi Durable (`runtime.ts`), менеджер сессий и `beforeTool`/`beforeCompact` (`sessions.ts`), OAuth/API-ключи (`provider-auth.ts`, `credentials.ts`), встроенные инструменты (`tools.ts`), MCP-мост (`mcp-bridge.ts`), загрузчик расширений (`extensions.ts`), HTTP API (`http.ts`) и Headless CLI (`cli.ts`).
- `src/app/` — Angular 22 standalone UI, сигнальные сторы (`GraphDocumentStore`, `RunExecutionStore`, `SessionStore`, `CanvasViewportStore`) и lazy-загружаемые панели (`@defer`).
- `examples/` — переносимые примеры пакетов харнеса (`.harness.json`) и пользовательских расширений `pi.dev`.
- `tests/` — Playwright E2E-тесты реального браузера против локального backend + SQLite.

Новый узел: [определение, исполнитель и перевод](docs/architecture/adding-a-node.md). Обработчики HTTP находятся в `server/routes/`, сервисы исполнения — в `server/services/`, определения документов рантайма — в `server/docs.ts`. При переносе сохраняйте `kind` и `version` документов и проверяйте совместимость с существующими базами.

## Правила архитектуры и безопасности

- **Чистота ядра исполнения:** `server/graph-engine.ts` остаётся детерминированным движком графа; новую предметную логику добавляйте в `shared/` или модули `server/`.
- **Без секретов в коде, графах и API:** OAuth-токены и локальные API-ключи хранятся только в `FileCredentialStore` на сервере, а Bearer-токены опубликованных HTTP API — в виде SHA-256 хешей в `PublishedApiDoc` и никогда не возвращаются из `GET /api/published`.
- **Локальные границы по умолчанию:** HTTP-сервер принимает только loopback-хосты (`localhost`, `127.0.0.1`, `[::1]`).
- **Бюджет начального бандла:** поддерживайте `initial` бандл `npx ng build` ниже `500 kB`, вынося вторичные диалоги и вкладки в `@defer`.
