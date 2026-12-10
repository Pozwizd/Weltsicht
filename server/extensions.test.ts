import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import { createRegistry, type Extension } from '@earendil-works/pi-durable';
import { buildHarnessBundle, generatePiExtensionTs, parseHarnessBundle } from '../shared/pi-export.js';
import type { SessionState } from '../shared/session.js';
import { type ToolCatalogItem, type WorkspaceExtensionStatus } from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import { FileCredentialStore } from './credentials.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

async function tempEnv(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const root = resolve(`.weltsicht/tests/extensions-${crypto.randomUUID()}`);
  const cwd = resolve(root, 'workspace');
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  });
  return { root, cwd, database: resolve(root, 'runtime.sqlite') };
}

async function createTestModels(database: string) {
  const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
  const store = await FileCredentialStore.open(`${database}.auth`);
  const models = createModels({ credentials: store });
  models.setProvider(faux.provider);
  return models;
}

async function startApi(runtime: Awaited<ReturnType<typeof openRuntime>>) {
  const server = createApi(runtime);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  const base = `http://127.0.0.1:${address.port}/api`;
  const post = (path: string, body: unknown = {}) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return {
    base,
    post,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    },
  };
}

test(
  'generates standalone pi.dev TypeScript extension, round-trips HarnessBundle without leaking cwd/secrets, and serves GET /api/sessions/:id/export-ts',
  { timeout: 25000 },
  async (t) => {
    const { root, cwd, database } = await tempEnv(t);
    const models = await createTestModels(database);
    const runtime = await openRuntime(database, models);
    const api = await startApi(runtime);

    try {
      const workflow = templateDiagram('perspectives');
      const compactionWorkflow = templateDiagram('compaction');

      const saveMain = await fetch(`${api.base}/workflows/${workflow.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflow, revision: 0 }),
      });
      assert.equal(saveMain.status, 200);

      const saveCompactor = await fetch(`${api.base}/workflows/${compactionWorkflow.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workflow: compactionWorkflow, revision: 0 }),
      });
      assert.equal(saveCompactor.status, 200);

      const createSessionRes = await api.post('/sessions', {
        title: 'Портативный харнес',
        workflowId: workflow.id,
        cwd,
        toolPolicy: 'confirm',
        compactionStrategy: 'workflow',
        compactionWorkflowId: compactionWorkflow.id,
      });
      assert.equal(createSessionRes.status, 201);
      const createdSession = (await createSessionRes.json()) as SessionState;

      const patchSessionRes = await fetch(`${api.base}/sessions/${createdSession.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          toolRules: [
            { id: 'deny-rm', tool: 'bash', pattern: 'rm -rf', effect: 'deny' },
            { id: 'allow-src', tool: 'write', pattern: 'src/**', effect: 'allow' },
          ],
        }),
      });
      assert.equal(patchSessionRes.status, 200);
      const updatedSession = (await patchSessionRes.json()) as SessionState;
      assert.equal(updatedSession.toolRules?.length, 2);

      const bundle = buildHarnessBundle({
        workflow,
        session: updatedSession,
        compactionWorkflow,
      });
      const bundleJson = JSON.stringify(bundle);
      assert.ok(!bundleJson.includes(cwd));
      assert.ok(!bundleJson.includes('sk-'));

      const parsedBundle = parseHarnessBundle(JSON.parse(bundleJson));
      assert.equal(parsedBundle.workflow.id, workflow.id);
      assert.equal(parsedBundle.compactionWorkflow?.id, compactionWorkflow.id);
      assert.equal(parsedBundle.session?.compactionStrategy, 'workflow');
      assert.equal(parsedBundle.session?.toolRules.length, 2);

      const tsSource = generatePiExtensionTs(bundle);
      assert.ok(tsSource.includes('defineExtension'));
      assert.ok(!tsSource.includes(cwd));
      assert.ok(!tsSource.includes('sk-'));

      const exportPath = resolve(root, 'exported.pi-extension.ts');
      await writeFile(exportPath, tsSource, 'utf8');

      const imported = (await import(pathToFileURL(exportPath).href)) as { default: Extension };
      const registry = createRegistry();
      registry.install(imported.default);

      const installed = registry.snapshot().extension(imported.default.name);
      assert.ok(installed);
      const hooks = installed.hooks ?? [];
      assert.ok(hooks.some((h) => h.task === 'pi.tool'));
      assert.ok(hooks.some((h) => h.task === 'pi.compaction'));

      const exportRes = await fetch(`${api.base}/sessions/${createdSession.id}/export-ts`);
      assert.equal(exportRes.status, 200);
      const exported = (await exportRes.json()) as {
        filename: string;
        content: string;
        bundle: ReturnType<typeof parseHarnessBundle>;
      };
      assert.ok(exported.filename.endsWith('.pi-extension.ts'));
      assert.ok(exported.content.includes('defineExtension'));
      assert.ok(!exported.content.includes(cwd));
      assert.ok(!JSON.stringify(exported.bundle).includes(cwd));
      assert.equal(exported.bundle.workflow.id, workflow.id);
      assert.equal(exported.bundle.compactionWorkflow?.id, compactionWorkflow.id);
      assert.equal(exported.bundle.session?.toolRules.length, 2);
    } finally {
      await api.close();
    }
  },
);

test(
  'loads local workspace extensions from <cwd>/.weltsicht/extensions, isolates reserved/invalid extensions, registers extension tools, and clears them',
  { timeout: 25000 },
  async (t) => {
    const { cwd, database } = await tempEnv(t);
    const models = await createTestModels(database);
    const runtime = await openRuntime(database, models);
    const api = await startApi(runtime);

    try {
      const extDir = resolve(cwd, '.weltsicht', 'extensions');
      await mkdir(extDir, { recursive: true });

      await writeFile(
        resolve(extDir, 'custom-greeter.mjs'),
        [
          "import { defineExtension, defineTool } from '@earendil-works/pi-durable';",
          "import { obj, str } from '@earendil-works/pi-schema';",
          '',
          'const greetTool = defineTool({',
          "  name: 'custom_greet',",
          "  label: 'Custom Greet',",
          "  description: 'Приветствие из локального расширения.',",
          '  parameters: obj({ name: str() }),',
          '  async execute(args) {',
          '    return { output: [{ type: "text", text: `Привет, ${args.name}!` }] };',
          '  },',
          '});',
          '',
          'export default defineExtension({',
          "  name: 'custom-greeter',",
          '  tools: [greetTool],',
          '});',
        ].join('\n'),
        'utf8',
      );

      await writeFile(
        resolve(extDir, 'reserved-bad.mjs'),
        [
          "import { defineExtension } from '@earendil-works/pi-durable';",
          'export default defineExtension({',
          "  name: 'weltsicht',",
          '});',
        ].join('\n'),
        'utf8',
      );

      const initialRes = await fetch(`${api.base}/extensions`);
      assert.equal(initialRes.status, 200);
      const initialStatuses = (await initialRes.json()) as WorkspaceExtensionStatus[];
      assert.deepEqual(initialStatuses, []);

      const loadRes = await api.post('/extensions/load', { cwd });
      assert.equal(loadRes.status, 200);
      const loadedStatuses = (await loadRes.json()) as WorkspaceExtensionStatus[];

      const customEntry = loadedStatuses.find((item) => item.name === 'custom-greeter');
      assert.ok(customEntry);
      assert.equal(customEntry.loaded, true);
      assert.equal(customEntry.toolCount, 1);
      assert.deepEqual(customEntry.tools, ['custom_greet']);
      assert.equal(customEntry.error, undefined);

      const reservedEntry = loadedStatuses.find((item) => item.name === 'weltsicht');
      assert.ok(reservedEntry);
      assert.equal(reservedEntry.loaded, false);
      assert.equal(reservedEntry.toolCount, 0);
      assert.ok(reservedEntry.error && reservedEntry.error.length > 0);

      const toolsRes = await fetch(`${api.base}/tools`);
      assert.equal(toolsRes.status, 200);
      const tools = (await toolsRes.json()) as ToolCatalogItem[];
      const customTool = tools.find((item) => item.name === 'custom_greet');
      assert.ok(customTool);
      assert.equal(customTool.source, 'extension');

      const clearRes = await api.post('/extensions/clear', {});
      assert.equal(clearRes.status, 200);
      const clearedStatuses = (await clearRes.json()) as WorkspaceExtensionStatus[];
      assert.deepEqual(clearedStatuses, []);

      const afterClearExtRes = await fetch(`${api.base}/extensions`);
      assert.equal(afterClearExtRes.status, 200);
      assert.deepEqual(await afterClearExtRes.json(), []);

      const afterClearToolsRes = await fetch(`${api.base}/tools`);
      assert.equal(afterClearToolsRes.status, 200);
      const afterClearTools = (await afterClearToolsRes.json()) as ToolCatalogItem[];
      assert.ok(!afterClearTools.some((item) => item.name === 'custom_greet'));
    } finally {
      await api.close();
    }
  },
);
