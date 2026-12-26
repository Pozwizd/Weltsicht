# Contributing to Weltsicht

**Language / Язык:** [Русский](CONTRIBUTING.md) | English

Thanks for your interest in contributing to **Weltsicht**! Below is the development workflow, architecture overview, and required checks before submitting changes.

## Prerequisites

- **Node.js:** `22.22.3+`, `24.15.0+`, or `26+` (per `engines` in `package.json`).
- **npm:** for dependency installation and running scripts.

```powershell
npm ci --ignore-scripts
npm start
```

Local dev mode starts the Angular UI on `http://127.0.0.1:4200` and the runtime backend on `127.0.0.1:3001` (proxied via `/api`).

Available scripts:

- `npm start` — start frontend and backend runtime for development.
- `npm run start:server` — run only the backend execution server (`server/main.ts`).
- `npm run cli -- <command>` — headless CLI (`run`, `validate`, `export`, `--lang <ru|en>`).

## Required Checks Before PR / Commit

All changes must pass the full verification suite with exit code 0 and zero bundle budget warnings:

```powershell
npm run format
npm run check
npm run test:runtime
npm run build
npm run test:e2e
```

Before the first `npm run test:e2e` run on a new machine, install Playwright Chromium:

```powershell
npx playwright install --with-deps chromium
```

## Repository Structure

- `shared/` — pure isomorphic schemas, graph parser/validator, 20-node registry (`node-registry.ts`), DAG layout (`layout.ts`), structural diff (`diffWorkflows`), tool policies (`tool-policy.ts`), `pi.dev` / `HarnessBundle` export (`pi-export.ts`), and RU/EN localization (`i18n.ts`, lazy `i18n-en.ts`, `templates.ts`).
- `server/` — deterministic durable graph engine (`graph-engine.ts`), Pi Durable runtime (`runtime.ts`), session manager & `beforeTool`/`beforeCompact` hooks (`sessions.ts`), OAuth/API keys (`provider-auth.ts`, `credentials.ts`), built-in tools (`tools.ts`), memory engines (`memory-engine.ts`), MCP bridge (`mcp-bridge.ts`), extension loader (`extensions.ts`), HTTP API (`http.ts`), and Headless CLI (`cli.ts`).
- `server/routes/` and `server/services/` — HTTP handlers and runtime services. Preserve document kinds and versions in `server/docs.ts` when moving code. See [Adding a node](docs/architecture/adding-a-node.md) for the registry and executor contract.
- `src/app/` — Angular 22 standalone UI, signal stores (`GraphDocumentStore`, `RunExecutionStore`, `SessionStore`, `CanvasViewportStore`, `I18nService`), and lazy `@defer` drawers.
- `examples/` — portable `.harness.json` bundles and sample `pi.dev` extensions.
- `tests/` — Playwright E2E browser specs running against the real local backend + SQLite.

## Architecture & Security Rules

- **Clean execution core:** `server/graph-engine.ts` remains a deterministic graph engine; put new domain logic into `shared/` or dedicated `server/` modules.
- **No secrets in code, workflows, or APIs:** OAuth tokens and local API keys stay strictly inside server-side `FileCredentialStore`; published HTTP API Bearer tokens are stored as SHA-256 hashes in `PublishedApiDoc` and never returned from `GET /api/published`.
- **Loopback by default:** The HTTP server binds strictly to loopback hosts (`localhost`, `127.0.0.1`, `[::1]`).
- **Initial bundle budget:** Keep `npm run build` initial total below `500 kB` by deferring secondary modals, tabs, and the EN dictionary (`shared/i18n-en.ts`) via dynamic imports / `@defer`.
