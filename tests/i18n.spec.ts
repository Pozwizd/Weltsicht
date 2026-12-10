import { expect, test } from '@playwright/test';

test('switches instantaneously between RU and EN without reload, localizes templates, and persists choice', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/');

  // Default locale is Russian
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.getByRole('heading', { name: 'Соберите ход мысли.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Запустить', exact: true })).toBeVisible();

  const toggle = page.getByTestId('lang-toggle');
  await expect(toggle).toBeVisible();

  // Instant switch to English without page reload
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect.poll(async () => page.evaluate(() => localStorage.getItem('weltsicht.locale'))).toBe('en');

  await expect(page.getByRole('heading', { name: 'Assemble a line of thought.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeVisible();
  await expect(page.locator('.shape-card').first()).toContainText('Task');

  // Load research template while in EN -> nodes and AI instructions must be English
  await page.getByRole('button', { name: 'Templates', exact: true }).click();
  await page.getByRole('button', { name: /Research → Critique → Synthesis/i }).click();

  await expect(page.locator('.element')).toHaveCount(5);
  await expect(page.locator('.thinking-node-label')).toContainText([
    'Task',
    'Researcher',
    'Critic',
    'Synthesizer',
    'Output',
  ]);

  // Inspect Researcher AI node -> verify English instructions & prompts (zero Cyrillic)
  await page.locator('.element', { hasText: 'Researcher' }).click();
  const instructions = page.getByRole('textbox', { name: 'Role Instructions' });
  await expect(instructions).toBeVisible();
  const instrText = await instructions.inputValue();
  expect(instrText).toMatch(/Research|facts|topic|question/i);
  expect(instrText).not.toMatch(/[\u0400-\u04FF]/);

  const promptText = await page.getByRole('textbox', { name: 'AI Node Input Template' }).inputValue();
  expect(promptText).not.toMatch(/[\u0400-\u04FF]/);

  // Reload page -> EN preference persists
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeVisible();
  await expect(page.locator('.element')).toHaveCount(5);

  // Switch back to RU -> instant switch while keeping the current graph
  await page.getByTestId('lang-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect.poll(async () => page.evaluate(() => localStorage.getItem('weltsicht.locale'))).toBe('ru');
  await expect(page.getByRole('button', { name: 'Запустить', exact: true })).toBeVisible();
  await expect(page.locator('.element')).toHaveCount(5);
});
