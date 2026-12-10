import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import type { RunState, RunSummary } from './diagram.model';
import { I18nService } from './i18n.service';

@Component({
  selector: 'app-run-comparison',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="comparison-picker"
      >{{ t('Сравнить с запуском')
      }}<select
        [attr.aria-label]="t('Запуск для сравнения')"
        [value]="other()?.id || ''"
        (change)="pick.emit($any($event.target).value)"
      >
        <option value="">{{ t('Выберите запуск') }}</option>
        @for (item of choices(); track item.id) {
          <option [value]="item.id" [selected]="item.id === other()?.id">
            {{ item.input }} · v{{ item.revision }} · {{ time(item.startedAt) }}
          </option>
        }
      </select></label
    >
    @if (other(); as before) {
      <div class="comparison-head">
        <span
          >{{ t('Сравниваемый') }} · v{{ before.revision
          }}{{ before.usage?.totalTokens ? ' · ' + before.usage!.totalTokens + ' ' + t('ток.') : '' }}</span
        ><span
          >{{ t('Текущий') }} · v{{ current().revision
          }}{{
            current().usage?.totalTokens ? ' · ' + current().usage!.totalTokens + ' ' + t('ток.') : ''
          }}</span
        >
      </div>
      @if (before.input !== current().input) {
        <p class="run-provenance">{{ t('Исходные задачи отличаются.') }}</p>
      }
      <div class="comparison-row">
        <div>
          <strong>{{ t('Итог') }}</strong>
          <pre>{{ before.error || before.output || '—' }}</pre>
        </div>
        <div>
          <strong>{{ t('Итог') }}</strong>
          <pre>{{ current().error || current().output || '—' }}</pre>
        </div>
      </div>
      @for (row of rows(); track row.id) {
        <div class="comparison-step" [class.changed]="row.changed">
          <strong>{{ row.label }} · {{ row.changed ? t('изменился') : t('совпадает') }}</strong>
          <div class="comparison-row">
            <div>
              <small>{{ row.before?.status || t('Шага не было') }}</small>
              <pre>{{ row.before?.error || row.before?.output || '—' }}</pre>
            </div>
            <div>
              <small>{{
                row.after?.reusedFrom ? t('Переиспользован') : row.after?.status || t('Шага нет')
              }}</small>
              <pre>{{ row.after?.error || row.after?.output || '—' }}</pre>
            </div>
          </div>
        </div>
      }
    } @else {
      <p class="run-placeholder">
        {{ t('Выберите другой запуск, чтобы сравнить итог и результаты каждого шага.') }}
      </p>
    }
  `,
})
export class RunComparisonComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly current = input.required<RunState>();
  readonly other = input<RunState | null>(null);
  readonly history = input<RunSummary[]>([]);
  readonly pick = output<string>();
  readonly choices = computed(() => this.history().filter((item) => item.id !== this.current().id));
  readonly rows = computed(() =>
    [
      ...new Set([
        ...(this.other()?.steps ?? []).map((step) => step.nodeId),
        ...this.current().steps.map((step) => step.nodeId),
      ]),
    ].map((id) => {
      const before = this.other()?.steps.find((step) => step.nodeId === id);
      const after = this.current().steps.find((step) => step.nodeId === id);
      return {
        id,
        label: after?.label ?? before?.label ?? id,
        before,
        after,
        changed:
          before?.output !== after?.output ||
          before?.status !== after?.status ||
          before?.context !== after?.context ||
          JSON.stringify(before?.snapshot?.config) !== JSON.stringify(after?.snapshot?.config),
      };
    })
  );
  time(value: number) {
    return new Date(value).toLocaleString(this.i18n.dateLocale(), {
      hour: '2-digit',
      minute: '2-digit',
      month: '2-digit',
      day: '2-digit',
    });
  }
}
