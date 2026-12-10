import { expect, test } from '@playwright/test';
import { buildHarnessBundle } from '../shared/pi-export';
import { templateDiagram as buildTemplateDiagram } from '../shared/templates';
import { emptyDiagram, makeLink, makeNode } from '../shared/workflow';

test('supports session creation, Context X-Ray edits across reload, fork tree, and session-linked graph turns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1050 });
  await page.goto('/');

  // 1. Add an AI agent node and verify its sessionMode badge on the canvas
  await page.getByRole('button', { name: 'Добавить: AI-узел', exact: true }).click();
  const firstAgent = page.locator('.thinking-node[data-type="agent"]').first();
  await firstAgent.click();
  await page.getByLabel('Режим памяти сессии').selectOption('shared');
  await expect(firstAgent.locator('.node-session-badge')).toHaveText('общая');

  // 2. Open runner -> Сессия -> create new persistent session
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await page.getByRole('button', { name: '+ Новая сессия' }).click();
  await page.getByRole('textbox', { name: 'Название сессии' }).fill('Визуальная сессия');
  await page.getByRole('button', { name: 'Создать сессию' }).click();

  await expect(page.locator('.session-summary-card')).toContainText('Визуальная сессия');
  await expect(page.locator('.session-pill')).toContainText('Сессия: Визуальная сессия');

  // 3. Reset session with handoff text to seed a durable SQLite ResetEntry
  await page.getByRole('button', { name: 'Сбросить', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Текст передачи (handoff)' })
    .fill('Контекст задачи: проверка X-Ray и ветвления');
  await page.getByRole('button', { name: 'Сбросить контекст' }).click();

  // 4. Context X-Ray: verify entry, replace text, and persist across page reload
  await page.getByRole('button', { name: 'Контекст', exact: true }).click();
  const entryCard = page
    .locator('.context-entry')
    .filter({ hasText: 'Контекст задачи: проверка X-Ray и ветвления' });
  await expect(entryCard).toHaveCount(1);
  await entryCard.getByRole('button', { name: 'Заменить' }).click();
  await page.getByRole('textbox', { name: 'Новый текст записи' }).fill('Отредактированный контекст X-Ray');
  await page.locator('.context-edit-box').getByRole('button', { name: 'Сохранить', exact: true }).click();

  const updatedCard = page.locator('.context-entry').filter({ hasText: 'Отредактированный контекст X-Ray' });
  await expect(updatedCard).toHaveCount(1);
  await expect(updatedCard.locator('.entry-edited-pill')).toHaveText('изменено');

  await page.reload();
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('button', { name: 'Контекст', exact: true }).click();
  await expect(
    page.locator('.context-entry').filter({ hasText: 'Отредактированный контекст X-Ray' }),
  ).toHaveCount(1);

  // 5. Fork Tree: switch to Дерево tab and fork at the entry
  await page.getByRole('button', { name: 'Дерево', exact: true }).click();
  await expect(page.locator('.tree-branch-row.active')).toContainText('Визуальная сессия');
  await page.locator('.tree-entry-row').first().getByRole('button', { name: 'Форк' }).click();
  await expect(page.locator('.tree-branch-row.active .tree-fork-badge')).toContainText(/от #\d+/);
  await expect(page.locator('.session-pill')).toContainText('Визуальная сессия');

  // 6. Import deterministic graph with compact node and run it as a turn of the active forked session
  const graph = emptyDiagram();
  graph.title = 'Граф с узлом сжатия';
  const input = makeNode('input', 80, 220);
  const transform = makeNode('transform', 360, 220, 'Подготовка');
  transform.config.text = 'Обработано: {{input}}';
  const compact = makeNode('compact', 640, 220, 'Сжатие');
  compact.config.compactionStrategy = 'structured_memory';
  const output = makeNode('output', 920, 220);
  output.config.text = '{{previous}}';
  graph.nodes = [input, transform, compact, output];
  graph.links = [
    makeLink(input.id, transform.id),
    makeLink(transform.id, compact.id),
    makeLink(compact.id, output.id),
  ];

  await page.locator('input[type=file]').setInputFiles({
    name: 'session-compact-graph.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(graph)),
  });
  await expect(page.locator('.element')).toHaveCount(4);
  await expect(page.locator('.thinking-node[data-type="compact"] .thinking-node-summary')).toContainText(
    'Структурированная память',
  );

  await page.getByRole('textbox', { name: 'Входная задача' }).fill('Финальный ход сессии');
  await page.getByRole('button', { name: 'Выполнить', exact: true }).click();
  await expect(page.locator('.run-state-label')).toContainText('Завершён');

  await page.getByRole('button', { name: 'Результат', exact: true }).click();
  await expect(page.locator('.result-output')).toContainText('Обработано: Финальный ход сессии');

  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await expect(page.locator('.session-runs-box')).toContainText('ХОДЫ ГРАФА В СЕССИИ (1)');
});

test('session, tree, and context tabs stay free of horizontal overflow on narrow screens', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    baseURL: 'http://127.0.0.1:4201',
  });
  const page = await context.newPage();
  await page.goto('/');

  await page.getByRole('button', { name: 'Запустить', exact: true }).tap();
  for (const tabName of ['Сессия', 'Дерево', 'Контекст'] as const) {
    await page.getByRole('button', { name: tabName, exact: true }).tap();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await context.close();
});

