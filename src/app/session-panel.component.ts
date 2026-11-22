import { ChangeDetectionStrategy, Component, effect, input, output, signal } from '@angular/core';
import type {
  CompactionStrategy,
  SessionEventSnapshot,
  SessionJson,
  SessionState,
  ToolPolicy,
} from './diagram.model';

@Component({
  selector: 'app-session-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="session-panel">
      <div class="session-toolbar">
        <select
          aria-label="Активная сессия"
          [value]="activeSession()?.id ?? ''"
          [disabled]="busy()"
          (change)="onSelect($event)"
        >
          <option value="">Без сессии (автономный запуск)</option>
          @for (item of sessions(); track item.id) {
            <option [value]="item.id">
              {{ item.title }}{{ item.forkedAtEntryId ? ' (форк #' + item.forkedAtEntryId + ')' : '' }}
            </option>
          }
        </select>
        <button
          type="button"
          class="button secondary"
          [disabled]="busy()"
          (click)="createOpen.set(!createOpen())"
        >
          {{ createOpen() ? 'Отмена' : '+ Новая сессия' }}
        </button>
      </div>

      @if (error()) {
        <p class="run-error" role="alert">{{ error() }}</p>
      }

      @if (createOpen()) {
        <form class="session-create-form" (submit)="$event.preventDefault(); submitCreate()">
          <label>
            Название сессии
            <input
              aria-label="Название сессии"
              placeholder="Например, Разбор архитектуры"
              maxlength="120"
              [value]="newTitle()"
              (input)="newTitle.set(textValue($event))"
            />
          </label>
          <label>
            Рабочая папка (cwd)
            <input
              aria-label="Рабочая папка"
              placeholder="По умолчанию workspace сервера"
              maxlength="500"
              [value]="newCwd()"
              (input)="newCwd.set(textValue($event))"
            />
          </label>
          <div class="session-create-row">
            <label>
              Политика инструментов
              <select
                aria-label="Политика инструментов при создании"
                [value]="newToolPolicy()"
                (change)="newToolPolicy.set(policyValue($event))"
              >
                <option value="confirm">Подтверждать запись/команды</option>
                <option value="auto">Автоматически</option>
              </select>
            </label>
            <label>
              Стратегия сжатия
              <select
                aria-label="Стратегия сжатия при создании"
                [value]="newStrategy()"
                (change)="newStrategy.set(strategyValue($event))"
              >
                <option value="default">Стандартная (модель)</option>
                <option value="prune_tools">Свернуть выводы инструментов</option>
                <option value="structured_memory">Структурированная память</option>
              </select>
            </label>
          </div>
          <div class="session-create-actions">
            <button type="submit" class="button primary" [disabled]="busy()">Создать сессию</button>
          </div>
        </form>
      }

      @if (activeSession(); as session) {
        <div class="session-summary-card">
          <div class="session-summary-header">
            <div>
              <strong>{{ session.title }}</strong>
              <small class="session-cwd" [title]="session.cwd">{{ session.cwd }}</small>
            </div>
            <span class="session-status-badge" [attr.data-state]="liveState(session)">
              {{ liveLabel(session) }}
            </span>
          </div>

          <div class="session-settings-grid">
            <label>
              <span>Инструменты</span>
              <select
                aria-label="Политика инструментов"
                [value]="session.toolPolicy"
                [disabled]="busy()"
                (change)="updateSession.emit({ toolPolicy: policyValue($event) })"
              >
                <option value="confirm">Подтверждать (confirm)</option>
                <option value="auto">Авто (auto)</option>
              </select>
            </label>
            <label>
              <span>Сжатие</span>
              <select
                aria-label="Стратегия сжатия"
                [value]="session.compactionStrategy"
                [disabled]="busy()"
                (change)="updateSession.emit({ compactionStrategy: strategyValue($event) })"
              >
                <option value="default">Стандартная</option>
                <option value="prune_tools">Свернуть инструменты</option>
                <option value="structured_memory">Структурированная память</option>
              </select>
            </label>
          </div>

          @if (snapshot()?.usage; as usage) {
            @if (usage.totalTokens > 0) {
              <div class="session-usage-line">
                <span>Токены: {{ usage.totalTokens }}</span>
                <span>Вход: {{ usage.input }} · Выход: {{ usage.output }}</span>
                @if (usage.costTotal > 0) {
                  <span>Стоимость: \${{ usage.costTotal.toFixed(4) }}</span>
                }
              </div>
            }
          }

          <div class="session-action-row">
            <button
              type="button"
              class="button secondary"
              [disabled]="busy()"
              (click)="compact.emit({ strategy: session.compactionStrategy })"
            >
              Сжать
            </button>
            <button
              type="button"
              class="button secondary"
              [disabled]="busy()"
              (click)="resetOpen.set(!resetOpen())"
            >
              Сбросить
            </button>
            <button
              type="button"
              class="button secondary danger-ghost"
              [disabled]="busy()"
              (click)="deleteSession.emit(session.id)"
            >
              Удалить
            </button>
          </div>

          @if (resetOpen()) {
            <div class="session-reset-box">
              <textarea
                aria-label="Текст передачи (handoff)"
                rows="3"
                maxlength="40000"
                placeholder="Опциональный контекст передачи (handoff) после сброса…"
                [value]="handoffText()"
                (input)="handoffText.set(textValue($event))"
              ></textarea>
              <div class="session-reset-actions">
                <button type="button" class="button primary" [disabled]="busy()" (click)="submitReset()">
                  Сбросить контекст
                </button>
              </div>
            </div>
          }
        </div>

        @if (session.pendingTool; as tool) {
          <section class="tool-approval-card" aria-label="Подтверждение инструмента">
            <div class="tool-approval-head">
              <strong>Требуется подтверждение инструмента</strong>
              <code>{{ tool.toolName }}</code>
            </div>
            <label>
              Аргументы инструмента (JSON)
              <textarea
                aria-label="Аргументы инструмента (JSON)"
                rows="4"
                [value]="argsDraft()"
                (input)="argsDraft.set(textValue($event)); argsError.set('')"
              ></textarea>
            </label>
            @if (argsError()) {
              <p class="run-error" role="alert">{{ argsError() }}</p>
            }
            <div class="tool-approval-actions">
              <button
                type="button"
                class="button primary"
                [disabled]="busy()"
                (click)="submitToolDecision(tool.id, 'allow')"
              >
                Разрешить
              </button>
              <button
                type="button"
                class="button secondary"
                [disabled]="busy()"
                (click)="submitToolDecision(tool.id, 'allow_session')"
              >
                Разрешить на сессию
              </button>
              <button
                type="button"
                class="button secondary danger-ghost"
                [disabled]="busy()"
                (click)="submitToolDecision(tool.id, 'deny')"
              >
                Отклонить
              </button>
            </div>
          </section>
        }

        @if (snapshot()?.streamingText || snapshot()?.activeTools?.length) {
          <section class="session-live-box" aria-label="Текущий вывод сессии">
            <span class="eyebrow">ПОТОК СЕССИИ</span>
            @if (snapshot()?.activeTools?.length) {
              <div class="session-active-tools">
                @for (t of snapshot()!.activeTools; track t.id) {
                  <span class="tool-chip" [attr.data-status]="t.status" [class.error]="t.isError">
                    {{ t.name }} · {{ t.status }}
                  </span>
                }
              </div>
            }
            @if (snapshot()?.streamingText) {
              <pre>{{ snapshot()!.streamingText }}</pre>
            }
          </section>
        }

        <form class="session-steer-form" (submit)="$event.preventDefault(); sendSteer('steer')">
          <textarea
            aria-label="Сообщение в сессию"
            rows="2"
            maxlength="20000"
            placeholder="Живое сообщение в активную сессию (Steer / Follow-up)…"
            [value]="steerDraft()"
            (input)="steerDraft.set(textValue($event))"
          ></textarea>
          <div class="session-steer-actions">
            <button
              type="button"
              class="button primary"
              [disabled]="busy() || !steerDraft().trim()"
              (click)="sendSteer('steer')"
            >
              Отправить (Steer)
            </button>
            <button
              type="button"
              class="button secondary"
              [disabled]="busy() || !steerDraft().trim()"
              (click)="sendSteer('followUp')"
            >
              В очередь (Follow-up)
            </button>
            @if (snapshot()?.busy || session.pendingTool) {
              <button type="button" class="button stop-run" [disabled]="busy()" (click)="abort.emit()">
                Прервать
              </button>
            }
          </div>
        </form>

        @if (session.runIds.length) {
          <section class="session-runs-box" aria-label="Связанные запуски графа">
            <span class="eyebrow">ХОДЫ ГРАФА В СЕССИИ ({{ session.runIds.length }})</span>
            <div class="session-run-chips">
              @for (rid of session.runIds; track rid) {
                <button type="button" class="show-skipped" (click)="openRun.emit(rid)">
                  Открыть ход {{ rid.slice(0, 8) }}
                </button>
              }
            </div>
          </section>
        }
      } @else if (!createOpen()) {
        <p class="run-placeholder">
          Выберите существующую сессию или создайте новую, чтобы граф выполнялся поверх долгой памяти и
          инструментов.
        </p>
      }
    </div>
  `,
})
export class SessionPanelComponent {
  readonly sessions = input.required<SessionState[]>();
  readonly activeSession = input<SessionState | null>(null);
  readonly snapshot = input<SessionEventSnapshot | null>(null);
  readonly workflowId = input('');
  readonly busy = input(false);
  readonly error = input('');

  readonly selectSession = output<string>();
  readonly createSession = output<{
    title?: string;
    cwd?: string;
    toolPolicy?: ToolPolicy;
    compactionStrategy?: CompactionStrategy;
    workflowId?: string;
  }>();
  readonly updateSession =
    output<Partial<{ toolPolicy: ToolPolicy; compactionStrategy: CompactionStrategy }>>();
  readonly deleteSession = output<string>();
  readonly steer = output<{ content: string; mode: 'steer' | 'followUp' }>();
  readonly abort = output<void>();
  readonly reset = output<string>();
  readonly compact = output<{ strategy: CompactionStrategy; instructions?: string }>();
  readonly decideTool = output<{
    approvalId: string;
    decision: 'allow' | 'allow_session' | 'deny';
    args?: Record<string, SessionJson>;
    reason?: string;
  }>();
  readonly openRun = output<string>();

  readonly createOpen = signal(false);
  readonly newTitle = signal('');
  readonly newCwd = signal('');
  readonly newToolPolicy = signal<ToolPolicy>('confirm');
  readonly newStrategy = signal<CompactionStrategy>('default');

  readonly resetOpen = signal(false);
  readonly handoffText = signal('');
  readonly steerDraft = signal('');
  readonly argsDraft = signal('');
  readonly argsError = signal('');
  private lastApprovalId = '';

  constructor() {
    effect(() => {
      const pending = this.activeSession()?.pendingTool;
      if (pending && pending.id !== this.lastApprovalId) {
        this.lastApprovalId = pending.id;
        this.argsDraft.set(JSON.stringify(pending.args ?? {}, null, 2));
        this.argsError.set('');
      } else if (!pending) {
        this.lastApprovalId = '';
        this.argsDraft.set('');
        this.argsError.set('');
      }
    });
  }

  onSelect(event: Event): void {
    this.selectSession.emit((event.target as HTMLSelectElement).value);
  }

  submitCreate(): void {
    const title = this.newTitle().trim();
    const cwd = this.newCwd().trim();
    this.createSession.emit({
      ...(title ? { title } : {}),
      ...(cwd ? { cwd } : {}),
      toolPolicy: this.newToolPolicy(),
      compactionStrategy: this.newStrategy(),
      ...(this.workflowId() ? { workflowId: this.workflowId() } : {}),
    });
    this.newTitle.set('');
    this.newCwd.set('');
    this.createOpen.set(false);
  }

  submitReset(): void {
    const handoff = this.handoffText().trim();
    this.reset.emit(handoff);
    this.handoffText.set('');
    this.resetOpen.set(false);
  }

  sendSteer(mode: 'steer' | 'followUp'): void {
    const content = this.steerDraft().trim();
    if (!content) return;
    this.steer.emit({ content, mode });
    this.steerDraft.set('');
  }

  submitToolDecision(approvalId: string, decision: 'allow' | 'allow_session' | 'deny'): void {
    if (decision === 'deny') {
      this.decideTool.emit({ approvalId, decision });
      return;
    }
    const raw = this.argsDraft().trim();
    if (!raw) {
      this.decideTool.emit({ approvalId, decision });
      return;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        this.argsError.set('Аргументы инструмента должны быть JSON-объектом.');
        return;
      }
      this.argsError.set('');
      this.decideTool.emit({ approvalId, decision, args: parsed as Record<string, SessionJson> });
    } catch {
      this.argsError.set('Некорректный JSON в аргументах инструмента.');
    }
  }

  liveState(session: SessionState): 'waiting_tool' | 'running' | 'compacting' | 'idle' {
    if (session.pendingTool) return 'waiting_tool';
    if (this.snapshot()?.compactionRunning) return 'compacting';
    if (this.snapshot()?.busy) return 'running';
    return 'idle';
  }

  liveLabel(session: SessionState): string {
    const state = this.liveState(session);
    if (state === 'waiting_tool') return 'Ждёт инструмент';
    if (state === 'compacting') return 'Сжатие';
    if (state === 'running') return 'Активна';
    return 'Ожидает';
  }

  textValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  policyValue(event: Event): ToolPolicy {
    return (event.target as HTMLSelectElement).value === 'auto' ? 'auto' : 'confirm';
  }

  strategyValue(event: Event): CompactionStrategy {
    const val = (event.target as HTMLSelectElement).value;
    if (val === 'prune_tools' || val === 'structured_memory') return val;
    return 'default';
  }
}
