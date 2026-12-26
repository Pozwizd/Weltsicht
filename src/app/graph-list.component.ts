import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { GraphLibraryStore } from './graph-library.store';
import { I18nService } from './i18n.service';
import { RunExecutionStore } from './run-execution.store';

@Component({
  selector: 'app-graph-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './graph-list.component.html',
})
export class GraphListComponent {
  private readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly editor = inject(CanvasEditorStore);
  readonly ui = inject(EditorUiStore);
  readonly docStore = inject(GraphDocumentStore);
  readonly graphs = inject(GraphLibraryStore);
  readonly runStore = inject(RunExecutionStore);
  readonly search = input.required<string>();
  readonly filteredNodes = computed(() =>
    this.docStore.nodes().filter((n) => n.label.toLowerCase().includes(this.search().toLowerCase()))
  );
}
