import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  EXTERNAL_MEMORY_BACKENDS,
  type ExternalMemoryBackend,
  type MemoryConnectionStatus,
} from './diagram.model';
import { I18nService } from './i18n.service';

const BACKEND_LABELS: Record<ExternalMemoryBackend, string> = {
  hindsight: 'Hindsight (World / Experience / Mental Models)',
  graphiti: 'Graphiti (временной граф фактов)',
  qdrant: 'Qdrant (Vector + Rerank)',
  pgvector: 'PostgreSQL pgvector',
  postgres: 'PostgreSQL (State & Ledger)',
  http_webhook: 'HTTP Webhook / Custom Memory API',
};

@Component({
  selector: 'app-memory-connections',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: block;
      }
      .mem-dialog {
        width: 620px;
        max-width: calc(100vw - 24px);
        max-height: calc(100dvh - 36px);
        padding: 0;
        border: 1px solid #486b5e;
        border-radius: 14px;
        background: #17231e;
        color: #e2ecdb;
        box-shadow: 0 20px 80px #0009;
        overflow: hidden;
      }
      .mem-dialog::backdrop {
        background: #08100bd4;
        backdrop-filter: blur(5px);
      }
      .mem-shell {
        display: flex;
        flex-direction: column;
        max-height: calc(100dvh - 38px);
      }
      .mem-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 16px 20px;
        border-bottom: 1px solid #2e453b;
      }
      .mem-header h2 {
        margin: 2px 0 0;
        font-size: 18px;
        font-weight: 550;
      }
      .mem-body {
        padding: 16px 20px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .mem-note {
        margin: 0;
        font-size: 12px;
        line-height: 1.45;
        color: #b4cbbf;
      }
      .mem-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .mem-row {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 10px 12px;
        border: 1px solid #30493e;
        border-radius: 8px;
        background: #111916;
      }
      .mem-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .mem-title {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        font-size: 13px;
      }
      .mem-pill {
        padding: 2px 7px;
        border-radius: 99px;
        font-size: 10px;
        font-weight: 600;
        background: #223b32;
        color: #9ee0c9;
      }
      .mem-meta {
        font-size: 11px;
        color: #96b5a8;
        word-break: break-all;
      }
      .mem-actions {
        display: flex;
        gap: 6px;
      }
      .mem-form {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding-top: 12px;
        border-top: 1px solid #2e453b;
      }
      .mem-form-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .mem-form label {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 11px;
        color: #b4cbbf;
      }
      .mem-form input,
      .mem-form select {
        width: 100%;
        box-sizing: border-box;
        padding: 8px 10px;
        border: 1px solid #3b584b;
        border-radius: 7px;
        background: #0e1512;
        color: #e6efe0;
        font-size: 12px;
      }
      .mem-error {
        margin: 0;
        padding: 8px 10px;
        border-radius: 7px;
        border: 1px solid #75424b;
        background: #2f1b20;
        color: #f0b5bd;
        font-size: 11px;
      }
      .mem-empty {
        color: #89a599;
        font-size: 12px;
        margin: 0;
      }
      .mem-dialog .button.danger {
        border: 1px solid #6b3842;
        background: #2d181d;
        color: #f2b4bc;
        padding: 4px 8px;
        font-size: 11px;
      }
      @media (max-width: 600px) {
        .mem-form-grid {
          grid-template-columns: minmax(0, 1fr);
        }
      }
    `,
  ],
  template: `
    <dialog
      #dialog
      class="mem-dialog"
      aria-labelledby="mem-dialog-title"
      (cancel)="$event.preventDefault(); close()"
      (click)="$event.target === dialog ? close() : null"
    >
      <div class="mem-shell">
        <header class="mem-header">
          <div>
            <span class="eyebrow">{{ t('ПОДКЛЮЧЕНИЯ МОДУЛЕЙ ПАМЯТИ') }}</span>
            <h2 id="mem-dialog-title">{{ t('Подключения памяти') }}</h2>
          </div>
          <button
            type="button"
            class="icon-button"
            [attr.aria-label]="t('Закрыть окно подключений памяти')"
            (click)="close()"
          >
            <svg class="icon"><use href="#i-close" /></svg>
          </button>
        </header>

        <div class="mem-body">
          <p class="mem-note">
            {{
              t(
                'Markdown-правила, Living Wiki, локальный SQLite и локальный BM25 работают без подключений. Здесь настраиваются только внешние движки (Hindsight, Graphiti, Qdrant, PostgreSQL / pgvector).'
              )
            }}
          </p>

          <div class="mem-list">
            @for (conn of connections(); track conn.id) {
              <div class="mem-row" [attr.data-memory-connection]="conn.id">
                <div class="mem-top">
                  <div class="mem-title">
                    <strong>{{ conn.id }}</strong>
                    <span class="mem-pill">{{ conn.backend }}</span>
                    @if (conn.hasSecret) {
                      <span class="mem-pill">{{ t('ключ сохранён') }}</span>
                    }
                  </div>
                  <div class="mem-actions">
                    <button
                      type="button"
                      class="show-skipped"
                      [disabled]="busy()"
                      (click)="selectConnection(conn)"
                    >
                      {{ t('Выбрать') }}
                    </button>
                    <button
                      type="button"
                      class="button danger"
                      [disabled]="busy()"
                      (click)="deleteConnection.emit(conn.id)"
                    >
                      {{ t('Удалить') }}
                    </button>
                  </div>
                </div>
                <div class="mem-meta">
                  {{ conn.url }}{{ conn.namespace ? ' · ' + t('пространство:') + ' ' + conn.namespace : '' }}
                </div>
              </div>
            } @empty {
              <p class="mem-empty">{{ t('Внешние подключения памяти пока не добавлены.') }}</p>
            }
          </div>

          <form
            class="mem-form"
            (submit)="$event.preventDefault(); submit()"
            [attr.aria-label]="t('Настроить подключение памяти')"
          >
            <div class="mem-form-grid">
              <label
                >{{ t('ID подключения') }}
                <input
                  [attr.aria-label]="t('ID подключения памяти')"
                  maxlength="80"
                  placeholder="hindsight-main"
                  [disabled]="busy()"
                  [value]="connId()"
                  (input)="connId.set(textValue($event))"
                />
              </label>
              <label
                >{{ t('Движок памяти') }}
                <select
                  [attr.aria-label]="t('Движок подключения памяти')"
                  [disabled]="busy()"
                  [value]="backend()"
                  (change)="backend.set(backendValue($event))"
                >
                  @for (item of backends(); track item.id) {
                    <option [value]="item.id" [selected]="backend() === item.id">{{ item.label }}</option>
                  }
                </select>
              </label>
              <label
                >{{ t('URL или DSN') }}
                <input
                  [attr.aria-label]="t('URL или DSN памяти')"
                  maxlength="500"
                  [placeholder]="t('https://memory-gateway.example или http://127.0.0.1:8080')"
                  [disabled]="busy()"
                  [value]="url()"
                  (input)="url.set(textValue($event))"
                />
              </label>
              <label
                >{{ t('Банк / коллекция / схема (опц.)') }}
                <input
                  [attr.aria-label]="t('Банк или коллекция памяти')"
                  maxlength="120"
                  placeholder="default-bank"
                  [disabled]="busy()"
                  [value]="namespace()"
                  (input)="namespace.set(textValue($event))"
                />
              </label>
            </div>
            <label
              >{{ t('API-ключ / пароль (опц., хранится только на сервере)') }}
              <input
                type="password"
                [attr.aria-label]="t('Секрет подключения памяти')"
                maxlength="2000"
                [placeholder]="t('Bearer-токен или пароль')"
                [disabled]="busy()"
                [value]="secret()"
                (input)="secret.set(textValue($event))"
              />
            </label>
            @if (error()) {
              <p class="mem-error" role="alert">{{ error() }}</p>
            }
            <div class="dialog-actions">
              <button
                type="submit"
                class="button primary"
                [disabled]="busy() || !connId().trim() || !url().trim()"
              >
                {{ busy() ? t('Сохраняю…') : t('Сохранить подключение') }}
              </button>
            </div>
          </form>
        </div>
      </div>
    </dialog>
  `,
})
export class MemoryConnectionsComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly connections = input.required<MemoryConnectionStatus[]>();
  readonly initialId = input<string | undefined>(undefined);
  readonly initialBackend = input<ExternalMemoryBackend | undefined>(undefined);
  readonly busy = input(false);
  readonly error = input('');

  readonly saveConnection = output<{
    id: string;
    backend: ExternalMemoryBackend;
    url: string;
    namespace?: string;
    secret?: string;
  }>();
  readonly deleteConnection = output<string>();
  readonly closed = output<void>();

  readonly backends = computed(() =>
    EXTERNAL_MEMORY_BACKENDS.map((id) => ({ id, label: this.t(BACKEND_LABELS[id]) }))
  );
  readonly connId = signal('hindsight-main');
  readonly backend = signal<ExternalMemoryBackend>('hindsight');
  readonly url = signal('');
  readonly namespace = signal('');
  readonly secret = signal('');

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => {
      const presetId = this.initialId()?.trim();
      const presetBackend = this.initialBackend();
      if (presetId) {
        this.connId.set(presetId);
        const existing = this.connections().find((item) => item.id === presetId);
        if (existing) {
          this.backend.set(existing.backend);
          this.url.set(existing.url);
          this.namespace.set(existing.namespace);
        } else if (presetBackend) {
          this.backend.set(presetBackend);
        }
      } else if (presetBackend) {
        this.backend.set(presetBackend);
      }
      this.dialog().nativeElement.showModal();
    });
  }

  selectConnection(conn: MemoryConnectionStatus): void {
    this.connId.set(conn.id);
    this.backend.set(conn.backend);
    this.url.set(conn.url);
    this.namespace.set(conn.namespace);
    this.secret.set('');
  }

  close(): void {
    if (this.busy()) return;
    this.secret.set('');
    this.dialog().nativeElement.close();
    this.closed.emit();
  }

  submit(): void {
    const id = this.connId().trim();
    const url = this.url().trim();
    if (!id || !url || this.busy()) return;
    const ns = this.namespace().trim();
    const sec = this.secret();
    this.secret.set('');
    this.saveConnection.emit({
      id,
      backend: this.backend(),
      url,
      ...(ns ? { namespace: ns } : {}),
      ...(sec ? { secret: sec } : {}),
    });
  }

  textValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  backendValue(event: Event): ExternalMemoryBackend {
    return (event.target as HTMLSelectElement).value as ExternalMemoryBackend;
  }
}
