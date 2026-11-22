import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { nodeDefinition } from './diagram.model';
import type { RunState, RunStep } from './diagram.model';

@Component({
  selector: 'app-run-step',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="step-heading">
      <strong>{{ step().label }}</strong
      ><span
        >{{ step().iteration ? 'Итерация #' + step().iteration + ' · ' : '' }}{{ duration()
        }}{{ step().usage?.totalTokens ? ' · ' + step().usage!.totalTokens + ' ток.' : '' }}</span
      >
    </div>
    @if (step().reusedFrom) {
      <p class="run-provenance">Переиспользован из предыдущего запуска. Модель повторно не вызывалась.</p>
    }
    @if (step().editedByHuman) {
      <p class="run-provenance">Текст отредактирован человеком при подтверждении.</p>
    }
    @if (step().status === 'skipped') {
      <p class="config-hint">Ветка не выбрана. Шаг не выполнялся.</p>
    }
    <div class="step-io">
      <span>Вход</span>
      <pre>{{ step().input }}</pre>
    </div>
    @if (step().inputs?.length) {
      <details class="step-metadata" [open]="step().type === 'collect'">
        <summary>Источники входа · {{ step().inputs!.length }}</summary>
        @for (item of step().inputs!; track item.id) {
          <div class="input-artifact">
            <strong
              >{{ item.sourceLabel }} · {{ item.kind === 'bundle' ? 'набор результатов' : 'текст' }}</strong
            >
            <pre>{{ item.text }}</pre>
          </div>
        }
      </details>
    }
    <div class="step-io">
      <span>{{ step().error ? 'Ошибка' : 'Выход' }}</span>
      <pre [class.error-text]="step().error">{{
        step().error ||
          step().output ||
          (step().status === 'waiting'
            ? 'Состояние сохранено. Ожидание…'
            : step().status === 'running'
              ? 'Шаг выполняется…'
              : '—')
      }}</pre>
    </div>
    @if (step().toolCalls?.length) {
      <details class="step-metadata" [open]="step().status === 'running'">
        <summary>Вызовы инструментов · {{ step().toolCalls!.length }}</summary>
        @for (call of step().toolCalls!; track call.id) {
          <div class="tool-trace-item">
            <strong
              >{{ call.name }} ·
              {{
                call.status === 'done'
                  ? call.isError
                    ? 'ошибка'
                    : call.durationMs !== undefined
                      ? call.durationMs + ' мс'
                      : 'готово'
                  : 'выполняется'
              }}</strong
            >
            @if (call.args) {
              <pre>{{ call.args }}</pre>
            }
            @if (call.output) {
              <pre [class.error-text]="call.isError">{{ call.output }}</pre>
            }
          </div>
        }
      </details>
    }
    @if (step().context) {
      <details class="step-metadata">
        <summary>Контекст шага</summary>
        <pre>{{ step().context }}</pre>
      </details>
    }
    @if (step().instructions) {
      <details class="step-metadata">
        <summary>Инструкция роли</summary>
        <pre>{{ step().instructions }}</pre>
      </details>
    }
    @if (hasConfig()) {
      <details class="step-metadata">
        <summary>Настройки в запуске · v{{ run().revision }}</summary>
        <pre>{{ configText() }}</pre>
      </details>
    }
    @if (step().branch === 'true' || step().branch === 'false') {
      <span class="branch-result">Выбрана ветка: {{ step().branch === 'true' ? 'Да' : 'Нет' }}</span>
    }
    @if (canReplay()) {
      <button class="button secondary replay-step" (click)="replay.emit(step().nodeId)">
        <svg class="icon small"><use href="#i-redo" /></svg>Повторить отсюда
      </button>
      <p class="config-hint">
        Новый запуск использует текущий граф и исходную задачу. Неизменённые результаты до этого шага
        сохраняются; подтверждения запрашиваются заново.
      </p>
    }
  `,
})
export class RunStepComponent {
  readonly step = input.required<RunStep>();
  readonly run = input.required<RunState>();
  readonly canReplay = input(false);
  readonly replay = output<string>();
  duration() {
    const step = this.step();
    return step.reusedFrom
      ? 'сохранённый результат'
      : step.finishedAt
        ? `${((step.finishedAt - step.startedAt) / 1000).toFixed(2)} с`
        : 'в работе';
  }
  hasConfig() {
    const snapshot = this.step().snapshot;
    return Boolean(snapshot && nodeDefinition(snapshot.type).fields.length > 0);
  }
  configText() {
    const snapshot = this.step().snapshot;
    if (!snapshot) return '{}';
    const fields = nodeDefinition(snapshot.type).fields;
    const entries: Array<[string, unknown]> = fields.map((field) => [field.key, snapshot.config[field.key]]);
    if (snapshot.type === 'agent' && snapshot.config.tools.length) {
      entries.push(['tools', snapshot.config.tools]);
    }
    return JSON.stringify(Object.fromEntries(entries), null, 2);
  }
}
