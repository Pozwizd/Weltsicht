import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type {
  CompactionStrategy,
  SavedWorkflow,
  SessionEventSnapshot,
  SessionJson,
  SessionState,
  ToolExecutionModeChoice,
  ToolPolicy,
  ToolPolicyRule,
  ToolRuleEffect,
  WorkspaceExtensionStatus,
} from './diagram.model';
import { I18nService } from './i18n.service';

@Component({
  selector: 'app-session-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="session-panel">
      <div class="session-toolbar">
        <select
          [attr.aria-label]="t('Активная сессия')"
          [value]="activeSession()?.id ?? ''"
          [disabled]="busy()"
          (change)="onSelect($event)"
        >
          <option value="">{{ t('Без сессии (автономный запуск)') }}</option>
          @for (item of sessions(); track item.id) {
            <option [value]="item.id">
              {{ item.title
              }}{{ item.forkedAtEntryId ? ' (' + t('форк') + ' #' + item.forkedAtEntryId + ')' : ''
              }}{{
                item.worldviewName && item.worldviewName !== item.title
                  ? ' · ' + t('Взгляд на мир') + ': ' + item.worldviewName
                  : ''
              }}
            </option>
          }
        </select>
        <button
          type="button"
          class="button secondary"
          [disabled]="busy()"
          (click)="createOpen.set(!createOpen())"
        >
          {{ t(createOpen() ? 'Отмена' : '+ Новая сессия') }}
        </button>
      </div>

      @if (error()) {
        <p class="run-error" role="alert">{{ error() }}</p>
      }

      @if (createOpen()) {
        <form class="session-create-form" (submit)="$event.preventDefault(); submitCreate()">
          <label>
            {{ t('Название сессии') }}
            <input
              [attr.aria-label]="t('Название сессии')"
              [placeholder]="t('Например, Разбор архитектуры')"
              maxlength="120"
              [value]="newTitle()"
              (input)="newTitle.set(textValue($event))"
            />
          </label>
          <label>
            {{ t('Рабочая папка (cwd)') }}
            <input
              [attr.aria-label]="t('Рабочая папка')"
              [placeholder]="t('По умолчанию workspace сервера')"
              maxlength="500"
              [value]="newCwd()"
              (input)="newCwd.set(textValue($event))"
            />
          </label>
          <div class="session-create-row">
            <label>
              {{ t('Режим инструментов') }}
              <select
                [attr.aria-label]="t('Режим инструментов при создании')"
                [value]="newExecutionMode()"
                (change)="newExecutionMode.set(executionModeValue($event))"
              >
                <option value="direct">{{ t('Прямой вызов') }}</option>
                <option value="codemode">Code Mode (QuickJS)</option>
                <option value="tool_search">{{ t('Поиск (tool_search)') }}</option>
              </select>
            </label>
            <label>
              {{ t('Лимит раундов (0 — без лимита)') }}
              <input
                type="number"
                [attr.aria-label]="t('Лимит раундов при создании')"
                min="0"
                max="50"
                [value]="newMaxTurns()"
                (input)="newMaxTurns.set(maxTurnsValue($event))"
              />
            </label>
          </div>
          <div class="session-create-row">
            <label>
              {{ t('Политика инструментов') }}
              <select
                [attr.aria-label]="t('Политика инструментов при создании')"
                [value]="newToolPolicy()"
                (change)="newToolPolicy.set(policyValue($event))"
              >
                <option value="confirm">{{ t('Подтверждать запись/команды') }}</option>
                <option value="auto">{{ t('Автоматически') }}</option>
              </select>
            </label>
            <label>
              {{ t('Стратегия сжатия') }}
              <select
                [attr.aria-label]="t('Стратегия сжатия при создании')"
                [value]="newStrategy()"
                (change)="newStrategy.set(strategyValue($event))"
              >
                <option value="default">{{ t('Стандартная (модель)') }}</option>
                <option value="prune_tools">{{ t('Свернуть выводы инструментов') }}</option>
                <option value="structured_memory">{{ t('Структурированная память') }}</option>
                <option value="workflow">{{ t('Граф-компрессор') }}</option>
              </select>
            </label>
          </div>
          @if (newStrategy() === 'workflow') {
            <label>
              {{ t('Граф-компрессор') }}
              <select
                [attr.aria-label]="t('Граф-компрессор при создании')"
                [value]="newCompactionWorkflowId()"
                (change)="newCompactionWorkflowId.set(textValue($event))"
              >
                <option value="">{{ t('— Выберите сохранённый граф —') }}</option>
                @for (wf of workflows(); track wf.workflow.id) {
                  <option [value]="wf.workflow.id">{{ wf.workflow.title }} (v{{ wf.revision }})</option>
                }
              </select>
            </label>
          }
          <div class="session-create-actions">
            <button type="submit" class="button primary" [disabled]="busy()">
              {{ t('Создать сессию') }}
            </button>
          </div>
        </form>
      }

      @if (activeSession(); as session) {
        <div class="session-summary-card">
          <div class="session-summary-header">
            <div>
              <strong>{{ session.title }}</strong>
              @if (session.worldviewName) {
                <small class="session-worldview-badge" data-testid="session-worldview-name"
                  >{{ t('Взгляд на мир') }}: {{ session.worldviewName }}</small
                >
              }
              <small class="session-cwd" [title]="session.cwd">{{ session.cwd }}</small>
            </div>
            <span class="session-status-badge" [attr.data-state]="liveState(session)">
              {{ liveLabel(session) }}
            </span>
          </div>

          <div class="session-settings-grid">
            <label>
              <span>{{ t('Режим вызова') }}</span>
              <select
                [attr.aria-label]="t('Режим инструментов сессии')"
                [value]="session.toolExecutionMode ?? 'direct'"
                [disabled]="busy()"
                (change)="updateSession.emit({ toolExecutionMode: executionModeValue($event) })"
              >
                <option value="direct">{{ t('Прямой вызов') }}</option>
                <option value="codemode">Code Mode (QuickJS)</option>
                <option value="tool_search">{{ t('Поиск (tool_search)') }}</option>
              </select>
            </label>
            <label>
              <span>{{ t('Макс. раундов') }}</span>
              <input
                type="number"
                [attr.aria-label]="t('Лимит раундов сессии')"
                min="0"
                max="50"
                [value]="session.maxTurns ?? 0"
                [disabled]="busy()"
                (change)="updateSession.emit({ maxTurns: maxTurnsValue($event) })"
              />
            </label>
          </div>
          <div class="session-settings-grid">
            <label>
              <span>{{ t('Инструменты') }}</span>
              <select
                [attr.aria-label]="t('Политика инструментов')"
                [value]="session.toolPolicy"
                [disabled]="busy()"
                (change)="updateSession.emit({ toolPolicy: policyValue($event) })"
              >
                <option value="confirm">{{ t('Подтверждать (confirm)') }}</option>
                <option value="auto">{{ t('Авто (auto)') }}</option>
              </select>
            </label>
            <label>
              <span>{{ t('Сжатие') }}</span>
              <select
                [attr.aria-label]="t('Стратегия сжатия')"
                [value]="session.compactionStrategy"
                [disabled]="busy()"
                (change)="onStrategyChange(session, $event)"
              >
                <option value="default">{{ t('Стандартная') }}</option>
                <option value="prune_tools">{{ t('Свернуть инструменты') }}</option>
                <option value="structured_memory">{{ t('Структурированная память') }}</option>
                <option value="workflow">{{ t('Граф-компрессор') }}</option>
              </select>
            </label>
          </div>

          @if (session.compactionStrategy === 'workflow') {
            <div class="session-settings-grid">
              <label style="grid-column: 1 / -1">
                <span>{{ t('Граф-компрессор') }}</span>
                <select
                  [attr.aria-label]="t('Граф-компрессор')"
                  [value]="session.compactionWorkflowId ?? ''"
                  [disabled]="busy()"
                  (change)="updateSession.emit({ compactionWorkflowId: textValue($event) })"
                >
                  <option value="">{{ t('— Выберите сохранённый граф —') }}</option>
                  @for (wf of workflows(); track wf.workflow.id) {
                    <option [value]="wf.workflow.id">{{ wf.workflow.title }} (v{{ wf.revision }})</option>
                  }
                </select>
              </label>
            </div>
          }

          @if (snapshot()?.usage; as usage) {
            @if (usage.totalTokens > 0) {
              <div class="session-usage-line">
                <span>{{ t('Токены:') }} {{ usage.totalTokens }}</span>
                <span>{{ t('Вход:') }} {{ usage.input }} · {{ t('Выход:') }} {{ usage.output }}</span>
                @if (usage.costTotal > 0) {
                  <span>{{ t('Стоимость:') }} \${{ usage.costTotal.toFixed(4) }}</span>
                }
              </div>
            }
          }

          <div class="session-action-row">
            <button
              type="button"
              class="button secondary"
              [disabled]="
                busy() || (session.compactionStrategy === 'workflow' && !(session.compactionWorkflowId ?? ''))
              "
              (click)="
                compact.emit({
                  strategy: session.compactionStrategy,
                  ...(session.compactionWorkflowId ? { compactionWorkflowId: session.compactionWorkflowId } : {}),
                })
              "
            >
              {{ t('Сжать') }}
            </button>
            <button
              type="button"
              class="button secondary"
              [disabled]="busy()"
              (click)="resetOpen.set(!resetOpen())"
            >
              {{ t('Сбросить') }}
            </button>
            <button
              type="button"
              class="button secondary danger-ghost"
              [disabled]="busy()"
              (click)="deleteSession.emit(session.id)"
            >
              {{ t('Удалить') }}
            </button>
          </div>

          @if (resetOpen()) {
            <div class="session-reset-box">
              <textarea
                [attr.aria-label]="t('Текст передачи (handoff)')"
                rows="3"
                maxlength="40000"
                [placeholder]="t('Опциональный контекст передачи (handoff) после сброса…')"
                [value]="handoffText()"
                (input)="handoffText.set(textValue($event))"
              ></textarea>
              <div class="session-reset-actions">
                <button type="button" class="button primary" [disabled]="busy()" (click)="submitReset()">
                  {{ t('Сбросить контекст') }}
                </button>
              </div>
            </div>
          }

          <details class="tool-rules-box">
            <summary>{{ t('Правила инструментов') }} ({{ (session.toolRules ?? []).length }})</summary>
            <div class="tool-rule-list">
              @for (rule of session.toolRules ?? []; track rule.id) {
                <div class="tool-rule-row">
                  <code>{{ rule.tool }}</code>
                  <span class="tool-rule-pattern">{{ rule.pattern || '*' }}</span>
                  <span class="tool-rule-effect" [attr.data-effect]="rule.effect">{{
                    effectLabel(rule.effect)
                  }}</span>
                  <button
                    type="button"
                    [attr.aria-label]="t('Удалить правило')"
                    [disabled]="busy()"
                    (click)="removeRule(session, rule.id)"
                  >
                    ×
                  </button>
                </div>
              } @empty {
                <small class="tool-rules-empty">{{
                  t('Нет точечных правил. Действует общая политика сессии.')
                }}</small>
              }
            </div>
            <form class="tool-rule-form" (submit)="$event.preventDefault(); addRule(session)">
              <select
                [attr.aria-label]="t('Инструмент правила')"
                [value]="ruleTool()"
                (change)="ruleTool.set(textValue($event))"
              >
                <option value="*">* ({{ t('все') }})</option>
                <option value="read">read</option>
                <option value="write">write</option>
                <option value="edit">edit</option>
                <option value="bash">bash</option>
                <option value="powershell">powershell</option>
              </select>
              <input
                [attr.aria-label]="t('Паттерн правила')"
                [placeholder]="t('src/** или git status')"
                maxlength="300"
                [value]="rulePattern()"
                (input)="rulePattern.set(textValue($event))"
              />
              <select
                [attr.aria-label]="t('Действие правила')"
                [value]="ruleEffect()"
                (change)="ruleEffect.set(effectValue($event))"
              >
                <option value="allow">{{ t('Разрешить') }}</option>
                <option value="confirm">{{ t('Подтверждать') }}</option>
                <option value="deny">{{ t('Запретить') }}</option>
              </select>
              <button type="submit" class="button secondary" [disabled]="busy()">
                {{ t('+ Добавить правило') }}
              </button>
            </form>
            <div class="tool-rule-presets">
              <button
                type="button"
                class="show-skipped"
                [disabled]="busy()"
                (click)="addPresetRule(session, 'bash', 'rm -rf', 'deny')"
              >
                {{ t('Запретить') }} rm -rf
              </button>
              <button
                type="button"
                class="show-skipped"
                [disabled]="busy()"
                (click)="addPresetRule(session, 'bash', 'git status', 'allow')"
              >
                {{ t('Авто') }} git status
              </button>
            </div>
          </details>

          <details class="extensions-box">
            <summary>{{ t('Расширения проекта') }} ({{ extensions().length }})</summary>
            <div class="session-action-row" style="margin-top: 8px">
              <button
                type="button"
                class="button secondary"
                [disabled]="busy() || !session.cwd"
                (click)="loadExtensions.emit(session.cwd)"
              >
                {{ t('Загрузить из .weltsicht/extensions') }}
              </button>
              @if (extensions().length) {
                <button
                  type="button"
                  class="button secondary"
                  [disabled]="busy()"
                  (click)="clearExtensions.emit()"
                >
                  {{ t('Выгрузить') }}
                </button>
              }
            </div>
            <div class="extensions-list">
              @for (ext of extensions(); track ext.file) {
                <div class="extension-row">
                  <code>{{ ext.name }}</code>
                  <span class="tool-rule-pattern">{{
                    ext.error || ext.tools.join(', ') || 'hooks: ' + ext.hookCount
                  }}</span>
                  <span class="tool-rule-effect" [attr.data-effect]="ext.loaded ? 'allow' : 'deny'">
                    {{ ext.loaded ? ext.toolCount + ' ' + t('инстр.') : t('ошибка') }}
                  </span>
                </div>
              } @empty {
                <small class="tool-rules-empty">{{
                  t('Локальные расширения рабочего каталога не загружены.')
                }}</small>
              }
            </div>
          </details>
        </div>

        @if (session.pendingTool; as tool) {
          <section class="tool-approval-card" [attr.aria-label]="t('Подтверждение инструмента')">
            <div class="tool-approval-head">
              <strong>{{ t('Требуется подтверждение инструмента') }}</strong>
              <code>{{ tool.toolName }}</code>
            </div>
            @if (tool.preview; as preview) {
              @if (preview.kind === 'diff') {
                <div class="tool-diff-view">
                  <div class="diff-file-head">
                    <span>{{ preview.path }}</span>
                    @if (preview.isNewFile) {
                      <span class="diff-new-badge">{{ t('новый файл') }}</span>
                    }
                  </div>
                  @for (hunk of preview.hunks; track $index) {
                    <div class="diff-hunk">
                      @if (hunk.oldText) {
                        <pre class="diff-del">{{ formatDiffLines('-', hunk.oldText) }}</pre>
                      }
                      @if (hunk.newText) {
                        <pre class="diff-add">{{ formatDiffLines('+', hunk.newText) }}</pre>
                      }
                    </div>
                  }
                </div>
              } @else if (preview.kind === 'command') {
                <div class="tool-command-preview">
                  <div class="command-preview-head">
                    <code>{{ preview.shell }}</code>
                    <small>{{ preview.cwd }}</small>
                  </div>
                  <pre>{{ '$ ' + preview.command }}</pre>
                </div>
              }
            }
            <details class="tool-raw-args" [attr.open]="!tool.preview ? '' : null">
              <summary>{{ t('Аргументы (JSON)') }}</summary>
              <label>
                {{ t('Аргументы инструмента (JSON)') }}
                <textarea
                  [attr.aria-label]="t('Аргументы инструмента (JSON)')"
                  rows="4"
                  [value]="argsDraft()"
                  (input)="argsDraft.set(textValue($event)); argsError.set('')"
                ></textarea>
              </label>
            </details>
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
                {{ t('Разрешить') }}
              </button>
              <button
                type="button"
                class="button secondary"
                [disabled]="busy()"
                (click)="submitToolDecision(tool.id, 'allow_session')"
              >
                {{ t('Разрешить на сессию') }}
              </button>
              <button
                type="button"
                class="button secondary danger-ghost"
                [disabled]="busy()"
                (click)="submitToolDecision(tool.id, 'deny')"
              >
                {{ t('Отклонить') }}
              </button>
            </div>
          </section>
        }

        @if (snapshot()?.streamingText || snapshot()?.activeTools?.length) {
          <section class="session-live-box" [attr.aria-label]="t('Текущий вывод сессии')">
            <span class="eyebrow">{{ t('ПОТОК СЕССИИ') }}</span>
            @if (snapshot()?.turns) {
              <small> · {{ t('Раунд инструментов:') }} #{{ snapshot()!.turns }}</small>
            }
            @if (snapshot()?.activeTools?.length) {
              <div class="session-active-tools">
                @for (tool of snapshot()!.activeTools; track tool.id) {
                  <span class="tool-chip" [attr.data-status]="tool.status" [class.error]="tool.isError">
                    {{ tool.name }} · {{ tool.status }}
                  </span>
                }
              </div>
            }
            @if (snapshot()?.streamingText) {
              <pre>{{ snapshot()!.streamingText }}</pre>
            }
          </section>
        }

        <details
          class="tool-feed-box"
          [open]="(snapshot()?.activeTools?.length ?? 0) > 0"
          [attr.aria-label]="t('Лента вызовов инструментов')"
        >
          <summary>{{ t('Лента инструментов') }} ({{ toolFeed().length }})</summary>
          <div class="tool-feed-list">
            @for (item of toolFeed(); track item.id) {
              <div class="tool-feed-item">
                <div class="tool-feed-head">
                  <code>{{ item.name }}</code>
                  <span class="tool-feed-status" [attr.data-status]="item.status">{{
                    toolStatusLabel(item.status)
                  }}</span>
                </div>
                @if (item.args) {
                  <pre class="tool-feed-args">{{ item.args }}</pre>
                }
                @if (item.output) {
                  <pre class="tool-feed-output">{{ item.output }}</pre>
                }
              </div>
            } @empty {
              <small class="tool-rules-empty">{{
                t('Вызовы инструментов в этой сессии ещё не выполнялись.')
              }}</small>
            }
          </div>
        </details>

        @if (!snapshot()?.busy && snapshot()?.runFailure; as failure) {
          <section class="run-error" role="alert" [attr.aria-label]="t('Сбой выполнения сессии')">
            <strong>{{ runFailureLabel(failure.reason) }}</strong>
            @if (failure.detail) {
              <div>{{ failure.detail }}</div>
            }
            @if (failure.recoverable) {
              <div style="margin-top: 8px">
                <button type="button" class="button primary" [disabled]="busy()" (click)="continueRun.emit()">
                  {{ t('Продолжить генерацию') }}
                </button>
              </div>
            }
          </section>
        }

        <form class="session-steer-form" (submit)="$event.preventDefault(); sendSteer('steer')">
          <textarea
            [attr.aria-label]="t('Сообщение в сессию')"
            rows="2"
            maxlength="20000"
            [placeholder]="t('Живое сообщение в активную сессию (Steer / Follow-up)…')"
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
              {{ t('Отправить (Steer)') }}
            </button>
            <button
              type="button"
              class="button secondary"
              [disabled]="busy() || !steerDraft().trim()"
              (click)="sendSteer('followUp')"
            >
              {{ t('В очередь (Follow-up)') }}
            </button>
            @if (snapshot()?.busy || session.pendingTool) {
              <button type="button" class="button stop-run" [disabled]="busy()" (click)="abort.emit()">
                {{ t('Прервать') }}
              </button>
            }
          </div>
        </form>

        @if (session.runIds.length) {
          <section class="session-runs-box" [attr.aria-label]="t('Связанные запуски графа')">
            <span class="eyebrow">{{ t('ХОДЫ ГРАФА В СЕССИИ') }} ({{ session.runIds.length }})</span>
            <div class="session-run-chips">
              @for (rid of session.runIds; track rid) {
                <button type="button" class="show-skipped" (click)="openRun.emit(rid)">
                  {{ t('Открыть ход') }} {{ rid.slice(0, 8) }}
                </button>
              }
            </div>
          </section>
        }
      } @else if (!createOpen()) {
        <p class="run-placeholder">
          {{
            t(
              'Выберите существующую сессию или создайте новую, чтобы граф выполнялся поверх долгой памяти и инструментов.'
            )
          }}
        </p>
      }
    </div>
  `,
})
export class SessionPanelComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);

  readonly sessions = input.required<SessionState[]>();
  readonly activeSession = input<SessionState | null>(null);
  readonly snapshot = input<SessionEventSnapshot | null>(null);
  readonly workflows = input<SavedWorkflow[]>([]);
  readonly extensions = input<WorkspaceExtensionStatus[]>([]);
  readonly workflowId = input('');
  readonly busy = input(false);
  readonly error = input('');

  readonly selectSession = output<string>();
  readonly createSession = output<{
    title?: string;
    cwd?: string;
    toolExecutionMode?: ToolExecutionModeChoice;
    maxTurns?: number;
    toolPolicy?: ToolPolicy;
    compactionStrategy?: CompactionStrategy;
    compactionWorkflowId?: string;
    workflowId?: string;
  }>();
  readonly updateSession = output<
    Partial<{
      toolExecutionMode: ToolExecutionModeChoice;
      maxTurns: number;
      toolPolicy: ToolPolicy;
      toolRules: ToolPolicyRule[];
      compactionStrategy: CompactionStrategy;
      compactionWorkflowId: string;
    }>
  >();
  readonly deleteSession = output<string>();
  readonly steer = output<{ content: string; mode: 'steer' | 'followUp' }>();
  readonly continueRun = output<void>();
  readonly abort = output<void>();
  readonly reset = output<string>();
  readonly compact = output<{
    strategy: CompactionStrategy;
    instructions?: string;
    compactionWorkflowId?: string;
  }>();
  readonly decideTool = output<{
    approvalId: string;
    decision: 'allow' | 'allow_session' | 'deny';
    args?: Record<string, SessionJson>;
    reason?: string;
  }>();
  readonly openRun = output<string>();
  readonly loadExtensions = output<string>();
  readonly clearExtensions = output<void>();

  readonly createOpen = signal(false);
  readonly newTitle = signal('');
  readonly newCwd = signal('');
  readonly newExecutionMode = signal<ToolExecutionModeChoice>('direct');
  readonly newMaxTurns = signal(0);
  readonly newToolPolicy = signal<ToolPolicy>('confirm');
  readonly newStrategy = signal<CompactionStrategy>('default');
  readonly newCompactionWorkflowId = signal('');

  readonly resetOpen = signal(false);
  readonly handoffText = signal('');
  readonly steerDraft = signal('');
  readonly argsDraft = signal('');
  readonly argsError = signal('');
  readonly ruleTool = signal('*');
  readonly rulePattern = signal('');
  readonly ruleEffect = signal<ToolRuleEffect>('deny');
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
    const strategy = this.newStrategy();
    const compactionWorkflowId =
      strategy === 'workflow'
        ? this.newCompactionWorkflowId().trim() || this.workflows()[0]?.workflow.id || ''
        : '';
    this.createSession.emit({
      ...(title ? { title } : {}),
      ...(cwd ? { cwd } : {}),
      toolExecutionMode: this.newExecutionMode(),
      ...(this.newMaxTurns() > 0 ? { maxTurns: this.newMaxTurns() } : {}),
      toolPolicy: this.newToolPolicy(),
      compactionStrategy: strategy,
      ...(compactionWorkflowId ? { compactionWorkflowId } : {}),
      ...(this.workflowId() ? { workflowId: this.workflowId() } : {}),
    });
    this.newTitle.set('');
    this.newCwd.set('');
    this.newExecutionMode.set('direct');
    this.newMaxTurns.set(0);
    this.newCompactionWorkflowId.set('');
    this.createOpen.set(false);
  }

  onStrategyChange(session: SessionState, event: Event): void {
    const compactionStrategy = this.strategyValue(event);
    if (compactionStrategy === 'workflow' && !session.compactionWorkflowId) {
      const firstId = this.workflows()[0]?.workflow.id ?? '';
      this.updateSession.emit({
        compactionStrategy,
        ...(firstId ? { compactionWorkflowId: firstId } : {}),
      });
      return;
    }
    this.updateSession.emit({ compactionStrategy });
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
        this.argsError.set(this.t('Аргументы инструмента должны быть JSON-объектом.'));
        return;
      }
      this.argsError.set('');
      this.decideTool.emit({ approvalId, decision, args: parsed as Record<string, SessionJson> });
    } catch {
      this.argsError.set(this.t('Некорректный JSON в аргументах инструмента.'));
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
    if (state === 'waiting_tool') return this.t('Ждёт инструмент');
    if (state === 'compacting') return this.t('Сжатие');
    if (state === 'running') return this.t('Активна');
    return this.t('Ожидает');
  }

  textValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  policyValue(event: Event): ToolPolicy {
    return (event.target as HTMLSelectElement).value === 'auto' ? 'auto' : 'confirm';
  }

  executionModeValue(event: Event): ToolExecutionModeChoice {
    const val = (event.target as HTMLSelectElement).value;
    if (val === 'codemode' || val === 'tool_search') return val;
    return 'direct';
  }

  maxTurnsValue(event: Event): number {
    const raw = Number((event.target as HTMLInputElement).value);
    if (!Number.isFinite(raw)) return 0;
    return Math.max(0, Math.min(50, Math.round(raw)));
  }

  runFailureLabel(reason: string): string {
    if (reason === 'turn_limit') return this.t('Достигнут лимит раундов инструментов (maxTurns)');
    if (reason === 'interrupted') return this.t('Генерация была прервана');
    if (reason === 'model_error') return this.t('Ошибка запроса к модели');
    if (reason === 'restart_limit') return this.t('Превышен лимит перезапусков шага');
    if (reason === 'no_model') return this.t('Модель не настроена или недоступна');
    return `${this.t('Генерация остановлена')} (${reason})`;
  }

  strategyValue(event: Event): CompactionStrategy {
    const val = (event.target as HTMLSelectElement).value;
    if (val === 'prune_tools' || val === 'structured_memory' || val === 'workflow') return val;
    return 'default';
  }

  effectValue(event: Event): ToolRuleEffect {
    const val = (event.target as HTMLSelectElement).value;
    if (val === 'allow' || val === 'confirm' || val === 'deny') return val;
    return 'deny';
  }

  effectLabel(effect: ToolRuleEffect): string {
    if (effect === 'allow') return this.t('Разрешить');
    if (effect === 'confirm') return this.t('Подтверждать');
    return this.t('Запретить');
  }

  addRule(session: SessionState): void {
    const tool = this.ruleTool().trim() || '*';
    const pattern = this.rulePattern().trim();
    const effect = this.ruleEffect();
    const current = session.toolRules ?? [];
    const next: ToolPolicyRule = {
      id: crypto.randomUUID(),
      tool,
      ...(pattern ? { pattern } : {}),
      effect,
    };
    this.updateSession.emit({ toolRules: [...current, next] });
    this.rulePattern.set('');
  }

  addPresetRule(session: SessionState, tool: string, pattern: string, effect: ToolRuleEffect): void {
    const current = session.toolRules ?? [];
    if (current.some((r) => r.tool === tool && (r.pattern ?? '') === pattern && r.effect === effect)) return;
    this.updateSession.emit({
      toolRules: [...current, { id: crypto.randomUUID(), tool, pattern, effect }],
    });
  }

  removeRule(session: SessionState, ruleId: string): void {
    const current = session.toolRules ?? [];
    this.updateSession.emit({ toolRules: current.filter((r) => r.id !== ruleId) });
  }

  readonly toolFeed = computed(() => {
    const snap = this.snapshot();
    if (!snap) return [];
    const items: {
      id: string;
      name: string;
      args: string;
      status: 'pending' | 'running' | 'sleeping' | 'waiting' | 'done' | 'error';
      output: string;
    }[] = [];

    for (const entry of snap.entries) {
      if (entry.role === 'assistant' && entry.toolCalls?.length) {
        for (const call of entry.toolCalls) {
          items.push({
            id: call.id,
            name: call.name,
            args: call.args,
            status: 'pending',
            output: '',
          });
        }
      } else if (entry.role === 'toolResult') {
        const match =
          (entry.toolCallId ? items.find((item) => item.id === entry.toolCallId) : undefined) ??
          items.find((item) => item.name === (entry.toolName ?? '') && item.status === 'pending');
        if (match) {
          match.status = entry.isError ? 'error' : 'done';
          match.output = entry.text;
        } else {
          items.push({
            id: entry.toolCallId || `result-${entry.id}`,
            name: entry.toolName || 'tool',
            args: '',
            status: entry.isError ? 'error' : 'done',
            output: entry.text,
          });
        }
      }
    }

    for (const live of snap.activeTools) {
      const status: 'pending' | 'running' | 'sleeping' | 'waiting' | 'done' | 'error' = live.isError
        ? 'error'
        : live.status;
      const existing = items.find((item) => item.id === live.id);
      if (existing) {
        existing.status = status;
        if (live.output) existing.output = live.output;
      } else {
        items.push({
          id: live.id,
          name: live.name,
          args: '',
          status,
          output: live.output,
        });
      }
    }

    return [...items].reverse().slice(0, 30);
  });

  toolStatusLabel(status: 'pending' | 'running' | 'sleeping' | 'waiting' | 'done' | 'error'): string {
    if (status === 'running') return this.t('выполняется');
    if (status === 'pending' || status === 'sleeping' || status === 'waiting') return this.t('ожидает');
    if (status === 'error') return this.t('ошибка');
    return this.t('готово');
  }

  formatDiffLines(prefix: '-' | '+', text: string): string {
    return text
      .split(/\r?\n/)
      .map((line) => `${prefix} ${line}`)
      .join('\n');
  }
}
