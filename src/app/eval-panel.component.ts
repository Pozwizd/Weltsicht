import { ChangeDetectionStrategy, Component, effect, input, output, signal } from '@angular/core';
import type { EvalAssertionType, EvalCase, WorkflowEvalSuite } from './diagram.model';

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
              </select>
              @if (item.assertion === 'contains') {
                <input
                  aria-label="Ожидаемая подстрока"
                  placeholder="Ожидаемый фрагмент ответа…"
                  maxlength="2000"
                  [value]="item.expected"
                  (input)="patchCase(idx, { expected: text($event) })"
                />
              }
            </div>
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
            <small>v{{ latest.revision }}</small>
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
              <pre [class.error-text]="row.error">{{ row.error || row.output || '—' }}</pre>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class EvalPanelComponent {
  readonly workflowId = input.required<string>();
  readonly suite = input<WorkflowEvalSuite | null>(null);
  readonly busy = input(false);
  readonly error = input('');
  readonly saveCases = output<EvalCase[]>();
  readonly runBatch = output<EvalCase[]>();
  readonly openRun = output<string>();

  readonly cases = signal<EvalCase[]>([]);
  readonly dirty = signal(false);

  constructor() {
    effect(() => {
      const next = this.suite();
      const wfId = this.workflowId();
      if (next && next.workflowId === wfId) {
        this.cases.set(structuredClone(next.cases));
        this.dirty.set(false);
      } else {
        this.cases.set([]);
        this.dirty.set(false);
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

  text(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  assertionValue(event: Event): EvalAssertionType {
    return (event.target as HTMLSelectElement).value === 'contains' ? 'contains' : 'not_empty';
  }

  save(): void {
    this.saveCases.emit(this.cases());
  }

  run(): void {
    this.runBatch.emit(this.cases());
  }
}
