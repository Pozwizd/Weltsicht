import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  COLORS,
  localizeColors,
  MAX_MEMORY_PUSH_TOKENS,
  MEMORY_SLOTS,
  requiresMemoryConnection,
  type CustomCompactionTypeSpec,
  type CustomMemoryTypeSpec,
  type MemoryBackend,
  type MemoryConnectionStatus,
  type MemorySlot,
  type NodeColor,
  type SavedWorkflow,
} from './diagram.model';
import { I18nService } from './i18n.service';

const BACKEND_OPTIONS: { value: MemoryBackend; label: string }[] = [
  { value: 'http_webhook', label: 'HTTP Webhook / Custom API (подключение)' },
  { value: 'markdown_inline', label: 'Markdown / Inline (без подключения)' },
  { value: 'markdown_file', label: 'Markdown файл (SOUL.md / AGENTS.md)' },
  { value: 'sqlite_local', label: 'State & Ledger SQLite (без подключения)' },
  { value: 'markdown_wiki', label: 'Living Wiki (.md граф)' },
  { value: 'local_bm25', label: 'BM25 RAG (локальный поиск)' },
  { value: 'local_experiential', label: 'Локальный банк опыта SQLite' },
  { value: 'postgres', label: 'PostgreSQL (через HTTP-шлюз)' },
  { value: 'qdrant', label: 'Qdrant RAG (через HTTP-шлюз)' },
  { value: 'pgvector', label: 'pgvector RAG (через HTTP-шлюз)' },
  { value: 'hindsight', label: 'Hindsight (подключение)' },
  { value: 'graphiti', label: 'Graphiti (подключение)' },
];

const STRATEGY_OPTIONS: { value: CustomCompactionTypeSpec['strategy']; label: string }[] = [
  { value: 'custom_prompt', label: 'Свой промпт суммаризации' },
  { value: 'structured_memory', label: 'Структурированная память (секции)' },
  { value: 'prune_tools', label: 'Свернуть выводы инструментов' },
  { value: 'default', label: 'Стандартная модельная (Pi Durable)' },
  { value: 'workflow', label: 'Отдельный граф-компрессор' },
];

const SLOT_OPTIONS: { id: MemorySlot; label: string }[] = [
  { id: 'onCycleBoot', label: 'onCycleBoot · Шапка старта' },
  { id: 'onBeforeStep', label: 'onBeforeStep · Push перед шагом' },
  { id: 'stepTools', label: 'stepTools · Pull инструменты' },
  { id: 'onAfterStep', label: 'onAfterStep · Запись после шага' },
  { id: 'onCycleComplete', label: 'onCycleComplete · Выход из цикла' },
];

