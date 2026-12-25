import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  output,
} from '@angular/core';
import type {
  AgentReadinessIssue,
  AgentReadinessReport,
  CompactionStrategy,
  EvalCase,
  EvalModelOverride,
  ToolExecutionModeChoice,
  ToolPolicy,
  ToolPolicyRule,
  WorkflowRevisionSnapshot,
} from './diagram.model';
import { ContextXrayComponent } from './context-xray.component';
import { EvalPanelComponent } from './eval-panel.component';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';
import { RunComparisonComponent } from './run-comparison.component';
import { RunExecutionStore } from './run-execution.store';
import { RunStepComponent } from './run-step.component';
import { SessionPanelComponent } from './session-panel.component';
import { type CreateSessionPayload, SessionStore } from './session.store';
import { SessionTreeComponent } from './session-tree.component';

@Component({
  selector: 'app-runner-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RunStepComponent,
    RunComparisonComponent,
    EvalPanelComponent,
    SessionPanelComponent,
    SessionTreeComponent,
    ContextXrayComponent,
  ],
  template: `
    <section class="run-panel" [attr.aria-label]="t('Исполнение графа')">
      <header class="run-panel-header">
        <div class="run-panel-tabs">
          <button [class.active]="runTab() === 'trace'" (click)="runTab.set('trace')">{{ t('Шаги') }}</button
          ><button [class.active]="runTab() === 'result'" (click)="runTab.set('result')">
            {{ t('Результат') }}
          </button>
          <button [class.active]="runTab() === 'history'" (click)="runTab.set('history'); refreshRuns()">
            {{ t('История') }}
          </button>
          <button [class.active]="runTab() === 'compare'" (click)="runTab.set('compare'); refreshRuns()">
            {{ t('Сравнить') }}</button
          ><button [class.active]="runTab() === 'eval'" (click)="runTab.set('eval'); refreshEvals()">
            {{ t('Проверка') }}</button
          ><button [class.active]="runTab() === 'session'" (click)="runTab.set('session')">
            {{ t('Сессия') }}
            @if (activeSession()?.pendingTool) {
              <span class="tab-alert-dot" aria-hidden="true"></span>
            }
          </button>
          <button [class.active]="runTab() === 'tree'" (click)="runTab.set('tree'); refreshSessionContext()">
            {{ t('Дерево') }}
          </button>
          <button
            [class.active]="runTab() === 'context'"
            (click)="runTab.set('context'); refreshSessionContext()"
          >
            {{ t('Контекст') }}
          </button>
        </div>
        <div class="run-state-label" [attr.data-status]="runState()?.status">
          <span></span>{{ statusLabel(runState()?.status) }}
          @if (runState()) {
            <small>v{{ runState()!.revision }}</small>
          }
          @if (running() && !streamConnected()) {
            <small>{{ t('переподключение…') }}</small>
          }
        </div>
        <button
          class="icon-button"
          [attr.aria-label]="t('Закрыть исполнение')"
          (click)="runnerOpen.set(false)"
        >
          <svg class="icon small"><use href="#i-close" /></svg>
        </button>
      </header>
      @if (
        runState() &&
        (runState()!.workflowId !== diagram().id || runState()!.revision !== revision() || dirty())
      ) {
        <div class="run-version-note">
          {{ t('Запуск:') }} {{ runState()!.title }} · v{{ runState()!.revision }}.
          {{ t('Изменения черновика не влияют на этот запуск.') }}
        </div>
      }
      <div class="run-panel-body">
        @if (agentReadiness(); as readiness) {
          @if (!readiness.ready) {
            <div class="readiness-banner" [attr.aria-label]="t('Недостающие подключения агента')">
              <strong>{{ t('Перед запуском подключите зависимости агента:') }}</strong>
              @for (issue of readiness.missing; track issue.kind + ':' + issue.targetId) {
                <div class="readiness-row">
                  <span>{{ issue.message }}</span>
                  @if (issue.kind !== 'compaction_workflow') {
                    <button type="button" class="show-skipped" (click)="resolveReadiness.emit(issue)">
                      {{ t('Подключить') }}
                    </button>
                  }
                </div>
              }
            </div>
          }
        }
        <form class="run-form" (submit)="$event.preventDefault(); launch()">
          <label for="run-input">{{ t('Входная задача') }}</label
          ><textarea
            id="run-input"
            class="run-input"
            [attr.aria-label]="t('Входная задача')"
            [placeholder]="t('Какую задачу должен решить этот граф?')"
            maxlength="20000"
            [value]="runInput()"
            (input)="runInput.set(textValue($event))"
            (keydown.control.enter)="launch()"
          ></textarea>
          <div class="run-form-footer">
            @if (activeSession(); as active) {
              <span class="session-pill" [title]="t('Активная сессия: ') + active.title">
                <span>{{ t('Сессия:') }} {{ active.title }}</span>
                <button type="button" [attr.aria-label]="t('Отвязать сессию')" (click)="selectSession('')">
                  ×
                </button>
              </span>
            } @else {
              <small>{{
                t(
                  running()
                    ? 'Выполняется сохранённая версия графа'
                    : 'Состояние шагов сохраняется в Pi Durable'
                )
              }}</small>
            }
            @if (running()) {
              <button type="button" class="button stop-run" (click)="stopRun()">{{ t('Остановить') }}</button>
            } @else {
              <button
                type="submit"
                class="button primary"
                [disabled]="runBusy() || saveBusy() || !health() || !runInput().trim()"
              >
                <svg class="icon small"><use href="#i-play" /></svg
                >{{ t(runBusy() ? 'Запускаю…' : 'Выполнить') }}
              </button>
            }
          </div>
        </form>
        <div class="run-details">
          @if (runState()?.pending; as request) {
            @if (!request.answer) {
              <section class="human-request" [attr.aria-label]="t('Решение человека')">
                <strong>{{ t('Требуется ваше решение') }}</strong>
                <pre>{{ request.prompt }}</pre>
                <label
                  >{{ t('Текст для следующего шага')
                  }}<textarea
                    [attr.aria-label]="t('Текст для следующего шага')"
                    rows="4"
                    maxlength="100000"
                    [value]="decisionDraft()"
                    (input)="decisionDraft.set(textValue($event))"
                  ></textarea>
                </label>
                @if (request.draft !== undefined && decisionDraft() !== request.draft) {
                  <button type="button" class="show-skipped" (click)="resetDecisionDraft()">
                    {{ t('Вернуть исходный текст') }}
                  </button>
                }
                <label
                  >{{ t('Комментарий')
                  }}<textarea
                    [attr.aria-label]="t('Комментарий к решению')"
                    rows="2"
                    maxlength="20000"
                    [value]="decisionNote()"
                    (input)="decisionNote.set(textValue($event))"
                  ></textarea>
                </label>
                <div>
                  <button class="button primary" [disabled]="decisionBusy()" (click)="answerHuman('true')">
                    {{ t('Да, продолжить') }}</button
                  ><button
                    class="button secondary"
                    [disabled]="decisionBusy()"
                    (click)="answerHuman('false')"
                  >
                    {{ t('Нет, другая ветка') }}
                  </button>
                </div>
                @if (decisionError()) {
                  <p role="alert">{{ decisionError() }}</p>
                }
                @if (request.expiresAt) {
                  <small>{{ t('Ответ до') }} {{ formatTime(request.expiresAt) }}</small>
                }
              </section>
            }
          }
          @if (runState()?.parentRunId) {
            <button class="parent-run-link" (click)="showRun(runState()!.parentRunId!)">
              {{ t('Открыть исходный запуск') }}
            </button>
          }
          @if (runTab() === 'history') {
            <div class="run-history">
              @for (run of runHistory(); track run.id) {
                <button (click)="showRun(run.id)">
                  <span class="history-status" [attr.data-status]="run.status"></span
                  ><span
                    ><strong>{{ run.input }}</strong
                    ><small>{{ formatTime(run.startedAt) }} · {{ statusLabel(run.status) }}</small></span
                  ><svg class="icon small"><use href="#i-chevron" /></svg>
                </button>
              } @empty {
                <p class="run-placeholder">{{ t('Здесь будут запуски этого графа.') }}</p>
              }
            </div>
          } @else if (runTab() === 'eval') {
            @defer (when runTab() === 'eval') {
              <app-eval-panel
                [workflowId]="diagram().id"
                [suite]="evalSuite()"
                [revisions]="revisions()"
                [busy]="evalBusy()"
                [error]="evalError()"
                (saveCases)="saveEvalCases($event)"
                (runBatch)="runEvalSuite($event)"
                (openRun)="showRun($event)"
              />
            } @placeholder {
              <p class="run-placeholder">{{ t('Загрузка панели проверки…') }}</p>
            }
          } @else if (runTab() === 'compare' && runState()) {
            @defer (when runTab() === 'compare' && runState()) {
              <app-run-comparison
                [current]="runState()!"
                [other]="comparisonRun()"
                [history]="runHistory()"
                (pick)="compareWith($event)"
              />
            } @placeholder {
              <p class="run-placeholder">{{ t('Загрузка сравнения…') }}</p>
            }
          } @else if (runTab() === 'session') {
            @defer (when runTab() === 'session') {
              <app-session-panel
                [sessions]="sessions()"
                [activeSession]="activeSession()"
                [snapshot]="sessionSnapshot()"
                [workflows]="library()"
                [extensions]="workspaceExtensions()"
                [workflowId]="diagram().id"
                [busy]="sessionBusy()"
                [error]="sessionError()"
                (selectSession)="selectSession($event)"
                (createSession)="createSession($event)"
                (updateSession)="updateSession($event)"
                (deleteSession)="deleteSession($event)"
                (steer)="steerSession($event)"
                (continueRun)="continueSession()"
                (abort)="abortSession()"
                (reset)="resetSession($event)"
                (compact)="compactSession($event)"
                (decideTool)="decideSessionTool($event)"
                (openRun)="showRun($event)"
                (loadExtensions)="loadWorkspaceExtensions($event)"
                (clearExtensions)="clearWorkspaceExtensions()"
              />
            } @placeholder {
              <p class="run-placeholder">{{ t('Загрузка сессии…') }}</p>
            }
          } @else if (runTab() === 'tree') {
            @defer (when runTab() === 'tree') {
              <app-session-tree
                [sessions]="sessions()"
                [activeSession]="activeSession()"
                [contextView]="sessionContext()"
                [busy]="sessionBusy()"
                [compareTargetId]="compareTargetId()"
                [comparison]="branchComparison()"
                [compareLoading]="compareLoading()"
                (selectSession)="selectSession($event)"
                (forkAt)="forkSession($event)"
                (compareWith)="compareSessions($event)"
              />
            } @placeholder {
              <p class="run-placeholder">{{ t('Загрузка дерева веток…') }}</p>
            }
          } @else if (runTab() === 'context') {
            @defer (when runTab() === 'context') {
              <app-context-xray
                [session]="activeSession()"
                [contextView]="sessionContext()"
                [workflows]="library()"
                [busy]="sessionBusy()"
                (editContext)="editSessionContext($event)"
                (compact)="compactSession($event)"
                (forkAt)="forkSession($event)"
                (refresh)="refreshSessionContext()"
              />
            } @placeholder {
              <p class="run-placeholder">{{ t('Загрузка инспектора контекста…') }}</p>
            }
          } @else if (runTab() === 'result') {
            @if (runState(); as run) {
              <div class="result-output">
                <span class="eyebrow">{{ t(run.error ? 'ОШИБКА ИСПОЛНЕНИЯ' : 'РЕЗУЛЬТАТ ГРАФА') }}</span>
                @if (run.stopReason; as stop) {
                  <div class="stop-reason-banner" role="status">
                    {{ stop.message }}
                  </div>
                }
                <pre [class.error-text]="run.error">{{
                  run.error ||
                    run.output ||
                    t(run.status === 'running' ? 'Граф выполняется…' : 'Нет результата')
                }}</pre>
                @if (run.memoryDiagnostics?.length) {
                  <div class="memory-diagnostics" role="status" data-testid="memory-diagnostics">
                    <span class="eyebrow">{{ t('Сбои внешней памяти') }}</span>
                    <ul>
                      @for (item of run.memoryDiagnostics; track $index) {
                        <li>{{ item.nodeLabel }} · {{ item.backend }} · {{ item.op }}: {{ item.error }}</li>
                      }
                    </ul>
                  </div>
                }
              </div>
            } @else {
              <p class="run-placeholder">{{ t('Запустите граф, чтобы получить результат.') }}</p>
            }
          } @else {
            <div class="trace-options">
              <button
                class="show-skipped"
                [attr.aria-pressed]="showSkipped()"
                (click)="showSkipped.set(!showSkipped())"
              >
                {{ t(showSkipped() ? 'Скрыть пропущенные' : 'Показать пропущенные') }}
              </button>
            </div>
            <div class="trace-layout">
              <div class="step-list">
                @for (step of visibleSteps(); track step.id) {
                  <button
                    [class.active]="currentStep()?.id === step.id"
                    (click)="activeStep.set(step.id)"
                    [attr.data-status]="step.status"
                  >
                    <span class="step-status">{{
                      step.status === 'completed' ? '✓' : step.status === 'failed' ? '!' : '●'
                    }}</span
                    ><span
                      ><strong>{{ step.label }}</strong
                      ><small
                        >{{ statusLabel(step.status)
                        }}{{ step.iteration ? ' · #' + step.iteration : '' }}</small
                      ></span
                    >
                  </button>
                } @empty {
                  <p class="run-placeholder">{{ t('Задайте вход и нажмите «Выполнить».') }}</p>
                }
              </div>
              <div class="step-detail">
                @if (currentStep(); as step) {
                  <app-run-step
                    [step]="step"
                    [run]="runState()!"
                    [canReplay]="canReplayStep(step.nodeId)"
                    (replay)="replayStep($event)"
                  />
                } @else {
                  <div class="trace-empty">
                    <svg class="icon"><use href="#i-flow" /></svg>
                    <p>{{ t('От задачи к результату.') }}<br />{{ t('Каждый шаг — в журнале.') }}</p>
                  </div>
                }
              </div>
            </div>
            @if (runState()?.error) {
              <div class="run-error" role="alert">{{ runState()!.error }}</div>
            }
          }
        </div>
      </div>
    </section>
  `,
})
export class RunnerPanelComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly runStore = inject(RunExecutionStore);
  private readonly sessionStore = inject(SessionStore);
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);

  readonly agentReadiness = input<AgentReadinessReport | null>(null);
  readonly revisions = input.required<WorkflowRevisionSnapshot[]>();

  readonly resolveReadiness = output<AgentReadinessIssue>();
  readonly loadRevisions = output<void>();
  readonly validationFailed = output<void>();
  readonly notify = output<string>();

  readonly diagram = this.docStore.diagram;
  readonly nodes = this.docStore.nodes;
  readonly revision = this.docStore.revision;
  readonly dirty = this.docStore.dirty;
  readonly issues = this.docStore.issues;

  readonly health = this.runStore.health;
  readonly library = this.runStore.library;
  readonly workspaceExtensions = this.runStore.workspaceExtensions;
  readonly evalSuite = this.runStore.evalSuite;
  readonly evalBusy = this.runStore.evalBusy;
  readonly evalError = this.runStore.evalError;
  readonly saveBusy = this.runStore.saveBusy;
  readonly runBusy = this.runStore.runBusy;
  readonly runnerOpen = this.runStore.runnerOpen;
  readonly runInput = this.runStore.runInput;
  readonly runState = this.runStore.runState;
  readonly runHistory = this.runStore.runHistory;
  readonly runTab = this.runStore.runTab;
  readonly comparisonRun = this.runStore.comparisonRun;
  readonly showSkipped = this.runStore.showSkipped;
  readonly decisionNote = this.runStore.decisionNote;
  readonly decisionDraft = this.runStore.decisionDraft;
  readonly decisionBusy = this.runStore.decisionBusy;
  readonly decisionError = this.runStore.decisionError;
  readonly visibleSteps = this.runStore.visibleSteps;
  readonly streamConnected = this.runStore.streamConnected;
  readonly activeStep = this.runStore.activeStep;
  readonly running = this.runStore.running;
  readonly currentStep = this.runStore.currentStep;

  readonly sessions = this.sessionStore.sessions;
  readonly activeSession = this.sessionStore.activeSession;
  readonly sessionSnapshot = this.sessionStore.snapshot;
  readonly sessionContext = this.sessionStore.contextView;
  readonly sessionBusy = this.sessionStore.busy;
  readonly sessionError = this.sessionStore.error;
  readonly compareTargetId = this.sessionStore.compareTargetId;
  readonly branchComparison = this.sessionStore.branchComparison;
  readonly compareLoading = this.sessionStore.compareLoading;

  constructor() {
    afterNextRender(() => {
      this.host.nativeElement.querySelector<HTMLTextAreaElement>('.run-input')?.focus();
    });
  }

  textValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  statusLabel(status?: string): string {
    return this.t(
      (
        {
          running: 'Выполняется',
          waiting: 'Ожидание',
          completed: 'Завершён',
          failed: 'Ошибка',
          aborted: 'Остановлен',
          skipped: 'Пропущен',
        } as Record<string, string>
      )[status ?? ''] ?? 'Готов к запуску'
    );
  }

  formatTime(value: number): string {
    return new Date(value).toLocaleTimeString(this.i18n.dateLocale(), { hour: '2-digit', minute: '2-digit' });
  }

  canReplayStep(nodeId: string): boolean {
    return (
      !!this.runState()?.graph &&
      this.runState()?.workflowId === this.diagram().id &&
      !this.running() &&
      !this.runBusy() &&
      this.nodes().some((node) => node.id === nodeId)
    );
  }

  async replayStep(nodeId: string): Promise<void> {
    if (!this.canReplayStep(nodeId)) return;
    if (this.issues().length) {
      this.validationFailed.emit();
      this.notify.emit(this.t('Исправьте граф перед повтором.'));
      return;
    }
    try {
      await this.runStore.replayFrom(nodeId);
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось повторить шаг.'));
    }
  }

  async compareWith(id: string): Promise<void> {
    try {
      await this.runStore.compareWith(id);
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось открыть сравнение.'));
    }
  }

  async answerHuman(answer: 'true' | 'false'): Promise<void> {
    await this.runStore.answerHuman(answer);
  }

  resetDecisionDraft(): void {
    this.runStore.resetDecisionDraft();
  }

  async launch(): Promise<void> {
    if (this.running() || this.runBusy() || this.saveBusy()) return;
    if (this.issues().length) {
      this.validationFailed.emit();
      return;
    }
    if (!this.runInput().trim()) {
      this.host.nativeElement.querySelector<HTMLTextAreaElement>('.run-input')?.focus();
      return;
    }
    try {
      const active = this.activeSession();
      if (active) {
        const saved = await this.runStore.saveWorkflow();
        if (!saved) return;
        this.loadRevisions.emit();
        const run = await this.sessionStore.runGraphTurn(
          this.runInput().trim(),
          saved.workflow.id,
          saved.revision
        );
        this.runStore.attachRun(run);
      } else {
        await this.runStore.startRun();
      }
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось запустить граф.'));
    }
  }

  async showRun(id: string): Promise<void> {
    try {
      await this.runStore.showRun(id);
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось открыть запуск.'));
    }
  }

  async stopRun(): Promise<void> {
    try {
      await this.runStore.stopRun();
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось остановить запуск.'));
    }
  }

  async refreshRuns(): Promise<void> {
    await this.runStore.refreshRuns();
  }

  async refreshEvals(): Promise<void> {
    await this.runStore.refreshEvals();
    this.loadRevisions.emit();
  }

  async saveEvalCases(cases: EvalCase[]): Promise<void> {
    try {
      await this.runStore.saveEvalCases(cases);
      this.notify.emit(this.t('Набор тестов сохранён.'));
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось сохранить набор тестов.'));
    }
  }

  async runEvalSuite(
    payload: EvalCase[] | { cases: EvalCase[]; revision?: number; modelOverride?: EvalModelOverride }
  ): Promise<void> {
    try {
      const result = await this.runStore.runEvalSuite(payload);
      const latest = result?.batches[0];
      if (latest) {
        this.notify.emit(
          `${this.t('Проверка завершена: пройдено')} ${latest.passedCount} ${this.t('из')} ${latest.totalCount}.`
        );
      }
    } catch (error) {
      this.notify.emit(
        error instanceof Error ? error.message : this.t('Не удалось выполнить пакетную проверку.')
      );
    }
  }

  async selectSession(id: string): Promise<void> {
    try {
      await this.sessionStore.selectSession(id);
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось переключить сессию.'));
    }
  }

  async createSession(input: CreateSessionPayload): Promise<void> {
    try {
      const created = await this.sessionStore.createSession(input);
      this.notify.emit(`${this.t('Сессия')} «${created.title}» ${this.t('создана.')}`);
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось создать сессию.'));
    }
  }

  async updateSession(
    patch: Partial<{
      toolExecutionMode: ToolExecutionModeChoice;
      maxTurns: number;
      toolPolicy: ToolPolicy;
      toolRules: ToolPolicyRule[];
      compactionStrategy: CompactionStrategy;
      compactionWorkflowId: string;
    }>
  ): Promise<void> {
    try {
      await this.sessionStore.updateActiveSession(patch);
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось обновить сессию.'));
    }
  }

  async continueSession(): Promise<void> {
    try {
      await this.sessionStore.continueRun();
    } catch (error) {
      this.notify.emit(
        error instanceof Error ? error.message : this.t('Не удалось продолжить генерацию сессии.')
      );
    }
  }

  async deleteSession(id: string): Promise<void> {
    try {
      await this.sessionStore.deleteSession(id);
      this.notify.emit(this.t('Сессия удалена.'));
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось удалить сессию.'));
    }
  }

  async steerSession(event: { content: string; mode: 'steer' | 'followUp' }): Promise<void> {
    try {
      await this.sessionStore.steer(event.content, event.mode);
    } catch (error) {
      this.notify.emit(
        error instanceof Error ? error.message : this.t('Не удалось отправить сообщение в сессию.')
      );
    }
  }

  async abortSession(): Promise<void> {
    try {
      await this.sessionStore.abort();
      this.notify.emit(this.t('Активный ход сессии прерван.'));
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось прервать сессию.'));
    }
  }

  async resetSession(handoff?: string): Promise<void> {
    try {
      await this.sessionStore.reset(handoff);
      this.notify.emit(this.t('Контекст сессии сброшен.'));
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось сбросить сессию.'));
    }
  }

  async forkSession(event: { at: number; title?: string }): Promise<void> {
    try {
      const child = await this.sessionStore.fork(event.at, event.title);
      if (child) this.notify.emit(`${this.t('Создана ветка')} «${child.title}».`);
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось создать ветку сессии.'));
    }
  }

  async compactSession(event: {
    strategy: CompactionStrategy;
    instructions?: string;
    compactionWorkflowId?: string;
  }): Promise<void> {
    try {
      const res = await this.sessionStore.compact(
        event.strategy,
        event.instructions,
        event.compactionWorkflowId
      );
      if (res) {
        this.notify.emit(this.t(res.compacted ? 'Контекст сжат.' : 'Нечего сжимать: записей недостаточно.'));
      }
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось выполнить сжатие.'));
    }
  }

  async editSessionContext(event: {
    target: number;
    action: 'omit' | 'replace';
    text?: string;
  }): Promise<void> {
    try {
      await this.sessionStore.editContext(event.target, event.action, event.text);
      this.notify.emit(
        this.t(event.action === 'omit' ? 'Запись скрыта из контекста.' : 'Запись контекста обновлена.')
      );
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось изменить контекст.'));
    }
  }

  async decideSessionTool(event: {
    approvalId: string;
    decision: 'allow' | 'allow_session' | 'deny';
    args?: Record<string, unknown>;
    reason?: string;
  }): Promise<void> {
    try {
      await this.sessionStore.decideTool(
        event.approvalId,
        event.decision,
        event.args as Record<string, never>,
        event.reason
      );
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось отправить решение.'));
    }
  }

  async refreshSessionContext(): Promise<void> {
    await this.sessionStore.refreshContext();
  }

  async compareSessions(otherId: string): Promise<void> {
    await this.sessionStore.compareWith(otherId);
  }

  async loadWorkspaceExtensions(cwd: string): Promise<void> {
    try {
      const list = await this.runStore.loadExtensions(cwd);
      const loaded = list.filter((item) => item.loaded).length;
      this.notify.emit(
        list.length
          ? `${this.t('Расширения загружены:')} ${loaded} ${this.t('из')} ${list.length}.`
          : this.t('В .weltsicht/extensions не найдено файлов расширений.')
      );
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось загрузить расширения.'));
    }
  }

  async clearWorkspaceExtensions(): Promise<void> {
    try {
      await this.runStore.clearExtensions();
      this.notify.emit(this.t('Расширения рабочего пространства выгружены.'));
    } catch (error) {
      this.notify.emit(error instanceof Error ? error.message : this.t('Не удалось выгрузить расширения.'));
    }
  }
}
