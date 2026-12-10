# Executable Thinking Graph v3

**Language / Язык:** [Русский](thinking-graph-v3.md) | English

First product loop implemented: describe multiple solution branches, merge their outputs, gather a human decision, edit a step, and compare a new run against the baseline. Built on a custom Angular canvas with quick actions and Pi Durable, with zero Langflow source code copied and no extra runtime dependencies added.

## Node Definitions & Ports

`shared/node-registry.ts` defines the core node schemas: metadata, `schemaVersion`, typed inputs and outputs, configuration fields, limits, and hints. These definitions drive the parser, validator, palette library, and inspector. Shared config fields remain backward-compatible with existing saves.

Every node uses `schemaVersion: 1`. Links carry `output` port IDs (`default`, `true`, `false`) and `targetPort` IDs (`input`, `items`, `memory`, `compaction`). Display names are localized (`ru` / `en`), while port IDs are invariant for persistence and execution. Port data types include `text`, `bundle`, `memory`, and `compaction`. Standard inputs accept a single upstream output; Collector `items` accepts multiple branches.

The parser upgrades v2 diagrams to v3, rejecting unknown versions and strictly requiring explicit `Collector` nodes when fan-in merges into single-input nodes.

## Execution Ledger

The Pi Durable workflow task uses `weltsicht.graph-with-ports` (`version: 2..5`). Legacy tasks stay registered so pre-existing persisted runs continue with their original semantics.

Graph execution state tracks resolution status for each edge (`pending`, `active`, `skipped`), completed nodes, and step counters. Recording a step output and resolving outgoing links happen atomically inside a single Pi transaction.

A node becomes ready once all incoming edges resolve. If no active upstream branch reaches it, the node is marked `skipped` and skip propagation continues downstream. Collector runs once over active branches in graph edge order without waiting on untaken branches. Independent AI and Wait branches execute concurrently in `failFast` batches, streaming partial text from `LiveDoc` to `RunDoc`. Saved workflows live in `WorkflowDoc` and support safe `DELETE /api/workflows/:id` when idle.

## Outputs & Provenance

Each executed step stores its own config snapshot and structured input list (`id`, source node/label, data type, `text`, `context`, direct `items`). Maximum text size per step output or context is `100,000` characters.

`RunState.graph` captures the immutable graph snapshot for a run, isolated from canvas draft edits. Canvas step status indicators require matching workflow ID, revision, and a clean draft.

## Human Approval

Approval nodes persist a `pending` `HumanRequest` containing unique ID, prompt, optional editable `draft`, creation time, and deadline. While waiting, the workflow awaits durable state without polling and restores exact remaining timers across SQLite restarts.

Decisions commit transactionally with idempotency protection (re-submitting the same decision is a no-op; conflicting decisions return `409`; expired requests route to `No` unless `seconds: 0`).

## Replay & Comparison

Replay launches a new run referencing `parentRunId` and `restartNodeId`, recomputing the target node and its downstream subgraph while reusing immutable upstream results (`reusedFrom`). Layout/color changes never invalidate step outputs; config/type/edge edits do. Approval steps always re-prompt.

Comparison diffs inputs, final output, token/cost totals (`UsageDoc`), step statuses, outputs, and configs. Batch evaluations (`EvalSuiteDoc`) support deterministic assertions, `json_schema`, and `llm_judge` with history persistence.

## Tools, Knowledge Base, MCP & Draft Generator

- **Human Review & Models:** `approval` passes previous output into `HumanRequest.draft` (`editedOutput`, `editedByHuman`). AI nodes support `thinkingLevel` (`off | low | medium | high`) and aggregate usage into `RunStep.usage` / `RunState.usage`.
- **DAG Layout & Draft Architect:** `shared/layout.ts` lays out non-overlapping DAG layers; `server/draft-generator.ts` (`POST /api/workflows/draft`) generates graphs from natural-language descriptions in both Russian and English (`X-Weltsicht-Locale` / `Accept-Language`), auto-inserting `collect` on fan-in and retrying repair once.
- **Knowledge Base & Tools (`server/tools.ts`):** `.md`, `.txt`, `.json`, `.csv` docs in `${database}.knowledge` with path traversal protection via `/api/knowledge` and `knowledge_list` / `knowledge_read`, plus SSRF-safe `web_fetch`.
- **MCP Bridge (`server/mcp-bridge.ts`):** Streamable HTTP MCP servers configured in `${database}.mcp.json` register as `mcp__<server>__<tool>` without exposing auth header secrets over HTTP.

## Pattern Library

Marquee selection, Shift + click, and Ctrl/Cmd + A operate on multi-node groups with unified move/duplicate/delete undo history. Pattern fragments store normalized positions, internal edges, and open boundary ports with independent fresh IDs upon insertion.

## Visual Agent Harness Architecture (v0.2–v0.12)

- **Bounded Loops (`Verify → Fix`, task `version: 4`):** `CanvasLink.loop` back-edges from `condition` / `approval` nodes iterate up to `maxIterations` (`1..50`) with per-step iteration numbers (`#1`, `#2`, ...), excluded from DAG layering in `layoutDiagram`.
- **Persistent Sessions & Sandboxing (`server/sessions.ts`):** `SessionDoc` / `SessionCtxDoc` bind runs to durable sessions (`isolated | shared | forked`), `cwd`-sandboxed coding tools (`read`, `write`, `edit`, `bash`, `powershell`), `deny`-first `toolRules` (`shared/tool-policy.ts`), visual diffs/command previews in `beforeTool`, `Context X-Ray` (`omit`/`replace`), branch forks & diffs, and `Compaction as a Graph` via `beforeCompact` and `compact`.
- **Multi-provider OAuth & `pi.dev` (`server/provider-auth.ts`, `shared/pi-export.ts`, `server/cli.ts`):** Unified auth (`auth_url`, `device_code`, server-side `FileCredentialStore`), `.pi-extension.ts` / `.harness.json` export without secret/path leakage, workspace extensions from `<cwd>/.weltsicht/extensions`, and headless CLI (`run | validate | export`).
- **Versioning, Published HTTP API v2 & Schedules:** `WorkflowHistoryDoc` diffs/restore, `/api/published/:slug/{run,stream,mcp}` with SHA-256 Bearer auth & OpenAPI 3.1.0, interval `ScheduleDoc` with windows and `stopPolicy` auto-termination.
- **Pi 1.8.0 Native Features, Composition & Visual Memory (v0.8–v0.11):** QuickJS `codemode`, deferred `tool_search`, `onYield` self-repair gates, `workflow__<id>` subworkflow composition (`MAX_SUBWORKFLOW_DEPTH = 3`), 5 orthogonal memory modules (`memory_canon`, `memory_state`, `memory_wiki`, `memory_rag`, `memory_experiential`) + custom `memory_custom` across 4 lifecycle slots, and dedicated `compaction` port modules (`compaction_*`).
- **Full RU / EN Localization (v0.12):** Lazy-loaded English catalog (`shared/i18n-en.ts`), request-scoped `AsyncLocalStorage` locale propagation (`server/locale.ts`), localized prompts/templates/memory headers/runtime messages, `--lang ru|en` CLI flag, and instant zero-reload `RU / EN` UI switcher.
