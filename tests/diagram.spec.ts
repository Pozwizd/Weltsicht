import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { emptyDiagram, makeLink, makeNode } from '../shared/workflow';
import { templateDiagram } from '../shared/templates';

test('shows a thinking constructor and connected Pi Durable runtime', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Соберите ход мысли.' })).toBeVisible();
  await expect(page.locator('.runtime-badge')).toHaveClass(/online/);
  await expect(page.locator('.shape-card')).toHaveCount(18);
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await page.screenshot({ path: testInfo.outputPath('thinking-workspace.png') });
});

test('edits cognitive node configuration and restores the draft', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Добавить: AI-узел', exact: true }).click();
  await page.getByRole('textbox', { name: 'Название узла', exact: true }).fill('Критик');
  await page
    .getByRole('textbox', { name: 'Инструкция роли', exact: true })
    .fill('Найди противоречия и оцени риски.');
  await page.getByRole('textbox', { name: 'Модель', exact: true }).fill('custom-model');
  await page.getByRole('combobox', { name: 'Провайдер модели' }).selectOption('anthropic');
  await expect(page.locator('.thinking-node-label')).toHaveText('Критик');
  await page.reload();
  await page.locator('.element').click();
  await expect(page.getByRole('textbox', { name: 'Инструкция роли' })).toHaveValue(
    'Найди противоречия и оцени риски.',
  );
  await expect(page.getByRole('textbox', { name: 'Модель', exact: true })).toHaveValue('custom-model');
  await expect(page.getByRole('combobox', { name: 'Провайдер модели' })).toHaveValue('anthropic');
});

test('connects nodes and supports undo, redo and deletion', async ({ page }) => {
  await page.goto('/');
  const canvas = await page.locator('.canvas').boundingBox();
  if (!canvas) throw new Error('No canvas');
  await page.getByRole('button', { name: 'Создать узел', exact: true }).click();
  await page.mouse.click(canvas.x + 170, canvas.y + 220);
  await page.mouse.click(canvas.x + 500, canvas.y + 350);
  await expect(page.locator('.element')).toHaveCount(2);
  await page.getByRole('button', { name: 'Связать', exact: true }).click();
  await page.locator('.element').first().click();
  await page.locator('.element').last().click();
  await expect(page.locator('.link')).toHaveCount(1);
  await page.getByRole('textbox', { name: 'Подпись связи' }).fill('Передать анализ');
  await page.getByRole('button', { name: 'Прямая', exact: true }).click();
  await expect(page.locator('.link-label')).toHaveText('Передать анализ');
  await page.getByRole('button', { name: 'Выделение', exact: true }).click();
  await page.locator('.element').first().click();
  await page.keyboard.press('Delete');
  await expect(page.locator('.element')).toHaveCount(1);
  await expect(page.locator('.link')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.element')).toHaveCount(2);
  await expect(page.locator('.link')).toHaveCount(1);
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('.element')).toHaveCount(1);
});

test('drags at changed zoom and keyboard moves selected nodes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Добавить: Контекст', exact: true }).click();
  await page.getByRole('button', { name: 'Увеличить масштаб' }).click();
  const node = page.locator('.element');
  const original = await node.getAttribute('style');
  const box = await node.boundingBox();
  if (!box) throw new Error('No node');
  await page.mouse.move(box.x + 65, box.y + 55);
  await page.mouse.down();
  await page.mouse.move(box.x + 153, box.y + 99, { steps: 7 });
  await page.mouse.up();
  await expect(node).not.toHaveAttribute('style', original!);
  await page.keyboard.press('Control+z');
  await expect(node).toHaveAttribute('style', original!);
  await node.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await expect(node).not.toHaveAttribute('style', original!);
});

test('executes a graph through the real backend and restores history', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Попробовать без модели', exact: true }).click();
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('textbox', { name: 'Входная задача' }).fill('Разобрать сложную задачу');
  await page.getByRole('button', { name: 'Выполнить', exact: true }).click();
  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  await expect(page.locator('.step-list > button')).toHaveCount(3);
  await page.getByRole('button', { name: 'Результат', exact: true }).click();
  await expect(page.locator('.result-output')).toContainText('Разобрать сложную задачу');
  await expect(page.locator('.result-output')).toContainText('Отделяй факты от предположений');
  await page.screenshot({ path: testInfo.outputPath('thinking-run.png') });
  await page.reload();
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('button', { name: 'История', exact: true }).click();
  await expect(page.locator('.run-history')).toContainText('Разобрать сложную задачу');
  await page.locator('.run-history button').first().click();
  await expect(page.locator('.step-list > button')).toHaveCount(3);
});

