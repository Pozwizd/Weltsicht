import type { AuthInteraction, AuthPrompt, CredentialStore } from '@earendil-works/pi-ai';
import type { Models } from '@earendil-works/pi-ai/models';
import { isValidProviderId } from '../shared/workflow.js';
import type { OpenAILogin, ProviderAuthStatus } from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { tr } from './locale.js';
import { OpenAIAuth } from './openai-auth.js';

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

function httpsUrl(raw: string): string {
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:') throw new Error('Неожиданный адрес авторизации провайдера.');
  return parsed.href;
}

class ProviderAuthSession {
  private attempt: Attempt | null = null;

  constructor(
    private readonly providerId: string,
    private readonly models: Models,
    private readonly credentials: CredentialStore,
    private readonly deviceId: string,
    private readonly timeoutMs = 10 * 60 * 1000,
  ) {}

  async status(): Promise<ProviderAuthStatus> {
    const provider = this.models.getProvider(this.providerId);
    if (!provider) throw new ApiError(404, 'Неизвестный провайдер.');
    const [check, credential] = await Promise.all([
      this.models.checkAuth(this.providerId),
      this.credentials.read(this.providerId),
    ]);
    const method = check?.type === 'oauth' ? 'oauth' : check?.type === 'api_key' ? 'api_key' : 'none';
    return {
      connected: method !== 'none',
      method,
      storedCredential: credential?.type ?? null,
      subscription: method === 'oauth' && Boolean(provider.auth.oauth?.isSubscription),
      login: this.attempt ? localizeLogin(this.attempt.view) : null,
    };
  }

