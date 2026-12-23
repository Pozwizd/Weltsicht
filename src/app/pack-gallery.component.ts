import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type {
  ConflictStrategy,
  PackImportResult,
  PackItemKind,
  PackPreview,
  PackSummary,
  WeltsichtPack,
} from '../../shared/pack';
import type { WorkflowFragment } from '../../shared/fragments';
import type { CustomCompactionTypeSpec, CustomMemoryTypeSpec, Diagram, SavedWorkflow } from './diagram.model';
import { HUB_DIALOG_STYLES } from './hub-dialog.styles';
import { I18nService } from './i18n.service';
import { api } from './runtime-client';

type Tab = 'gallery' | 'export' | 'import';
type Choice = { key: string; kind: PackItemKind; id: string; title: string };

const KIND_LABELS: Record<PackItemKind, string> = {
  workflow: 'Графы',
  fragment: 'Приёмы',
  memoryType: 'Типы памяти',
  compactionType: 'Типы сжатия',
};
const STATE_LABELS = { new: 'новый', duplicate: 'уже есть', conflict: 'конфликт' };
const ACTION_LABELS = {
  created: 'добавлен',
  renamed: 'переименован',
  overwritten: 'перезаписан',
  skipped: 'пропущен',
  failed: 'ошибка',
};

