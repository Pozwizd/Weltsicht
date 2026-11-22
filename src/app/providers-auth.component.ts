import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { ProviderAuthStatus, ProviderSummary } from './diagram.model';
import { runtimeApi } from './runtime-client';

@Component({
  selector: 'app-providers-auth',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: block;
      }
      .providers-connect {
        display: flex;
        gap: 7px;
        align-items: center;
        padding: 8px 10px;
        color: #c9ddb7;
        font-size: 11px;
        border: 1px solid #485d3b;
        border-radius: 6px;
        white-space: nowrap;
      }
      .providers-connect:hover {
        background: #2c3925;
      }
      .providers-connect.has-connected {
        color: #c6e991;
        background: #22301d;
      }
      .providers-connect .icon {
        width: 15px;
        height: 15px;
      }
      .providers-badge {
        padding: 1px 6px;
        border-radius: 99px;
        background: #334a28;
        color: #d7f2a6;
        font-size: 10px;
        font-weight: 600;
      }
      .providers-dialog {
        width: 760px;
        max-width: calc(100vw - 24px);
        max-height: calc(100dvh - 36px);
        padding: 0;
        border: 1px solid #536944;
        border-radius: 14px;
        background: #1a251c;
        color: #e2ecdb;
        box-shadow: 0 20px 80px #0009;
        overflow: hidden;
      }
      .providers-dialog::backdrop {
        background: #08100bd4;
        backdrop-filter: blur(5px);
      }
      .providers-shell {
        display: flex;
        flex-direction: column;
        max-height: calc(100dvh - 38px);
      }
      .providers-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 16px 20px;
        border-bottom: 1px solid #314229;
      }
      .providers-header h2 {
        margin: 2px 0 0;
        font-size: 19px;
        font-weight: 550;
      }
      .providers-layout {
        display: grid;
        grid-template-columns: 270px minmax(0, 1fr);
        min-height: 0;
        flex: 1;
      }
      .providers-list-col {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 12px;
        border-right: 1px solid #314229;
        background: #151e16;
        min-height: 0;
      }
      .providers-search {
        width: 100%;
        box-sizing: border-box;
        padding: 7px 9px;
        border: 1px solid #3f5337;
        border-radius: 7px;
        background: #101711;
        color: #e4eedc;
        font-size: 12px;
      }
      .providers-filters {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
      }
      .providers-filters button {
        padding: 3px 8px;
        border-radius: 99px;
        border: 1px solid #384a30;
        background: #1a241b;
        color: #9bb38b;
        font-size: 10px;
      }
      .providers-filters button.active {
        border-color: #6b8e53;
        background: #273822;
        color: #dbf1bd;
      }
      .providers-scroll {
        display: flex;
        flex-direction: column;
        gap: 5px;
        overflow-y: auto;
        max-height: 410px;
      }
      .provider-item {
        display: flex;
        flex-direction: column;
        gap: 3px;
        padding: 8px 10px;
        border: 1px solid #2b3a26;
        border-radius: 8px;
        background: #121a13;
        color: #cfe0c3;
        text-align: left;
      }
      .provider-item.selected {
        border-color: #7da362;
        background: #1e2d1b;
        color: #eef7e6;
      }
      .provider-item-top,
      .provider-item-bottom {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .provider-item-top strong {
        font-size: 12px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .provider-item-bottom small {
        font-size: 10px;
        color: #829b73;
      }
      .provider-pill {
        padding: 1px 6px;
        border-radius: 99px;
        font-size: 9px;
        background: #243320;
        color: #a8c295;
        flex: 0 0 auto;
      }
      .provider-pill.ok {
        background: #2b4522;
        color: #d0ee9f;
      }
      .provider-pill.oauth {
        background: #243544;
        color: #a9d4f5;
      }
      .providers-detail-col {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 16px 20px;
        overflow-y: auto;
        max-height: 500px;
      }
      .detail-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 10px;
      }
      .detail-head h3 {
        margin: 2px 0;
        font-size: 17px;
        font-weight: 550;
      }
      .detail-head code {
        font-size: 11px;
        color: #8ea77e;
      }
      .auth-card-section {
        display: flex;
        flex-direction: column;
        gap: 9px;
        padding: 12px;
        border: 1px solid #35472e;
        border-radius: 10px;
        background: #151e16;
      }
      .auth-card-section h4 {
        margin: 0;
        font-size: 13px;
        color: #dce9cf;
      }
      .auth-card-section p {
        margin: 0;
        font-size: 11px;
        line-height: 1.5;
        color: #98b087;
      }
      .auth-status-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 10px 12px;
        border: 1px solid #394d32;
        border-radius: 9px;
        background: #162118;
        font-size: 12px;
      }
      .auth-status-banner.connected {
        border-color: #4f793c;
        background: #1b2c19;
      }
      .auth-status-banner small {
        display: block;
        color: #93ac83;
        font-size: 10px;
      }
      .device-code-box {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 10px 12px;
        border: 1px dashed #698c53;
        border-radius: 8px;
        background: #101811;
      }
      .device-code-box code {
        font-size: 18px;
        font-weight: 700;
        letter-spacing: 2px;
        color: #d9f3a8;
      }
      .oauth-prompt-form,
      .apikey-form {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .oauth-prompt-form label,
      .apikey-form label {
        font-size: 11px;
        color: #a9c098;
      }
      .oauth-prompt-form input,
      .oauth-prompt-form select,
      .apikey-form input {
        width: 100%;
        box-sizing: border-box;
        padding: 8px 10px;
        border: 1px solid #415638;
        border-radius: 7px;
        background: #0f1610;
        color: #e6efe0;
        font-size: 12px;
      }
      .oauth-actions-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
      }
      .auth-footnote {
        margin-top: auto;
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 10px;
        color: #7d966d;
      }
      .auth-error {
        margin: 0;
        padding: 8px 10px;
        border-radius: 7px;
        border: 1px solid #75424b;
        background: #2f1b20;
        color: #f0b5bd;
        font-size: 11px;
      }
      @media (max-width: 1350px) {
        .providers-connect > span:not(.providers-badge) {
          display: none;
        }
        .providers-connect {
          padding: 8px;
        }
      }
      @media (max-width: 680px) {
        .providers-layout {
          grid-template-columns: minmax(0, 1fr);
        }
        .providers-list-col {
          border-right: 0;
          border-bottom: 1px solid #314229;
          max-height: 210px;
        }
        .providers-scroll {
          max-height: 125px;
        }
        .providers-detail-col {
          max-height: 330px;
          padding: 12px 14px;
        }
      }
      @media (max-width: 520px) {
        .providers-connect {
          padding: 6px;
        }
      }
    `,
  ],
  template: `
    <button
      class="providers-connect"
      aria-label="Провайдеры и подписки"
      [class.has-connected]="connectedCount() > 0"
      title="Управление подписками OAuth и API-ключами провайдеров"
      (click)="open()"
    >
      <svg class="icon"><use href="#i-settings" /></svg>
      <span>Провайдеры</span>
      @if (connectedCount() > 0) {
        <span class="providers-badge">{{ connectedCount() }}</span>
      }
    </button>

    <dialog
      #dialog
      class="providers-dialog"
      aria-labelledby="providers-auth-title"
      (cancel)="$event.preventDefault(); close()"
      (click)="$event.target === dialog ? close() : null"
    >
      <div class="providers-shell">
        <header class="providers-header">
          <div>
            <span class="eyebrow">PI-AI · ПОДПИСКИ И КЛЮЧИ</span>
            <h2 id="providers-auth-title">Провайдеры и подписки</h2>
          </div>
          <button class="icon-button" aria-label="Закрыть окно провайдеров" (click)="close()">
            <svg class="icon"><use href="#i-close" /></svg>
          </button>
        </header>

        <div class="providers-layout">
          <aside class="providers-list-col" aria-label="Список провайдеров">
            <input
              class="providers-search"
              aria-label="Поиск провайдера"
              placeholder="Найти провайдера…"
              [value]="search()"
              (input)="search.set(textValue($event))"
            />
            <div class="providers-filters">
              <button type="button" [class.active]="filter() === 'all'" (click)="filter.set('all')">
                Все ({{ providers().length }})
              </button>
              <button type="button" [class.active]="filter() === 'oauth'" (click)="filter.set('oauth')">
                Подписки (OAuth)
              </button>
              <button
                type="button"
                [class.active]="filter() === 'connected'"
                (click)="filter.set('connected')"
              >
                Подключённые ({{ connectedCount() }})
              </button>
            </div>
            <div class="providers-scroll">
              @for (item of filteredProviders(); track item.id) {
                <button
                  type="button"
                  class="provider-item"
                  [class.selected]="selectedId() === item.id"
                  [attr.data-provider-id]="item.id"
                  (click)="selectProvider(item.id)"
                >
                  <div class="provider-item-top">
                    <strong>{{ item.name }}</strong>
                    @if (item.configured) {
                      <span class="provider-pill ok">{{ methodLabel(item.method) }}</span>
                    } @else if (item.supportsOAuth) {
                      <span class="provider-pill oauth">OAuth</span>
                    }
                  </div>
                  <div class="provider-item-bottom">
                    <small>{{ item.id }}</small>
                    <small>{{ item.modelCount }} мод.</small>
                  </div>
                </button>
              } @empty {
                <p class="run-placeholder">Провайдеры по фильтру не найдены.</p>
              }
            </div>
          </aside>

          <section class="providers-detail-col" aria-label="Настройки выбранного провайдера">
            @if (selectedProvider(); as provider) {
              <div class="detail-head">
                <div>
                  <h3>{{ provider.name }}</h3>
                  <code>{{ provider.id }} · {{ provider.modelCount }} моделей</code>
                </div>
                @if (status()?.storedCredential || (status()?.connected && provider.supportsOAuth)) {
                  <button
                    type="button"
                    class="button secondary"
                    [disabled]="busy()"
                    (click)="logout(provider.id)"
                  >
                    Отключить
                  </button>
                }
              </div>

              <div class="auth-status-banner" [class.connected]="status()?.connected">
                <div>
                  <strong>{{
                    status()?.connected ? 'Подключён (' + methodLabel(status()!.method) + ')' : 'Не подключён'
                  }}</strong>
                  <small>{{
                    status()?.storedCredential
                      ? 'Хранится локально в auth.json (' + status()!.storedCredential + ')'
                      : status()?.connected
                        ? 'Используется переменная окружения (.env) или профиль среды'
                        : 'Подключите подписку (OAuth) или сохраните локальный API-ключ ниже'
                  }}</small>
                </div>
              </div>

              @if (provider.supportsOAuth) {
                <div class="auth-card-section" aria-label="Подключение по подписке OAuth">
                  <h4>{{ provider.oauthName || 'Подписка OAuth' }}</h4>
                  <p>
                    Авторизация через вашу подписку или аккаунт провайдера без отдельной оплаты API-ключа.
                  </p>

                  @if (!pending()) {
                    <div class="oauth-actions-row">
                      <button
                        type="button"
                        class="button primary"
                        [disabled]="busy()"
                        (click)="startOAuth(provider.id)"
                      >
                        Войти через подписку
                      </button>
                    </div>
                  } @else if (status()?.login; as login) {
                    <div class="auth-status-banner">
                      <div>
                        <strong>{{ login.message || 'Выполняется авторизация…' }}</strong>
                        <small>Статус: {{ login.status }}</small>
                      </div>
                    </div>

                    @if (login.userCode) {
                      <div class="device-code-box" aria-label="Код подтверждения устройства">
                        <code>{{ login.userCode }}</code>
                        <button type="button" class="button secondary" (click)="copyCode(login.userCode!)">
                          {{ copiedCode() === login.userCode ? 'Скопировано' : 'Копировать код' }}
                        </button>
                      </div>
                    }

                    @if (login.url) {
                      <div class="oauth-actions-row">
                        <a
                          class="button secondary"
                          [href]="login.url"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Открыть страницу входа
                        </a>
                      </div>
                    }

                    @if (login.prompt; as prompt) {
                      <form
                        class="oauth-prompt-form"
                        (submit)="$event.preventDefault(); submitPrompt(provider.id)"
                      >
                        <label [for]="'provider-prompt-' + prompt.id">{{ prompt.message }}</label>
                        @if (prompt.type === 'select') {
                          <select
                            [id]="'provider-prompt-' + prompt.id"
                            aria-label="Выбор способа входа"
                            [value]="answer()"
                            (change)="answer.set(textValue($event))"
                          >
                            <option value="">Выберите способ входа…</option>
                            @for (option of prompt.options; track option.id) {
                              <option [value]="option.id">{{ option.label }}</option>
                            }
                          </select>
                        } @else if (prompt.type === 'manual_code') {
                          <input
                            [id]="'provider-prompt-' + prompt.id"
                            type="password"
                            aria-label="Код или адрес возврата"
                            autocomplete="off"
                            spellcheck="false"
                            maxlength="16000"
                            [placeholder]="prompt.placeholder"
                            [value]="answer()"
                            (input)="answer.set(textValue($event))"
                          />
                        } @else {
                          <input
                            [id]="'provider-prompt-' + prompt.id"
                            [type]="prompt.type === 'secret' ? 'password' : 'text'"
                            aria-label="Ответ авторизации"
                            autocomplete="off"
                            spellcheck="false"
                            maxlength="16000"
                            [placeholder]="prompt.placeholder"
                            [value]="answer()"
                            (input)="answer.set(textValue($event))"
                          />
                        }
                        <div class="oauth-actions-row">
                          <button
                            type="submit"
                            class="button primary"
                            [disabled]="busy() || !answer().trim()"
                          >
                            {{ prompt.type === 'manual_code' ? 'Завершить вход' : 'Продолжить' }}
                          </button>
                        </div>
                      </form>
                    }

                    <div class="oauth-actions-row">
                      <button
                        type="button"
                        class="button secondary"
                        [disabled]="busy()"
                        (click)="cancelOAuth(provider.id)"
                      >
                        Отменить вход
                      </button>
                    </div>
                  }
                </div>
              }

              @if (provider.supportsApiKey) {
                <div class="auth-card-section" aria-label="Локальный API-ключ">
                  <h4>Локальный API-ключ</h4>
                  <p>Ключ сохраняется локально на сервере и заменяет ввод вручную через переменные среды.</p>
                  <form class="apikey-form" (submit)="$event.preventDefault(); saveApiKey(provider.id)">
                    <label [for]="'apikey-' + provider.id">API-ключ для {{ provider.name }}</label>
                    <input
                      [id]="'apikey-' + provider.id"
                      type="password"
                      aria-label="API-ключ провайдера"
                      autocomplete="off"
                      spellcheck="false"
                      maxlength="4096"
                      placeholder="sk-..."
                      [value]="apiKeyDraft()"
                      (input)="apiKeyDraft.set(textValue($event))"
                    />
                    <div class="oauth-actions-row">
                      <button
                        type="submit"
                        class="button primary"
                        [disabled]="busy() || !apiKeyDraft().trim()"
                      >
                        Сохранить API-ключ
                      </button>
                    </div>
                  </form>
                </div>
              }

              @if (error() || status()?.login?.error) {
                <p class="auth-error" role="alert">{{ error() || status()?.login?.error }}</p>
              }

              <div class="auth-footnote">
                <svg class="icon small"><use href="#i-check" /></svg>
                <span
                  >Учётные данные хранятся локально в защищённом auth.json на этом сервере и не попадают в
                  графы или экспорт.</span
                >
              </div>
            } @else {
              <p class="run-placeholder">Выберите провайдера слева, чтобы настроить подключение.</p>
            }
          </section>
        </div>
      </div>
    </dialog>
  `,
})
export class ProvidersAuthComponent {
  readonly providers = input.required<ProviderSummary[]>();
  readonly changed = output<void>();

  readonly search = signal('');
  readonly filter = signal<'all' | 'oauth' | 'connected'>('all');
  readonly selectedId = signal('');
  readonly status = signal<ProviderAuthStatus | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly answer = signal('');
  readonly apiKeyDraft = signal('');
  readonly copiedCode = signal('');

  readonly connectedCount = computed(() => this.providers().filter((item) => item.configured).length);
  readonly filteredProviders = computed(() => {
    const query = this.search().trim().toLocaleLowerCase();
    const mode = this.filter();
    return this.providers().filter((item) => {
      if (mode === 'oauth' && !item.supportsOAuth) return false;
      if (mode === 'connected' && !item.configured) return false;
      if (!query) return true;
      return (
        item.name.toLocaleLowerCase().includes(query) ||
        item.id.toLocaleLowerCase().includes(query) ||
        (item.oauthName?.toLocaleLowerCase().includes(query) ?? false)
      );
    });
  });
  readonly selectedProvider = computed(() => {
    const id = this.selectedId();
    return this.providers().find((item) => item.id === id) ?? null;
  });

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly destroyRef = inject(DestroyRef);
  private timer?: ReturnType<typeof setTimeout>;
  private popup: Window | null = null;
  private openedAttemptUrl = '';
  private generation = 0;
  private alive = true;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.alive = false;
      clearTimeout(this.timer);
      this.popup?.close();
      this.popup = null;
    });
  }

  pending(): boolean {
    return ['starting', 'waiting', 'exchanging'].includes(this.status()?.login?.status ?? '');
  }

  async open(providerId?: string): Promise<void> {
    this.error.set('');
    this.answer.set('');
    this.apiKeyDraft.set('');
    this.copiedCode.set('');
    const list = this.providers();
    const chosen =
      (providerId && list.find((item) => item.id === providerId)?.id) ||
      (this.selectedId() && list.find((item) => item.id === this.selectedId())?.id) ||
      list.find((item) => item.supportsOAuth)?.id ||
      list[0]?.id ||
      '';
    this.selectedId.set(chosen);
    this.dialog().nativeElement.showModal();
    if (chosen) await this.refresh(chosen);
  }

  async close(): Promise<void> {
    if (this.busy()) return;
    this.generation += 1;
    clearTimeout(this.timer);
    this.popup?.close();
    this.popup = null;
    this.openedAttemptUrl = '';
    this.answer.set('');
    this.apiKeyDraft.set('');
    this.dialog().nativeElement.close();
  }

  async selectProvider(providerId: string): Promise<void> {
    if (this.selectedId() === providerId) return;
    this.generation += 1;
    clearTimeout(this.timer);
    this.selectedId.set(providerId);
    this.status.set(null);
    this.error.set('');
    this.answer.set('');
    this.apiKeyDraft.set('');
    this.copiedCode.set('');
    this.openedAttemptUrl = '';
    await this.refresh(providerId);
  }

  async startOAuth(providerId: string): Promise<void> {
    if (this.busy()) return;
    this.generation += 1;
    this.busy.set(true);
    this.error.set('');
    this.answer.set('');
    this.openedAttemptUrl = '';
    try {
      await runtimeApi.providerAuthLogin(providerId);
      await this.refresh(providerId);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Не удалось начать OAuth-авторизацию.');
    } finally {
      this.busy.set(false);
    }
  }

  async submitPrompt(providerId: string): Promise<void> {
    const login = this.status()?.login;
    const value = this.answer().trim();
    if (!login?.prompt || !value || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.answer.set('');
    try {
      await runtimeApi.providerAuthAnswer(providerId, login.id, login.prompt.id, value);
      await this.refresh(providerId);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Не удалось отправить ответ авторизации.');
    } finally {
      this.busy.set(false);
    }
  }

  async cancelOAuth(providerId: string): Promise<void> {
    const login = this.status()?.login;
    if (!login || this.busy()) return;
    this.generation += 1;
    clearTimeout(this.timer);
    this.busy.set(true);
    this.error.set('');
    try {
      this.status.set(await runtimeApi.providerAuthCancel(providerId, login.id));
    } catch {
      this.error.set('Не удалось отменить вход. Повторите попытку.');
    } finally {
      this.popup?.close();
      this.popup = null;
      this.openedAttemptUrl = '';
      this.answer.set('');
      this.busy.set(false);
    }
  }

  async saveApiKey(providerId: string): Promise<void> {
    const raw = this.apiKeyDraft().trim();
    if (!raw || this.busy()) return;
    this.generation += 1;
    clearTimeout(this.timer);
    this.busy.set(true);
    this.error.set('');
    this.apiKeyDraft.set('');
    try {
      this.status.set(await runtimeApi.providerAuthSetApiKey(providerId, raw));
      this.changed.emit();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Не удалось сохранить API-ключ.');
    } finally {
      this.busy.set(false);
    }
  }

  async logout(providerId: string): Promise<void> {
    if (this.busy()) return;
    this.generation += 1;
    clearTimeout(this.timer);
    this.busy.set(true);
    this.error.set('');
    try {
      this.status.set(await runtimeApi.providerAuthLogout(providerId));
      this.changed.emit();
    } catch {
      this.error.set('Не удалось отключить провайдера.');
    } finally {
      this.busy.set(false);
    }
  }

  async copyCode(code: string): Promise<void> {
    try {
      await navigator.clipboard?.writeText(code);
      this.copiedCode.set(code);
      setTimeout(() => {
        if (this.copiedCode() === code) this.copiedCode.set('');
      }, 2500);
    } catch {
      // Clipboard may be unavailable outside secure origin or automated browser permissions.
    }
  }

  methodLabel(method: ProviderAuthStatus['method']): string {
    if (method === 'chatgpt') return 'Подписка ChatGPT';
    if (method === 'oauth') return 'OAuth';
    if (method === 'api_key') return 'API-ключ';
    return 'Не подключён';
  }

  textValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  private async refresh(providerId: string): Promise<void> {
    const gen = this.generation;
    clearTimeout(this.timer);
    try {
      const next = await runtimeApi.providerAuthStatus(providerId);
      if (!this.alive || gen !== this.generation || this.selectedId() !== providerId) return;
      this.status.set(next);

      const url = next.login?.url;
      const attemptKey = url ? `${next.login!.id}:${url}` : '';
      if (url && this.pending() && this.openedAttemptUrl !== attemptKey) {
        this.openedAttemptUrl = attemptKey;
        try {
          const opened = window.open(url, '_blank', 'popup,width=560,height=740,noopener,noreferrer');
          if (opened) opened.opener = null;
          this.popup = opened;
        } catch {
          // Popup blockers still allow manual anchor opening.
        }
      }

      if (next.login?.status === 'completed') {
        this.popup?.close();
        this.popup = null;
        this.changed.emit();
      } else if (next.login?.status === 'failed' || next.login?.status === 'cancelled') {
        this.popup?.close();
        this.popup = null;
      }

      if (this.pending() && this.dialog().nativeElement.open) {
        this.timer = setTimeout(() => void this.refresh(providerId), 1200);
      }
    } catch {
      if (this.alive && gen === this.generation && this.selectedId() === providerId) {
        this.error.set('Не удалось получить статус подключения провайдера.');
      }
    }
  }
}