test('condition output executes only the selected branch', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Структуры', exact: true }).click();
  await page.getByRole('button', { name: 'Разбор по условию', exact: false }).click();
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('textbox', { name: 'Входная задача' }).fill('Как устроить исследование?');
  await page.getByRole('button', { name: 'Выполнить', exact: true }).click();
  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  await expect(page.locator('.step-list')).toContainText('Нужен анализ');
  await expect(page.locator('.step-list')).not.toContainText('Прямой ответ');
  await page.locator('.step-list button').nth(1).click();
  await expect(page.locator('.branch-result')).toHaveText('Выбрана ветка: Да');
});

test('saves graph versions, reopens server library and validates before launch', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Добавить: Задача', exact: true }).click();
  await page.getByRole('textbox', { name: 'Название графа' }).fill(`Исследование ${Date.now()}`);
  await page.getByRole('textbox', { name: 'Название графа' }).press('Enter');
  const title = await page.getByRole('textbox', { name: 'Название графа' }).inputValue();
  await expect(page.locator('.save-graph')).toBeEnabled();
  await page.locator('.save-graph').click();
  await expect(page.locator('.save-graph')).toContainText('Сохранено');
  await page.getByRole('button', { name: 'Проверить граф', exact: true }).click();
  await expect(page.getByLabel('Замечания к графу')).toContainText('Результат');
  await page.getByRole('button', { name: 'Новый граф', exact: true }).click();
  await page.getByRole('button', { name: 'Открыть граф', exact: true }).click();
  await page.getByRole('button', { name: /^Мои графы/ }).click();
  await page.getByRole('button', { name: new RegExp(title) }).click();
  await expect(page.locator('.element')).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: 'Название графа' })).toHaveValue(title);
});

test('imports and exports executable graph JSON and escaped SVG', async ({ page }) => {
  await page.goto('/');
  const graph = templateDiagram('starter');
  graph.nodes[0].label = '<script>alert(1)</script> & задача';
  await page.locator('input[type=file]').setInputFiles({
    name: 'graph.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(graph)),
  });
  await expect(page.locator('.element')).toHaveCount(3);
  await page.getByRole('button', { name: 'Экспорт графа', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'JSON Исходный граф', exact: false }).click();
  const download = await downloadPromise;
  const exported = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(exported.nodes[1].config.text).toContain('Отделяй');
  expect(exported.version).toBe(3);
  await page.getByRole('button', { name: 'Экспорт графа', exact: true }).click();
  const svgPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'SVG Изображение', exact: false }).click();
  const svg = await svgPromise;
  const xml = await readFile((await svg.path())!, 'utf8');
  expect(xml).not.toContain('<script>');
  expect(xml).toContain('&lt;script&gt;');
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(page.locator('.element')).toHaveCount(3);
  await expect(page.getByRole('status')).toContainText('версии 2');
});

test('stops a durable waiting node and shows the committed status', async ({ page }) => {
  await page.goto('/');
  const graph = templateDiagram('starter');
  const wait = makeNode('wait', 420, 240);
  wait.config.seconds = 60;
  graph.nodes[1] = wait;
  graph.links = [makeLink(graph.nodes[0].id, wait.id), makeLink(wait.id, graph.nodes[2].id)];
  await page.locator('input[type=file]').setInputFiles({
    name: 'wait.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(graph)),
  });
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('textbox', { name: 'Входная задача' }).fill('Пауза для продолжения');
  await page.getByRole('button', { name: 'Выполнить', exact: true }).click();
  await expect(page.locator('.step-list')).toContainText('Ожидание');
  await page.getByRole('button', { name: 'Остановить', exact: true }).click();
  await expect(page.locator('.run-state-label')).toContainText('Остановлен');
});

