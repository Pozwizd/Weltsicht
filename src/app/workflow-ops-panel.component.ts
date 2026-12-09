import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal } from '@angular/core';
import {
  type ConditionOperator,
  type Diagram,
  diffWorkflows,
  type PublishedEndpoint,
  type WorkflowDiff,
  type WorkflowRevisionSnapshot,
  type WorkflowSchedule,
} from './diagram.model';
import { runtimeApi } from './runtime-client';

@Component({
  selector: 'app-workflow-ops-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="inspector-section revisions-panel" aria-label="История версий графа">
      <div class="revisions-header">
        <h2>История версий (v{{ revision() }})</h2>
        <button
          type="button"
          class="show-skipped"
          [disabled]="revisionsLoading()"
          (click)="refreshRevisions.emit()"
        >
          {{ revisionsLoading() ? 'Обновляю…' : 'Обновить' }}
        </button>
      </div>
      @for (rev of revisions(); track rev.revision) {
        <div class="revision-item">
          <button
            type="button"
            class="revision-row"
            [class.active]="selectedRevision() === rev.revision"
            (click)="toggleRevision(rev.revision)"
          >
            <span class="revision-ver">
              <strong>v{{ rev.revision }}</strong>
              @if (rev.restoredFrom) {
                <small class="revision-restored">откат с v{{ rev.restoredFrom }}</small>
              }
            </span>
            <span class="revision-meta">{{ rev.nodeCount }} узл. · {{ revisionDiffSummary(rev) }}</span>
          </button>
          @if (selectedRevision() === rev.revision) {
            @let diff = revisionDiff(rev);
            <div class="revision-diff">
              @if (diff.titleChanged) {
                <div class="diff-tag-mod">Изменено название графа</div>
              }
              @for (node of diff.addedNodes; track node.id) {
                <div class="diff-tag-add">+ {{ node.label }} ({{ node.type }})</div>
              }
              @for (node of diff.removedNodes; track node.id) {
                <div class="diff-tag-del">− {{ node.label }} ({{ node.type }})</div>
              }
              @for (node of diff.changedNodes; track node.id) {
                <div class="diff-tag-mod">~ {{ node.label }}: {{ node.fields.join(', ') }}</div>
              }
              @if (diff.addedLinks || diff.removedLinks || diff.changedLinks) {
                <div class="diff-tag-mod">
                  Связи: +{{ diff.addedLinks }} / −{{ diff.removedLinks }} / ~{{ diff.changedLinks }}
                </div>
              }
              @if (
                !diff.titleChanged &&
                !diff.addedNodes.length &&
                !diff.removedNodes.length &&
                !diff.changedNodes.length &&
                !diff.addedLinks &&
                !diff.removedLinks &&
                !diff.changedLinks
              ) {
                <small class="tool-rules-empty">Полностью совпадает с текущим холстом.</small>
              }
              <button
                type="button"
                class="button secondary"
                [disabled]="restoreBusy() || (rev.revision === revision() && !dirty())"
                (click)="onRestore(rev.revision)"
              >
                Откатить к v{{ rev.revision }}
              </button>
            </div>
          }
        </div>
      } @empty {
        <small class="tool-rules-empty">Сохранённые версии появятся здесь.</small>
      }
    </section>
    <section class="inspector-section publish-panel" aria-label="Публикация HTTP API">
      <div class="publish-header">
        <h2>HTTP API графа</h2>
        @if (currentPublished(); as ep) {
          <span class="publish-badge" [class.inactive]="!ep.enabled">
            {{ ep.pinnedRevision ? 'v' + ep.pinnedRevision : 'актуальная' }}
          </span>
        }
      </div>
      <label class="field"
        >Адрес API (slug)<input
          aria-label="Адрес API (slug)"
          maxlength="64"
          placeholder="my-workflow"
          [disabled]="!!currentPublished() || publishBusy()"
          [value]="publishSlug()"
          (input)="publishSlug.set(textValue($event))"
      /></label>
      <label class="publish-check">
        <input
          type="checkbox"
          [disabled]="publishBusy()"
          [checked]="publishPinned()"
          (change)="publishPinned.set(checkedValue($event))"
        />
        <span>Закрепить версию v{{ revision() }}</span>
      </label>
      <label class="publish-check">
        <input
          type="checkbox"
          [disabled]="publishBusy()"
          [checked]="publishRequireAuth()"
          (change)="publishRequireAuth.set(checkedValue($event))"
        />
        <span>Требовать Bearer-токен</span>
      </label>
      <details class="schedule-advanced">
        <summary>Webhook-фильтр и шаблон</summary>
        <label class="field"
          >Оператор фильтра<select
            aria-label="Оператор фильтра webhook"
            [disabled]="publishBusy()"
            [value]="publishTriggerOperator()"
            (change)="publishTriggerOperator.set(conditionOperatorValue($event))"
          >
            <option value="contains">Содержит</option>
            <option value="not_contains">Не содержит</option>
            <option value="equals">Равно</option>
            <option value="not_equals">Не равно</option>
            <option value="regex">Regex</option>
            <option value="json_path">JSON-поле (путь=значение)</option>
          </select></label
        >
        <label class="field"
          >Фильтр события<input
            aria-label="Фильтр события webhook"
            maxlength="500"
            placeholder="Например: event=deploy"
            [disabled]="publishBusy()"
            [value]="publishTriggerValue()"
            (input)="publishTriggerValue.set(textValue($event))"
        /></label>
        <label class="field"
          >Шаблон входа<input
            aria-label="Шаблон входа webhook"
            maxlength="4000"
            placeholder="Событие: {{ '{{' }}payload{{ '}}' }}"
            [disabled]="publishBusy()"
            [value]="publishInputTemplate()"
            (input)="publishInputTemplate.set(textValue($event))"
        /></label>
      </details>
      @if (publishError()) {
        <p class="publish-error" role="alert">{{ publishError() }}</p>
      }
      <div class="publish-actions">
        <button
          type="button"
          class="button secondary"
          [disabled]="publishBusy() || !health()"
          (click)="publishCurrentWorkflow(false)"
        >
          {{ publishBusy() ? 'Сохраняю…' : currentPublished() ? 'Обновить API' : 'Опубликовать API' }}
        </button>
        @if (currentPublished(); as ep) {
          @if (ep.requireAuth) {
            <button
              type="button"
              class="button secondary"
              [disabled]="publishBusy()"
              (click)="publishCurrentWorkflow(true)"
            >
              Новый токен
            </button>
          }
          <button
            type="button"
            class="button danger"
            [disabled]="publishBusy()"
            (click)="unpublishCurrentWorkflow()"
          >
            Снять с публикации
          </button>
        }
      </div>
      @if (publishedToken(); as token) {
        <div class="publish-token-box">
          <div class="publish-token-head">
            <small>Bearer-токен (показывается один раз)</small>
            <button type="button" class="show-skipped" (click)="copyText(token, 'Токен')">Копировать</button>
          </div>
          <code>{{ token }}</code>
        </div>
      }
      @if (currentPublished(); as ep) {
        <div class="publish-status">
          <small>POST /api/published/{{ ep.slug }}/run · вызовов: {{ ep.callCount }}</small>
          <button type="button" class="show-skipped" (click)="copyText(publishCurlSnippet(), 'curl-команда')">
            Копировать curl
          </button>
        </div>
        <div class="publish-mode-row">
          <button
            type="button"
            class="show-skipped"
            [class.active]="publishSnippetMode() === 'run'"
            (click)="publishSnippetMode.set('run')"
          >
            JSON (/run)
          </button>
          <button
            type="button"
            class="show-skipped"
            [class.active]="publishSnippetMode() === 'stream'"
            (click)="publishSnippetMode.set('stream')"
          >
            SSE (/stream)
          </button>
          <button
            type="button"
            class="show-skipped"
            [class.active]="publishSnippetMode() === 'mcp'"
            (click)="publishSnippetMode.set('mcp')"
          >
            MCP (/mcp)
          </button>
          <a class="show-skipped" href="/api/published/openapi.json" target="_blank" rel="noopener"
            >OpenAPI 3.1</a
          >
        </div>
        <pre class="publish-snippet">{{ publishCurlSnippet() }}</pre>
      }
    </section>
    <section class="inspector-section schedule-panel" aria-label="Расписание запусков">
      <div class="publish-header">
        <h2>Расписание запусков</h2>
        @if (currentSchedules().length) {
          <span class="publish-badge">{{ currentSchedules().length }}</span>
        }
      </div>
      <label class="field"
        >Задача для расписания<input
          aria-label="Задача для расписания"
          maxlength="500"
          placeholder="Ежедневная сводка"
          [disabled]="scheduleBusy()"
          [value]="scheduleInput()"
          (input)="scheduleInput.set(textValue($event))"
      /></label>
      <label class="field"
        >Интервал (мин)<input
          type="number"
          aria-label="Интервал (мин)"
          min="1"
          max="10080"
          [disabled]="scheduleBusy()"
          [value]="scheduleInterval()"
          (input)="scheduleInterval.set(numberValue($event))"
      /></label>
      <details class="schedule-advanced">
        <summary>Окно запуска и авто-остановка</summary>
        <div class="stop-policy-grid">
          <label class="field"
            >Окно с (час)<input
              type="number"
              aria-label="Окно с (час)"
              min="0"
              max="23"
              placeholder="0..23"
              [disabled]="scheduleBusy()"
              [value]="scheduleWindowStart()"
              (input)="scheduleWindowStart.set(textValue($event))"
          /></label>
          <label class="field"
            >Окно до (час)<input
              type="number"
              aria-label="Окно до (час)"
              min="0"
              max="23"
              placeholder="0..23"
              [disabled]="scheduleBusy()"
              [value]="scheduleWindowEnd()"
              (input)="scheduleWindowEnd.set(textValue($event))"
          /></label>
          <label class="field"
            >Макс. запусков<input
              type="number"
              aria-label="Макс. запусков расписания"
              min="1"
              max="10000"
              placeholder="∞"
              [disabled]="scheduleBusy()"
              [value]="scheduleMaxRuns()"
              (input)="scheduleMaxRuns.set(textValue($event))"
          /></label>
          <label class="field"
            >Стоп после сбоев<input
              type="number"
              aria-label="Стоп после сбоев подряд"
              min="1"
              max="20"
              placeholder="∞"
              [disabled]="scheduleBusy()"
              [value]="scheduleMaxFailures()"
              (input)="scheduleMaxFailures.set(textValue($event))"
          /></label>
        </div>
        <label class="field"
          >Авто-стоп по ответу<input
            aria-label="Стоп расписания при ответе"
            maxlength="500"
            placeholder="Фрагмент ответа или статус"
            [disabled]="scheduleBusy()"
            [value]="scheduleStopMatch()"
            (input)="scheduleStopMatch.set(textValue($event))"
        /></label>
      </details>
      @if (scheduleError()) {
        <p class="schedule-error" role="alert">{{ scheduleError() }}</p>
      }
      <button
        type="button"
        class="button secondary"
        [disabled]="scheduleBusy() || !health() || !scheduleInput().trim()"
        (click)="createSchedule()"
      >
        Добавить расписание
      </button>
      <div class="schedule-list">
        @for (sched of currentSchedules(); track sched.id) {
          <div class="schedule-item" [attr.data-schedule-id]="sched.id">
            <div class="schedule-row">
              <strong>{{ sched.input }}</strong>
              <small
                >{{ sched.enabled ? 'Активно' : 'Пауза' }} · каждые {{ sched.intervalMinutes }} мин</small
              >
            </div>
            <div class="schedule-meta">
              <span>Запусков: {{ sched.runCount }}</span>
              @if (sched.lastStatus) {
                <span> · {{ statusLabel(sched.lastStatus) }}</span>
              }
              @if (sched.stoppedReason) {
                <span> · {{ scheduleStopLabel(sched.stoppedReason) }}</span>
              }
              @if (sched.lastError) {
                <div class="schedule-error">{{ sched.lastError }}</div>
              }
            </div>
            <div class="schedule-actions">
              <button
                type="button"
                class="show-skipped"
                [disabled]="scheduleBusy()"
                (click)="runScheduleNow(sched)"
              >
                Запустить сейчас
              </button>
              <button
                type="button"
                class="show-skipped"
                [disabled]="scheduleBusy()"
                (click)="toggleSchedule(sched)"
              >
                {{ sched.enabled ? 'Пауза' : 'Включить' }}
              </button>
              <button
                type="button"
                class="show-skipped danger"
                [disabled]="scheduleBusy()"
                (click)="deleteSchedule(sched.id)"
              >
                Удалить
              </button>
            </div>
          </div>
        } @empty {
          <small class="tool-rules-empty">Периодических запусков пока нет.</small>
        }
      </div>
    </section>
  `,
})
export class WorkflowOpsPanelComponent {
  readonly diagram = input.required<Diagram>();
  readonly revision = input.required<number>();
  readonly dirty = input.required<boolean>();
  readonly health = input.required<boolean>();
  readonly revisions = input.required<WorkflowRevisionSnapshot[]>();
  readonly revisionsLoading = input.required<boolean>();
  readonly restoreBusy = input.required<boolean>();
  readonly publishedEndpoints = input.required<PublishedEndpoint[]>();
  readonly schedules = input.required<WorkflowSchedule[]>();

  readonly refreshRevisions = output<void>();
  readonly restoreRevision = output<number>();
  readonly endpointsChange = output<PublishedEndpoint[]>();
  readonly schedulesChange = output<WorkflowSchedule[]>();
  readonly runsChanged = output<void>();
  readonly notify = output<string>();

  readonly selectedRevision = signal<number | null>(null);
  readonly publishSlug = signal('');
  readonly publishPinned = signal(false);
  readonly publishRequireAuth = signal(true);
  readonly publishBusy = signal(false);
  readonly publishError = signal('');
  readonly publishedToken = signal<string | null>(null);
  readonly publishSnippetMode = signal<'run' | 'stream' | 'mcp'>('run');
  readonly publishTriggerOperator = signal<ConditionOperator>('contains');
  readonly publishTriggerValue = signal('');
  readonly publishInputTemplate = signal('');

  readonly scheduleInput = signal('');
  readonly scheduleInterval = signal(60);
  readonly scheduleWindowStart = signal('');
  readonly scheduleWindowEnd = signal('');
  readonly scheduleMaxRuns = signal('');
  readonly scheduleMaxFailures = signal('');
  readonly scheduleStopOperator = signal<ConditionOperator>('contains');
  readonly scheduleStopMatch = signal('');
  readonly scheduleBusy = signal(false);
  readonly scheduleError = signal('');

  readonly currentPublished = computed(
    () => this.publishedEndpoints().find((ep) => ep.workflowId === this.diagram().id) ?? null,
  );
  readonly currentSchedules = computed(() =>
    this.schedules().filter((item) => item.workflowId === this.diagram().id),
  );
  readonly publishCurlSnippet = computed(() => {
    const ep = this.currentPublished();
    if (!ep) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3001';
    const tokenHint = this.publishedToken() ?? (ep.requireAuth ? '<BEARER_TOKEN>' : '');
    const mode = this.publishSnippetMode();
    if (mode === 'mcp') {
      return JSON.stringify(
        {
          url: `${origin}/api/published/${ep.slug}/mcp`,
          ...(ep.requireAuth ? { headers: { Authorization: `Bearer ${tokenHint}` } } : {}),
        },
        null,
        2,
      );
    }
    const authHeader = ep.requireAuth ? ` -H "Authorization: Bearer ${tokenHint}"` : '';
    const flag = mode === 'stream' ? '-N ' : '';
    return `curl ${flag}-X POST ${origin}/api/published/${ep.slug}/${mode} -H "Content-Type: application/json"${authHeader} -d '{"input":"Привет"}'`;
  });

  private lastWorkflowId = '';
  private lastSyncKey = '';

  constructor() {
    effect(() => {
      const id = this.diagram().id;
      const ep = this.currentPublished();
      const key = `${id}|${ep ? `${ep.slug}:${ep.updatedAt}` : 'none'}`;
      if (id !== this.lastWorkflowId) {
        this.lastWorkflowId = id;
        this.selectedRevision.set(null);
        this.publishedToken.set(null);
        this.publishError.set('');
      }
      if (key !== this.lastSyncKey) {
        this.lastSyncKey = key;
        this.syncPublishForm();
      }
    });
  }

  private defaultSlug(workflowId: string): string {
    const clean = workflowId
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/^[^a-z0-9]+/, '');
    return (clean.length >= 2 ? clean : `wf-${clean || 'api'}`).slice(0, 64);
  }

  private syncPublishForm(): void {
    const ep = this.currentPublished();
    if (ep) {
      this.publishSlug.set(ep.slug);
      this.publishPinned.set(ep.pinnedRevision !== null);
      this.publishRequireAuth.set(ep.requireAuth);
      this.publishTriggerOperator.set(ep.triggerOperator ?? 'contains');
      this.publishTriggerValue.set(ep.triggerValue ?? '');
      this.publishInputTemplate.set(ep.inputTemplate ?? '');
      return;
    }
    this.publishSlug.set(this.defaultSlug(this.diagram().id));
    this.publishPinned.set(false);
    this.publishRequireAuth.set(true);
    this.publishTriggerOperator.set('contains');
    this.publishTriggerValue.set('');
    this.publishInputTemplate.set('');
  }

  toggleRevision(rev: number): void {
    this.selectedRevision.update((current) => (current === rev ? null : rev));
  }

  onRestore(rev: number): void {
    this.selectedRevision.set(null);
    this.restoreRevision.emit(rev);
  }

  revisionDiff(rev: WorkflowRevisionSnapshot): WorkflowDiff {
    return diffWorkflows(rev.workflow, this.diagram());
  }

  revisionDiffSummary(rev: WorkflowRevisionSnapshot): string {
    const diff = this.revisionDiff(rev);
    const parts: string[] = [];
    if (diff.addedNodes.length) parts.push(`+${diff.addedNodes.length} узл.`);
    if (diff.removedNodes.length) parts.push(`−${diff.removedNodes.length} узл.`);
    const modCount = diff.changedNodes.length + (diff.titleChanged ? 1 : 0);
    if (modCount) parts.push(`~${modCount} изм.`);
    const linkMods = diff.addedLinks + diff.removedLinks + diff.changedLinks;
    if (linkMods && !parts.length) parts.push(`${linkMods} связ.`);
    return parts.length ? parts.join(' · ') : 'совпадает с холстом';
  }

  async publishCurrentWorkflow(rotateToken = false): Promise<void> {
    const workflowId = this.diagram().id;
    const slug = (this.currentPublished()?.slug || this.publishSlug()).trim().toLowerCase();
    if (!slug) {
      this.publishError.set('Укажите адрес API (slug).');
      return;
    }
    this.publishBusy.set(true);
    this.publishError.set('');
    try {
      const result = await runtimeApi.publishWorkflow(slug, {
        workflowId,
        pinnedRevision: this.publishPinned() ? this.revision() : null,
        requireAuth: this.publishRequireAuth(),
        rotateToken,
        triggerOperator: this.publishTriggerOperator(),
        triggerValue: this.publishTriggerValue(),
        inputTemplate: this.publishInputTemplate(),
      });
      this.endpointsChange.emit([
        result.endpoint,
        ...this.publishedEndpoints().filter((ep) => ep.slug !== result.endpoint.slug),
      ]);
      if (result.token) {
        this.publishedToken.set(result.token);
      } else if (!result.endpoint.requireAuth) {
        this.publishedToken.set(null);
      }
      this.syncPublishForm();
      this.notify.emit(
        rotateToken
          ? 'Выпущен новый Bearer-токен.'
          : result.token
            ? `Граф опубликован на /api/published/${result.endpoint.slug}/run.`
            : 'Настройки публикации обновлены.',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось опубликовать HTTP API.';
      this.publishError.set(message);
      this.notify.emit(message);
    } finally {
      this.publishBusy.set(false);
    }
  }

  async unpublishCurrentWorkflow(): Promise<void> {
    const ep = this.currentPublished();
    if (!ep) return;
    this.publishBusy.set(true);
    this.publishError.set('');
    try {
      await runtimeApi.unpublishWorkflow(ep.slug);
      this.endpointsChange.emit(this.publishedEndpoints().filter((item) => item.slug !== ep.slug));
      this.publishedToken.set(null);
      this.syncPublishForm();
      this.notify.emit(`Публикация /api/published/${ep.slug}/run снята.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось снять публикацию.';
      this.publishError.set(message);
      this.notify.emit(message);
    } finally {
      this.publishBusy.set(false);
    }
  }

  async createSchedule(): Promise<void> {
    const input = this.scheduleInput().trim();
    const intervalMinutes = Math.round(this.scheduleInterval());
    if (!input || this.scheduleBusy()) return;
    this.scheduleBusy.set(true);
    this.scheduleError.set('');
    try {
      const windowStartHour = this.optionalIntOrUndefined(this.scheduleWindowStart());
      const windowEndHour = this.optionalIntOrUndefined(this.scheduleWindowEnd());
      const maxRuns = this.optionalIntOrUndefined(this.scheduleMaxRuns());
      const stopOnConsecutiveFailures = this.optionalIntOrUndefined(this.scheduleMaxFailures());
      const stopWhenOutputMatches = this.scheduleStopMatch().trim();
      const created = await runtimeApi.createSchedule({
        workflowId: this.diagram().id,
        input,
        intervalMinutes,
        ...(windowStartHour !== undefined && windowEndHour !== undefined
          ? { windowStartHour, windowEndHour }
          : {}),
        ...(maxRuns !== undefined && maxRuns > 0 ? { maxRuns } : {}),
        ...(stopOnConsecutiveFailures !== undefined && stopOnConsecutiveFailures > 0
          ? { stopOnConsecutiveFailures }
          : {}),
        ...(stopWhenOutputMatches
          ? {
              stopOutputOperator: this.scheduleStopOperator(),
              stopWhenOutputMatches,
            }
          : {}),
      });
      this.schedulesChange.emit([created, ...this.schedules().filter((item) => item.id !== created.id)]);
      this.scheduleInput.set('');
      this.scheduleWindowStart.set('');
      this.scheduleWindowEnd.set('');
      this.scheduleMaxRuns.set('');
      this.scheduleMaxFailures.set('');
      this.scheduleStopMatch.set('');
      this.notify.emit(`Расписание добавлено (каждые ${created.intervalMinutes} мин).`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось создать расписание.';
      this.scheduleError.set(message);
      this.notify.emit(message);
    } finally {
      this.scheduleBusy.set(false);
    }
  }

  async toggleSchedule(item: WorkflowSchedule): Promise<void> {
    this.scheduleBusy.set(true);
    this.scheduleError.set('');
    try {
      const updated = await runtimeApi.updateSchedule(item.id, {
        workflowId: item.workflowId,
        input: item.input,
        intervalMinutes: item.intervalMinutes,
        enabled: !item.enabled,
      });
      this.schedulesChange.emit([updated, ...this.schedules().filter((s) => s.id !== updated.id)]);
      this.notify.emit(updated.enabled ? 'Расписание включено.' : 'Расписание приостановлено.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось обновить расписание.';
      this.scheduleError.set(message);
      this.notify.emit(message);
    } finally {
      this.scheduleBusy.set(false);
    }
  }

  async runScheduleNow(item: WorkflowSchedule): Promise<void> {
    this.scheduleBusy.set(true);
    this.scheduleError.set('');
    try {
      const res = await runtimeApi.runScheduleNow(item.id);
      this.schedulesChange.emit([res.schedule, ...this.schedules().filter((s) => s.id !== res.schedule.id)]);
      this.runsChanged.emit();
      this.notify.emit(`Запуск по расписанию завершён: ${this.statusLabel(res.run.status)}.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось запустить по расписанию.';
      this.scheduleError.set(message);
      this.notify.emit(message);
    } finally {
      this.scheduleBusy.set(false);
    }
  }

  async deleteSchedule(id: string): Promise<void> {
    this.scheduleBusy.set(true);
    this.scheduleError.set('');
    try {
      await runtimeApi.deleteSchedule(id);
      this.schedulesChange.emit(this.schedules().filter((item) => item.id !== id));
      this.notify.emit('Расписание удалено.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось удалить расписание.';
      this.scheduleError.set(message);
      this.notify.emit(message);
    } finally {
      this.scheduleBusy.set(false);
    }
  }

  async copyText(value: string, label: string): Promise<void> {
    try {
      await navigator.clipboard?.writeText(value);
      this.notify.emit(`${label} скопирован в буфер обмена.`);
    } catch {
      this.notify.emit(`Не удалось скопировать ${label.toLowerCase()}.`);
    }
  }

  scheduleStopLabel(reason: WorkflowSchedule['stoppedReason']): string {
    if (reason === 'max_runs') return 'Авто-стоп: лимит запусков';
    if (reason === 'consecutive_failures') return 'Авто-стоп: ошибки подряд';
    if (reason === 'goal_reached') return 'Авто-стоп: цель достигнута';
    return '';
  }

  statusLabel(status?: string): string {
    return (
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

  optionalIntOrUndefined(raw: string): number | undefined {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : undefined;
  }

  conditionOperatorValue(event: Event): ConditionOperator {
    return (event.target as HTMLSelectElement).value as ConditionOperator;
  }

  checkedValue(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  textValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  numberValue(event: Event): number {
    return Number(this.textValue(event));
  }
}
