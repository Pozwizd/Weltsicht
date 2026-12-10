import type { AuthInteraction, AuthPrompt, CredentialStore } from '@earendil-works/pi-ai';
import type { Models } from '@earendil-works/pi-ai/models';
import type { OpenAIAuthStatus, OpenAILogin } from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { tr } from './locale.js';

type Attempt = {
  view: OpenAILogin;
  controller: AbortController;
  done: Promise<void>;
  answer?: { id: string; resolve: (value: string) => void; reject: (error: Error) => void };
};
const pending = (view: OpenAILogin) => ['starting', 'waiting', 'exchanging'].includes(view.status);
function localizeLogin(view: OpenAILogin): OpenAILogin {
  const copy = structuredClone(view);
  if (copy.message) copy.message = tr(copy.message);
  if (copy.prompt?.message) copy.prompt.message = tr(copy.prompt.message);
  return copy;
}
const authUrl = (url: string) => {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'auth.openai.com')
    throw new Error('Неожиданный адрес авторизации OpenAI.');
  return parsed.href;
};

export class OpenAIAuth {
  private attempt: Attempt | null = null;
  constructor(
    private readonly models: Models,
    private readonly credentials: CredentialStore,
    private readonly deviceId: string,
    private readonly timeoutMs = 10 * 60 * 1000,
  ) {}

  async status(): Promise<OpenAIAuthStatus> {
    const check = await this.models.checkAuth('openai');
    const credential = await this.credentials.read('openai');
    const permission =
      credential?.type === 'oauth' &&
      Array.isArray(credential['scopes']) &&
      credential['scopes'].includes('chatgpt.tokens.use.direct');
    const method =
      check?.type === 'oauth'
        ? permission
          ? 'chatgpt'
          : 'none'
        : check?.type === 'api_key'
          ? 'api_key'
          : 'none';
    return {
      connected: method !== 'none',
      method,
      storedCredential: credential?.type ?? null,
      subscription: method === 'chatgpt',
      login: this.attempt ? localizeLogin(this.attempt.view) : null,
    };
  }

  begin(): OpenAILogin {
    if (this.attempt && pending(this.attempt.view)) return localizeLogin(this.attempt.view);
    if (!this.models.getProvider('openai')?.auth.oauth)
      throw new ApiError(400, 'Провайдер OpenAI не поддерживает вход через ChatGPT.');
    const attempt: Attempt = {
      view: {
        id: crypto.randomUUID(),
        status: 'starting',
        url: '',
        message: 'Подготовка входа в ChatGPT…',
        error: '',
        prompt: null,
      },
      controller: new AbortController(),
      done: Promise.resolve(),
    };
    this.attempt = attempt;
    const timer = setTimeout(
      () => attempt.controller.abort(new Error('Время входа истекло.')),
      this.timeoutMs,
    );
    const interaction: AuthInteraction = {
      signal: attempt.controller.signal,
      notify: (event) => {
        if (this.attempt !== attempt || attempt.controller.signal.aborted) return;
        if (event.type === 'auth_url') {
          attempt.view.url = authUrl(event.url);
          attempt.view.status = 'waiting';
          attempt.view.message = 'Завершите вход и разрешите использование плана ChatGPT в окне OpenAI.';
        } else if (event.type === 'progress') {
          attempt.view.status = 'exchanging';
          attempt.view.message = 'Завершение авторизации…';
        }
      },
      prompt: (prompt) => this.prompt(attempt, prompt),
    };
    attempt.done = this.models
      .login('openai', 'oauth', interaction, { getDeviceId: () => this.deviceId, agentName: 'Weltsicht' })
      .then(async (credential) => {
        if (
          credential.type !== 'oauth' ||
          !Array.isArray(credential['scopes']) ||
          !credential['scopes'].includes('chatgpt.tokens.use.direct')
        )
          throw new Error('Не предоставлено разрешение на использование подписки ChatGPT.');
        attempt.view.status = 'completed';
        attempt.view.message = 'ChatGPT подключён. AI-узлы OpenAI используют вашу подписку.';
      })
      .catch((error: unknown) => {
        const cancelled = attempt.controller.signal.aborted;
        attempt.view.status = cancelled ? 'cancelled' : 'failed';
        // Do not expose OAuth token endpoint responses: upstream errors may contain secret fields.
        attempt.view.error = cancelled
          ? 'Вход отменён или время ожидания истекло.'
          : error instanceof Error && error.message.includes('1455')
            ? 'Порт 1455 занят другим входом. Завершите его и повторите попытку.'
            : 'Не удалось подключить ChatGPT. Повторите вход и предоставьте доступ к использованию плана.';
        attempt.view.message = '';
      })
      .finally(() => {
        clearTimeout(timer);
        attempt.answer?.reject(new Error('Вход завершён.'));
        attempt.answer = undefined;
        attempt.view.prompt = null;
        attempt.view.url = '';
      });
    return structuredClone(attempt.view);
  }

  private prompt(attempt: Attempt, prompt: AuthPrompt): Promise<string> {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const signal = prompt.signal
        ? AbortSignal.any([prompt.signal, attempt.controller.signal])
        : attempt.controller.signal;
      const cleanup = () => {
        signal.removeEventListener('abort', abort);
        if (attempt.answer?.id === id) {
          attempt.answer = undefined;
          attempt.view.prompt = null;
        }
      };
      const abort = () => {
        cleanup();
        reject(new Error('Ввод отменён.'));
      };
      if (signal.aborted) {
        reject(new Error('Ввод отменён.'));
        return;
      }
      signal.addEventListener('abort', abort, { once: true });
      attempt.view.prompt = {
        id,
        type: prompt.type,
        message:
          prompt.type === 'manual_code'
            ? 'Если возврат не сработал, вставьте полный адрес localhost из адресной строки окна OpenAI.'
            : prompt.message,
        placeholder: 'placeholder' in prompt ? (prompt.placeholder ?? '') : '',
        options:
          prompt.type === 'select'
            ? prompt.options.map((option) => ({ id: option.id, label: option.label }))
            : [],
      };
      attempt.answer = {
        id,
        resolve: (value) => {
          cleanup();
          resolve(value);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      };
    });
  }

  answer(id: string, promptId: string, value: string) {
    const attempt = this.attempt;
    if (!attempt || attempt.view.id !== id || !pending(attempt.view) || attempt.answer?.id !== promptId)
      throw new ApiError(409, 'Этот запрос ввода уже завершён. Обновите статус входа.');
    if (!value.trim() || value.length > 16000)
      throw new ApiError(400, 'Укажите корректный ответ авторизации.');
    attempt.answer.resolve(value.trim());
  }
  async cancel(id?: string) {
    const attempt = this.attempt;
    if (attempt && (!id || attempt.view.id === id) && pending(attempt.view)) {
      attempt.controller.abort();
      await attempt.done;
    }
  }
  async logout() {
    await this.cancel();
    await this.models.logout('openai');
    this.attempt = null;
  }
  async close() {
    await this.cancel();
  }
}
