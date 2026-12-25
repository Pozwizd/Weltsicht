import { expect, test } from '@playwright/test';

test('worldview: start a conversation, see the opening message, reload and continue', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1050 });
  await page.goto('/');
  await page.getByTestId('worldview-open').click();
  await page.getByTestId('wv-template-thinking-companion').click();
  const name = 'E2E разговор ' + Date.now();
  await page.getByTestId('wv-name').fill(name);
  await page.getByTestId('wv-opening').fill('С чего начнём разговор?');

  await page.getByTestId('wv-start-conversation').click();
  await expect(page.getByRole('dialog', { name: 'Взгляд на мир' })).toBeHidden();

  await expect(page.getByTestId('session-worldview-name')).toContainText(name);
  await page.getByRole('button', { name: 'Контекст', exact: true }).click();
  await expect(page.locator('.context-entry').filter({ hasText: 'С чего начнём разговор?' })).toHaveCount(1);

  // No model credentials in e2e: the user message is still stored durably.
  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await page.getByRole('textbox', { name: 'Сообщение в сессию' }).fill('Первое сообщение пользователя');
  await page.getByRole('button', { name: 'В очередь (Follow-up)' }).click();

  await page.reload();
  await page.getByRole('button', { name: 'Запустить', exact: true }).click();
  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await expect(page.getByTestId('session-worldview-name')).toContainText(name);
  await page.getByRole('button', { name: 'Контекст', exact: true }).click();
  await expect(page.locator('.context-entry').filter({ hasText: 'С чего начнём разговор?' })).toHaveCount(1);
  await expect(
    page.locator('.context-entry').filter({ hasText: 'Первое сообщение пользователя' }),
  ).toHaveCount(1);

  await page.getByRole('button', { name: 'Сессия', exact: true }).click();
  await page.getByRole('textbox', { name: 'Сообщение в сессию' }).fill('Второе сообщение после перезагрузки');
  await page.getByRole('button', { name: 'В очередь (Follow-up)' }).click();
  await page.getByRole('button', { name: 'Контекст', exact: true }).click();
  await expect(
    page.locator('.context-entry').filter({ hasText: 'Второе сообщение после перезагрузки' }),
  ).toHaveCount(1);
});