test('loads compaction graph template, saves it, and runs Compaction as a Graph from Context X-Ray', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1050 });
  await page.goto('/');

  // 1. Load built-in compressor graph template and save it to SQLite
  await page.getByRole('button', { name: 'Структуры', exact: true }).click();
  await page.getByRole('button', { name: /Граф-компрессор контекста/ }).click();
  await expect(page.locator('.element')).toHaveCount(5);
  await page.locator('.save-graph').click();
  await expect(page.locator('.save-graph')).toContainText('Сохранено');

  // 2. Create session and seed 2 active entries (ResetEntry + context-edit) for compaction
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await page.getByRole('button', { name: '+ Новая сессия' }).click();
  await page.getByRole('textbox', { name: 'Название сессии' }).fill('Сессия с граф-компрессором');
  await page.getByRole('button', { name: 'Создать сессию' }).click();

  await page.getByRole('button', { name: 'Сбросить', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Текст передачи (handoff)' })
    .fill('Начальный срез истории для компрессора');
  await page.getByRole('button', { name: 'Сбросить контекст' }).click();

  await page.getByRole('button', { name: 'Контекст', exact: true }).click();
  const initialEntry = page
    .locator('.context-entry')
    .filter({ hasText: 'Начальный срез истории для компрессора' });
  await expect(initialEntry).toHaveCount(1);
  await initialEntry.getByRole('button', { name: 'Заменить' }).click();
  await page
    .getByRole('textbox', { name: 'Новый текст записи' })
    .fill('Актуализированные факты для графа-компрессора');
  await page.locator('.context-edit-box').getByRole('button', { name: 'Сохранить', exact: true }).click();

  // 3. Choose strategy='workflow' & the saved compressor template in Context X-Ray, then run Compaction as a Graph
  await page.getByLabel('Стратегия сжатия X-Ray').selectOption('workflow');
  const workflowSelect = page.getByLabel('Граф-компрессор X-Ray');
  await expect(workflowSelect).toContainText('Граф-компрессор контекста');
  const compressorOption = await workflowSelect
    .locator('option', { hasText: 'Граф-компрессор контекста' })
    .getAttribute('value');
  await workflowSelect.selectOption(compressorOption!);
  await page.getByRole('textbox', { name: 'Фокус сжатия' }).fill('Сохранить факты E2E');
  await page.getByRole('button', { name: 'Сжать сейчас', exact: true }).click();

  // 4. Verify CompactionEntry produced by the saved compressor graph renders in Context X-Ray
  const compactionCard = page.locator('.context-entry').filter({ hasText: '# Сжатая память сессии' });
  await expect(compactionCard).toHaveCount(1);
  await expect(compactionCard).toContainText('Сохранить факты E2E');
  await expect(compactionCard).toContainText('Актуализированные факты для графа-компрессора');
});

