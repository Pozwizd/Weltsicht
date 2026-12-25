import { expect, test } from '@playwright/test';
import { templateDiagram } from '../shared/templates';

test('creates a web chat channel from the UI and opens the standalone chat page', async ({
  page,
  request,
}) => {
  const graph = templateDiagram('starter', 'ru');
  graph.title = 'Граф для веб-чата';
  const saved = await request.put(`/api/workflows/${graph.id}`, { data: { workflow: graph, revision: 0 } });
  expect(saved.ok()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/');
  await page.getByTestId('open-channels').click();
  const panel = page.getByTestId('channels-panel');
  await panel.getByRole('button', { name: '+ Веб-чат' }).click();
  await panel.getByLabel('Название', { exact: true }).fill('E2E chat');
  await panel.getByLabel('Связанный граф').selectOption(graph.id);
  await panel.getByLabel('Приветствие от ИИ (необязательно)').fill('Привет из канала');
  await panel.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(panel.getByText('Канал сохранён.')).toBeVisible();
  await expect(panel.getByLabel('Код iframe')).toHaveValue(/<iframe src=".*\/chat\//);

  const url = await panel.getByLabel('Ссылка на чат').inputValue();
  const chat = await page.context().newPage();
  await chat.goto(url);
  await expect(chat.getByRole('heading', { name: 'E2E chat' })).toBeVisible();
  await expect(chat.locator('.msg.assistant')).toHaveText('Привет из канала');
  await chat.getByRole('textbox').fill('Мой вопрос');
  await chat.getByRole('button', { name: 'Отправить' }).click();
  await expect(chat.locator('.msg.user')).toHaveText('Мой вопрос');
  // The starter graph has no AI node, so its output is the context text plus the input.
  await expect(chat.locator('.msg.assistant')).toHaveCount(2);
  await chat.reload();
  await expect(chat.locator('.msg.user')).toHaveText('Мой вопрос');
  await chat.getByRole('button', { name: 'Новый разговор' }).click();
  await expect(chat.locator('.msg')).toHaveText(['Привет из канала']);
  await chat.getByRole('button', { name: 'EN' }).click();
  await expect(chat.getByRole('button', { name: 'New chat' })).toBeVisible();
});

test('browses the pack gallery, exports the current graph and imports a built-in pack', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  // Import itself is covered by server tests; keeping it out of the shared e2e database
  // avoids leaking fragments and types into other specs.
  await page.route('**/api/packs/import', (route) =>
    route.fulfill({
      json: { items: [{ kind: 'workflow', id: 'x', title: 'Archetype: Persona', action: 'created' }] },
    }),
  );
  await page.addInitScript(() => localStorage.setItem('weltsicht.locale', 'en'));
  await page.goto('/');
  await page.getByTestId('open-packs').click();
  const gallery = page.getByTestId('pack-gallery');
  await expect(gallery.locator('article[data-pack^="builtin-"]')).toHaveCount(3);
  for (const card of await gallery.locator('article[data-pack^="builtin-"]').all())
    await expect(card).not.toContainText(/[\u0400-\u04FF]/);
  await gallery.getByLabel('Search').fill('mentor');
  await expect(gallery.locator('article[data-pack^="builtin-"]')).toHaveCount(1);

  await gallery
    .locator('article[data-pack="builtin-personas"]')
    .getByRole('button', { name: 'Review and import' })
    .click();
  await expect(gallery.getByTestId('pack-preview')).toBeVisible();
  await gallery.getByRole('button', { name: 'Import', exact: true }).last().click();
  await expect(gallery.getByTestId('pack-result')).toContainText('Archetype: Persona');

  await gallery.getByRole('button', { name: 'Export', exact: true }).click();
  const download = page.waitForEvent('download');
  await gallery.getByRole('button', { name: 'Download file' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.weltsicht-pack\.json$/);
});