test('works on a narrow touch screen with node configuration and execution', async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    baseURL: 'http://127.0.0.1:4201',
  });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Открыть библиотеку' }).tap();
  await page.getByRole('button', { name: 'Добавить: AI-узел', exact: true }).tap();
  await page.getByRole('button', { name: 'Открыть свойства' }).tap();
  await page.getByRole('textbox', { name: 'Инструкция роли' }).fill('Оцени идею с другой стороны.');
  await page.getByRole('textbox', { name: 'Название узла', exact: true }).tap();
  await expect(page.getByRole('textbox', { name: 'Инструкция роли' })).toHaveValue(
    'Оцени идею с другой стороны.',
  );
  await page.getByRole('button', { name: 'Закрыть свойства' }).tap();
  await page.getByRole('button', { name: 'Открыть библиотеку' }).tap();
  await page.getByRole('button', { name: 'Структуры', exact: true }).tap();
  await page.getByRole('button', { name: 'Первый граф', exact: false }).tap();
  await page.getByRole('button', { name: 'Открыть граф', exact: true }).tap();
  await page.getByRole('button', { name: 'Запустить', exact: true }).tap();
  await page.getByRole('textbox', { name: 'Входная задача' }).fill('Тест на телефоне');
  await page.getByRole('button', { name: 'Выполнить', exact: true }).tap();
  await expect(page.locator('.run-state-label')).toContainText('Завершён');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('mobile-thinking.png') });
  await context.close();
});

test('deletes a saved workflow from the library and undoes node type changes atomically', async ({
  page,
}) => {
  await page.goto('/');
  const title = `Удаляемый ${Date.now()}`;
  await page.getByRole('button', { name: 'Структуры', exact: true }).click();
  await page.getByRole('button', { name: 'Разбор по условию', exact: false }).click();
  await page.getByRole('textbox', { name: 'Название графа' }).fill(title);
  await page.getByRole('textbox', { name: 'Название графа' }).press('Enter');
  await page.locator('.save-graph').click();
  await expect(page.locator('.save-graph')).toContainText('Сохранено');
  await page.getByRole('button', { name: /^Мои графы/ }).click();
  const savedItem = page.locator('.saved-graph-item').filter({ hasText: title });
  await expect(savedItem).toHaveCount(1);
  await savedItem.getByRole('button', { name: 'Удалить граф', exact: true }).click();
  await expect(savedItem).toHaveCount(0);
  await expect(page.locator('.element')).toHaveCount(4);
  await expect(page.locator('.save-graph')).toContainText('Сохранить');

  await page.locator('.element[data-type="condition"]').click();
  const typeSelect = page.getByRole('combobox', { name: 'Тип узла' });
  await typeSelect.selectOption('output');
  await expect(page.locator('.element[data-type="condition"]')).toHaveCount(0);
  await expect(page.locator('.link')).toHaveCount(1);
  await page.locator('.canvas').click({ position: { x: 20, y: 20 } });
  await page.keyboard.press('Control+z');
  await expect(page.locator('.element[data-type="condition"]')).toHaveCount(1);
  await expect(page.locator('.link')).toHaveCount(3);
});

