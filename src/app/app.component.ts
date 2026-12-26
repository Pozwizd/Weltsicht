import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  effect,
  HostListener,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CanvasConnectionsStore } from './canvas-connections.store';
import { CanvasEditorStore } from './canvas-editor.store';
import { CanvasMenuComponent } from './canvas-menu.component';
import { CanvasMenuStore } from './canvas-menu.store';
import { CanvasViewportStore } from './canvas-viewport.store';
import { ChannelsPanelComponent } from './channels-panel.component';
import { CustomTypeBuilderComponent } from './custom-type-builder.component';
import { EditorUiStore } from './editor-ui.store';
import { ExportMenuComponent } from './export-menu.component';
import { GraphCanvasComponent } from './graph-canvas.component';
import { GraphDialogsComponent } from './graph-dialogs.component';
import { GraphDocumentStore } from './graph-document.store';
import { GraphFilesService } from './graph-files.service';
import { GraphLibraryStore } from './graph-library.store';
import { I18nService } from './i18n.service';
import { IconsComponent } from './icons.component';
import { InspectorComponent } from './inspector.component';
import { McpManagerComponent } from './mcp-manager.component';
import { MemoryConnectionsComponent } from './memory-connections.component';
import { MemoryDialogsStore } from './memory-dialogs.store';
import { NodeLibraryComponent } from './node-library.component';
import { OpenAIAuthComponent } from './openai-auth.component';
import { PackGalleryComponent } from './pack-gallery.component';
import { ProvidersAuthComponent } from './providers-auth.component';
import { RunExecutionStore } from './run-execution.store';
import { RunnerPanelComponent } from './runner-panel.component';
import { RuntimeConnectionsStore } from './runtime-connections.store';
import { SessionStore } from './session.store';
import { WorldviewPanelComponent } from './worldview-panel.component';

@Component({
  selector: 'app-root',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IconsComponent,
    OpenAIAuthComponent,
    ProvidersAuthComponent,
    CanvasMenuComponent,
    McpManagerComponent,
    MemoryConnectionsComponent,
    CustomTypeBuilderComponent,
    RunnerPanelComponent,
    ChannelsPanelComponent,
    PackGalleryComponent,
    WorldviewPanelComponent,
    GraphCanvasComponent,
    NodeLibraryComponent,
    InspectorComponent,
    GraphDialogsComponent,
    ExportMenuComponent,
  ],
  providers: [
    GraphDocumentStore,
    CanvasViewportStore,
    RunExecutionStore,
    SessionStore,
    EditorUiStore,
    CanvasEditorStore,
    CanvasConnectionsStore,
    CanvasMenuStore,
    MemoryDialogsStore,
    GraphLibraryStore,
    RuntimeConnectionsStore,
    GraphFilesService,
  ],
  templateUrl: './app.component.html',
})
export class AppComponent {
  readonly i18n = inject(I18nService);
  readonly docStore = inject(GraphDocumentStore);
  readonly runStore = inject(RunExecutionStore);
  readonly ui = inject(EditorUiStore);
  readonly editor = inject(CanvasEditorStore);
  readonly wiring = inject(CanvasConnectionsStore);
  readonly menuStore = inject(CanvasMenuStore);
  readonly memory = inject(MemoryDialogsStore);
  readonly graphs = inject(GraphLibraryStore);
  readonly connections = inject(RuntimeConnectionsStore);
  readonly files = inject(GraphFilesService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly worldviewOpen = signal(false);
  private storageNotified = false;
  readonly canvas = viewChild.required(GraphCanvasComponent);
  constructor() {
    afterNextRender(() => {
      const { runId, error } = this.docStore.hydrate();
      if (runId) this.runStore.runId.set(runId);
      if (error) this.ui.notify(error);
      void this.i18n.ready.then(() => {
        if (
          this.i18n.locale() === 'en' &&
          !this.docStore.nodes().length &&
          this.docStore.diagram().title === 'Новый граф мышления'
        ) {
          this.docStore.diagram.update((d) => ({ ...d, title: 'New Thinking Graph' }));
        }
      });
      this.canvas().initializeViewport();
      void this.graphs.refreshRuntime();
    });
    effect(() => {
      if (this.docStore.storageStatus() === 'unavailable') {
        if (!this.storageNotified) {
          this.storageNotified = true;
          this.ui.notify(this.t('Автосохранение недоступно. Скачайте JSON, чтобы сохранить диаграмму.'));
        }
      } else {
        this.storageNotified = false;
      }
    });
  }
  async toggleLocale(): Promise<void> {
    await this.i18n.toggleLocale();
    const next = this.i18n.locale();
    const currentTitle = this.docStore.diagram().title;
    if (next === 'en' && currentTitle === 'Новый граф мышления') {
      this.docStore.diagram.update((d) => ({ ...d, title: 'New Thinking Graph' }));
    } else if (next === 'ru' && currentTitle === 'New Thinking Graph') {
      this.docStore.diagram.update((d) => ({ ...d, title: 'Новый граф мышления' }));
    }
    if (this.runStore.health()) {
      void this.runStore.refreshTools();
      void this.runStore.refreshRuntime();
    }
  }

  renameTitle(value: string): void {
    const title = value.trim() || this.t('Новая диаграмма');
    this.docStore.commit({ ...this.docStore.diagram(), title });
  }

  onLaunchValidationFailed(): void {
    this.ui.showValidation.set(true);
    this.ui.notify(this.t('Проверьте граф: есть неподключённые или ненастроенные узлы.'));
  }

  @HostListener('window:resize')
  onResize(): void {
    if (window.innerWidth > 760) this.ui.sidebarOpen.set(false);
    if (window.innerWidth > 1000) this.ui.inspectorOpen.set(false);
  }

  @HostListener('document:pointerdown', ['$event'])
  closeExportOnOutsideClick(event: PointerEvent): void {
    if (!(event.target as Element).closest('.export-wrapper')) this.ui.exportOpen.set(false);
  }
}
