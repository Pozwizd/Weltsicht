import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { ChannelSessionView, ChannelType, ChannelView } from '../../shared/channel';
import type { SavedWorkflow } from './diagram.model';
import { HUB_DIALOG_STYLES } from './hub-dialog.styles';
import { I18nService } from './i18n.service';
import { api } from './runtime-client';

type Draft = {
  id: string;
  type: ChannelType;
  name: string;
  workflowId: string;
  enabled: boolean;
  openingMessage: string;
  botToken: string;
  tokenMask: string;
  allowedChatIds: string;
  locale: 'ru' | 'en';
  historyTurns: number;
  allowEmbed: boolean;
};

@Component({
  selector: 'app-channels-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [HUB_DIALOG_STYLES],
  template: `
    <dialog
      #dialog
      aria-labelledby="channels-title"
      data-testid="channels-panel"
      (cancel)="$event.preventDefault(); close()"
      (click)="$event.target === dialog ? close() : null"
    >
      <div class="shell">
        <header>
          <div>
            <span class="eyebrow">TELEGRAM · WEB CHAT</span>
            <h2 id="channels-title">{{ t('Каналы') }}</h2>
          </div>
          <button type="button" class="icon-button" [attr.aria-label]="t('Закрыть')" (click)="close()">
            <svg class="icon"><use href="#i-close" /></svg>
          </button>
        </header>

        <div class="body">
          <div class="row">
            <button type="button" class="button secondary" (click)="startNew('telegram')">
              {{ t('+ Telegram-бот') }}
            </button>
            <button type="button" class="button secondary" (click)="startNew('webchat')">
              {{ t('+ Веб-чат') }}
            </button>
          </div>

          <div class="list">
            @for (channel of channels(); track channel.id) {
              <button
                type="button"
                class="card"
                [class.active]="draft()?.id === channel.id"
                (click)="edit(channel)"
              >
                <span class="row">
                  <strong>{{ channel.name }}</strong>
                  <span class="pill">{{ channel.type === 'telegram' ? 'Telegram' : 'Web' }}</span>
                  <span
                    class="pill"
                    [class.on]="channel.status === 'running'"
                    [class.err]="channel.status === 'error'"
                  >
                    {{ statusLabel(channel.status) }}
                  </span>
                </span>
                <span class="muted">{{ t('Граф') }}: {{ workflowTitle(channel.workflowId) }}</span>
                @if (channel.lastError) {
                  <span class="muted">{{ channel.lastError }}</span>
                }
              </button>
            } @empty {
              <p class="muted">
                {{ t('Каналов пока нет. Сохраните граф и подключите его к Telegram или веб-чату.') }}
              </p>
            }
          </div>

          @if (draft(); as form) {
            <form class="card" (submit)="$event.preventDefault(); save()">
              <h3>{{ t(form.id ? 'Настройки канала' : 'Новый канал') }}</h3>
              <div class="grid">
                <label
                  >{{ t('Название')
                  }}<input
                    name="name"
                    maxlength="80"
                    [value]="form.name"
                    (input)="patch({ name: text($event) })"
                /></label>
                <label
                  >{{ t('Связанный граф')
                  }}<select name="workflow" (change)="patch({ workflowId: text($event) })">
                    <option value="" [selected]="!form.workflowId">{{ t('Выберите граф') }}</option>
                    @for (saved of workflows(); track saved.workflow.id) {
                      <option [value]="saved.workflow.id" [selected]="saved.workflow.id === form.workflowId">
                        {{ saved.workflow.title }}
                      </option>
                    }
                  </select></label
                >
                <label class="wide"
                  >{{ t('Приветствие от ИИ (необязательно)')
                  }}<textarea
                    name="opening"
                    rows="2"
                    maxlength="4000"
                    [value]="form.openingMessage"
                    (input)="patch({ openingMessage: text($event) })"
                  ></textarea>
                </label>
                <label
                  >{{ t('Язык канала')
                  }}<select name="locale" (change)="patch({ locale: localeValue($event) })">
                    <option value="ru" [selected]="form.locale === 'ru'">RU</option>
                    <option value="en" [selected]="form.locale === 'en'">EN</option>
                  </select></label
                >
                <label
                  >{{ t('Ходов истории для графа без общей сессии')
                  }}<input
                    name="history"
                    type="number"
                    min="0"
                    max="30"
                    [value]="form.historyTurns"
                    (input)="patch({ historyTurns: +text($event) })"
                /></label>
                @if (form.type === 'telegram') {
                  <label class="wide"
                    >{{ t('Токен бота от @BotFather')
                    }}<input
                      name="token"
                      type="password"
                      autocomplete="off"
                      [placeholder]="
                        form.tokenMask ? form.tokenMask + ' · ' + t('оставьте пустым, чтобы не менять') : ''
                      "
                      [value]="form.botToken"
                      (input)="patch({ botToken: text($event) })"
                  /></label>
                  <label class="wide"
                    >{{ t('Разрешённые ID чатов (через запятую)')
                    }}<input
                      name="allowed"
                      [value]="form.allowedChatIds"
                      (input)="patch({ allowedChatIds: text($event) })"
                  /></label>
                  @if (!form.allowedChatIds.trim()) {
                    <p class="warning wide">
                      {{ t('Список пуст: боту сможет писать любой, кто его найдёт.') }}
                    </p>
                  }
                } @else {
                  <label class="check wide"
                    ><input
                      type="checkbox"
                      [checked]="form.allowEmbed"
                      (change)="patch({ allowEmbed: checked($event) })"
                    />{{ t('Разрешить встраивание через iframe') }}</label
                  >
                }
                <label class="check wide"
                  ><input
                    type="checkbox"
                    name="enabled"
                    [checked]="form.enabled"
                    (change)="patch({ enabled: checked($event) })"
                  />{{ t('Канал включён') }}</label
                >
              </div>
              <p class="muted">
                {{
                  t(
                    'Собеседники канала запускают граф с его инструментами и общей памятью графа. Не подключайте графы с опасными MCP-инструментами к открытым каналам.'
                  )
                }}
              </p>
              <div class="row">
                <button type="submit" class="button primary" [disabled]="busy() || !form.name.trim()">
                  {{ t('Сохранить') }}
                </button>
                @if (form.id) {
                  <button type="button" class="button secondary" [disabled]="busy()" (click)="test()">
                    {{ t('Проверить подключение') }}
                  </button>
                  <button type="button" class="button danger" [disabled]="busy()" (click)="remove()">
                    {{ t(confirmDelete() ? 'Точно удалить?' : 'Удалить') }}
                  </button>
                }
              </div>
            </form>

            @if (form.id && form.type === 'webchat') {
              <div class="card">
                <h3>{{ t('Ссылка и встраивание') }}</h3>
                @for (snippet of snippets(form.id); track snippet.label) {
                  <label
                    >{{ t(snippet.label) }}
                    <span class="row">
                      <input readonly [value]="snippet.value" style="flex: 1; width: auto" />
                      <button type="button" class="button secondary" (click)="copy(snippet.value)">
                        {{ t('Копировать') }}
                      </button>
                    </span>
                  </label>
                }
                <a [href]="chatUrl(form.id)" target="_blank" rel="noopener">{{ t('Открыть чат') }}</a>
              </div>
            }

            @if (form.id) {
              <div class="card">
                <h3>{{ t('Активные диалоги') }}</h3>
                @for (chat of sessions(); track chat.externalChatId) {
                  <button
                    type="button"
                    class="card"
                    [class.active]="target() === chat.externalChatId"
                    (click)="target.set(chat.externalChatId)"
                  >
                    <span class="row spread">
                      <strong>{{ chat.title || chat.externalChatId }}</strong>
                      <span class="muted"
                        >{{ time(chat.lastMessageAt) }} · {{ t('сообщений') }}: {{ chat.messageCount }}</span
                      >
                    </span>
                    <span class="muted">{{ chat.lastMessage }}</span>
                  </button>
                } @empty {
                  <p class="muted">{{ t('Диалогов пока нет.') }}</p>
                }
                <div class="grid">
                  <label
                    >{{ t('ID чата')
                    }}<input name="target" [value]="target()" (input)="target.set(text($event))"
                  /></label>
                  <label
                    >{{ t('Сообщение от имени ИИ')
                    }}<input
                      name="outbound"
                      maxlength="4000"
                      [value]="outbound()"
                      (input)="outbound.set(text($event))"
                  /></label>
                </div>
                <div class="row">
                  <button
                    type="button"
                    class="button secondary"
                    [disabled]="busy() || !target().trim() || !outbound().trim()"
                    (click)="send()"
                  >
                    {{ t('Отправить сообщение') }}
                  </button>
                </div>
              </div>
            }
          }

          @if (error()) {
            <p class="error" role="alert">{{ error() }}</p>
          }
          @if (notice()) {
            <p class="muted" role="status">{{ notice() }}</p>
          }
        </div>
      </div>
    </dialog>
  `,
})
export class ChannelsPanelComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly workflows = input.required<SavedWorkflow[]>();
  readonly currentWorkflowId = input('');
  readonly closed = output<void>();

  readonly channels = signal<ChannelView[]>([]);
  readonly sessions = signal<ChannelSessionView[]>([]);
  readonly draft = signal<Draft | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly confirmDelete = signal(false);
  readonly target = signal('');
  readonly outbound = signal('');

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => {
      this.dialog().nativeElement.showModal();
      void this.refresh();
    });
    const timer = setInterval(() => void this.refresh(), 4000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  close(): void {
    this.draft.set(null);
    this.dialog().nativeElement.close();
    this.closed.emit();
  }

  /** Reloads status and dialogues without touching the form being edited. */
  async refresh(): Promise<void> {
    try {
      this.channels.set(await api<ChannelView[]>('/channels'));
      const id = this.draft()?.id;
      if (!id) return;
      const sessions = await api<ChannelSessionView[]>(`/channels/${id}/sessions`);
      if (this.draft()?.id === id) this.sessions.set(sessions);
    } catch (error) {
      this.fail(error);
    }
  }

  startNew(type: ChannelType): void {
    this.reset();
    const current = this.currentWorkflowId();
    this.draft.set({
      id: '',
      type,
      name: type === 'telegram' ? 'Telegram' : 'Web Chat',
      workflowId: this.workflows().some((item) => item.workflow.id === current) ? current : '',
      enabled: true,
      openingMessage: '',
      botToken: '',
      tokenMask: '',
      allowedChatIds: '',
      locale: this.i18n.locale(),
      historyTurns: 10,
      allowEmbed: true,
    });
  }

  edit(channel: ChannelView): void {
    this.reset();
    this.draft.set(this.toDraft(channel));
    void this.refresh();
  }

  patch(change: Partial<Draft>): void {
    this.draft.update((form) => (form ? { ...form, ...change } : form));
  }

  async save(): Promise<void> {
    const form = this.draft();
    if (!form) return;
    await this.run(async () => {
      const payload = {
        name: form.name,
        workflowId: form.workflowId,
        enabled: form.enabled,
        openingMessage: form.openingMessage,
        locale: form.locale,
        historyTurns: form.historyTurns,
        allowEmbed: form.allowEmbed,
        ...(form.type === 'telegram'
          ? {
              botToken: form.botToken,
              allowedChatIds: form.allowedChatIds.split(/[\s,;]+/).filter(Boolean),
            }
          : {}),
      };
      const saved = await api<ChannelView>(form.id ? `/channels/${form.id}` : '/channels', {
        method: form.id ? 'PATCH' : 'POST',
        body: JSON.stringify(form.id ? payload : { ...payload, type: form.type }),
      });
      this.draft.set(this.toDraft(saved));
      this.notice.set(this.t('Канал сохранён.'));
    });
  }

  async test(): Promise<void> {
    const id = this.draft()?.id;
    if (!id) return;
    await this.run(async () => {
      const result = await api<{ ok: boolean; username?: string; error?: string }>(`/channels/${id}/test`, {
        method: 'POST',
        body: '{}',
      });
      if (!result.ok) throw new Error(result.error);
      this.notice.set(this.t('Подключение работает.') + (result.username ? ` @${result.username}` : ''));
    });
  }

  async remove(): Promise<void> {
    const id = this.draft()?.id;
    if (!id) return;
    if (!this.confirmDelete()) {
      this.confirmDelete.set(true);
      return;
    }
    await this.run(async () => {
      await api(`/channels/${id}`, { method: 'DELETE' });
      this.draft.set(null);
      this.reset();
    });
  }

  async send(): Promise<void> {
    const id = this.draft()?.id;
    if (!id) return;
    await this.run(async () => {
      await api(`/channels/${id}/send`, {
        method: 'POST',
        body: JSON.stringify({ chatId: this.target(), text: this.outbound() }),
      });
      this.outbound.set('');
      this.notice.set(this.t('Сообщение отправлено.'));
    });
  }

  chatUrl(id: string): string {
    return `${location.origin}/chat/${id}`;
  }

  snippets(id: string): { label: string; value: string }[] {
    const url = this.chatUrl(id);
    return [
      { label: 'Ссылка на чат', value: url },
      {
        label: 'Код iframe',
        value: `<iframe src="${url}" width="380" height="560" style="border:0" title="Chat"></iframe>`,
      },
      {
        label: 'Код кнопки (script)',
        value: `<script src="${location.origin}/chat/widget.js" data-channel="${id}"></script>`,
      },
    ];
  }

  async copy(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      this.notice.set(this.t('Скопировано.'));
    } catch {
      this.error.set(this.t('Не удалось скопировать. Выделите текст вручную.'));
    }
  }

  statusLabel(status: ChannelView['status']): string {
    return this.t(status === 'running' ? 'работает' : status === 'error' ? 'ошибка' : 'остановлен');
  }

  workflowTitle(id: string): string {
    return this.workflows().find((item) => item.workflow.id === id)?.workflow.title ?? this.t('не найден');
  }

  time(at: number): string {
    return new Date(at).toLocaleString(this.i18n.dateLocale());
  }

  text(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  localeValue(event: Event): 'ru' | 'en' {
    return this.text(event) === 'en' ? 'en' : 'ru';
  }

  private toDraft(channel: ChannelView): Draft {
    return {
      id: channel.id,
      type: channel.type,
      name: channel.name,
      workflowId: channel.workflowId,
      enabled: channel.enabled,
      openingMessage: channel.openingMessage,
      botToken: '',
      tokenMask: channel.config.tokenMask,
      allowedChatIds: channel.config.allowedChatIds.join(', '),
      locale: channel.config.locale,
      historyTurns: channel.config.historyTurns,
      allowEmbed: channel.config.allowEmbed,
    };
  }

  private reset(): void {
    this.error.set('');
    this.notice.set('');
    this.confirmDelete.set(false);
    this.sessions.set([]);
    this.target.set('');
    this.outbound.set('');
  }

  private fail(error: unknown): void {
    this.error.set(error instanceof Error ? error.message : this.t('Ошибка'));
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await action();
      await this.refresh();
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }
}
