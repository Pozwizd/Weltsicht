import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { McpServerStatus } from './diagram.model';
import { I18nService } from './i18n.service';

@Component({
  selector: 'app-mcp-manager',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: block;
      }
      .mcp-dialog {
        width: 620px;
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
      .mcp-dialog::backdrop {
        background: #08100bd4;
        backdrop-filter: blur(5px);
      }
      .mcp-shell {
        display: flex;
        flex-direction: column;
        max-height: calc(100dvh - 38px);
      }
      .mcp-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 16px 20px;
        border-bottom: 1px solid #314229;
      }
      .mcp-header h2 {
        margin: 2px 0 0;
        font-size: 18px;
        font-weight: 550;
      }
      .mcp-body {
        padding: 16px 20px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .mcp-server-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .mcp-server-row {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 10px 12px;
        border: 1px solid #33452b;
        border-radius: 8px;
        background: #131b14;
      }
      .mcp-server-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .mcp-server-title {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13px;
      }
      .mcp-pill {
        padding: 2px 7px;
        border-radius: 99px;
        font-size: 10px;
        font-weight: 600;
        background: #273722;
        color: #cfe9a7;
      }
      .mcp-pill.err {
        background: #47252b;
        color: #efb0b8;
      }
      .mcp-server-meta {
        font-size: 11px;
        color: #9bb38b;
        word-break: break-all;
      }
      .mcp-server-tools {
        font-size: 11px;
        color: #cfe0c2;
        word-break: break-word;
      }
      .mcp-server-err {
        font-size: 11px;
        color: #efb0b8;
      }
      .mcp-form {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding-top: 12px;
        border-top: 1px solid #314229;
      }
      .mcp-form-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .mcp-form label {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 11px;
        color: #b7cda5;
      }
      .mcp-form input {
        width: 100%;
        box-sizing: border-box;
        padding: 8px 10px;
        border: 1px solid #415638;
        border-radius: 7px;
        background: #0f1610;
        color: #e6efe0;
        font-size: 12px;
      }
      .mcp-form-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .mcp-error {
        margin: 0;
        padding: 8px 10px;
        border-radius: 7px;
        border: 1px solid #75424b;
        background: #2f1b20;
        color: #f0b5bd;
        font-size: 11px;
      }
      .mcp-empty {
        color: #8fa67f;
        font-size: 12px;
      }
      .mcp-dialog .button.danger {
        border: 1px solid #6b3842;
        background: #2d181d;
        color: #f2b4bc;
        padding: 4px 8px;
        font-size: 11px;
      }
      @media (max-width: 600px) {
        .mcp-form-grid {
          grid-template-columns: minmax(0, 1fr);
        }
      }
    `,
  ],
  template: `
    <dialog
      #dialog
      class="mcp-dialog"
      aria-labelledby="mcp-dialog-title"
      (cancel)="$event.preventDefault(); close()"
      (click)="$event.target === dialog ? close() : null"
    >
      <div class="mcp-shell">
        <header class="mcp-header">
          <div>
            <span class="eyebrow">STREAMABLE HTTP · TOOLS</span>
            <h2 id="mcp-dialog-title">{{ t('MCP-серверы') }}</h2>
          </div>
          <button
            type="button"
            class="icon-button"
            [attr.aria-label]="t('Закрыть окно MCP')"
            (click)="close()"
          >
            <svg class="icon"><use href="#i-close" /></svg>
          </button>
        </header>

        <div class="mcp-body">
          <div class="mcp-server-list">
            @for (srv of servers(); track srv.name) {
              <div class="mcp-server-row" [attr.data-mcp-server]="srv.name">
                <div class="mcp-server-top">
                  <div class="mcp-server-title">
                    <strong>{{ srv.name }}</strong>
                    <span class="mcp-pill" [class.err]="!srv.connected">
                      {{ srv.connected ? t('Подключён') : t('Ошибка') }}
                    </span>
                    @if (srv.hasHeaders) {
                      <span class="mcp-pill">{{ t('заголовки сохранены') }}</span>
                    }
                  </div>
                  @if (srv.name !== 'mcp.json') {
                    <button
                      type="button"
                      class="button danger"
                      [disabled]="busy()"
                      (click)="deleteServer.emit(srv.name)"
                    >
                      {{ t('Удалить') }}
                    </button>
                  }
                </div>
                @if (srv.url) {
                  <div class="mcp-server-meta">{{ srv.url }}</div>
                }
                @if (srv.tools.length) {
                  <div class="mcp-server-tools">
                    {{ t('Инструменты') }} ({{ srv.toolCount }}): {{ srv.tools.join(', ') }}
                  </div>
                }
                @if (srv.error) {
                  <div class="mcp-server-err">{{ srv.error }}</div>
                }
              </div>
            } @empty {
              <p class="mcp-empty">
                {{ t('MCP-серверы не настроены. Добавьте локальный (') }}<code>http://127.0.0.1</code
                >{{ t(') или публичный HTTPS MCP-сервер ниже.') }}
              </p>
            }
          </div>

          <form
            class="mcp-form"
            (submit)="$event.preventDefault(); submit()"
            [attr.aria-label]="t('Добавить или обновить MCP-сервер')"
          >
            <div class="mcp-form-grid">
              <label
                >{{ t('Имя сервера') }}
                <input
                  [attr.aria-label]="t('Имя MCP-сервера')"
                  maxlength="40"
                  placeholder="support"
                  [disabled]="busy()"
                  [value]="serverName()"
                  (input)="serverName.set(textValue($event))"
                />
              </label>
              <label
                >{{ t('URL сервера') }}
                <input
                  [attr.aria-label]="t('URL MCP-сервера')"
                  maxlength="1000"
                  [placeholder]="t('http://127.0.0.1:8080/mcp или https://...')"
                  [disabled]="busy()"
                  [value]="serverUrl()"
                  (input)="serverUrl.set(textValue($event))"
                />
              </label>
              <label
                >{{ t('Заголовок авторизации (необязательно)') }}
                <input
                  [attr.aria-label]="t('Имя заголовка авторизации')"
                  maxlength="100"
                  [placeholder]="t('Authorization или x-api-key')"
                  [disabled]="busy()"
                  [value]="headerName()"
                  (input)="headerName.set(textValue($event))"
                />
              </label>
              <label
                >{{ t('Значение заголовка') }}
                <input
                  type="password"
                  [attr.aria-label]="t('Значение заголовка авторизации')"
                  maxlength="4000"
                  [placeholder]="t('Bearer ... или токен')"
                  [disabled]="busy()"
                  [value]="headerValue()"
                  (input)="headerValue.set(textValue($event))"
                />
              </label>
            </div>
            @if (error()) {
              <p class="mcp-error" role="alert">{{ error() }}</p>
            }
            <div class="mcp-form-actions">
              <button
                type="submit"
                class="button primary"
                [disabled]="busy() || !serverName().trim() || !serverUrl().trim()"
              >
                {{ busy() ? t('Подключаю…') : t('Сохранить и подключить') }}
              </button>
              <button type="button" class="button secondary" [disabled]="busy()" (click)="reload.emit()">
                {{ t('Обновить все') }}
              </button>
            </div>
          </form>
        </div>
      </div>
    </dialog>
  `,
})
export class McpManagerComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly servers = input.required<McpServerStatus[]>();
  readonly initialName = input<string | undefined>(undefined);
  readonly busy = input(false);
  readonly error = input('');

  readonly saveServer = output<{ name: string; url: string; headers?: Record<string, string> }>();
  readonly deleteServer = output<string>();
  readonly reload = output<void>();
  readonly closed = output<void>();

  readonly serverName = signal('');
  readonly serverUrl = signal('');
  readonly headerName = signal('');
  readonly headerValue = signal('');

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => {
      const preset = this.initialName()?.trim();
      if (preset) {
        this.serverName.set(preset);
        const existing = this.servers().find((srv) => srv.name === preset);
        if (existing?.url) this.serverUrl.set(existing.url);
      }
      this.dialog().nativeElement.showModal();
    });
  }

  close(): void {
    if (this.busy()) return;
    this.headerValue.set('');
    this.dialog().nativeElement.close();
    this.closed.emit();
  }

  submit(): void {
    const name = this.serverName().trim();
    const url = this.serverUrl().trim();
    if (!name || !url || this.busy()) return;
    const hName = this.headerName().trim();
    const hVal = this.headerValue();
    const headers = hName && hVal ? { [hName]: hVal } : undefined;
    this.headerValue.set('');
    this.saveServer.emit({ name, url, ...(headers ? { headers } : {}) });
    this.serverName.set('');
    this.serverUrl.set('');
    this.headerName.set('');
  }

  textValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}