@Component({
  selector: 'app-custom-type-builder',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: block;
      }
      .ctb-dialog {
        width: 580px;
        max-width: calc(100vw - 24px);
        max-height: calc(100dvh - 36px);
        padding: 0;
        border: 1px solid #486b5e;
        border-radius: 14px;
        background: #17231e;
        color: #e2ecdb;
        box-shadow: 0 20px 80px #0009;
        overflow: hidden;
      }
      .ctb-dialog::backdrop {
        background: #08100bd4;
        backdrop-filter: blur(5px);
      }
      .ctb-shell {
        display: flex;
        flex-direction: column;
        max-height: calc(100dvh - 38px);
      }
      .ctb-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 15px 18px;
        border-bottom: 1px solid #2e453b;
      }
      .ctb-header h2 {
        margin: 2px 0 0;
        font-size: 17px;
      }
      .ctb-eyebrow {
        font-size: 10px;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #8bb8a7;
      }
      .ctb-body {
        padding: 16px 18px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 11px;
      }
      .ctb-row {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
      }
      .ctb-row-3 {
        display: grid;
        grid-template-columns: 1fr 1fr 1fr;
        gap: 10px;
      }
      .ctb-field {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 12px;
        color: #bfd4c9;
      }
      .ctb-field input,
      .ctb-field select,
      .ctb-field textarea {
        padding: 7px 9px;
        border: 1px solid #355046;
        border-radius: 7px;
        background: #101915;
        color: #e7efe9;
        font-size: 13px;
        font-family: inherit;
      }
      .ctb-colors {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
      }
      .ctb-color {
        width: 24px;
        height: 24px;
        border-radius: 99px;
        border: 2px solid transparent;
        cursor: pointer;
      }
      .ctb-color.active {
        border-color: #ffffff;
        box-shadow: 0 0 0 2px #2c4a3f;
      }
      .ctb-slots {
        display: flex;
        flex-direction: column;
        gap: 5px;
        padding: 8px 10px;
        border: 1px solid #2c4239;
        border-radius: 8px;
        background: #111b17;
      }
      .ctb-slot {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 12px;
      }
      .ctb-error {
        margin: 0;
        padding: 8px 10px;
        border-radius: 7px;
        background: #472027;
        color: #f3b3bb;
        font-size: 12px;
      }
      .ctb-footer {
        display: flex;
        justify-content: flex-end;
        flex-wrap: wrap;
        gap: 8px;
        padding: 12px 18px;
        border-top: 1px solid #2e453b;
        background: #141f1b;
      }
      .ctb-btn {
        padding: 7px 13px;
        border-radius: 7px;
        border: 1px solid #3d5d51;
        background: #1d2d27;
        color: #e2ecdb;
        font-size: 13px;
        cursor: pointer;
      }
      .ctb-btn.primary {
        border-color: #5ca885;
        background: #2b634b;
        color: #ffffff;
        font-weight: 600;
      }
      .ctb-btn:disabled {
        opacity: 0.5;
        cursor: default;
      }
    `,
  ],
  template: `
    <dialog
      class="ctb-dialog"
      #dialogRef
      (close)="closed.emit()"
      (cancel)="$event.preventDefault(); closed.emit()"
    >
      <form class="ctb-shell" (submit)="submit(false, $event)">
        <div class="ctb-header">
          <div>
            <span class="ctb-eyebrow">{{
              t(mode() === 'memory' ? 'Конструктор типа памяти' : 'Конструктор политики сжатия')
            }}</span>
            <h2>
              @if (mode() === 'memory') {
                {{ t(initialMemory() ? 'Изменить тип памяти' : 'Новый тип памяти') }}
              } @else {
                {{ t(initialCompaction() ? 'Изменить тип сжатия' : 'Новый тип сжатия') }}
              }
            </h2>
          </div>
          <button type="button" class="ctb-btn" (click)="closed.emit()">{{ t('Закрыть') }}</button>
        </div>

        <div class="ctb-body">
          @if (error()) {
            <p class="ctb-error">{{ error() }}</p>
          }

          <div class="ctb-row">
            <label class="ctb-field">
              {{ t('Название типа') }}
              <input
                [attr.aria-label]="t('Название типа')"
                maxlength="80"
                required
                [value]="name()"
                (input)="name.set(val($event))"
                [placeholder]="
                  t(mode() === 'memory' ? 'Например: Zep Webhook' : 'Например: Строгий ресёрч-компрессор')
                "
              />
            </label>
            <label class="ctb-field">
              {{ t('Краткое описание') }}
              <input
                [attr.aria-label]="t('Описание типа')"
                maxlength="240"
                [value]="description()"
                (input)="description.set(val($event))"
                [placeholder]="t('Зачем нужен этот модуль')"
              />
            </label>
          </div>

          <div class="ctb-field">
            {{ t('Цвет на холсте') }}
            <div class="ctb-colors">
              @for (c of colors(); track c.id) {
                <button
                  type="button"
                  class="ctb-color"
                  [class.active]="color() === c.id"
                  [style.background]="c.hex"
                  [title]="c.name"
                  (click)="color.set(c.id)"
                ></button>
              }
            </div>
          </div>

          @if (mode() === 'memory') {
            <div class="ctb-row">
              <label class="ctb-field">
                {{ t('Бэкенд памяти') }}
                <select [attr.aria-label]="t('Бэкенд памяти')" (change)="backend.set($any(val($event)))">
                  @for (opt of backendOptions(); track opt.value) {
                    <option [value]="opt.value" [selected]="backend() === opt.value">{{ opt.label }}</option>
                  }
                </select>
              </label>
              <label class="ctb-field">
                {{ t('Лимит Push') }} (0..{{ maxPushTokens }} {{ t('ток.') }})
                <input
                  type="number"
                  min="0"
                  [max]="maxPushTokens"
                  [value]="pushTokens()"
                  (input)="pushTokens.set(num($event, 400))"
                />
              </label>
            </div>

            <div class="ctb-row">
              @if (needsConnection(backend())) {
                <label class="ctb-field">
                  {{ t('ID подключения (из «Подключений памяти»)') }}
                  <input
                    [attr.aria-label]="t('ID подключения')"
                    maxlength="80"
                    [value]="connectionId()"
                    (input)="connectionId.set(val($event))"
                    [placeholder]="t('Например: my-webhook')"
                  />
                </label>
              } @else {
                <label class="ctb-field">
                  {{ t('Сырой журнал шагов (raw_events)') }}
                  <select [attr.aria-label]="t('Сырой журнал')" (change)="rawLedger.set($any(val($event)))">
                    <option value="on" [selected]="rawLedger() === 'on'">
                      {{ t('Да — записывать raw_events') }}
                    </option>
                    <option value="off" [selected]="rawLedger() === 'off'">
                      {{ t('Нет — только стейт') }}
                    </option>
                  </select>
                </label>
              }
              <label class="ctb-field">
                {{ t('Путь / коллекция / namespace') }}
                <input
                  [attr.aria-label]="t('Путь или коллекция')"
                  maxlength="120"
                  [value]="sourcePath()"
                  (input)="sourcePath.set(val($event))"
                  [placeholder]="t('team/core или wiki-dir')"
                />
              </label>
            </div>

            <label class="ctb-field">
              {{ t('Поток записи') }}
              <select [attr.aria-label]="t('Поток записи')" (change)="streamScope.set($any(val($event)))">
                <option value="dialogue" [selected]="streamScope() === 'dialogue'">
                  {{ t('Диалог и рабочий ход') }}
                </option>
                <option value="repo_docs" [selected]="streamScope() === 'repo_docs'">
                  {{ t('Документация и репозиторий') }}
                </option>
                <option value="user_profile" [selected]="streamScope() === 'user_profile'">
                  {{ t('Профиль пользователя') }}
                </option>
              </select>
            </label>

            <div class="ctb-field">
              {{ t('Слоты жизненного цикла по умолчанию') }}
              <div class="ctb-slots">
                @for (slot of slotOptions(); track slot.id) {
                  <label class="ctb-slot">
                    <input
                      type="checkbox"
                      [checked]="defaultSlots().includes(slot.id)"
                      (change)="toggleSlot(slot.id, checked($event))"
                    />
                    <span>{{ slot.label }}</span>
                  </label>
                }
              </div>
            </div>

            <label class="ctb-field">
              {{ t('Шаблон / правила модуля памяти') }}
              <textarea
                rows="3"
                maxlength="20000"
                [value]="text()"
                (input)="text.set(val($event))"
                [placeholder]="t('# Системный конспект или правило для памяти')"
              ></textarea>
            </label>
          } @else {
            <div class="ctb-row">
              <label class="ctb-field">
                {{ t('Стратегия сжатия') }}
                <select [attr.aria-label]="t('Стратегия сжатия')" (change)="strategy.set($any(val($event)))">
                  @for (opt of strategyOptions(); track opt.value) {
                    <option [value]="opt.value" [selected]="strategy() === opt.value">{{ opt.label }}</option>
                  }
                </select>
              </label>
              <label class="ctb-field">
                {{ t('Сброс в память до сжатия') }}
                <select
                  [attr.aria-label]="t('Сброс в память')"
                  (change)="flushToMemory.set($any(val($event)))"
                >
                  <option value="on" [selected]="flushToMemory() === 'on'">
                    {{ t('Да — сохранить факты в память (Pre-Flush)') }}
                  </option>
                  <option value="off" [selected]="flushToMemory() === 'off'">
                    {{ t('Нет — только сжать контекст') }}
                  </option>
                </select>
              </label>
            </div>

            <div class="ctb-row-3">
              <label class="ctb-field">
                Reserve ({{ t('ток.') }})
                <input
                  aria-label="Reserve tokens"
                  type="number"
                  min="1000"
                  max="200000"
                  [value]="reserveTokens()"
                  (input)="reserveTokens.set(num($event, 16384))"
                />
              </label>
              <label class="ctb-field">
                KeepRecent ({{ t('ток.') }})
                <input
                  aria-label="Keep recent tokens"
                  type="number"
                  min="500"
                  max="100000"
                  [value]="keepRecentTokens()"
                  (input)="keepRecentTokens.set(num($event, 20000))"
                />
              </label>
              <label class="ctb-field">
                {{ t('Фон (0=выкл)') }}
                <input
                  aria-label="Background tokens"
                  type="number"
                  min="0"
                  max="200000"
                  [value]="backgroundTokens()"
                  (input)="backgroundTokens.set(num($event, 0))"
                />
              </label>
            </div>

            @if (strategy() === 'workflow') {
              <label class="ctb-field">
                {{ t('ID графа-компрессора') }}
                <input
                  [attr.aria-label]="t('ID графа-компрессора')"
                  maxlength="100"
                  [value]="compactionWorkflowId()"
                  (input)="compactionWorkflowId.set(val($event))"
                  [placeholder]="t('ID сохранённого графа')"
                />
              </label>
            }

            <label class="ctb-field">
              {{ t('Промпт или правила сжатия') }}
              <textarea
                [attr.aria-label]="t('Промпт сжатия')"
                rows="3"
                maxlength="20000"
                [value]="text()"
                (input)="text.set(val($event))"
                [placeholder]="t('Оставь ключевые решения, факты и открытые задачи...')"
              ></textarea>
            </label>
          }
        </div>

        <div class="ctb-footer">
          <button type="button" class="ctb-btn" (click)="closed.emit()">{{ t('Отмена') }}</button>
          <button type="submit" class="ctb-btn" [disabled]="busy()">{{ t('Сохранить в палитру') }}</button>
          <button type="button" class="ctb-btn primary" [disabled]="busy()" (click)="submit(true, $event)">
            {{ t('Сохранить и на холст') }}
          </button>
        </div>
      </form>
    </dialog>
  `,
})
export class CustomTypeBuilderComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);

  readonly mode = input.required<'memory' | 'compaction'>();
  readonly initialMemory = input<CustomMemoryTypeSpec | null>(null);
  readonly initialCompaction = input<CustomCompactionTypeSpec | null>(null);
  readonly memoryConnections = input<MemoryConnectionStatus[]>([]);
  readonly savedWorkflows = input<SavedWorkflow[]>([]);
  readonly busy = input(false);
  readonly error = input('');

  readonly saveMemory = output<{ spec: CustomMemoryTypeSpec; placeOnCanvas: boolean }>();
  readonly saveCompaction = output<{ spec: CustomCompactionTypeSpec; placeOnCanvas: boolean }>();
  readonly closed = output<void>();

  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('dialogRef');

  readonly colors = computed(() => localizeColors(this.i18n.locale()));
  readonly backendOptions = computed(() =>
    BACKEND_OPTIONS.map((opt) => ({ value: opt.value, label: this.t(opt.label) }))
  );
  readonly strategyOptions = computed(() =>
    STRATEGY_OPTIONS.map((opt) => ({ value: opt.value, label: this.t(opt.label) }))
  );
  readonly slotOptions = computed(() =>
    SLOT_OPTIONS.map((opt) => ({ id: opt.id, label: this.t(opt.label) }))
  );
  readonly maxPushTokens = MAX_MEMORY_PUSH_TOKENS;
  readonly needsConnection = requiresMemoryConnection;

  readonly editId = signal('');
  readonly name = signal('');
  readonly description = signal('');
  readonly color = signal<NodeColor>('blue');
  readonly backend = signal<MemoryBackend>('http_webhook');
  readonly connectionId = signal('');
  readonly sourcePath = signal('');
  readonly defaultSlots = signal<MemorySlot[]>(['onBeforeStep', 'stepTools', 'onCycleComplete']);
  readonly pushTokens = signal(400);
  readonly rawLedger = signal<'on' | 'off'>('on');
  readonly streamScope = signal<'dialogue' | 'repo_docs' | 'user_profile'>('dialogue');
  readonly text = signal('');

  readonly strategy = signal<CustomCompactionTypeSpec['strategy']>('custom_prompt');
  readonly reserveTokens = signal(16384);
  readonly keepRecentTokens = signal(20000);
  readonly backgroundTokens = signal(0);
  readonly flushToMemory = signal<'on' | 'off'>('on');
  readonly compactionWorkflowId = signal('');

  constructor() {
    afterNextRender(() => {
      const dialog = this.dialogRef()?.nativeElement;
      if (dialog && !dialog.open) dialog.showModal();
    });
    effect(() => {
      const m = this.mode();
      const mem = this.initialMemory();
      const comp = this.initialCompaction();
      if (m === 'memory') {
        if (mem) {
          this.editId.set(mem.id);
          this.name.set(mem.name);
          this.description.set(mem.description);
          this.color.set(mem.color);
          this.backend.set(mem.backend);
          this.connectionId.set(mem.connectionId);
          this.sourcePath.set(mem.sourcePath);
          this.defaultSlots.set([...mem.defaultSlots]);
          this.pushTokens.set(mem.pushTokens);
          this.rawLedger.set(mem.rawLedger);
          this.streamScope.set(mem.streamScope);
          this.text.set(mem.templateText);
        } else {
          this.editId.set('');
          this.name.set('');
          this.description.set('');
          this.color.set('blue');
          this.backend.set('http_webhook');
          this.connectionId.set(this.memoryConnections()[0]?.id ?? '');
          this.sourcePath.set('');
          this.defaultSlots.set(['onBeforeStep', 'stepTools', 'onCycleComplete']);
          this.pushTokens.set(400);
          this.rawLedger.set('on');
          this.streamScope.set('dialogue');
          this.text.set('');
        }
      } else {
        if (comp) {
          this.editId.set(comp.id);
          this.name.set(comp.name);
          this.description.set(comp.description);
          this.color.set(comp.color);
          this.strategy.set(comp.strategy);
          this.reserveTokens.set(comp.reserveTokens);
          this.keepRecentTokens.set(comp.keepRecentTokens);
          this.backgroundTokens.set(comp.backgroundTokens);
          this.flushToMemory.set(comp.flushToMemory);
          this.compactionWorkflowId.set(comp.compactionWorkflowId);
          this.text.set(comp.promptText);
        } else {
          this.editId.set('');
          this.name.set('');
          this.description.set('');
          this.color.set('rose');
          this.strategy.set('custom_prompt');
          this.reserveTokens.set(16384);
          this.keepRecentTokens.set(20000);
          this.backgroundTokens.set(0);
          this.flushToMemory.set('on');
          this.compactionWorkflowId.set('');
          this.text.set(this.t('Сожми историю диалога, сохранив ключевые решения, факты и открытые задачи.'));
        }
      }
    });
  }

  val(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  num(event: Event, fallback: number): number {
    const n = Math.round(Number(this.val(event)));
    return Number.isFinite(n) ? n : fallback;
  }

  checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  toggleSlot(slot: MemorySlot, enabled: boolean): void {
    const next = new Set(this.defaultSlots());
    if (enabled) next.add(slot);
    else next.delete(slot);
    this.defaultSlots.set(MEMORY_SLOTS.filter((item) => next.has(item)));
  }

  submit(placeOnCanvas: boolean, event: Event): void {
    event.preventDefault();
    const now = Date.now();
    const id = this.editId() || crypto.randomUUID();
    if (this.mode() === 'memory') {
      this.saveMemory.emit({
        placeOnCanvas,
        spec: {
          id,
          name: this.name().trim(),
          description: this.description().trim(),
          color: this.color(),
          backend: this.backend(),
          connectionId: this.connectionId().trim(),
          sourcePath: this.sourcePath().trim(),
          defaultSlots: this.defaultSlots(),
          pushTokens: this.pushTokens(),
          rawLedger: this.rawLedger(),
          streamScope: this.streamScope(),
          templateText: this.text(),
          createdAt: this.initialMemory()?.createdAt ?? now,
          updatedAt: now,
        },
      });
    } else {
      this.saveCompaction.emit({
        placeOnCanvas,
        spec: {
          id,
          name: this.name().trim(),
          description: this.description().trim(),
          color: this.color(),
          strategy: this.strategy(),
          reserveTokens: this.reserveTokens(),
          keepRecentTokens: this.keepRecentTokens(),
          backgroundTokens: this.backgroundTokens(),
          flushToMemory: this.flushToMemory(),
          compactionWorkflowId: this.compactionWorkflowId().trim(),
          promptText: this.text(),
          createdAt: this.initialCompaction()?.createdAt ?? now,
          updatedAt: now,
        },
      });
    }
  }
}