@Component({
  selector: 'app-pack-gallery',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [HUB_DIALOG_STYLES],
  template: `
    <dialog
      #dialog
      aria-labelledby="packs-title"
      data-testid="pack-gallery"
      (cancel)="$event.preventDefault(); close()"
      (click)="$event.target === dialog ? close() : null"
    >
      <div class="shell">
        <header>
          <div>
            <span class="eyebrow">.WELTSICHT-PACK.JSON</span>
            <h2 id="packs-title">{{ t('Паки архетипов и приёмов') }}</h2>
          </div>
          <button type="button" class="icon-button" [attr.aria-label]="t('Закрыть')" (click)="close()">
            <svg class="icon"><use href="#i-close" /></svg>
          </button>
        </header>

        <div class="body">
          <nav class="row">
            @for (item of tabs; track item.id) {
              <button
                type="button"
                class="button"
                [attr.aria-pressed]="tab() === item.id"
                [class.primary]="tab() === item.id"
                [class.secondary]="tab() !== item.id"
                (click)="open(item.id)"
              >
                {{ t(item.label) }}
              </button>
            }
          </nav>

          @if (tab() === 'gallery') {
            <label
              >{{ t('Поиск')
              }}<input name="search" type="search" [value]="query()" (input)="query.set(text($event))"
            /></label>
            <div class="row">
              @for (name of tags(); track name) {
                <button
                  type="button"
                  class="pill"
                  [class.on]="tag() === name"
                  [attr.aria-pressed]="tag() === name"
                  (click)="tag.set(tag() === name ? '' : name)"
                >
                  {{ name }}
                </button>
              }
            </div>
            <div class="list">
              @for (pack of visible(); track pack.metadata.id) {
                <article class="card" [attr.data-pack]="pack.metadata.id">
                  <span class="row">
                    <strong>{{ pack.metadata.name }}</strong>
                    <span class="pill">{{ sourceLabel(pack.source) }}</span>
                    <span class="muted">v{{ pack.metadata.version }} · {{ pack.metadata.author }}</span>
                  </span>
                  <span>{{ pack.metadata.description }}</span>
                  <span class="muted">{{ countsLabel(pack) }}</span>
                  <span class="row">
                    <button type="button" class="button primary" (click)="openPack(pack.metadata.id)">
                      {{ t('Посмотреть и импортировать') }}
                    </button>
                    <button type="button" class="button secondary" (click)="downloadStored(pack.metadata.id)">
                      {{ t('Скачать файл') }}
                    </button>
                    @if (pack.source !== 'builtin') {
                      <button type="button" class="button danger" (click)="remove(pack.metadata.id)">
                        {{ t(deleting() === pack.metadata.id ? 'Точно удалить?' : 'Удалить') }}
                      </button>
                    }
                  </span>
                </article>
              } @empty {
                <p class="muted">{{ t('Ничего не найдено.') }}</p>
              }
            </div>
          }

          @if (tab() === 'export') {
            <div class="grid">
              <label
                >{{ t('Название')
                }}<input name="pack-name" maxlength="120" [value]="name()" (input)="name.set(text($event))"
              /></label>
              <label
                >{{ t('Автор') }}<input maxlength="120" [value]="author()" (input)="author.set(text($event))"
              /></label>
              <label
                >{{ t('Версия')
                }}<input maxlength="40" [value]="version()" (input)="version.set(text($event))"
              /></label>
              <label
                >{{ t('Теги через запятую') }}<input [value]="tagText()" (input)="tagText.set(text($event))"
              /></label>
              <label class="wide"
                >{{ t('Описание')
                }}<textarea
                  rows="2"
                  maxlength="1000"
                  [value]="description()"
                  (input)="description.set(text($event))"
                ></textarea>
              </label>
            </div>
            <fieldset>
              <legend>{{ t('Что включить') }}</legend>
              <div class="list">
                <label class="check"
                  ><input
                    type="checkbox"
                    [checked]="includeCurrent()"
                    (change)="includeCurrent.set(checked($event))"
                  />{{ t('Текущий граф на холсте') }}: {{ diagram().title }}</label
                >
                @for (choice of choices(); track choice.key) {
                  <label class="check"
                    ><input
                      type="checkbox"
                      [checked]="selected().has(choice.key)"
                      (change)="toggle(choice.key)"
                    /><span class="pill">{{ t(kindLabel(choice.kind)) }}</span> {{ choice.title }}</label
                  >
                }
              </div>
            </fieldset>
            <p class="muted">
              {{
                t(
                  'Ключи и токены вычищаются автоматически, но перед передачей пака проверьте тексты инструкций и память.'
                )
              }}
            </p>
            <div class="row">
              <button
                type="button"
                class="button primary"
                [disabled]="!canExport()"
                (click)="export('download')"
              >
                {{ t('Скачать файл') }}
              </button>
              <button
                type="button"
                class="button secondary"
                [disabled]="!canExport()"
                (click)="export('copy')"
              >
                {{ t('Копировать JSON') }}
              </button>
              <button
                type="button"
                class="button secondary"
                [disabled]="!canExport()"
                (click)="export('save')"
              >
                {{ t('Сохранить в галерею') }}
              </button>
            </div>
            @if (exported()) {
              <label>JSON<textarea readonly rows="6" [value]="exported()"></textarea></label>
            }
          }

          @if (tab() === 'import') {
            <label
              >{{ t('Файл пака')
              }}<input type="file" accept=".json,application/json" (change)="readFile($event)"
            /></label>
            <label
              >{{ t('или вставьте JSON')
              }}<textarea
                name="pack-json"
                rows="5"
                [value]="source()"
                (input)="setSource(text($event))"
              ></textarea>
            </label>
            <div class="row">
              <button
                type="button"
                class="button secondary"
                [disabled]="busy() || !source().trim()"
                (click)="preview()"
              >
                {{ t('Предпросмотр') }}
              </button>
            </div>

            @if (report(); as report) {
              <div class="card" data-testid="pack-preview">
                <h3>{{ report.metadata.name }}</h3>
                <span>{{ report.metadata.description }}</span>
                @for (warning of report.warnings; track warning) {
                  <p class="warning">{{ warning }}</p>
                }
                @for (item of report.items; track item.kind + item.id) {
                  <span class="row">
                    <span class="pill">{{ t(kindLabel(item.kind)) }}</span>
                    <span>{{ item.title }}</span>
                    <span class="pill" [class.err]="item.state === 'conflict'">{{
                      t(stateLabel(item.state))
                    }}</span>
                    @if (item.sameTitle) {
                      <span class="muted">{{ t('есть элемент с таким же названием') }}</span>
                    }
                  </span>
                }
                <div class="grid">
                  <label
                    >{{ t('При конфликте')
                    }}<select (change)="conflict.set(strategy($event))">
                      <option value="skip" [selected]="conflict() === 'skip'">{{ t('Пропустить') }}</option>
                      <option value="rename" [selected]="conflict() === 'rename'">
                        {{ t('Добавить под новым именем') }}
                      </option>
                      <option value="overwrite" [selected]="conflict() === 'overwrite'">
                        {{ t('Перезаписать') }}
                      </option>
                    </select></label
                  >
                  <label class="check"
                    ><input
                      type="checkbox"
                      [checked]="keepInLibrary()"
                      (change)="keepInLibrary.set(checked($event))"
                    />{{ t('Сохранить пак в галерее') }}</label
                  >
                </div>
                <div class="row">
                  <button type="button" class="button primary" [disabled]="busy()" (click)="importPack()">
                    {{ t('Импортировать') }}
                  </button>
                </div>
              </div>
            }
            @if (result(); as result) {
              <div class="card" data-testid="pack-result">
                <h3>{{ t('Импорт завершён') }}</h3>
                @for (item of result.items; track item.kind + item.id) {
                  <span class="row">
                    <span class="pill" [class.err]="item.action === 'failed'">{{
                      t(actionLabel(item.action))
                    }}</span>
                    <span>{{ item.title }}</span>
                    <span class="muted">{{ item.error }}</span>
                  </span>
                }
              </div>
            }
          }

          @if (error()) {
            <p class="error" role="alert">{{ error() }}</p>
          }
          @if (notice()) {
            <p class="muted" role="status">{{ notice() }}</p>
          }
        </div>
      </div>
    </dialog>
  `,
})
export class PackGalleryComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly diagram = input.required<Diagram>();
  readonly workflows = input.required<SavedWorkflow[]>();
  readonly fragments = input.required<WorkflowFragment[]>();
  readonly memoryTypes = input.required<CustomMemoryTypeSpec[]>();
  readonly compactionTypes = input.required<CustomCompactionTypeSpec[]>();
  readonly imported = output<void>();
  readonly closed = output<void>();

  readonly tabs: { id: Tab; label: string }[] = [
    { id: 'gallery', label: 'Галерея' },
    { id: 'export', label: 'Экспорт' },
    { id: 'import', label: 'Импорт' },
  ];
  readonly tab = signal<Tab>('gallery');
  readonly packs = signal<PackSummary[]>([]);
  readonly query = signal('');
  readonly tag = signal('');
  readonly deleting = signal('');
  readonly name = signal('');
  readonly author = signal('');
  readonly version = signal('1.0.0');
  readonly tagText = signal('');
  readonly description = signal('');
  readonly includeCurrent = signal(true);
  readonly selected = signal(new Set<string>());
  readonly exported = signal('');
  readonly source = signal('');
  readonly report = signal<PackPreview | null>(null);
  readonly result = signal<PackImportResult | null>(null);
  readonly conflict = signal<ConflictStrategy>('skip');
  readonly keepInLibrary = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');

  readonly tags = computed(() => [...new Set(this.packs().flatMap((pack) => pack.metadata.tags))].sort());
  readonly visible = computed(() => {
    const query = this.query().trim().toLowerCase();
    return this.packs().filter(
      (pack) =>
        (!this.tag() || pack.metadata.tags.includes(this.tag())) &&
        [pack.metadata.name, pack.metadata.description, pack.metadata.author, ...pack.metadata.tags]
          .join(' ')
          .toLowerCase()
          .includes(query)
    );
  });
  readonly choices = computed<Choice[]>(() => {
    const choice = (kind: PackItemKind, id: string, title: string) => ({
      key: `${kind}:${id}`,
      kind,
      id,
      title,
    });
    return [
      ...this.workflows()
        .filter((item) => item.workflow.id !== this.diagram().id)
        .map((item) => choice('workflow', item.workflow.id, item.workflow.title)),
      ...this.fragments().map((item) => choice('fragment', item.id, item.title)),
      ...this.memoryTypes().map((item) => choice('memoryType', item.id, item.name)),
      ...this.compactionTypes().map((item) => choice('compactionType', item.id, item.name)),
    ];
  });
  readonly canExport = computed(
    () => !this.busy() && !!this.name().trim() && (this.includeCurrent() || this.selected().size > 0)
  );

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => {
      this.name.set(this.diagram().title.slice(0, 120));
      this.dialog().nativeElement.showModal();
      void this.load();
    });
  }

  close(): void {
    if (this.busy()) return;
    this.dialog().nativeElement.close();
    this.closed.emit();
  }

  open(tab: Tab): void {
    this.tab.set(tab);
    this.error.set('');
    this.notice.set('');
    if (tab === 'gallery') void this.load();
  }

  async load(): Promise<void> {
    try {
      this.packs.set(await api<PackSummary[]>('/packs'));
    } catch (error) {
      this.fail(error);
    }
  }

  async openPack(id: string): Promise<void> {
    await this.run(async () => {
      const pack = await api<WeltsichtPack>(`/packs/${encodeURIComponent(id)}`);
      this.setSource(JSON.stringify(pack, null, 2));
      this.tab.set('import');
      this.keepInLibrary.set(false);
      await this.loadPreview();
    });
  }

  async downloadStored(id: string): Promise<void> {
    await this.run(async () => {
      this.download(await api<WeltsichtPack>(`/packs/${encodeURIComponent(id)}`));
    });
  }

  async remove(id: string): Promise<void> {
    if (this.deleting() !== id) {
      this.deleting.set(id);
      return;
    }
    await this.run(async () => {
      await api(`/packs/${encodeURIComponent(id)}`, { method: 'DELETE' });
      this.deleting.set('');
      await this.load();
    });
  }

  toggle(key: string): void {
    this.selected.update((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  async export(mode: 'download' | 'copy' | 'save'): Promise<void> {
    await this.run(async () => {
      const ids = (kind: PackItemKind) =>
        this.choices()
          .filter((item) => item.kind === kind && this.selected().has(item.key))
          .map((item) => item.id);
      const { pack, redactions } = await api<{ pack: WeltsichtPack; redactions: number }>('/packs/export', {
        method: 'POST',
        body: JSON.stringify({
          metadata: {
            name: this.name(),
            author: this.author(),
            version: this.version(),
            description: this.description(),
            tags: this.tagText()
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean),
          },
          ...(this.includeCurrent() ? { graph: this.diagram() } : {}),
          workflowIds: ids('workflow'),
          fragmentIds: ids('fragment'),
          memoryTypeIds: ids('memoryType'),
          compactionTypeIds: ids('compactionType'),
        }),
      });
      if (mode === 'download') this.download(pack);
      if (mode === 'save') await api('/packs', { method: 'POST', body: JSON.stringify({ pack }) });
      if (mode === 'copy') {
        const json = JSON.stringify(pack, null, 2);
        try {
          await navigator.clipboard.writeText(json);
        } catch {
          this.exported.set(json);
        }
      }
      this.notice.set(`${this.t('Пак готов. Удалено секретов')}: ${redactions}`);
    });
  }

  setSource(value: string): void {
    this.source.set(value);
    this.report.set(null);
    this.result.set(null);
  }

  async readFile(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    if (file.size > 2_000_000) {
      this.error.set(this.t('Пак превышает 2 МБ.'));
      return;
    }
    this.setSource(await file.text());
    await this.preview();
  }

  async preview(): Promise<void> {
    await this.run(() => this.loadPreview());
  }

  async importPack(): Promise<void> {
    await this.run(async () => {
      const result = await api<PackImportResult>('/packs/import', {
        method: 'POST',
        body: JSON.stringify({
          pack: this.parsed(),
          conflict: this.conflict(),
          saveToLibrary: this.keepInLibrary(),
        }),
      });
      this.result.set(result);
      this.report.set(null);
      this.imported.emit();
    });
  }

  countsLabel(pack: PackSummary): string {
    return (Object.keys(KIND_LABELS) as PackItemKind[])
      .filter((kind) => pack.counts[kind])
      .map((kind) => `${this.t(KIND_LABELS[kind])}: ${pack.counts[kind]}`)
      .join(' · ');
  }

  sourceLabel(source: PackSummary['source']): string {
    return this.t(source === 'builtin' ? 'встроенный' : source === 'saved' ? 'сохранён' : 'импортирован');
  }

  kindLabel(kind: PackItemKind): string {
    return KIND_LABELS[kind];
  }

  stateLabel(state: keyof typeof STATE_LABELS): string {
    return STATE_LABELS[state];
  }

  actionLabel(action: keyof typeof ACTION_LABELS): string {
    return ACTION_LABELS[action];
  }

  text(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  strategy(event: Event): ConflictStrategy {
    const value = this.text(event);
    return value === 'rename' || value === 'overwrite' ? value : 'skip';
  }

  private parsed(): unknown {
    try {
      return JSON.parse(this.source());
    } catch {
      throw new Error(this.t('Некорректный JSON.'));
    }
  }

  private async loadPreview(): Promise<void> {
    this.result.set(null);
    this.report.set(
      await api<PackPreview>('/packs/preview', {
        method: 'POST',
        body: JSON.stringify({ pack: this.parsed() }),
      })
    );
  }

  private download(pack: WeltsichtPack): void {
    const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    const slug = pack.metadata.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'pack';
    link.href = url;
    link.download = `${slug}.weltsicht-pack.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private fail(error: unknown): void {
    this.error.set(error instanceof Error ? error.message : this.t('Ошибка'));
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await action();
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }
}
