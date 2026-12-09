import { expect, test } from '@playwright/test';

test('loads memory archetype template with zero external connection requirement and 0 validation issues', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 960 });
  await page.goto('/');

  await page.getByRole('button', { name: 'Структуры', exact: true }).click();
  await page.getByRole('button', { name: /Архетип: Инженерный воркер/ }).click();

  await expect(page.locator('.element.memory-node')).toHaveCount(3);
  await expect(page.locator('.link-group.memory-link')).toHaveCount(5);

  await page.getByRole('button', { name: 'Проверить граф', exact: true }).click();
  await expect(page.locator('.validation-button')).toContainText('Граф готов');
  await expect(page.getByLabel('Замечания к графу')).toHaveCount(0);

  // Local Canon / Living Wiki / State SQLite work without any external memory connection
  const canonNode = page.locator('.element[data-type="memory_canon"]');
  await canonNode.click();
  await expect(page.locator('.memory-conn-card')).toContainText('внешнее подключение не требуется');
});

test('auto-attaches State & Ledger (Rule 2), edits cycle slots, and enforces Push budget (Rule 4)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 960 });
  await page.goto('/');

  // Build base linear flow: input -> agent -> output + Experiential Memory
  await page.getByRole('button', { name: 'Добавить: Задача', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить: AI-узел', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить: Результат', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить: Experiential Memory', exact: true }).click();

  await page.getByRole('button', { name: 'Связать', exact: true }).click();
  await page.locator('.element[data-type="input"]').click();
  await page.locator('.element[data-type="agent"]').click();
  await page.locator('.element[data-type="agent"]').click();
  await page.locator('.element[data-type="output"]').click();

  // Linking Experiential Memory -> AI-узел automatically attaches State & Ledger (Rule 2)
  await page.getByRole('button', { name: 'Связать', exact: true }).click();
  await page.locator('.element[data-type="memory_experiential"]').click();
  await page.locator('.element[data-type="agent"]').click();

  await expect(page.locator('.element[data-type="memory_state"]')).toHaveCount(1);
  await expect(page.locator('.link-group.memory-link')).toHaveCount(2);

  // Edit lifecycle slots on selected Experiential Memory link
  await expect(page.getByLabel('Слот памяти onBeforeStep')).toBeChecked();
  await expect(page.getByLabel('Слот памяти onCycleComplete')).toBeChecked();
  await expect(page.getByLabel('Слот памяти onCycleBoot')).not.toBeChecked();
  await page.getByLabel('Слот памяти onCycleBoot').check();
  await expect(page.getByLabel('Подпись связи')).toHaveValue(/Boot/);

  // Switch back to Select mode and bump State & Ledger push tokens to 2100 (2100 + 600 = 2700 > 2500)
  await page.getByRole('button', { name: 'Выделение', exact: true }).click();
  await page.locator('.element[data-type="memory_state"]').click();
  await page.getByLabel('Лимит Push-впрыска памяти').fill('2100');
  await page.getByLabel('Лимит Push-впрыска памяти').dispatchEvent('change');

  await page.locator('.element[data-type="agent"]').click();
  await expect(page.locator('.push-budget-pill.err')).toContainText('2700 / 2500');

  await page.getByRole('button', { name: 'Проверить граф', exact: true }).click();
  await expect(page.getByLabel('Замечания к графу')).toContainText('Правило Push-бюджета');
});

test('configures external memory connection via Readiness preflight without leaking secret', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 960 });
  await page.goto('/');

  const connId = `hs-e2e-${Date.now().toString(36)}`;
  await page.getByRole('button', { name: 'Добавить: Experiential Memory', exact: true }).click();
  await page.getByLabel('ID подключения Experiential').fill(connId);

  // Deselect node to inspect Readiness panel
  await page.locator('.canvas').click({ position: { x: 40, y: 40 } });
  const readiness = page.locator('.readiness-panel');
  await expect(readiness).toContainText(`Память (hindsight): ${connId}`);

  await readiness
    .locator('.readiness-row', { hasText: connId })
    .getByRole('button', { name: 'Подключить' })
    .click();

  const dialog = page.locator('.mem-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('ID подключения памяти')).toHaveValue(connId);
  await dialog.getByLabel('URL или DSN памяти').fill('http://127.0.0.1:18080');
  await dialog.getByLabel('Секрет подключения памяти').fill('super-secret-hindsight-token');
  await dialog.getByRole('button', { name: 'Сохранить подключение' }).click();

  await expect(dialog.locator(`[data-memory-connection="${connId}"]`)).toContainText('ключ сохранён');
  await dialog.getByRole('button', { name: 'Закрыть окно подключений памяти' }).click();

  await expect(readiness.locator('.readiness-row', { hasText: connId })).toContainText('✓');

  // Verify no secret leaked to localStorage or GET /api/memory-connections
  const storageDump = await page.evaluate(() => JSON.stringify(localStorage));
  expect(storageDump).not.toContain('super-secret-hindsight-token');
  const apiRes = await page.request.get('/api/memory-connections');
  expect(apiRes.ok()).toBe(true);
  expect(await apiRes.text()).not.toContain('super-secret-hindsight-token');

  // Cleanup connection via UI
  await page.getByRole('button', { name: /Подключения памяти/ }).click();
  const row = page.locator(`[data-memory-connection="${connId}"]`);
  await row.getByRole('button', { name: 'Удалить' }).click();
  await expect(row).toHaveCount(0);
});
