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
  EvalAssertionType,
  EvalBatchResult,
  EvalCase,
  EvalModelOverride,
  WorkflowEvalSuite,
  WorkflowRevisionSnapshot,
} from './diagram.model';
import { I18nService } from './i18n.service';

@Component({
  selector: 'app-eval-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="eval-panel">
      <div class="eval-toolbar">
        <button
          type="button"
          class="button secondary"
          [disabled]="busy() || cases().length >= 20"
          (click)="addCase()"
        >
          {{ t('+ Добавить кейс') }}
        </button>
        <button type="button" class="button secondary" [disabled]="busy() || !dirty()" (click)="save()">
          {{ t('Сохранить набор') }}
        </button>
        <button type="button" class="button primary" [disabled]="busy() || !cases().length" (click)="run()">
          {{ t(busy() ? 'Проверяю…' : 'Прогнать набор') }}
        </button>
      </div>

      <details class="schedule-advanced">
        <summary>{{ t('Параметры A/B прогона (версия / модель)') }}</summary>
        <div class="stop-policy-grid">
          <label class="field"
            >{{ t('Версия графа')
            }}<select
              [attr.aria-label]="t('Версия графа для проверки')"
              [disabled]="busy()"
              [value]="selectedRevision() ?? ''"
              (change)="setRevision($event)"
            >
              <option value="">{{ t('Текущий холст') }}</option>
              @for (rev of revisions(); track rev.revision) {
                <option [value]="rev.revision">v{{ rev.revision }} — {{ rev.title }}</option>
              }
            </select></label
          >
          <label class="field"
            >{{ t('Провайдер прогона')
            }}<input
              [attr.aria-label]="t('Провайдер прогона')"
              [placeholder]="t('по умолчанию')"
              maxlength="64"
              [disabled]="busy()"
              [value]="overrideProvider()"
              (input)="overrideProvider.set(text($event))"
          /></label>
          <label class="field"
            >{{ t('Модель прогона')
            }}<input
              [attr.aria-label]="t('Модель прогона')"
              [placeholder]="t('по умолчанию')"
              maxlength="150"
              [disabled]="busy()"
              [value]="overrideModel()"
              (input)="overrideModel.set(text($event))"
          /></label>
        </div>
      </details>

      @if (error()) {
        <p class="run-error" role="alert">{{ error() }}</p>
      }

      <div class="eval-cases">
        @for (item of cases(); track item.id; let idx = $index) {
          <div class="eval-case-card">
            <div class="eval-case-header">
              <input
                [attr.aria-label]="t('Название кейса')"
                [placeholder]="t('Название кейса')"
                maxlength="120"
                [value]="item.label"
                (input)="patchCase(idx, { label: text($event) })"
              />
              <button
                type="button"
                class="icon-button"
                [attr.aria-label]="t('Удалить кейс')"
                [disabled]="busy()"
                (click)="removeCase(idx)"
              >
                ✕
              </button>
            </div>
            <textarea
              [attr.aria-label]="t('Входная задача кейса')"
              rows="2"
              [placeholder]="t('Входной текст для графа…')"
              maxlength="20000"
              [value]="item.input"
              (input)="patchCase(idx, { input: text($event) })"
            ></textarea>
            <div class="eval-case-rule">
              <select
                [attr.aria-label]="t('Правило проверки')"
                [value]="item.assertion"
                (change)="patchCase(idx, { assertion: assertionValue($event) })"
              >
                <option value="not_empty">{{ t('Не пустой ответ') }}</option>
                <option value="contains">{{ t('Содержит подстроку') }}</option>
                <option value="not_contains">{{ t('Не содержит подстроку') }}</option>
                <option value="equals">{{ t('Точное совпадение') }}</option>
                <option value="regex">{{ t('Регулярное выражение') }}</option>
                <option value="json_path">{{ t('JSON-поле (путь=значение)') }}</option>
                <option value="json_schema">JSON Schema</option>
                <option value="llm_judge">{{ t('LLM-судья (рубрика)') }}</option>
              </select>
              <input
                type="number"
                [attr.aria-label]="t('Лимит токенов кейса')"
                [placeholder]="t('Лимит ток.')"
                min="0"
                max="10000000"
                [value]="item.maxTokens ?? ''"
                (input)="patchMaxTokens(idx, text($event))"
              />
            </div>
            @if (item.assertion !== 'not_empty') {
              @if (item.assertion === 'json_schema' || item.assertion === 'llm_judge') {
                <textarea
                  rows="3"
                  [attr.aria-label]="expectedLabel(item.assertion)"
                  [placeholder]="expectedPlaceholder(item.assertion)"
                  maxlength="8000"
                  [value]="item.expected"
                  (input)="patchCase(idx, { expected: text($event) })"
                ></textarea>
              } @else {
                <input
                  [attr.aria-label]="expectedLabel(item.assertion)"
                  [placeholder]="expectedPlaceholder(item.assertion)"
                  maxlength="2000"
                  [value]="item.expected"
                  (input)="patchCase(idx, { expected: text($event) })"
                />
              }
            }
          </div>
        } @empty {
          <p class="run-placeholder">
            {{ t('Добавьте тестовые входы, чтобы проверять изменения графа одним пакетным прогоном.') }}
          </p>
        }
      </div>

      @if (suite()?.batches?.[0]; as latest) {
        <div class="eval-results">
          <div class="eval-batch-header">
            <strong
              >{{ t('Пройдено') }} {{ latest.passedCount }} {{ t('из') }} {{ latest.totalCount }}</strong
            >
            <small>{{ batchLabel(latest) }}</small>
          </div>
          @for (row of latest.results; track row.caseId + '-' + row.runId) {
            <div class="eval-result-row" [class.passed]="row.passed" [class.failed]="!row.passed">
              <div class="eval-result-top">
                <span class="eval-badge">{{ t(row.passed ? 'Пройден' : 'Не пройден') }}</span>
                <strong>{{ row.label }}</strong>
                <small>
                  {{ (row.durationMs / 1000).toFixed(2) }} {{ t('с') }}
                  {{ row.totalTokens ? ' · ' + row.totalTokens + ' ' + t('ток.') : '' }}
                </small>
                <button type="button" class="show-skipped" (click)="openRun.emit(row.runId)">
                  {{ t('Открыть запуск') }}
                </button>
              </div>
              @if (row.reason || row.judgeVerdict) {
                <div class="eval-verdict">{{ row.judgeVerdict || row.reason }}</div>
              }
              <pre [class.error-text]="row.error">{{ row.error || row.output || '—' }}</pre>
            </div>
          }
        </div>
      }

      @if ((suite()?.batches?.length ?? 0) >= 2) {
        <section class="eval-ab-matrix" [attr.aria-label]="t('Сравнение прогонов A/B')">
          <div class="eval-batch-header">
            <strong>{{ t('A/B сравнение прогонов') }}</strong>
          </div>
          <div class="stop-policy-grid">
            <label class="field"
              >{{ t('Прогон A')
              }}<select
                [attr.aria-label]="t('Прогон A')"
                [value]="selectedBatchA().id"
                (change)="batchAId.set(selectValue($event))"
              >
                @for (b of suite()!.batches; track b.id) {
                  <option [value]="b.id">{{ batchLabel(b) }} ({{ b.passedCount }}/{{ b.totalCount }})</option>
                }
              </select></label
            >
            <label class="field"
              >{{ t('Прогон B')
              }}<select
                [attr.aria-label]="t('Прогон B')"
                [value]="selectedBatchB().id"
                (change)="batchBId.set(selectValue($event))"
              >
                @for (b of suite()!.batches; track b.id) {
                  <option [value]="b.id">{{ batchLabel(b) }} ({{ b.passedCount }}/{{ b.totalCount }})</option>
                }
              </select></label
            >
          </div>
          <div class="eval-ab-summary">
            <span
              >A ({{ batchLabel(selectedBatchA()) }}): {{ selectedBatchA().passedCount }}/{{
                selectedBatchA().totalCount
              }}</span
            >
            <span
              >B ({{ batchLabel(selectedBatchB()) }}): {{ selectedBatchB().passedCount }}/{{
                selectedBatchB().totalCount
              }}</span
            >
          </div>
          <div class="eval-ab-rows">
            @for (rowA of selectedBatchA().results; track rowA.caseId) {
              @let rowB = findCaseInBatch(selectedBatchB(), rowA.caseId);
              <div class="eval-ab-row">
                <strong>{{ rowA.label }}</strong>
                <span [class.passed-text]="rowA.passed" [class.failed-text]="!rowA.passed"
                  >A: {{ rowA.passed ? '✓' : '✕' }}</span
                >
                <span [class.passed-text]="rowB?.passed" [class.failed-text]="rowB && !rowB.passed"
                  >B: {{ rowB ? (rowB.passed ? '✓' : '✕') : '—' }}</span
                >
              </div>
            }
          </div>
        </section>
      }
    </div>
  `,
})
export class EvalPanelComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);

  readonly workflowId = input.required<string>();
  readonly suite = input<WorkflowEvalSuite | null>(null);
  readonly revisions = input<WorkflowRevisionSnapshot[]>([]);
  readonly busy = input(false);
  readonly error = input('');
  readonly saveCases = output<EvalCase[]>();
  readonly runBatch = output<{
    cases: EvalCase[];
    revision?: number;
    modelOverride?: EvalModelOverride;
  }>();
  readonly openRun = output<string>();

  readonly cases = signal<EvalCase[]>([]);
  readonly dirty = signal(false);
  readonly selectedRevision = signal<number | null>(null);
  readonly overrideProvider = signal('');
  readonly overrideModel = signal('');
  readonly batchAId = signal('');
  readonly batchBId = signal('');

  readonly selectedBatchA = computed(() => {
    const batches = this.suite()?.batches ?? [];
    return batches.find((item) => item.id === this.batchAId()) ?? batches[0];
  });

  readonly selectedBatchB = computed(() => {
    const batches = this.suite()?.batches ?? [];
    return batches.find((item) => item.id === this.batchBId()) ?? batches[1] ?? batches[0];
  });

  constructor() {
    effect(() => {
      const next = this.suite();
      const wfId = this.workflowId();
      if (next && next.workflowId === wfId) {
        this.cases.set(structuredClone(next.cases));
        this.dirty.set(false);
        this.batchAId.set(next.batches[0]?.id ?? '');
        this.batchBId.set(next.batches[1]?.id ?? next.batches[0]?.id ?? '');
      } else {
        this.cases.set([]);
        this.dirty.set(false);
        this.batchAId.set('');
        this.batchBId.set('');
      }
    });
  }

  addCase(): void {
    const index = this.cases().length + 1;
    this.cases.update((all) => [
      ...all,
      {
        id: crypto.randomUUID(),
        label: `${this.t('Кейс')} ${index}`,
        input: '',
        assertion: 'not_empty',
        expected: '',
      },
    ]);
    this.dirty.set(true);
  }

  removeCase(index: number): void {
    this.cases.update((all) => all.filter((_, idx) => idx !== index));
    this.dirty.set(true);
  }

  patchCase(index: number, patch: Partial<EvalCase>): void {
    this.cases.update((all) => all.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
    this.dirty.set(true);
  }

  patchMaxTokens(index: number, raw: string): void {
    const num = Number(raw.trim());
    const maxTokens = raw.trim() && Number.isFinite(num) && num > 0 ? Math.round(num) : undefined;
    this.cases.update((all) =>
      all.map((item, idx) => {
        if (idx !== index) return item;
        const { maxTokens: _old, ...rest } = item;
        return maxTokens !== undefined ? { ...rest, maxTokens } : rest;
      })
    );
    this.dirty.set(true);
  }

  text(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  selectValue(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  setRevision(event: Event): void {
    const val = (event.target as HTMLSelectElement).value;
    const num = Number(val);
    this.selectedRevision.set(val && Number.isInteger(num) && num > 0 ? num : null);
  }

  assertionValue(event: Event): EvalAssertionType {
    return (event.target as HTMLSelectElement).value as EvalAssertionType;
  }

  expectedLabel(assertion: EvalAssertionType): string {
    if (assertion === 'contains') return this.t('Ожидаемая подстрока');
    return this.t('Ожидаемое значение проверки');
  }

  expectedPlaceholder(assertion: EvalAssertionType): string {
    if (assertion === 'regex') return this.t('Регулярное выражение…');
    if (assertion === 'json_path') return this.t('status=done или meta.ok=true');
    if (assertion === 'json_schema') return '{"type":"object","required":["answer"]}';
    if (assertion === 'llm_judge') return this.t('Критерий качества ответа для LLM-судьи…');
    return this.t('Ожидаемый фрагмент ответа…');
  }

  batchLabel(batch: EvalBatchResult): string {
    const modelTag = batch.modelOverride
      ? ` · ${batch.modelOverride.provider}/${batch.modelOverride.model}`
      : '';
    const tokTag = batch.totalTokens ? ` · ${batch.totalTokens} ${this.t('ток.')}` : '';
    return `v${batch.revision}${modelTag}${tokTag}`;
  }

  findCaseInBatch(batch: EvalBatchResult, caseId: string) {
    return batch.results.find((item) => item.caseId === caseId);
  }

  save(): void {
    this.saveCases.emit(this.cases());
  }

  run(): void {
    const prov = this.overrideProvider().trim();
    const mod = this.overrideModel().trim();
    const modelOverride = prov && mod ? { provider: prov, model: mod } : undefined;
    const rev = this.selectedRevision();
    this.runBatch.emit({
      cases: this.cases(),
      ...(rev ? { revision: rev } : {}),
      ...(modelOverride ? { modelOverride } : {}),
    });
  }
}
