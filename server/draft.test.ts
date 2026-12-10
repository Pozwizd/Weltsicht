import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import { layoutDiagram, validateWorkflow } from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import type { Diagram } from '../shared/workflow.js';
import { openRuntime } from './runtime.js';
import { createApi } from './http.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/draft-${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of ['', '-wal', '-shm', '.auth', '.knowledge', '.mcp.json']) {
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
    }
  });
  return path;
}

test('layoutDiagram arranges DAG layers left-to-right without overlapping nodes', () => {
  for (const kind of ['perspectives', 'decision'] as const) {
    const graph = templateDiagram(kind);
    for (const node of graph.nodes) {
      node.x = 120;
      node.y = 120;
    }
    const laidOut = layoutDiagram(graph);
    const coords = new Set(laidOut.nodes.map((node) => `${node.x}:${node.y}`));
    assert.equal(coords.size, laidOut.nodes.length);
    for (const link of laidOut.links) {
      const from = laidOut.nodes.find((node) => node.id === link.from)!;
      const to = laidOut.nodes.find((node) => node.id === link.to)!;
      assert.ok(from.x < to.x, `${kind}: ${from.label} should be left of ${to.label}`);
    }
    if (kind === 'decision') {
      const trueLink = laidOut.links.find((link) => link.output === 'true')!;
      const falseLink = laidOut.links.find((link) => link.output === 'false')!;
      const trueTarget = laidOut.nodes.find((node) => node.id === trueLink.to)!;
      const falseTarget = laidOut.nodes.find((node) => node.id === falseLink.to)!;
      assert.ok(trueTarget.y < falseTarget.y, 'true branch should sit above false branch');
    }
  }
});

test(
  'POST /api/workflows/draft auto-inserts collect on fan-in and applies layout',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      () =>
        fauxAssistantMessage(
          JSON.stringify({
            title: 'Параллельный разбор',
            nodes: [
              { id: 'in', type: 'input', label: 'Запрос' },
              {
                id: 'a1',
                type: 'agent',
                label: 'Продукт',
                instructions: 'Оцени ценность для пользователя.',
                prompt: '{{input}}',
              },
              {
                id: 'a2',
                type: 'agent',
                label: 'Архитектор',
                instructions: 'Оцени технические риски.',
                prompt: '{{input}}',
              },
              { id: 'out', type: 'output', label: 'Сводка', text: '{{previous}}' },
            ],
            links: [
              { from: 'in', to: 'a1', output: 'default' },
              { from: 'in', to: 'a2', output: 'default' },
              { from: 'a1', to: 'out', output: 'default' },
              { from: 'a2', to: 'out', output: 'default' },
            ],
          }),
        ),
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    const base = `http://127.0.0.1:${address.port}/api`;
    try {
      const response = await fetch(`${base}/workflows/draft`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Оцени идею с точки зрения продукта и архитектуры' }),
      });
      assert.equal(response.status, 200);
      const draft = (await response.json()) as Diagram;
      assert.equal(draft.title, 'Параллельный разбор');
      assert.ok(draft.nodes.some((node) => node.type === 'collect'));
      assert.deepEqual(validateWorkflow(draft), []);
      for (const link of draft.links) {
        const from = draft.nodes.find((node) => node.id === link.from)!;
        const to = draft.nodes.find((node) => node.id === link.to)!;
        assert.ok(from.x < to.x);
      }
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);

test(
  'POST /api/workflows/draft retries once to self-repair malformed output',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    let attempts = 0;
    faux.setResponses([
      () => {
        attempts++;
        return fauxAssistantMessage('Не JSON, а произвольный текст без структуры');
      },
      () => {
        attempts++;
        return fauxAssistantMessage(
          JSON.stringify({
            title: 'Исправленный граф',
            nodes: [
              { id: 'start', type: 'input', label: 'Вход' },
              {
                id: 'analyst',
                type: 'agent',
                label: 'Аналитик',
                instructions: 'Разбери запрос.',
                prompt: '{{input}}',
              },
              { id: 'end', type: 'output', label: 'Ответ', text: '{{previous}}' },
            ],
            links: [
              { from: 'start', to: 'analyst', output: 'default' },
              { from: 'analyst', to: 'end', output: 'default' },
            ],
          }),
        );
      },
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t), models);
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No address');
    const base = `http://127.0.0.1:${address.port}/api`;
    try {
      const response = await fetch(`${base}/workflows/draft`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Собери простой линейный граф анализа' }),
      });
      assert.equal(response.status, 200);
      const draft = (await response.json()) as Diagram;
      assert.equal(attempts, 2);
      assert.equal(draft.title, 'Исправленный граф');
      assert.deepEqual(validateWorkflow(draft), []);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);
