import { expect, test } from '@playwright/test';
import type { ProviderAuthStatus, ProviderSummary } from '../shared/workflow';

test('saves and removes a local API key via the real backend from header and non-OpenAI AI node', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/');

  // Open from an Anthropic AI node inspector
  await page.getByRole('button', { name: 'Добавить: AI-узел', exact: true }).click();
  await page.getByRole('combobox', { name: 'Провайдер модели' }).selectOption('anthropic');
  await page.locator('.node-auth-card button').click();

  const dialog = page.locator('dialog.providers-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Anthropic', exact: true })).toBeVisible();

  const testSecret = 'sk-ant-playwright-local-test-secret';
  await dialog.getByLabel('API-ключ провайдера').fill(testSecret);
  await dialog.getByRole('button', { name: 'Сохранить API-ключ' }).click();

  await expect(dialog.locator('.auth-status-banner')).toContainText('Подключён (API-ключ)');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(testSecret);
  await expect(dialog.getByLabel('API-ключ провайдера')).toHaveValue('');

  // Clean up credential using real backend logout
  await dialog.getByRole('button', { name: 'Отключить', exact: true }).click();
  await expect(dialog.locator('.auth-status-banner')).toContainText('Не подключён');

  await dialog.getByRole('button', { name: 'Закрыть окно провайдеров' }).click();
  await expect(dialog).not.toBeVisible();
});

test('handles select prompt and device_code OAuth flow and keeps narrow layout within viewport', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  let step: 'idle' | 'select' | 'device' | 'completed' = 'idle';
  let statusCallsAfterDevice = 0;

  await context.route('https://github.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>Mock GitHub Device Verification</p>' }),
  );

  await page.route('**/api/providers', async (route) => {
    const response = await route.fetch();
    const list = (await response.json()) as ProviderSummary[];
    const updated = list.map((p) =>
      p.id === 'github-copilot'
        ? {
            ...p,
            configured: step === 'completed',
            method: step === 'completed' ? ('oauth' as const) : ('none' as const),
          }
        : p,
    );
    await route.fulfill({ json: updated });
  });

  await page.route('**/api/auth/github-copilot**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/login')) {
      step = 'select';
      const login = {
        id: 'copilot-attempt',
        status: 'waiting' as const,
        url: '',
        message: 'Выберите способ входа.',
        error: '',
        prompt: {
          id: 'prompt-select',
          type: 'select' as const,
          message: 'Select GitHub login flow:',
          placeholder: '',
          options: [
            { id: 'device', label: 'Device code (recommended)' },
            { id: 'pat', label: 'Personal token' },
          ],
        },
      };
      await route.fulfill({ status: 202, json: login });
      return;
    }

    if (pathname.endsWith('/answer')) {
      step = 'device';
      statusCallsAfterDevice = 0;
      await route.fulfill({ json: { ok: true } });
      return;
    }

    if (step === 'device') {
      statusCallsAfterDevice += 1;
      if (statusCallsAfterDevice >= 2) {
        step = 'completed';
      }
    }

    const payload: ProviderAuthStatus =
      step === 'select'
        ? {
            connected: false,
            method: 'none',
            storedCredential: null,
            subscription: false,
            login: {
              id: 'copilot-attempt',
              status: 'waiting',
              url: '',
              message: 'Выберите способ входа.',
              error: '',
              prompt: {
                id: 'prompt-select',
                type: 'select',
                message: 'Select GitHub login flow:',
                placeholder: '',
                options: [{ id: 'device', label: 'Device code (recommended)' }],
              },
            },
          }
        : step === 'device'
          ? {
              connected: false,
              method: 'none',
              storedCredential: null,
              subscription: false,
              login: {
                id: 'copilot-attempt',
                status: 'waiting',
                url: 'https://github.com/login/device',
                userCode: 'COPILOT-42',
                message: 'Введите код устройства на GitHub.',
                error: '',
                prompt: null,
              },
            }
          : step === 'completed'
            ? {
                connected: true,
                method: 'oauth',
                storedCredential: 'oauth',
                subscription: true,
                login: {
                  id: 'copilot-attempt',
                  status: 'completed',
                  url: '',
                  message: 'GitHub Copilot подключён.',
                  error: '',
                  prompt: null,
                },
              }
            : { connected: false, method: 'none', storedCredential: null, subscription: false, login: null };

    await route.fulfill({ json: payload });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Провайдеры и подписки', exact: true }).click();
  const dialog = page.locator('dialog.providers-dialog');
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Подписки (OAuth)' }).click();
  await dialog.locator('[data-provider-id="github-copilot"]').click();
  await dialog.getByRole('button', { name: 'Войти через подписку' }).click();

  await dialog.getByLabel('Выбор способа входа').selectOption('device');
  await dialog.getByRole('button', { name: 'Продолжить', exact: true }).click();

  const codeBox = dialog.locator('.device-code-box');
  await expect(codeBox).toContainText('COPILOT-42');
  await codeBox.getByRole('button', { name: 'Копировать код' }).click();
  await expect(dialog.getByRole('link', { name: 'Открыть страницу входа' })).toHaveAttribute(
    'href',
    'https://github.com/login/device',
  );

  await expect(dialog.locator('.auth-status-banner').first()).toContainText('Подключён (OAuth)');
  await dialog.getByRole('button', { name: 'Закрыть окно провайдеров' }).click();

  // Narrow viewport overflow check with providers button in header
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