test('views workflow revision history diff and restores an earlier revision as a new version', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Попробовать без модели', exact: true }).click();
  await expect(page.locator('.element')).toHaveCount(3);

  await page.locator('.save-graph').click();
  await expect(page.locator('.save-graph')).toContainText('Сохранено');

  await page.getByRole('button', { name: 'Узлы мышления', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить: Контекст', exact: true }).click();
  await expect(page.locator('.element')).toHaveCount(4);

  await page.locator('.save-graph').click();
  await expect(page.locator('.save-graph')).toContainText('Сохранено');

  await page.locator('.canvas').click({ position: { x: 20, y: 20 } });
  const historyPanel = page.getByLabel('История версий графа');
  await expect(historyPanel).toBeVisible();
  await expect(historyPanel).toContainText('v2');
  await expect(historyPanel).toContainText('v1');

  await historyPanel.locator('.revision-row', { hasText: 'v1' }).click();
  await expect(historyPanel.locator('.revision-diff')).toContainText('+ Контекст');

  await historyPanel.getByRole('button', { name: 'Откатить к v1' }).click();
  await expect(page.locator('.element')).toHaveCount(3);
  await expect(page.getByText('Граф восстановлен из версии v1 (новая версия v3).')).toBeVisible();
  await expect(historyPanel).toContainText('v3');
  await expect(historyPanel).toContainText('откат с v1');
});

test('publishes saved workflow as local HTTP API with Bearer token and invokes it end-to-end', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Попробовать без модели', exact: true }).click();
  await page.locator('.save-graph').click();
  await expect(page.locator('.save-graph')).toContainText('Сохранено');

  await page.locator('.canvas').click({ position: { x: 20, y: 20 } });
  const publishPanel = page.getByLabel('Публикация HTTP API');
  await expect(publishPanel).toBeVisible();

  const slug = `starter-api-${Date.now()}`;
  await publishPanel.getByRole('textbox', { name: 'Адрес API (slug)' }).fill(slug);
  await publishPanel.getByRole('button', { name: 'Опубликовать API' }).click();

  const tokenCode = publishPanel.locator('.publish-token-box code');
  await expect(tokenCode).toBeVisible();
  const token = (await tokenCode.textContent())?.trim() ?? '';
  expect(token.startsWith('wl_')).toBe(true);
  await expect(publishPanel.locator('.publish-snippet')).toContainText(`/api/published/${slug}/run`);

  const unauthRes = await page.request.post(`/api/published/${slug}/run`, {
    data: { input: 'Без авторизации' },
  });
  expect(unauthRes.status()).toBe(401);

  const apiRes = await page.request.post(`/api/published/${slug}/run`, {
    headers: { authorization: `Bearer ${token}` },
    data: { input: 'Проверка E2E API' },
  });
  expect(apiRes.status()).toBe(200);
  const body = (await apiRes.json()) as { status: string; output: string };
  expect(body.status).toBe('completed');
  expect(body.output).toContain('Проверка E2E API');

  const openapiRes = await page.request.get('/api/published/openapi.json');
  expect(openapiRes.status()).toBe(200);
  const openapi = (await openapiRes.json()) as { openapi: string; paths: Record<string, unknown> };
  expect(openapi.openapi).toBe('3.1.0');
  expect(openapi.paths[`/api/published/${slug}/run`]).toBeTruthy();

  await publishPanel.getByRole('button', { name: 'SSE (/stream)', exact: true }).click();
  await expect(publishPanel.locator('.publish-snippet')).toContainText(`/api/published/${slug}/stream`);

  const streamRes = await page.request.post(`/api/published/${slug}/stream`, {
    headers: { authorization: `Bearer ${token}` },
    data: { input: 'Проверка SSE E2E' },
  });
  expect(streamRes.status()).toBe(200);
  expect(streamRes.headers()['content-type'] ?? '').toContain('text/event-stream');
  const streamText = await streamRes.text();
  expect(streamText).toContain('"status":"completed"');
  expect(streamText).toContain('Проверка SSE E2E');

  await publishPanel.getByRole('button', { name: 'Снять с публикации' }).click();
  await expect(publishPanel.locator('.publish-snippet')).toHaveCount(0);
});

test('configures, tests connection, and removes an MCP server from the visual MCP manager without leaking secrets', async ({
  page,
}) => {
  const mcpServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method: string };
    if (payload.method === 'notifications/initialized') {
      res.writeHead(202).end();
      return;
    }
    if (payload.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: payload.id,
          result: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            serverInfo: { name: 'demo', version: '1' },
          },
        }),
      );
      return;
    }
    if (payload.method === 'tools/list') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: payload.id,
          result: {
            tools: [
              {
                name: 'ping',
                description: 'Ping demo tool',
                inputSchema: { type: 'object', properties: {} },
              },
            ],
          },
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => mcpServer.listen(0, '127.0.0.1', r));
  const addr = mcpServer.address();
  if (!addr || typeof addr === 'string') throw new Error('No MCP address');

  try {
    await page.setViewportSize({ width: 1600, height: 960 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Настроить MCP', exact: true }).click();

    const dialog = page.locator('dialog.mcp-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Имя MCP-сервера' }).fill('demo');
    await dialog.getByRole('textbox', { name: 'URL MCP-сервера' }).fill(`http://127.0.0.1:${addr.port}/mcp`);
    await dialog.getByRole('textbox', { name: 'Имя заголовка авторизации' }).fill('x-demo-key');
    await dialog.getByLabel('Значение заголовка авторизации').fill('top-secret-token');
    await dialog.getByRole('button', { name: 'Сохранить и подключить', exact: true }).click();

    const row = dialog.locator('[data-mcp-server="demo"]');
    await expect(row).toBeVisible();
    await expect(row).toContainText('Подключён');
    await expect(row).toContainText('mcp__demo__ping');
    await expect(row).toContainText('заголовки сохранены');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('top-secret-token');

    await row.getByRole('button', { name: 'Удалить', exact: true }).click();
    await expect(row).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Закрыть окно MCP', exact: true }).click();
    await expect(dialog).not.toBeVisible();
  } finally {
    mcpServer.close();
    mcpServer.closeAllConnections();
  }
});

