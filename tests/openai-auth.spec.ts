import { expect, test } from '@playwright/test';
import type { OpenAIAuthStatus } from '../shared/workflow';

test('offers ChatGPT login from the toolbar and AI node without starting OAuth automatically', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  let starts = 0;
  await page.route('**/api/auth/openai/login', async (route) => {
    starts++;
    await route.fulfill({ status: 500, json: { error: 'Not expected' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Авторизация OpenAI', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Подключите свой план ChatGPT' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Продолжить с ChatGPT' })).toBeVisible();
  expect(starts).toBe(0);
  await page.screenshot({ path: testInfo.outputPath('chatgpt-login.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await page.getByRole('button', { name: 'Добавить: AI-узел', exact: true }).click();
  await page.locator('.node-auth-card button').click();
  await expect(dialog).toBeVisible();
  expect(starts).toBe(0);
});

test('completes browser login and manual callback, updates connection status, then logs out', async ({
  page,
  context,
}) => {
  let status: OpenAIAuthStatus = { connected: false, method: 'none', subscription: false, login: null };
  let answerReceived = '';
  await context.route('https://auth.openai.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>Test authorization page</p>' }),
  );
  await page.route('**/api/health', async (route) => {
    const response = await route.fetch();
    const health = await response.json();
    health.providers = health.providers.map((p: { id: string }) =>
      p.id === 'openai' ? { id: 'openai', configured: status.connected, method: status.method } : p,
    );
    await route.fulfill({ json: health });
  });
  await page.route('**/api/auth/openai**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/login')) {
      status.login = {
        id: 'attempt-test',
        status: 'waiting',
        url: 'https://auth.openai.com/api/accounts/authorize?state=test-state',
        message: 'Завершите вход в OpenAI.',
        error: '',
        prompt: {
          id: 'prompt-test',
          type: 'manual_code',
          message: 'Вставьте адрес возврата.',
          placeholder: 'http://127.0.0.1:1455/auth/callback',
          options: [],
        },
      };
      await route.fulfill({ status: 202, json: status.login });
      return;
    }
    if (path.endsWith('/answer')) {
      answerReceived = route.request().postDataJSON().value;
      status = {
        connected: true,
        subscription: true,
        method: 'chatgpt',
        login: { ...status.login!, status: 'completed', url: '', prompt: null },
      };
      await route.fulfill({ json: { ok: true } });
      return;
    }
    if (path.endsWith('/logout'))
      status = { connected: false, subscription: false, method: 'none', login: null };
    await route.fulfill({ json: status });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Авторизация OpenAI', exact: true }).click();
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Продолжить с ChatGPT' }).click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(/auth\.openai\.com/);
  await page.getByText('Не сработал возврат в приложение?', { exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Адрес возврата OpenAI' })
    .fill('http://127.0.0.1:1455/auth/callback?code=test-code&state=test-state');
  await page.getByRole('button', { name: 'Завершить вход', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('ChatGPT подключён', { exact: true })).toBeVisible();
  await expect(page.locator('app-openai-auth > button')).toHaveClass(/connected/);
  expect(answerReceived).toContain('code=test-code');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('test-code');
  await page.getByRole('button', { name: 'Отключить ChatGPT', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Продолжить с ChatGPT' })).toBeVisible();
  await expect(page.locator('app-openai-auth > button')).not.toHaveClass(/connected/);
});

test('cancels pending login on a narrow screen', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let status: OpenAIAuthStatus = { connected: false, subscription: false, method: 'none', login: null };
  let cancelled = false;
  await context.route('https://auth.openai.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: 'Test login' }),
  );
  await page.route('**/api/auth/openai**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/login')) {
      status.login = {
        id: 'pending',
        status: 'waiting',
        url: 'https://auth.openai.com/api/accounts/authorize',
        message: 'Ожидание',
        error: '',
        prompt: null,
      };
      await route.fulfill({ status: 202, json: status.login });
      return;
    }
    if (path.endsWith('/cancel')) {
      cancelled = true;
      status.login = { ...status.login!, status: 'cancelled', url: '', error: 'Вход отменён.', prompt: null };
    }
    await route.fulfill({ json: status });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Авторизация OpenAI' }).click();
  await page.getByRole('button', { name: 'Продолжить с ChatGPT' }).click();
  await expect(page.getByRole('button', { name: 'Отменить вход', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Отменить вход', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('отменён');
  expect(cancelled).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Закрыть окно авторизации' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
});
