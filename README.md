# Weltsicht

**Language / Язык:** English | [Русский](README.ru.md)

Open-source visually configurable agent harness built on **Pi Durable 1.8.0** and **Pi AI 1.8.0** (`Angular 22` + `Node.js` + `SQLite`). Design thinking graphs and bounded verify/fix loops, manage persistent coding sessions with `cwd` sandboxing, granular tool policies, live Context X-Ray, branch forks, custom context compaction ("Compaction as a Graph"), and export your setup as a standalone `pi.dev` extension or run headless via the CLI.

## Quick Start

Requires Node.js 22.22.3+, 24.15.0+, or 26+.

```powershell
npm ci --ignore-scripts
npm start
```

Open [http://127.0.0.1:4200](http://127.0.0.1:4200). `npm start` launches the Angular frontend and the local runtime server (`127.0.0.1:3001`, proxied via `/api`).

For single-process production / self-hosted execution:

```powershell
npm run build
npm run serve
```

The server automatically serves the built frontend from `dist/weltsicht/browser` (or `WELTSICHT_STATIC_DIR`) and exposes both the UI and `/api` on `http://127.0.0.1:3001`.

To try Weltsicht immediately without an API key, click **Try without a model** (or **Templates → Two Perspectives → Synthesis** / **Context Compressor Workflow**). Those templates run real Pi Durable tasks persisted in SQLite without calling external LLM providers.

## Providers, OAuth Subscriptions & API Keys

Click **Providers** in the top bar or open an **AI Node**'s settings:

- **OAuth subscriptions:** Unified "Providers & Subscriptions" dialog supporting OpenAI/ChatGPT browser OAuth (local callback `127.0.0.1:1455` plus manual redirect fallback), `device_code` flows (e.g., GitHub Copilot), and interactive prompts for other `pi-ai` OAuth providers.
- **Local API keys & `.env`:** Store provider keys directly in the UI (persisted in permission-restricted local `credentials.ts` storage) or via `.env` following [.env.example](.env.example) (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`).
- Tokens and keys are read only by the local server (`<sqlite-path>.auth/auth.json`) and are never leaked to the browser, workflow JSON, or exported bundles. Both `.weltsicht/` and `.env` are gitignored.

## Nodes, Bounded Loops & Built-in Templates

All core node definitions live in `shared/node-registry.ts` (20 node types across flow, memory modules, and compaction policies):

| Node       | Role                                                                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Input      | Single graph entry point (`input`).                                                                                                          |
| Context    | Appends background facts and constraints to branch context.                                                                                  |
| AI Node    | Pi Durable conversation (`pi-ai` provider/model, `thinkingLevel`, `isolated / shared / forked`, tools, JSON Schema + auto-repair).           |
| Condition  | Conditional branching Yes / No (`contains / not_contains / equals / not_equals / regex / json_path`) and loop cap `maxIterations` (`1..50`). |
| Approval   | Pauses until human decision (with draft editing and optional loop back-edge).                                                                |
| Compaction | Triggers session compaction using the selected strategy or compressor subworkflow.                                                           |
| Collector  | Merges active upstream branches into a single `bundle` artifact.                                                                             |
| Format     | Deterministic template transformation without a model call (`{{input}}`, `{{previous}}`, `{{context}}`).                                     |
| Wait       | Durable timer pause that resumes accurately across SQLite restarts.                                                                          |
| Output     | Terminates a branch and contributes text to the final workflow output.                                                                       |

Plus **5 orthogonal Memory Modules** (`memory_canon`, `memory_state`, `memory_wiki`, `memory_rag`, `memory_experiential`) plus custom `memory_custom` attached to the AI Node's `memory` port, and **Compaction Modules** (`compaction_sliding`, `compaction_structured`, `compaction_llm`, `compaction_custom`) attached to the AI Node's `compaction` port.

**Bounded loops (`Verify → Fix`):** Linking a **Condition** or **Approval** output back to an earlier node automatically creates a dashed loop edge (`loop: true`, without looping directly to `Input` or `Output`). Iteration count is bounded by `maxIterations` (`1..50`), and steps are tagged `#1`, `#2`, ...

The **Templates** tab includes **13 ready-to-run templates** (including 4 memory archetypes):

1. **Archetype: Persona / Companion** (`archetype_companion`)
2. **Archetype: Code Worker** (`archetype_code_worker`)
3. **Archetype: Hybrid Mentor (Persona + Code)** (`archetype_hybrid_mentor`)
4. **Archetype: Knowledge Researcher** (`archetype_researcher`)
5. **Code → Verify → Fix (loop)** (`verify_fix`)
6. **Webhook Incident Triage** (`webhook_triage`) — JSON Schema + `onYield` + `json_path` branching
7. **Loop Monitor with Stop Policy** (`scheduled_monitor`) — re-checks goal until `STATUS: OK` or `stopPolicy` limits (`maxLoops`, `maxTokens`, `goalValue`)
8. **Code Mode Knowledge Synthesis** (`codemode_research`) — `toolExecutionMode: 'codemode'` + `knowledge_list/read` + `calculator` + `onYield`
9. **Two Perspectives → Synthesis** (`perspectives`)
10. **Context Compressor Workflow** (`compaction`)
11. **Research → Critique → Synthesis** (`research`)
12. **Conditional Branching** (`decision`)
13. **Starter Graph** (`starter`)

## Persistent Sessions, Context X-Ray, Branches & Tools

- **Sessions & coding tools:** Create durable sessions bound to a working directory `cwd` in the **Session** tab, with built-in `read`, `write`, `edit`, `bash`, and `powershell` tools strictly sandboxed to `cwd`.
- **Granular `toolRules` & Diff Preview:** Configure `deny`-first `allow / confirm / deny` rules by tool name, glob path, and command pattern (including quick presets). `beforeTool` suspends mutating calls on a durable `defineSignal` gate (surviving server restarts) and renders visual file diffs (`edit`/`write`) and command previews (`bash`/`powershell`).
- **Live tool feed:** Displays merged `toolCalls` + `activeTools` with arguments, status, and outputs.
- **Compaction as a Graph & Context X-Ray:** Inspect token fill, `omit`/`replace` entries, or compact via presets (`default`, `prune_tools`, `structured_memory`) or **any saved Weltsicht graph** (`workflow`).
- **Branch tree & comparison:** Fork a session at any entry (`Fork`) and diff two branches by shared prefix, diverged entries, touched files, and token/cost totals (`UsageDoc`).
- **Knowledge Base, MCP & Patterns:** Isolated `${database}.knowledge` store, SSRF-protected `web_fetch`, Streamable HTTP MCP bridge (`${database}.mcp.json`), batch test suites (`EvalSuiteDoc` in the **Eval** tab), and reusable fragment patterns.

## `pi.dev` Interoperability & Headless CLI

- **Export & Import:** Export diagrams as JSON, SVG, **standalone `pi.dev` TypeScript extension** (`.pi-extension.ts` with `defineExtension(...)`, `ToolTask`, `CompactionTask`), or portable **Harness Bundle** (`.harness.json`, excluding secrets and local paths).
- **Project extensions:** Drop `*.mjs`, `*.js`, or `*.ts` files in `<cwd>/.weltsicht/extensions/` to load custom `defineTool(...)` extensions (`EXT` badge) in UI sessions or CLI runs.
- **Headless CLI (`server/cli.ts`):** Run `.harness.json`, workflow JSON, or `template:<kind>` directly in CI or terminal:

```powershell
npm run cli -- validate examples/verify-fix.harness.json --json --lang en
npm run cli -- export examples/verify-fix.harness.json --out .weltsicht/verify-fix.pi-extension.ts --lang en
npm run cli -- run template:perspectives --input "Analyze architecture" --json --lang en
```

Ready-to-use bundles and sample extensions live in [examples/](examples/README.en.md).

## Version History, Published HTTP API v2, MCP & Schedules

- **Revision History & Restore (`WorkflowHistoryDoc`):** Every save appends a revision snapshot (up to 30 revisions). Deselecting on canvas shows structural diffs (`diffWorkflows`) and one-click restore (`POST /api/workflows/:id/revisions/:rev/restore`).
- **Published HTTP API v2 (`PublishedApiDoc`):** Publish saved graphs (without unbounded `approval` nodes) to `/api/published/:slug/run`, `/api/published/:slug/stream` (SSE), `/api/published/:slug/mcp` (MCP JSON-RPC 2.0), and `GET /api/published/openapi.json` (`OpenAPI 3.1.0`) with SHA-256 hashed Bearer tokens:

```bash
curl -X POST http://127.0.0.1:3001/api/published/starter-v1/run \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <BEARER_TOKEN>" \
  -d '{"input":"Analyze task","requestId":"req-1"}'
```

- **Visual MCP Server Manager (`PUT/DELETE /api/mcp/:name`):** Configure Streamable HTTP MCP servers via **Configure MCP** with masked auth header inputs stored only in `${database}.mcp.json`.
- **Periodic Schedules (`ScheduleDoc`):** Interval schedules (`1..10080` min), active time/day windows (`windowStartHour..windowEndHour`, `activeDays`), manual run triggers, and auto-stop conditions (`maxRuns`, `stopOnConsecutiveFailures`, `stopWhenOutputMatches`).

### Agent Readiness, Triggers, Stop Policy & Evals v2 (v0.6)

- **Agent readiness & one-click onboarding (`GET /api/workflows/:id/preflight`):** Scans providers, MCP servers, external memory connections, and subworkflows; displays Connect buttons in inspector and runner.
- **Condition operators, 50-loop cap & JSON Schema contracts:** Supports `contains`, `not_contains`, `equals`, `not_equals`, `regex`, `json_path`, AI JSON Schema validation with single auto-repair, and workflow-level `stopPolicy` (`maxLoops`, `maxTokens`, `maxDurationSeconds`, `maxToolErrors`, `goalOperator`/`goalValue`, `onLimit`).
- **Evals v2:** Supports `not_empty`, `contains`, `not_contains`, `equals`, `regex`, `json_path`, `json_schema`, `llm_judge`, token/time caps, revision/model overrides, and an **A/B batch comparison matrix**.

### Native Pi 1.8.0: Code Mode, `tool_search` & Generation Gates (v0.8)

- **Code Mode (`@earendil-works/pi-codemode`):** Isolated QuickJS/WASM sandbox (`await tools.<name>(args)`) with nested `codemode → <tool>` trace spans.
- **Deferred MCP search (`tool_search`):** Registers MCP servers as deferred `ToolNamespace`s (`weltsicht-mcp:<name>`) queried dynamically via BM25.
- **Generation gates (`maxTurns`, `onYield`, `continue`):** Bounded tool turns (`0..50`), durable `onYield` self-repair checks, and `Continue generation` recovery (`POST /api/sessions/:id/continue`).

### Workflow Composition & Streamable HTTP MCP Server (v0.9)

- **Workflow as Tool (`workflow__<id>` with `AGENT` badge):** Saved workflows without blocking `approval` nodes auto-register as subworkflow tools with recursion detection (`MAX_SUBWORKFLOW_DEPTH = 3`) and transitive preflight checks.
- **Streamable HTTP MCP Server:** Every published workflow is callable over MCP JSON-RPC 2.0 (`POST /api/published/:slug/mcp` and `POST /api/published/mcp`).

### Visual Memory Architecture: 5 Modules, 4 Lifecycle Slots & Connections (v0.10)

- **5 orthogonal memory modules:** `Canon / Rules` (`memory_canon`), `State & Ledger` (`memory_state`, stored locally in SQLite; an external PostgreSQL address is an HTTP gateway that receives only a copy of events, and direct `postgres://` DSNs are rejected), `Living Wiki` (`memory_wiki`), `Reference RAG` (`memory_rag` local BM25 or Qdrant/`pgvector`), and `Experiential Memory` (`memory_experiential` SQLite bank or Hindsight/Graphiti).
- **4 lifecycle slots on links (`CanvasLink.memorySlots`):** `onCycleBoot`, `onBeforeStep [Push]` (token-budgeted <= 2500), `stepTools [Pull]` (`state_get/set`, `ledger_query`, `wiki_*`, `rag_search`, `hindsight_*`), `onAfterStep`, and `onCycleComplete`.
- **4 Archetypes & 4 validation rules:** Single dialogue extractor rule, automatic `State & Ledger` backup when attaching `Experiential Memory`, cycle `onAfterStep` guard, and push budget enforcement.
- **External Memory Connections (`GET/PUT/DELETE /api/memory-connections`):** Stores secrets server-side only in `${database}.memory-connections.json`.

### Custom Memory & Compaction Builder + Compaction Port (v0.11)

- **Custom memory & compaction types (`+ Memory type`, `+ Compaction type`):** Create reusable custom memory nodes (`memory_custom`, including `http_webhook` `/recall` & `/retain` adapters) and compaction policy nodes (`compaction_custom`) persisted in SQLite.
- **Dedicated `compaction` port on AI Nodes:** Visual policies (`Sliding Window`, `Structured Compaction`, `LLM Summarizer`, custom types) configure Pi Durable thresholds (`reserveTokens`, `keepRecentTokens`, `backgroundTokens`), strategies, and **Pre-Compaction Memory Flush**.

### Full Bilingual RU / EN Internationalization, Including Instructions (v0.12)

- **Instant Header Toggle (`RU / EN`):** `[data-testid="lang-toggle"]` switches the entire UI, all 20 node definitions, 13 templates, canvas hints, and validation messages immediately without reloading (`localStorage['weltsicht.locale']`, defaulting to `ru`). The English catalog (`shared/i18n-en.ts`) loads lazily only when `EN` is selected.
- **Localized Agent Instructions & Runtime:** System prompts, all 13 template instructions, Draft Architect system prompts, AI task wrappers, memory slot headers (`onCycleBoot` / `onBeforeStep` / `onCycleComplete`), structured compaction summaries, `onYield` self-repair prompts, and preflight messages localize cleanly via `X-Weltsicht-Locale` / `Accept-Language`.
- **Headless CLI:** Supports `--lang <ru|en>` and `WELTSICHT_LANG` across `run`, `validate`, `export`, and `--help`.

## Channels: Telegram and web chat

The **Channels** button in the sidebar connects a saved graph to a live conversation. Every chat gets its own Pi session; agents with `sessionMode = shared` remember the dialogue themselves, other graphs receive a bounded transcript (0–30 turns).

- **Telegram:** create a bot with [@BotFather](https://t.me/BotFather), paste the token and press "Test connection". It uses long polling, so no public address is needed. Commands: `/start`, `/reset`, `/status`. Restrict access with the chat ID allowlist: an empty list lets anyone talk to the bot. To learn your ID, temporarily allow only `1` and message the bot: the refusal includes the chat ID.
- **Web chat:** the `/chat/<id>` page, an `<iframe>` snippet or a `<script>` button. Under `npm start` the `/chat` path is proxied to the server.
- **Outbound messages:** from the panel or `POST /api/channels/<id>/send` with `{ "chatId", "text" }`.

Limits: the server still listens on `127.0.0.1` only and has no administrator authentication, so the web chat is reachable from this machine only. Do not expose `/api`. Graph memory is shared by everyone in a channel. A reply to a turn interrupted by a server restart is not delivered. The bot token is stored locally in `<database>.hub`.

## Archetype and fragment packs

The **Packs** button opens the gallery (three built-in sets), export and import of `.weltsicht-pack.json` files (`schemaVersion: 1`): graphs, fragments and custom memory and compaction types. Export strips recognised keys and tokens (still review the texts: an arbitrary password in free text cannot be detected). Import shows a preview first; conflicts are resolved with `skip`, `rename` or `overwrite`.

## Worldview: the portable `.weltsicht.json` file

The **Worldview** button in the header opens an editor for a cognitive architecture that lives above graphs and sessions: canon (`SOUL.md`), a first message from the AI, memory modules, compaction as a percentage of the context window (70% by default), the Dialogue → Reflection → Consolidation → Proactive phases and, optionally, a cognitive graph. Create one from a template or from the current graph.

A conversation can be started straight from the editor with **Start conversation**: it creates a session holding a snapshot of the worldview (later edits do not change it), the whole canon becomes the instructions (up to 200,000 characters), the opening message is shown as an assistant reply, memory modules are bound to the session, and compaction thresholds are derived from the window percentages. `every_turns` phases run after a turn, `session_end` phases on reset or `POST /api/sessions/:id/worldview/end`, and `schedule` phases from the server scheduler; the turn counter and phase times are stored in the session and survive a restart. In a worldview, `sliding` means what it means in the portable runtime: the earlier history is dropped without a summary and a short marker stays in its place. The canvas node `compaction_sliding` still uses the standard Pi summary.

**Export and use elsewhere** downloads a secret-free file (it holds only `WELTSICHT_MEMORY_…` variable names) and previews what a chat or an agent receives.

```bash
npm run cli -- worldview validate me.weltsicht.json
npm run cli -- worldview chat me.weltsicht.json                      # terminal dialogue, /exit to finish
npm run cli -- worldview chat me.weltsicht.json --input "Hello"
npm run cli -- worldview agent me.weltsicht.json --input "Task"      # runs the file's graph; --approve-all allows tools
npm run cli -- worldview check-memory me.weltsicht.json
npm run cli -- worldview compile me.weltsicht.json --mode chat --json  # for non-TypeScript environments
```

The model comes from the file or from `--provider`/`--model`; keys and subscriptions from environment variables or the providers connected in the UI.

In code:

```ts
import { createPiCompletion, loadWorldviewFromFile } from './server/worldview-loader.js';

const bundle = await loadWorldviewFromFile('./me.weltsicht.json', { mode: 'chat' }); // or 'agent'
const chat = bundle.createChatSession(await createPiCompletion({ model: bundle.modelHint }));
console.log((await chat.start()).openingMessage);
console.log((await chat.send('Hello')).reply);
await chat.end();
bundle.close();
```

`shared/worldview.ts` and `shared/worldview-runtime.ts` depend on neither Angular nor npm packages: copy the `shared/` folder into your project and pass your own `complete` function to `createChatSession`.

Good to know:

- External memory is called over HTTP(S) (`POST /recall`, `POST /retain`); failures are returned in `diagnostics`, direct DSNs are not supported.
- Scheduled phases are triggered by your environment calling `session.tick()` on a live session.
- Outside the Weltsicht CLI the graph does not run by itself: `bundle.cognitiveGraph` is handed to your loop. The "graph" compaction strategy in the portable runtime uses the graph's AI node instructions as the summary instruction.

## Three portable file formats

| File                   | What it carries                                 | When to use it                      |
| ---------------------- | ----------------------------------------------- | ----------------------------------- |
| `.weltsicht.json`      | canon, memory, compaction, phases and one graph | hand over a companion's "character" |
| `.harness.json`        | a graph, policies and a compressor graph        | run a task in the CLI or CI         |
| `.weltsicht-pack.json` | several graphs, fragments and custom types      | share a library                     |

Do not add new formats: extend one of these three.

## Verification & Repository Structure

```powershell
npm run format
npm run check
npm run test:runtime
npm run test:e2e
npm run build
```

- `shared/`: `workflow.ts`, `node-registry.ts`, `node-config.ts`, `i18n.ts`, `i18n-en.ts`, `templates.ts`, `layout.ts`, `session.ts`, `tool-policy.ts`, `pi-export.ts`, `fragments.ts`, `memory-protocol.ts`, `memory-client.ts`, `worldview.ts`, `worldview-runtime.ts`.
- `server/`: `graph-engine.ts` (durable DAG + bounded loops), `runtime.ts`, `docs.ts`, `routes/` (14 HTTP route modules), `services/` (13 runtime service modules and node executors), `sessions.ts`, `memory-engine.ts`, `memory-connections.ts`, `locale.ts`, `extensions.ts`, `provider-auth.ts`, `credentials.ts`, `tools.ts`, `mcp-bridge.ts`, `draft-generator.ts`, `published-mcp.ts`, `http.ts`, `cli.ts`.
- `src/app/`: Angular canvas editor, signal stores, `I18nService`, and lazy `@defer` drawers (`worldview-panel`, `custom-type-builder`, `runner-panel`, `workflow-ops-panel`, `memory-connections`, `providers-auth`, `mcp-manager`, `pack-gallery`, `channels-panel`, `session-panel`, `session-tree`, `context-xray`, `eval-panel`, `run-comparison`, `run-step`).
- `examples/`: portable [examples/verify-fix.harness.json](examples/verify-fix.harness.json) bundle and [examples/extensions/project-info.mjs](examples/extensions/project-info.mjs).

## License & Contributing

- License: [GNU AGPL-3.0](LICENSE) (`AGPL-3.0-only`)
- Contributing guide: [CONTRIBUTING.en.md](CONTRIBUTING.en.md)
- Architecture contract: [docs/architecture/thinking-graph-v3.en.md](docs/architecture/thinking-graph-v3.en.md)