test('creates a workflow schedule, triggers it manually, persists across reload, and deletes it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Попробовать без модели', exact: true }).click();
  await page.locator('.save-graph').click();
  await expect(page.locator('.save-graph')).toContainText('Сохранено');

  await page.locator('.canvas').click({ position: { x: 20, y: 20 } });
  const schedulePanel = page.getByLabel('Расписание запусков');
  await expect(schedulePanel).toBeVisible();

  await schedulePanel.getByRole('textbox', { name: 'Задача для расписания' }).fill('Плановый аудит');
  await schedulePanel.getByRole('spinbutton', { name: 'Интервал (мин)' }).fill('15');
  await schedulePanel.getByRole('button', { name: 'Добавить расписание', exact: true }).click();

  const item = schedulePanel.locator('.schedule-item');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('Плановый аудит');
  await expect(item).toContainText('Активно · каждые 15 мин');

  await item.getByRole('button', { name: 'Запустить сейчас', exact: true }).click();
  await expect(item).toContainText('Запусков: 1');
  await expect(item).toContainText('Завершён');

  await page.reload();
  await page.locator('.canvas').click({ position: { x: 20, y: 20 } });
  const reloadedItem = page.getByLabel('Расписание запусков').locator('.schedule-item');
  await expect(reloadedItem).toHaveCount(1);
  await expect(reloadedItem).toContainText('Запусков: 1');

  await reloadedItem.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(reloadedItem).toHaveCount(0);
});

test('shows agent readiness checklist and resolves missing provider API key & MCP connection from onboarding buttons', async ({
  page,
}) => {
  const mcpServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method: string };
    if (payload.method === 'notifications/initialized') {
      res.writeHead(202).end();
      return;
    }
    if (payload.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: payload.id,
          result: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            serverInfo: { name: 'crm', version: '1' },
          },
        }),
      );
      return;
    }
    if (payload.method === 'tools/list') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: payload.id,
          result: {
            tools: [
              { name: 'lookup', description: 'Lookup CRM', inputSchema: { type: 'object', properties: {} } },
            ],
          },
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => mcpServer.listen(0, '127.0.0.1', r));
  const addr = mcpServer.address();
  if (!addr || typeof addr === 'string') throw new Error('No MCP addr');

  try {
    const graph = templateDiagram('starter');
    const agent = makeNode('agent', 440, 240, 'CRM Агент');
    agent.config.provider = 'anthropic';
    agent.config.model = 'claude-sonnet-4-5';
    agent.config.tools = ['mcp__crm__lookup'];
    graph.nodes[1] = agent;
    graph.links = [makeLink(graph.nodes[0].id, agent.id), makeLink(agent.id, graph.nodes[2].id)];

    await page.setViewportSize({ width: 1600, height: 960 });
    await page.goto('/');
    await page.locator('input[type=file]').setInputFiles({
      name: 'crm-agent.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(graph)),
    });

    const readiness = page.getByLabel('Готовность агента');
    await expect(readiness).toBeVisible();
    await expect(readiness).toContainText('Нужна настройка: 2');
    await expect(readiness).toContainText('Anthropic');
    await expect(readiness).toContainText('MCP: crm');

    // Connect missing Anthropic API key via one-click button
    await readiness
      .locator('.readiness-row', { hasText: 'Anthropic' })
      .getByRole('button', { name: 'Подключить', exact: true })
      .click();
    const provDialog = page.locator('dialog.providers-dialog');
    await expect(provDialog).toBeVisible();
    await provDialog.getByLabel('API-ключ провайдера').fill('sk-ant-e2e-readiness-test');
    await provDialog.getByRole('button', { name: 'Сохранить API-ключ' }).click();
    await expect(provDialog.locator('.auth-status-banner')).toContainText('Подключён (API-ключ)');
    await provDialog.getByRole('button', { name: 'Закрыть окно провайдеров' }).click();
    await expect(readiness).toContainText('Нужна настройка: 1');

    // Connect missing MCP server 'crm' via one-click button (name prefilled!)
    await readiness
      .locator('.readiness-row', { hasText: 'MCP: crm' })
      .getByRole('button', { name: 'Подключить', exact: true })
      .click();
    const mcpDialog = page.locator('dialog.mcp-dialog');
    await expect(mcpDialog).toBeVisible();
    await expect(mcpDialog.getByRole('textbox', { name: 'Имя MCP-сервера' })).toHaveValue('crm');
    await mcpDialog
      .getByRole('textbox', { name: 'URL MCP-сервера' })
      .fill(`http://127.0.0.1:${addr.port}/mcp`);
    await mcpDialog.getByRole('button', { name: 'Сохранить и подключить', exact: true }).click();
    await expect(mcpDialog.locator('[data-mcp-server="crm"]')).toContainText('Подключён');
    await mcpDialog.getByRole('button', { name: 'Закрыть окно MCP', exact: true }).click();

    await expect(readiness).toContainText('Готов к запуску');

    // Clean up credentials & MCP server
    await page.getByRole('button', { name: 'Настроить MCP', exact: true }).click();
    await mcpDialog
      .locator('[data-mcp-server="crm"]')
      .getByRole('button', { name: 'Удалить', exact: true })
      .click();
    await mcpDialog.getByRole('button', { name: 'Закрыть окно MCP', exact: true }).click();
    await page.getByRole('button', { name: 'Провайдеры и подписки' }).click();
    await provDialog.locator('[data-provider-id="anthropic"]').click();
    await provDialog.getByRole('button', { name: 'Отключить', exact: true }).click();
    await provDialog.getByRole('button', { name: 'Закрыть окно провайдеров' }).click();
  } finally {
    mcpServer.close();
    mcpServer.closeAllConnections();
  }
});