test('manages granular tool policy rules across reload and renders visual diff preview in beforeTool approval card', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1050 });
  await page.goto('/');

  // 1. Create a real session and manage tool policy rules
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await page.getByRole('button', { name: '+ Новая сессия' }).click();
  await page.getByRole('textbox', { name: 'Название сессии' }).fill('Политики инструментов');
  await page.getByRole('button', { name: 'Создать сессию' }).click();
  await expect(page.locator('.session-summary-card')).toContainText('Политики инструментов');

  await page.locator('.tool-rules-box summary', { hasText: 'Правила инструментов' }).click();
  await page.getByLabel('Инструмент правила').selectOption('write');
  await page.getByRole('textbox', { name: 'Паттерн правила' }).fill('docs/**');
  await page.getByLabel('Действие правила').selectOption('allow');
  await page.getByRole('button', { name: '+ Добавить правило' }).click();

  await page.getByRole('button', { name: 'Запретить rm -rf' }).click();
  await expect(page.locator('.tool-rule-row')).toHaveCount(2);

  // 2. Reload page and verify rules persisted in SQLite
  await page.reload();
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await page.locator('.tool-rules-box summary', { hasText: 'Правила инструментов' }).click();
  await expect(page.locator('.tool-rule-row')).toHaveCount(2);
  await expect(page.locator('.tool-rule-list')).toContainText('docs/**');
  await expect(page.locator('.tool-rule-list')).toContainText('rm -rf');

  await page.locator('.tool-rule-row').first().getByRole('button', { name: 'Удалить правило' }).click();
  await expect(page.locator('.tool-rule-row')).toHaveCount(1);

  // 3. Render visual diff preview in beforeTool approval card
  const fakeSessionId = 'mock-diff-session';
  await page.route('**/api/sessions**', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/api/sessions') {
      await route.fulfill({
        json: [
          {
            id: fakeSessionId,
            conversationId: 999,
            title: 'Проверка Diff',
            workflowId: '',
            cwd: '/tmp/work',
            provider: 'openai',
            model: 'gpt-6-sol',
            thinkingLevel: 'off',
            instructions: '',
            tools: ['edit'],
            toolPolicy: 'confirm',
            toolRules: [],
            compactionStrategy: 'default',
            compactionWorkflowId: '',
            runIds: [],
            pendingTool: {
              id: 'appr-diff-1',
              callId: 'call-diff-1',
              toolName: 'edit',
              args: { path: 'src/demo.ts', edits: [{ oldText: 'const a = 1;', newText: 'const a = 2;' }] },
              preview: {
                kind: 'diff',
                path: 'src/demo.ts',
                hunks: [{ oldText: 'const a = 1;', newText: 'const a = 2;' }],
              },
              createdAt: Date.now(),
            },
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
      });
      return;
    }
    if (reqUrl.pathname === `/api/sessions/${fakeSessionId}/context`) {
      await route.fulfill({
        json: {
          sessionId: fakeSessionId,
          conversationId: 999,
          headEntryId: null,
          contextWindow: 128000,
          estimatedTokens: 0,
          compactionThresholds: { reserveTokens: 16384, keepRecentTokens: 20000, backgroundTokens: 0 },
          breakdown: { system: 0, user: 0, assistant: 0, toolResult: 0, compaction: 0 },
          touchedFiles: { read: [], modified: [] },
          entries: [],
        },
      });
      return;
    }
    await route.continue();
  });

  await page.reload();
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await page.getByLabel('Активная сессия').selectOption(fakeSessionId);

  const approvalCard = page.getByLabel('Подтверждение инструмента');
  await expect(approvalCard).toBeVisible();
  await expect(approvalCard.locator('.diff-file-head')).toContainText('src/demo.ts');
  await expect(approvalCard.locator('.diff-del')).toContainText('- const a = 1;');
  await expect(approvalCard.locator('.diff-add')).toContainText('+ const a = 2;');
  await expect(approvalCard.getByRole('button', { name: 'Разрешить', exact: true })).toBeVisible();
  await expect(approvalCard.getByRole('button', { name: 'Отклонить', exact: true })).toBeVisible();
});

