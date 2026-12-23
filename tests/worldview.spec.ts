import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('worldview: create from template, tune, export the file and preview chat and agent', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByTestId('worldview-open').click();
  const dialog = page.getByRole('dialog', { name: 'Взгляд на мир' });
  await expect(dialog).toBeVisible();

  await page.getByTestId('wv-template-thinking-companion').click();
  await expect(page.getByTestId('wv-canon')).toHaveValue(/# SOUL/);
  const name = `E2E взгляд ${Date.now()}`;
  await page.getByTestId('wv-name').fill(name);
  await page.getByTestId('wv-opening').fill('С чего начнём разговор?');

  await page.getByTestId('wv-tab-memory').click();
  await page.getByTestId('wv-trigger').fill('60');
  await page.getByTestId('wv-trigger').press('Tab');
  await expect(page.getByTestId('wv-windows')).toContainText('76800');
  await page.getByTestId('wv-trigger').fill('70');
  await page.getByTestId('wv-trigger').press('Tab');
  await expect(page.getByTestId('wv-windows')).toContainText('89600');
  await expect(page.getByTestId('wv-windows')).toContainText('700000');
  await page.getByTestId('wv-check-memory').click();
  await expect(page.getByTestId('wv-health')).toHaveCount(3);
  await expect(page.getByTestId('wv-health').first()).toContainText('OK');

  await page.getByTestId('wv-tab-export').click();
  await expect(page.getByTestId('wv-preview-opening')).toHaveText('С чего начнём разговор?');
  await expect(page.getByTestId('wv-trigger-preview')).toContainText('70% = 89600');
  await expect(page.getByTestId('wv-code')).toContainText("mode: 'chat'");
  await page.getByTestId('wv-mode-agent').click();
  await expect(page.getByTestId('wv-code')).toContainText("mode: 'agent'");
  await expect(page.getByTestId('wv-preview-prompt')).toContainText('Режим агента');

  const downloading = page.waitForEvent('download');
  await page.getByTestId('wv-download').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.weltsicht\.json$/);
  const content = await readFile(await download.path(), 'utf8');
  const file = JSON.parse(content);
  expect(file.kind).toBe('weltsicht-worldview');
  expect(file.identity.openingMessage).toBe('С чего начнём разговор?');
  expect(file.compaction.triggerPercent).toBe(70);

  // Round trip through import, with a planted secret.
  await page
    .getByTestId('wv-import-text')
    .fill(JSON.stringify({ ...file, apiKey: 'sk-abcdefghijklmnopqrstuv' }));
  await page.getByTestId('wv-import-check').click();
  await page.getByTestId('wv-import-copy').click();
  await expect(page.getByTestId('wv-notice')).toContainText('Секретов вычищено: 1');

  await page.getByTestId('wv-close').click();
  await expect(dialog).toBeHidden();
});

test('worldview: create from the current graph; English UI has no Cyrillic', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('lang-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByRole('button', { name: 'Templates', exact: true }).click();
  await page.getByRole('button', { name: /Research → Critique → Synthesis/i }).click();
  await expect(page.locator('.element')).toHaveCount(5);

  await page.getByTestId('worldview-open').click();
  const dialog = page.getByRole('dialog', { name: 'Worldview' });
  await page.getByTestId('wv-from-graph').click();
  await expect(page.getByTestId('wv-name')).toHaveValue('Research → Critique → Synthesis');

  // Saved items may carry Russian user data from other tests, so check everything except that list.
  const visibleText = () =>
    dialog.evaluate((element) => {
      const copy = element.cloneNode(true) as HTMLElement;
      copy
        .querySelectorAll('aside h3:first-of-type ~ button:not([data-testid])')
        .forEach((node) => node.remove());
      const fields = [...element.querySelectorAll<HTMLInputElement>('main input, main textarea')];
      return `${copy.textContent} ${fields.map((field) => `${field.value} ${field.placeholder}`).join(' ')}`;
    });
  for (const tab of ['core', 'memory', 'cycles', 'export']) {
    await page.getByTestId(`wv-tab-${tab}`).click();
    if (tab === 'cycles') await expect(page.getByTestId('wv-graph')).toContainText('5 nodes');
    if (tab === 'export') await expect(page.getByTestId('wv-preview-prompt')).toContainText('Worldview');
    expect(await visibleText(), tab).not.toMatch(/[\u0400-\u04FF]/);
  }
  await page.getByTestId('wv-mode-agent').click();
  await expect(page.getByTestId('wv-preview-prompt')).toContainText('Agent mode');
  expect(await visibleText(), 'agent').not.toMatch(/[\u0400-\u04FF]/);
});
