import { inject, Injectable, signal } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { CustomCompactionTypeSpec, CustomMemoryTypeSpec, ExternalMemoryBackend } from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { I18nService } from './i18n.service';
import { RunExecutionStore } from './run-execution.store';

@Injectable()
export class MemoryDialogsStore {
  private readonly i18n = inject(I18nService);
  private readonly runStore = inject(RunExecutionStore);
  private readonly ui = inject(EditorUiStore);
  private readonly editor = inject(CanvasEditorStore);
  private readonly t = (text: string) => this.i18n.t(text);
  readonly memoryConnectionsOpen = signal(false);
  readonly memoryConnectionsInitialId = signal<string | undefined>(undefined);
  readonly memoryConnectionsInitialBackend = signal<ExternalMemoryBackend | undefined>(undefined);
  readonly memoryConnectionsBusy = signal(false);
  readonly memoryConnectionsError = signal('');
  readonly customBuilderOpen = signal(false);
  readonly customBuilderMode = signal<'memory' | 'compaction'>('memory');
  readonly customBuilderEditMemory = signal<CustomMemoryTypeSpec | null>(null);
  readonly customBuilderEditCompaction = signal<CustomCompactionTypeSpec | null>(null);
  readonly customBuilderBusy = signal(false);
  readonly customBuilderError = signal('');
  isMemoryConnectionReady(connectionId: string, backend: ExternalMemoryBackend): boolean {
    return this.runStore
      .memoryConnections()
      .some((item) => item.id === connectionId && item.configured && item.backend === backend);
  }

  openMemoryConnections(initialId?: string, initialBackend?: ExternalMemoryBackend): void {
    this.memoryConnectionsError.set('');
    this.memoryConnectionsInitialId.set(initialId);
    this.memoryConnectionsInitialBackend.set(initialBackend);
    this.memoryConnectionsOpen.set(true);
  }

  closeMemoryConnections(): void {
    this.memoryConnectionsOpen.set(false);
    this.memoryConnectionsInitialId.set(undefined);
    this.memoryConnectionsInitialBackend.set(undefined);
  }

  async saveMemoryConnection(event: {
    id: string;
    backend: ExternalMemoryBackend;
    url: string;
    namespace?: string;
    secret?: string;
  }): Promise<void> {
    this.memoryConnectionsBusy.set(true);
    this.memoryConnectionsError.set('');
    try {
      const { id, ...payload } = event;
      await this.runStore.saveMemoryConnection(id, payload);
      this.ui.notify(`${this.t('Подключение памяти')} «${id}» (${event.backend}) ${this.t('сохранено.')}`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : this.t('Не удалось сохранить подключение памяти.');
      this.memoryConnectionsError.set(message);
      this.ui.notify(message);
    } finally {
      this.memoryConnectionsBusy.set(false);
    }
  }

  openCustomBuilder(
    mode: 'memory' | 'compaction',
    editItem?: CustomMemoryTypeSpec | CustomCompactionTypeSpec,
  ): void {
    this.customBuilderError.set('');
    this.customBuilderMode.set(mode);
    this.customBuilderEditMemory.set(mode === 'memory' ? ((editItem as CustomMemoryTypeSpec) ?? null) : null);
    this.customBuilderEditCompaction.set(
      mode === 'compaction' ? ((editItem as CustomCompactionTypeSpec) ?? null) : null,
    );
    this.customBuilderOpen.set(true);
  }

  closeCustomBuilder(): void {
    this.customBuilderOpen.set(false);
    this.customBuilderError.set('');
    this.customBuilderEditMemory.set(null);
    this.customBuilderEditCompaction.set(null);
  }

  async saveCustomMemory(event: { spec: CustomMemoryTypeSpec; placeOnCanvas: boolean }): Promise<void> {
    this.customBuilderBusy.set(true);
    this.customBuilderError.set('');
    try {
      const saved = await this.runStore.saveCustomMemoryType(event.spec);
      this.closeCustomBuilder();
      if (event.placeOnCanvas) {
        this.editor.addCustomMemory(saved);
      } else {
        this.ui.notify(`${this.t('Тип памяти')} «${saved.name}» ${this.t('сохранён в палитру.')}`);
      }
    } catch (error) {
      this.customBuilderError.set(
        error instanceof Error ? error.message : this.t('Не удалось сохранить пользовательский тип памяти.'),
      );
    } finally {
      this.customBuilderBusy.set(false);
    }
  }

  async saveCustomCompaction(event: {
    spec: CustomCompactionTypeSpec;
    placeOnCanvas: boolean;
  }): Promise<void> {
    this.customBuilderBusy.set(true);
    this.customBuilderError.set('');
    try {
      const saved = await this.runStore.saveCustomCompactionType(event.spec);
      this.closeCustomBuilder();
      if (event.placeOnCanvas) {
        this.editor.addCustomCompaction(saved);
      } else {
        this.ui.notify(`${this.t('Тип сжатия')} «${saved.name}» ${this.t('сохранён в палитру.')}`);
      }
    } catch (error) {
      this.customBuilderError.set(
        error instanceof Error ? error.message : this.t('Не удалось сохранить пользовательский тип сжатия.'),
      );
    } finally {
      this.customBuilderBusy.set(false);
    }
  }

  async deleteCustomMemory(id: string, event: Event): Promise<void> {
    event.stopPropagation();
    await this.runStore.deleteCustomMemoryType(id).catch(() => undefined);
  }

  async deleteCustomCompaction(id: string, event: Event): Promise<void> {
    event.stopPropagation();
    await this.runStore.deleteCustomCompactionType(id).catch(() => undefined);
  }

  async deleteMemoryConnection(id: string): Promise<void> {
    this.memoryConnectionsBusy.set(true);
    this.memoryConnectionsError.set('');
    try {
      await this.runStore.deleteMemoryConnection(id);
      this.ui.notify(`${this.t('Подключение памяти')} «${id}» ${this.t('удалено.')}`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : this.t('Не удалось удалить подключение памяти.');
      this.memoryConnectionsError.set(message);
      this.ui.notify(message);
    } finally {
      this.memoryConnectionsBusy.set(false);
    }
  }
}