test('exports pi.dev TypeScript extension and imports portable harness bundle', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Структуры', exact: true }).click();
  await page.getByRole('button', { name: 'Разбор по условию', exact: false }).click();
  await expect(page.locator('.element')).toHaveCount(4);

  await page.getByRole('button', { name: 'Экспорт графа', exact: true }).click();
  const exportMenu = page.getByLabel('Формат экспорта');
  await expect(exportMenu).toBeVisible();
  const tsDownloadPromise = page.waitForEvent('download');
  await exportMenu.getByRole('button', { name: /Расширение pi\.dev/ }).click();
  const tsDownload = await tsDownloadPromise;
  expect(tsDownload.suggestedFilename()).toMatch(/\.pi-extension\.ts$/);

  await page.getByRole('button', { name: 'Экспорт графа', exact: true }).click();
  const bundleDownloadPromise = page.waitForEvent('download');
  await page
    .getByLabel('Формат экспорта')
    .getByRole('button', { name: /Пакет харнеса/ })
    .click();
  const bundleDownload = await bundleDownloadPromise;
  expect(bundleDownload.suggestedFilename()).toMatch(/\.harness\.json$/);

  const importedBundle = buildHarnessBundle({ workflow: buildTemplateDiagram('starter') });
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: 'starter.harness.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(importedBundle), 'utf8'),
    });
  await expect(page.getByText('Пакет харнеса импортирован.')).toBeVisible();
  await expect(page.locator('.element')).toHaveCount(importedBundle.workflow.nodes.length);
});

test('renders live tool calls feed in Session panel and compares two session branches in Tree tab', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });

  const createA = await page.request.post('/api/sessions', {
    data: { title: 'Ветка A' },
  });
  expect(createA.status()).toBe(201);
  const sessionA = (await createA.json()) as { id: string };

  const createB = await page.request.post('/api/sessions', {
    data: { title: 'Ветка B' },
  });
  expect(createB.status()).toBe(201);
  const sessionB = (await createB.json()) as { id: string };

  await page.request.post(`/api/sessions/${sessionA.id}/reset`, {
    data: { handoff: 'Уникальный путь A' },
  });
  await page.request.post(`/api/sessions/${sessionB.id}/reset`, {
    data: { handoff: 'Уникальный путь B' },
  });

  await page.route(`**/api/sessions/${sessionA.id}/events`, async (route) => {
    const snap = {
      session: {
        id: sessionA.id,
        conversationId: 1,
        title: 'Ветка A',
        workflowId: '',
        cwd: '',
        provider: 'openai',
        model: 'gpt-6-sol',
        thinkingLevel: 'off',
        instructions: '',
        tools: ['read', 'bash'],
        toolPolicy: 'confirm',
        toolRules: [],
        compactionStrategy: 'default',
        runIds: [],
        pendingTool: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      busy: true,
      streamingText: 'Анализирую README…',
      activeTools: [{ id: 'call-live-2', name: 'bash', status: 'running', output: '' }],
      usage: { input: 100, output: 40, reasoning: 0, totalTokens: 140, costTotal: 0 },
      entries: [
        {
          id: 1,
          kind: 'assistant',
          role: 'assistant',
          text: '',
          toolCalls: [{ id: 'call-1', name: 'read', args: '{"path":"README.md"}' }],
          estimatedTokens: 15,
          inContext: true,
          edited: false,
        },
        {
          id: 2,
          kind: 'toolResult',
          role: 'toolResult',
          text: '# Weltsicht',
          toolName: 'read',
          toolCallId: 'call-1',
          estimatedTokens: 10,
          inContext: true,
          edited: false,
        },
      ],
      compactionRunning: false,
    };
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify(snap)}\n\n`,
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await page.getByLabel('Активная сессия').selectOption(sessionA.id);

  const feedBox = page.getByLabel('Лента вызовов инструментов');
  await expect(feedBox).toBeVisible();
  await expect(feedBox.locator('.tool-feed-item')).toHaveCount(2);
  await expect(feedBox).toContainText('bash');
  await expect(feedBox).toContainText('выполняется');
  await expect(feedBox).toContainText('read');
  await expect(feedBox).toContainText('# Weltsicht');

  await page.getByRole('button', { name: 'Дерево', exact: true }).click();
  await page.getByLabel('Ветка для сравнения').selectOption(sessionB.id);
  const compareBox = page.getByLabel('Сравнение веток сессии');
  await expect(compareBox).toContainText('Общий префикс');
  await expect(compareBox).toContainText('Ветка A');
  await expect(compareBox).toContainText('Ветка B');
  await expect(compareBox).toContainText('Уникальный путь A');
  await expect(compareBox).toContainText('Уникальный путь B');
});
