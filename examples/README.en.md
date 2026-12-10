# Weltsicht Harness & Extension Examples

**Language / Язык:** [Русский](README.md) | English

This directory contains ready-to-use open-source examples for the visual editor, Headless CLI, and `@earendil-works/pi-durable` interoperability:

1. **[verify-fix.harness.json](verify-fix.harness.json)** — portable harness bundle (`weltsicht.harness-bundle` v1) free of secrets and local paths:
   - **Code → Verify → Fix** loop (`maxIterations: 3`, `loop: true` back-edge)
   - **Context Compressor Workflow** for the `workflow` compaction strategy
   - Granular tool policy rules (`deny` for `rm -rf` and `.env*`, `allow` for `git status`)

2. **[extensions/project-info.mjs](extensions/project-info.mjs)** — local `pi.dev` extension (`defineExtension` + `defineTool`) registering a `project_summary` tool.

## Quick Commands

Validate the harness bundle:

```powershell
npm run cli -- validate examples/verify-fix.harness.json --json --lang en
```

Export a standalone `defineExtension(...)` TypeScript module:

```powershell
npm run cli -- export examples/verify-fix.harness.json --out .weltsicht/verify-fix.pi-extension.ts --lang en
```

Run a headless built-in template (no API key required):

```powershell
npm run cli -- run template:perspectives --input "Compare caching strategies" --json --lang en
```

Run `verify-fix.harness.json` against a target workspace with a configured provider and `--approve-all`:

```powershell
npm run cli -- run examples/verify-fix.harness.json --input "Add unit tests" --cwd ./my-project --approve-all --lang en
```

To attach [extensions/project-info.mjs](extensions/project-info.mjs) to a project, copy it into `<cwd>/.weltsicht/extensions/project-info.mjs` and click **Load from .weltsicht/extensions** in the **Session** tab (or pass `--cwd <cwd>` to `npm run cli -- run`).
