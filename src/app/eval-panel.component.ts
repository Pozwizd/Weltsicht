import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal } from '@angular/core';
import type {
  EvalAssertionType,
  EvalBatchResult,
  EvalCase,
  EvalModelOverride,
  WorkflowEvalSuite,
  WorkflowRevisionSnapshot,
} from './diagram.model';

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
          + Добавить кейс
        </button>
        <button type="button" class="button secondary" [disabled]="busy() || !dirty()" (click)="save()">
          Сохранить набор
        </button>
        <button type="button" class="button primary" [disabled]="busy() || !cases().length" (click)="run()">
          {{ busy() ? 'Проверяю…' : 'Прогнать набор' }}
        </button>
      </div>

      <details class="schedule-advanced">
        <summary>Параметры A/B прогона (версия / модель)</summary>
        <div class="stop-policy-grid">
          <label class="field"
            >Версия графа<select
              aria-label="Версия графа для проверки"
              [disabled]="busy()"
              [value]="selectedRevision() ?? ''"
              (change)="setRevision($event)"
            >
              <option value="">Текущий холст</option>
              @for (rev of revisions(); track rev.revision) {
                <option [value]="rev.revision">v{{ rev.revision }} — {{ rev.title }}</option>
              }
            </select></label
          >
          <label class="field"
            >Провайдер прогона<input
              aria-label="Провайдер прогона"
              placeholder="по умолчанию"
              maxlength="64"
              [disabled]="busy()"
              [value]="overrideProvider()"
              (input)="overrideProvider.set(text($event))"
          /></label>
          <label class="field"
            >Модель прогона<input
              aria-label="Модель прогона"
              placeholder="по умолчанию"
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
                aria-label="Название кейса"
                placeholder="Название кейса"
                maxlength="120"
                [value]="item.label"
                (input)="patchCase(idx, { label: text($event) })"
              />
              <button
                type="button"
                class="icon-button"
                aria-label="Удалить кейс"
                [disabled]="busy()"
                (click)="removeCase(idx)"
              >
                ✕
              </button>
            </div>
            <textarea
              aria-label="Входная задача кейса"
              rows="2"
              placeholder="Входной текст для графа…"
              maxlength="20000"
              [value]="item.input"
              (input)="patchCase(idx, { input: text($event) })"
            ></textarea>
            <div class="eval-case-rule">
              <select
                aria-label="Правило проверки"
                [value]="item.assertion"
                (change)="patchCase(idx, { assertion: assertionValue($event) })"
              >
                <option value="not_empty">Не пустой ответ</option>
                <option value="contains">Содержит подстроку</option>
                <option value="not_contains">Не содержит подстроку</option>
                <option value="equals">Точное совпадение</option>
                <option value="regex">Регулярное выражение</option>
                <option value="json_path">JSON-поле (путь=значение)</option>
                <option value="json_schema">JSON Schema</option>
                <option value="llm_judge">LLM-судья (рубрика)</option>
              </select>
              <input
                type="number"
                aria-label="Лимит токенов кейса"
                placeholder="Лимит ток."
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
            Добавьте тестовые входы, чтобы проверять изменения графа одним пакетным прогоном.
          </p>
        }
      </div>

      @if (suite()?.batches?.[0]; as latest) {
        <div class="eval-results">
          <div class="eval-batch-header">
            <strong>Пройдено {{ latest.passedCount }} из {{ latest.totalCount }}</strong>
            <small>{{ batchLabel(latest) }}</small>
          </div>
          @for (row of latest.results; track row.caseId + '-' + row.runId) {
            <div class="eval-result-row" [class.passed]="row.passed" [class.failed]="!row.passed">
              <div class="eval-result-top">
                <span class="eval-badge">{{ row.passed ? 'Пройден' : 'Не пройден' }}</span>
                <strong>{{ row.label }}</strong>
                <small>
                  {{ (row.durationMs / 1000).toFixed(2) }} с
                  {{ row.totalTokens ? ' · ' + row.totalTokens + ' ток.' : '' }}
                </small>
                <button type="button" class="show-skipped" (click)="openRun.emit(row.runId)">
                  Открыть запуск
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
        <section class="eval-ab-matrix" aria-label="Сравнение прогонов A/B">
          <div class="eval-batch-header">
            <strong>A/B сравнение прогонов</strong>
          </div>
          <div class="stop-policy-grid">
            <label class="field"
              >Прогон A<select
                aria-label="Прогон A"
                [value]="selectedBatchA().id"
                (change)="batchAId.set(selectValue($event))"
              >
                @for (b of suite()!.batches; track b.id) {
                  <option [value]="b.id">{{ batchLabel(b) }} ({{ b.passedCount }}/{{ b.totalCount }})</option>
                }
              </select></label
            >
            <label class="field"
              >Прогон B<select
                aria-label="Прогон B"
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
        label: `Кейс ${index}`,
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
      }),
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
    if (assertion === 'contains') return 'Ожидаемая подстрока';
    return 'Ожидаемое значение проверки';
  }

  expectedPlaceholder(assertion: EvalAssertionType): string {
    if (assertion === 'regex') return 'Регулярное выражение…';
    if (assertion === 'json_path') return 'status=done или meta.ok=true';
    if (assertion === 'json_schema') return '{"type":"object","required":["answer"]}';
    if (assertion === 'llm_judge') return 'Критерий качества ответа для LLM-судьи…';
    return 'Ожидаемый фрагмент ответа…';
  }

  batchLabel(batch: EvalBatchResult): string {
    const modelTag = batch.modelOverride
      ? ` · ${batch.modelOverride.provider}/${batch.modelOverride.model}`
      : '';
    const tokTag = batch.totalTokens ? ` · ${batch.totalTokens} ток.` : '';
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
