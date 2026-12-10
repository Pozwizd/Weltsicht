import { expect, test } from '@playwright/test';

test('builds custom memory and compaction types, auto-attaches them to AI-узел ports, and persists across reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 960 });
  await page.goto('/');

  await expect(page.locator('.shape-card')).toHaveCount(18);
  await expect(page.getByTestId('open-custom-memory-builder')).toBeVisible();
  await expect(page.getByTestId('open-custom-compaction-builder')).toBeVisible();

  // Create AI-узел as central hub
  await page.getByRole('button', { name: 'Добавить: AI-узел', exact: true }).click();
  await expect(page.locator('.agent-compaction-summary')).toContainText('по умолчанию');

  // Create custom memory type via "+ Тип памяти" and place/attach onto selected AI-узел
  await page.getByTestId('open-custom-memory-builder').click();
  const dialog = page.locator('.ctb-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Название типа').fill('E2E Webhook Memory');
  await dialog.getByLabel('Бэкенд памяти').selectOption('http_webhook');
  await dialog.getByLabel('ID подключения').fill('hook-e2e');
  await dialog.getByLabel('Путь или коллекция').fill('team/e2e');
  await dialog.getByRole('button', { name: 'Сохранить и на холст', exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(page.locator('.element[data-type="memory_custom"]')).toHaveCount(1);
  await expect(page.locator('.link-group.memory-link')).toHaveCount(1);

  // Select AI-узел again, then create custom compaction type and auto-attach to compaction port
  await page.getByRole('button', { name: 'Выделение', exact: true }).click();
  await page.locator('.element[data-type="agent"]').click();

  await page.getByTestId('open-custom-compaction-builder').click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Название типа').fill('E2E Строгий компрессор');
  await dialog.getByLabel('Стратегия сжатия').selectOption('custom_prompt');
  await dialog.getByLabel('Reserve tokens').fill('12000');
  await dialog.getByLabel('Keep recent tokens').fill('6000');
  await dialog.getByLabel('Промпт сжатия').fill('Сжимай только факты E2E.');
  await dialog.getByRole('button', { name: 'Сохранить и на холст', exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(page.locator('.element[data-type="compaction_custom"]')).toHaveCount(1);
  await expect(page.locator('.link-group.compaction-link')).toHaveCount(1);

  // Inspect AI-узел hub showing both attached memory and attached compaction policy
  await page.getByRole('button', { name: 'Выделение', exact: true }).click();
  await page.locator('.element[data-type="agent"]').click();
  await expect(page.locator('.agent-memory-summary')).toContainText('E2E Webhook Memory');
  await expect(page.locator('.agent-compaction-summary')).toContainText('custom_prompt · 12000');
  await expect(page.locator('.agent-compaction-summary')).toContainText('E2E Строгий компрессор');
  await expect(page.locator('.agent-compaction-summary')).toContainText('flush в память');

  // Inspect compaction module & link panel
  await page.locator('.agent-compaction-summary .compaction-row').click();
  await expect(page.getByLabel('Порог резерва токенов')).toHaveValue('12000');
  await page.locator('.link-group.compaction-link').click({ force: true });
  await expect(page.locator('.compaction-link-panel')).toContainText('Reserve: 12000');

  // Reload and verify custom types persisted in the SQLite-backed library & palette
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Добавить свой тип памяти: E2E Webhook Memory' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Добавить свой тип сжатия: E2E Строгий компрессор' }),
  ).toBeVisible();

  // Cleanup persisted custom types so repeated test runs stay clean
  await page.getByRole('button', { name: 'Удалить тип памяти E2E Webhook Memory' }).click();
  await page.getByRole('button', { name: 'Удалить тип сжатия E2E Строгий компрессор' }).click();
  await expect(
    page.getByRole('button', { name: 'Добавить свой тип памяти: E2E Webhook Memory' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Добавить свой тип сжатия: E2E Строгий компрессор' }),
  ).toHaveCount(0);
});
