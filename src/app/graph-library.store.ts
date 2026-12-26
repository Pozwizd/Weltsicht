import { afterRenderEffect, inject, Injectable, signal } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { CanvasViewportStore } from './canvas-viewport.store';
import {
  emptyDiagram,
  PublishedEndpoint,
  SavedWorkflow,
  TemplateKind,
  WorkflowRevisionSnapshot,
  WorkflowSchedule,
} from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';
import { RunExecutionStore } from './run-execution.store';
import { runtimeApi } from './runtime-client';
import { SessionStore } from './session.store';

@Injectable()
export class GraphLibraryStore {
  private readonly i18n = inject(I18nService);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly viewport = inject(CanvasViewportStore);
  private readonly runStore = inject(RunExecutionStore);
  private readonly sessionStore = inject(SessionStore);
  private readonly ui = inject(EditorUiStore);
  private readonly editor = inject(CanvasEditorStore);
  private readonly t = (text: string) => this.i18n.t(text);
  private previousFocus: HTMLElement | null = null;
  private savedToOpen: SavedWorkflow | null = null;
  readonly revisions = signal<WorkflowRevisionSnapshot[]>([]);
  readonly revisionsLoading = signal(false);
  readonly restoreBusy = signal(false);
  readonly publishedEndpoints = signal<PublishedEndpoint[]>([]);
  readonly schedules = signal<WorkflowSchedule[]>([]);
  readonly pendingAction = signal<'new' | TemplateKind | 'saved' | null>(null);
  readonly describeOpen = signal(false);
  readonly describePrompt = signal('');
  readonly describeBusy = signal(false);
  readonly describeError = signal('');
  constructor() {
    afterRenderEffect(() => {
      if (!this.pendingAction() && !this.describeOpen()) {
        this.previousFocus?.focus();
        this.previousFocus = null;
      }
    });
  }

  openDescribe(): void {
    this.previousFocus = document.activeElement as HTMLElement | null;
    this.describeError.set('');
    this.describeOpen.set(true);
    this.ui.sidebarOpen.set(false);
  }

  closeDescribe(): void {
    if (this.describeBusy()) return;
    this.describeOpen.set(false);
  }

  requestDiagram(action: 'new' | TemplateKind): void {
    if (this.docStore.nodes().length) {
      this.previousFocus = document.activeElement as HTMLElement | null;
      this.pendingAction.set(action);
    } else this.loadDiagram(action);
  }

  confirmDiagram(): void {
    const action = this.pendingAction();
    if (action === 'saved' && this.savedToOpen) this.openSaved(this.savedToOpen);
    else if (action && action !== 'saved') void this.loadDiagram(action);
    this.pendingAction.set(null);
  }

  private async loadDiagram(action: 'new' | TemplateKind): Promise<void> {
    const locale = this.i18n.locale();
    const graph =
      action === 'new'
        ? emptyDiagram(locale)
        : (await import('../../shared/templates')).templateDiagram(action, locale);
    if (this.viewport.size().w < 600 && (action === 'starter' || action === 'research')) {
      graph.nodes = graph.nodes.map((node, index) => ({ ...node, x: 100, y: 80 + index * 180 }));
    }
    this.docStore.commit(graph);
    this.editor.resetSelection();
    this.revisions.set([]);
    this.ui.sidebarOpen.set(false);
    this.editor.fit();
    this.ui.notify(
      this.t(action === 'new' ? 'Новый граф создан' : 'Структура добавлена. Настройте узлы под свою задачу.'),
    );
  }

  async refreshRuntime(): Promise<void> {
    await this.runStore.refreshRuntime();
    void this.sessionStore.refreshSessions();
    void this.loadPublished();
    void this.loadSchedules();
    if (this.docStore.revision() > 0) void this.loadRevisions(this.docStore.diagram().id);
  }

  async saveGraph(): Promise<SavedWorkflow | undefined> {
    try {
      const saved = await this.runStore.saveWorkflow();
      if (saved) {
        void this.loadRevisions(saved.workflow.id);
      }
      return saved;
    } catch (error) {
      this.ui.notify(error instanceof Error ? error.message : this.t('Не удалось сохранить граф.'));
      return undefined;
    }
  }

  async deleteSavedGraph(id: string): Promise<void> {
    try {
      const current = id === this.docStore.diagram().id;
      await this.runStore.deleteWorkflow(id);
      this.publishedEndpoints.update((all) => all.filter((ep) => ep.workflowId !== id));
      this.schedules.update((all) => all.filter((item) => item.workflowId !== id));
      if (current) {
        this.revisions.set([]);
      }
      this.ui.notify(
        this.t(
          current ? 'Граф удалён из библиотеки. Черновик на холсте сохранён.' : 'Граф удалён из библиотеки.',
        ),
      );
    } catch (error) {
      this.ui.notify(error instanceof Error ? error.message : this.t('Не удалось удалить граф.'));
    }
  }

  requestSaved(saved: SavedWorkflow): void {
    if (saved.workflow.id === this.docStore.diagram().id && !this.docStore.dirty()) return;
    if (this.docStore.dirty() && this.docStore.nodes().length) {
      this.savedToOpen = saved;
      this.previousFocus = document.activeElement as HTMLElement;
      this.pendingAction.set('saved');
    } else this.openSaved(saved);
  }

  private openSaved(saved: SavedWorkflow): void {
    this.docStore.openSaved(saved);
    this.editor.resetSelection();
    this.ui.sidebarOpen.set(false);
    this.editor.fit();
    void this.loadRevisions(saved.workflow.id);
    if (this.runStore.runTab() === 'eval') void this.runStore.refreshEvals();
  }

  async loadRevisions(workflowId = this.docStore.diagram().id): Promise<void> {
    if (!workflowId || this.docStore.revision() <= 0) {
      this.revisions.set([]);
      return;
    }
    this.revisionsLoading.set(true);
    try {
      const list = await runtimeApi.workflowRevisions(workflowId);
      if (this.docStore.diagram().id === workflowId) {
        this.revisions.set(list);
      }
    } catch {
      // Ignore transient revision load error when offline or unsaved.
    } finally {
      this.revisionsLoading.set(false);
    }
  }

  async restoreRevision(targetRev: number): Promise<void> {
    const id = this.docStore.diagram().id;
    this.restoreBusy.set(true);
    try {
      const saved = await runtimeApi.restoreWorkflowRevision(id, targetRev, this.docStore.revision());
      this.docStore.openSaved(saved);
      this.runStore.library.update((all) => [saved, ...all.filter((item) => item.workflow.id !== id)]);
      void this.runStore.refreshTools();
      this.editor.resetSelection();
      await this.loadRevisions(id);
      this.ui.notify(
        `${this.t('Граф восстановлен из версии')} v${targetRev} (${this.t('новая версия')} v${saved.revision}).`,
      );
    } catch (error) {
      this.ui.notify(
        error instanceof Error ? error.message : this.t('Не удалось восстановить версию графа.'),
      );
    } finally {
      this.restoreBusy.set(false);
    }
  }

  async loadPublished(): Promise<void> {
    try {
      this.publishedEndpoints.set(await runtimeApi.published());
    } catch {
      // Ignore transient load error when runtime is offline.
    }
  }

  async loadSchedules(): Promise<void> {
    try {
      this.schedules.set(await runtimeApi.schedules());
    } catch {
      // Ignore transient schedule fetch error when offline.
    }
  }

  openRunner(): void {
    this.runStore.runnerOpen.set(true);
    void this.runStore.refreshRuns();
    setTimeout(() => {
      document.querySelector<HTMLTextAreaElement>('.run-input')?.focus();
    });
  }
}