  begin(): OpenAILogin {
    if (this.attempt && pending(this.attempt.view)) return localizeLogin(this.attempt.view);
    const provider = this.models.getProvider(this.providerId);
    if (!provider) throw new ApiError(404, 'Неизвестный провайдер.');
    if (!provider.auth.oauth)
      throw new ApiError(400, `Провайдер ${this.providerId} не поддерживает OAuth-вход.`);
    const label = provider.auth.oauth.name || provider.name || this.providerId;
    const attempt: Attempt = {
      view: {
        id: crypto.randomUUID(),
        status: 'starting',
        url: '',
        message: `Подготовка входа в ${label}…`,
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
          attempt.view.url = httpsUrl(event.url);
          attempt.view.status = 'waiting';
          attempt.view.message = event.instructions || `Завершите вход в окне ${label}.`;
        } else if (event.type === 'device_code') {
          attempt.view.url = httpsUrl(event.verificationUri);
          attempt.view.userCode = event.userCode;
          attempt.view.status = 'waiting';
          attempt.view.message = `Откройте страницу авторизации и введите код ${event.userCode}.`;
        } else if (event.type === 'progress') {
          attempt.view.status = 'exchanging';
          attempt.view.message = event.message || 'Завершение авторизации…';
        } else if (event.type === 'info' && event.message) {
          attempt.view.message = event.message;
        }
      },
      prompt: (prompt) => this.prompt(attempt, prompt),
    };
    attempt.done = this.models
      .login(this.providerId, 'oauth', interaction, {
        getDeviceId: () => this.deviceId,
        agentName: 'Weltsicht',
      })
      .then(() => {
        attempt.view.status = 'completed';
        attempt.view.message = `${label} подключён.`;
      })
      .catch(() => {
        const cancelled = attempt.controller.signal.aborted;
        attempt.view.status = cancelled ? 'cancelled' : 'failed';
        // Never leak upstream OAuth error payloads because they may contain sensitive tokens.
        attempt.view.error = cancelled
          ? 'Вход отменён или время ожидания истекло.'
          : `Не удалось подключить ${label}. Повторите попытку.`;
        attempt.view.message = '';
      })
      .finally(() => {
        clearTimeout(timer);
        attempt.answer?.reject(new Error('Вход завершён.'));
        attempt.answer = undefined;
        attempt.view.prompt = null;
        attempt.view.url = '';
        delete attempt.view.userCode;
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
        message: prompt.message,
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

  answer(id: string, promptId: string, value: string): void {
    const attempt = this.attempt;
    if (!attempt || attempt.view.id !== id || !pending(attempt.view) || attempt.answer?.id !== promptId)
      throw new ApiError(409, 'Этот запрос ввода уже завершён. Обновите статус входа.');
    if (!value.trim() || value.length > 16000)
      throw new ApiError(400, 'Укажите корректный ответ авторизации.');
    attempt.answer.resolve(value.trim());
  }

  async cancel(id?: string): Promise<void> {
    const attempt = this.attempt;
    if (attempt && (!id || attempt.view.id === id) && pending(attempt.view)) {
      attempt.controller.abort();
      await attempt.done;
    }
  }

  async logout(): Promise<void> {
    await this.cancel();
    await this.models.logout(this.providerId);
    this.attempt = null;
  }

  async close(): Promise<void> {
    await this.cancel();
  }
}

export class ProviderAuthManager {
  private readonly sessions = new Map<string, ProviderAuthSession>();

  constructor(
    private readonly models: Models,
    private readonly credentials: CredentialStore,
    private readonly deviceId: string,
    readonly openai: OpenAIAuth,
    private readonly timeoutMs = 10 * 60 * 1000,
  ) {}

  private session(providerId: string): ProviderAuthSession {
    if (!isValidProviderId(providerId) || !this.models.getProvider(providerId))
      throw new ApiError(404, 'Неизвестный провайдер.');
    let session = this.sessions.get(providerId);
    if (!session) {
      session = new ProviderAuthSession(
        providerId,
        this.models,
        this.credentials,
        this.deviceId,
        this.timeoutMs,
      );
      this.sessions.set(providerId, session);
    }
    return session;
  }

  async setApiKey(providerId: string, apiKey: string): Promise<ProviderAuthStatus> {
    if (!isValidProviderId(providerId)) throw new ApiError(404, 'Неизвестный провайдер.');
    const provider = this.models.getProvider(providerId);
    if (!provider) throw new ApiError(404, 'Неизвестный провайдер.');
    if (!provider.auth.apiKey)
      throw new ApiError(400, `Провайдер ${providerId} не поддерживает авторизацию по API-ключу.`);
    const key = apiKey.trim();
    if (!key || key.length > 4096 || /[\r\n]/.test(key))
      throw new ApiError(400, 'Укажите корректный API-ключ.');
    if (providerId === 'openai') await this.openai.cancel();
    else await this.session(providerId).cancel();
    await this.credentials.modify(providerId, async () => ({ type: 'api_key', key }));
    return this.status(providerId);
  }

  async status(providerId: string): Promise<ProviderAuthStatus> {
    return providerId === 'openai' ? this.openai.status() : this.session(providerId).status();
  }

  begin(providerId: string): OpenAILogin {
    return providerId === 'openai' ? this.openai.begin() : this.session(providerId).begin();
  }

  answer(providerId: string, id: string, promptId: string, value: string): void {
    if (providerId === 'openai') this.openai.answer(id, promptId, value);
    else this.session(providerId).answer(id, promptId, value);
  }

  async cancel(providerId: string, id?: string): Promise<ProviderAuthStatus> {
    if (providerId === 'openai') {
      await this.openai.cancel(id);
      return this.openai.status();
    }
    const session = this.session(providerId);
    await session.cancel(id);
    return session.status();
  }

  async logout(providerId: string): Promise<ProviderAuthStatus> {
    if (providerId === 'openai') {
      await this.openai.logout();
      return this.openai.status();
    }
    const session = this.session(providerId);
    await session.logout();
    return session.status();
  }

  async close(): Promise<void> {
    await Promise.all([
      this.openai.close(),
      ...[...this.sessions.values()].map((session) => session.close()),
    ]);
  }
}
