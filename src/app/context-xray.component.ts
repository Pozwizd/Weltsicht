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
  SessionContextView,
  SessionEntryView,
  SessionState,
} from './diagram.model';
import { I18nService } from './i18n.service';

@Component({
  selector: 'app-context-xray',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="context-xray">
      @if (session() && contextView(); as view) {
        <div class="context-meter-card">
          <div class="context-meter-head">
            <span class="eyebrow">CONTEXT X-RAY · #{{ view.headEntryId ?? '—' }}</span>
            <span>
              <strong>{{ view.estimatedTokens }}</strong> / {{ view.contextWindow }} {{ t('ток.') }} ({{
                percent()
              }}%)
            </span>
            <button type="button" class="show-skipped" [disabled]="busy()" (click)="refresh.emit()">
              {{ t('Обновить') }}
            </button>
          </div>
          <div class="context-meter-track" role="progressbar" [attr.aria-valuenow]="percent()">
            <div class="context-meter-fill" [style.width.%]="percent()"></div>
          </div>
          <div class="context-breakdown">
            <span>sys {{ view.breakdown.system }}</span>
            <span>user {{ view.breakdown.user }}</span>
            <span>asst {{ view.breakdown.assistant }}</span>
            <span>tool {{ view.breakdown.toolResult }}</span>
            <span>compact {{ view.breakdown.compaction }}</span>
            <span class="threshold-pill">
              keepRecent {{ view.compactionThresholds.keepRecentTokens }} · reserve
              {{ view.compactionThresholds.reserveTokens }}
            </span>
          </div>
          @if (view.touchedFiles.read.length || view.touchedFiles.modified.length) {
            <div class="context-files">
              @for (file of view.touchedFiles.modified; track file) {
                <span class="file-chip modified" [title]="t('Изменён') + ': ' + file">✎ {{ file }}</span>
              }
              @for (file of view.touchedFiles.read; track file) {
                <span class="file-chip" [title]="t('Прочитан') + ': ' + file">👁 {{ file }}</span>
              }
            </div>
          }
        </div>

        <form class="context-compact-bar" (submit)="$event.preventDefault(); triggerCompact()">
          <select
            [attr.aria-label]="t('Стратегия сжатия X-Ray')"
            [value]="strategy()"
            [disabled]="busy()"
            (change)="onStrategyChange($event)"
          >
            <option value="default">{{ t('Стандартная (модель)') }}</option>
            <option value="prune_tools">{{ t('Свернуть выводы инструментов') }}</option>
            <option value="structured_memory">{{ t('Структурированная память') }}</option>
            <option value="workflow">{{ t('Граф-компрессор') }}</option>
          </select>
          <input
            [attr.aria-label]="t('Фокус сжатия')"
            [placeholder]="t('Фокус сжатия (опционально)…')"
            maxlength="4000"
            [value]="instructions()"
            (input)="instructions.set(textValue($event))"
          />
          <button
            type="submit"
            class="button secondary"
            [disabled]="busy() || (strategy() === 'workflow' && !compactionWorkflowId())"
          >
            {{ t('Сжать сейчас') }}
          </button>
          @if (strategy() === 'workflow') {
            <select
              [attr.aria-label]="t('Граф-компрессор X-Ray')"
              style="grid-column: 1 / -1"
              [value]="compactionWorkflowId()"
              [disabled]="busy()"
              (change)="compactionWorkflowId.set(textValue($event))"
            >
              <option value="">{{ t('— Выберите сохранённый граф —') }}</option>
              @for (wf of workflows(); track wf.workflow.id) {
                <option [value]="wf.workflow.id">{{ wf.workflow.title }} (v{{ wf.revision }})</option>
              }
            </select>
          }
        </form>

        <section class="context-entries" [attr.aria-label]="t('Записи контекста')">
          @for (entry of view.entries; track entry.id) {
            <article
              class="context-entry"
              [attr.data-entry-id]="entry.id"
              [class.out-of-context]="!entry.inContext"
              [class.edited]="entry.edited"
            >
              <header class="context-entry-head">
                <span class="entry-id-badge">#{{ entry.id }}</span>
                <span class="entry-role-badge" [attr.data-role]="entry.role">{{ entry.role }}</span>
                @if (entry.toolName) {
                  <code class="entry-tool-name">{{ entry.toolName }}</code>
                }
                <span class="entry-tokens">~{{ entry.estimatedTokens }} {{ t('ток.') }}</span>
                <span class="entry-status-pill" [class.active]="entry.inContext">
                  {{ entry.inContext ? t('в контексте') : t('вне контекста') }}
                </span>
                @if (entry.edited) {
                  <span class="entry-edited-pill">{{ t('изменено') }}</span>
                }
                <div class="context-entry-actions">
                  @if (entry.inContext) {
                    <button
                      type="button"
                      class="show-skipped"
                      [disabled]="busy()"
                      (click)="editContext.emit({ target: entry.id, action: 'omit' })"
                    >
                      {{ t('Скрыть') }}
                    </button>
                  }
                  <button type="button" class="show-skipped" [disabled]="busy()" (click)="startEdit(entry)">
                    {{ t('Заменить') }}
                  </button>
                  <button
                    type="button"
                    class="show-skipped"
                    [disabled]="busy()"
                    (click)="forkAt.emit({ at: entry.id })"
                  >
                    {{ t('Форк') }}
                  </button>
                </div>
              </header>

              @if (editingId() === entry.id) {
                <div class="context-edit-box">
                  <textarea
                    [attr.aria-label]="t('Новый текст записи')"
                    rows="3"
                    maxlength="100000"
                    [value]="editDraft()"
                    (input)="editDraft.set(textValue($event))"
                  ></textarea>
                  <div class="context-edit-actions">
                    <button
                      type="button"
                      class="button primary"
                      [disabled]="busy()"
                      (click)="saveEdit(entry.id)"
                    >
                      {{ t('Сохранить') }}
                    </button>
                    <button type="button" class="button secondary" (click)="editingId.set(null)">
                      {{ t('Отмена') }}
                    </button>
                  </div>
                </div>
              } @else {
                <pre class="context-entry-text">{{
                  entry.text || (entry.toolCalls?.length ? formatCalls(entry) : t('(пусто)'))
                }}</pre>
              }
            </article>
          } @empty {
            <p class="run-placeholder">
              {{ t('Контекст пока пуст. Запустите ход графа или сброс с передачей.') }}
            </p>
          }
        </section>
      } @else {
        <p class="run-placeholder">
          {{ t('Выберите активную сессию во вкладке «Сессия», чтобы открыть Context X-Ray.') }}
        </p>
      }
    </div>
  `,
})
export class ContextXrayComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly session = input<SessionState | null>(null);
  readonly contextView = input<SessionContextView | null>(null);
  readonly workflows = input<SavedWorkflow[]>([]);
  readonly busy = input(false);

  readonly editContext = output<{ target: number; action: 'omit' | 'replace'; text?: string }>();
  readonly compact = output<{
    strategy: CompactionStrategy;
    instructions?: string;
    compactionWorkflowId?: string;
  }>();
  readonly forkAt = output<{ at: number }>();
  readonly refresh = output<void>();

  readonly strategy = signal<CompactionStrategy>('default');
  readonly compactionWorkflowId = signal('');
  readonly instructions = signal('');
  readonly editingId = signal<number | null>(null);
  readonly editDraft = signal('');
  private lastSessionId = '';

  readonly percent = computed(() => {
    const view = this.contextView();
    if (!view || !view.contextWindow) return 0;
    return Math.min(100, Math.round((view.estimatedTokens / view.contextWindow) * 100));
  });

  constructor() {
    effect(() => {
      const current = this.session();
      if (current && current.id !== this.lastSessionId) {
        this.lastSessionId = current.id;
        this.strategy.set(current.compactionStrategy);
        this.compactionWorkflowId.set(current.compactionWorkflowId ?? '');
        this.editingId.set(null);
      } else if (!current) {
        this.lastSessionId = '';
        this.compactionWorkflowId.set('');
        this.editingId.set(null);
      }
    });
  }

  onStrategyChange(event: Event): void {
    const next = this.strategyValue(event);
    this.strategy.set(next);
    if (next === 'workflow' && !this.compactionWorkflowId()) {
      const firstId = this.workflows()[0]?.workflow.id ?? '';
      if (firstId) this.compactionWorkflowId.set(firstId);
    }
  }

  startEdit(entry: SessionEntryView): void {
    this.editingId.set(entry.id);
    this.editDraft.set(entry.text);
  }

  saveEdit(target: number): void {
    this.editContext.emit({ target, action: 'replace', text: this.editDraft() });
    this.editingId.set(null);
  }

  triggerCompact(): void {
    const focus = this.instructions().trim();
    const strategy = this.strategy();
    const workflowId = this.compactionWorkflowId().trim();
    if (strategy === 'workflow' && !workflowId) return;
    this.compact.emit({
      strategy,
      ...(focus ? { instructions: focus } : {}),
      ...(strategy === 'workflow' && workflowId ? { compactionWorkflowId: workflowId } : {}),
    });
    this.instructions.set('');
  }

  formatCalls(entry: SessionEntryView): string {
    return (entry.toolCalls ?? []).map((c) => `${c.name}(${c.args})`).join('\n');
  }

  textValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  strategyValue(event: Event): CompactionStrategy {
    const val = (event.target as HTMLSelectElement).value;
    if (val === 'prune_tools' || val === 'structured_memory' || val === 'workflow') return val;
    return 'default';
  }
}
