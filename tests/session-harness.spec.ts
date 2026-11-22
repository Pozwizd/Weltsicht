import { expect, test } from '@playwright/test';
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
  await expect(page.locator('.tree-branch-row')).toContainText('Визуальная сессия');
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