test('configures agent auto-termination stopPolicy in inspector and displays stopReason after execution', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  await page.goto('/');
  const cyclicNoAi = emptyDiagram();
  cyclicNoAi.title = 'Циклический граф с авто-стопом';
  const inNode = makeNode('input', 80, 220, 'Старт');
  const workNode = makeNode('transform', 360, 220, 'Формулировка цикла');
  workNode.config.text = 'Ответ: {{input}}';
  const condNode = makeNode('condition', 660, 220, 'Проверка');
  condNode.config.operator = 'equals';
  condNode.config.value = 'NEVER_MATCH';
  condNode.config.maxIterations = 5;
  const outNode = makeNode('output', 960, 140, 'Итог');
  cyclicNoAi.nodes = [inNode, workNode, condNode, outNode];
  cyclicNoAi.links = [
    makeLink(inNode.id, workNode.id),
    makeLink(workNode.id, condNode.id),
    makeLink(condNode.id, outNode.id, 'true'),
    { ...makeLink(condNode.id, workNode.id, 'false'), loop: true, dashed: true, label: 'Повтор' },
  ];

  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'cyclic-stop.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(cyclicNoAi)),
    });
  await expect(page.locator('.element')).toHaveCount(4);

  await page.locator('.canvas').click({ position: { x: 20, y: 20 } });
  const stopPanel = page.getByLabel('Условия завершения агента');
  await expect(stopPanel).toBeVisible();

  await stopPanel.getByLabel('Макс. циклов агента').fill('2');
  await stopPanel.getByLabel('Макс. циклов агента').press('Tab');
  await stopPanel.getByLabel('Стоп-сигнал в ответе').fill('NEVER_STOP');
  await stopPanel.getByLabel('Стоп-сигнал в ответе').press('Tab');

  await expect(stopPanel).toContainText('активно');

  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('textbox', { name: 'Входная задача' }).fill('Проверить авто-стоп');
  await page.getByRole('button', { name: 'Выполнить', exact: true }).click();
  await expect(page.locator('.run-state-label')).toContainText('Завершён');

  await page.getByRole('button', { name: 'Результат', exact: true }).click();
  await expect(page.locator('.stop-reason-banner')).toContainText('Достигнут общий лимит циклов агента (2)');
});
