import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { isAttachmentNode, isCompactionNode, isMemoryNode } from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { GraphLibraryStore } from './graph-library.store';
import { GraphListComponent } from './graph-list.component';
import { I18nService } from './i18n.service';
import { MemoryDialogsStore } from './memory-dialogs.store';
import { PatternsPanelComponent } from './patterns-panel.component';
import { RunExecutionStore } from './run-execution.store';
import { TemplateLibraryComponent } from './template-library.component';

@Component({
  selector: 'aside[appNodeLibrary]',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GraphListComponent, PatternsPanelComponent, TemplateLibraryComponent],
  templateUrl: './node-library.component.html',
})
export class NodeLibraryComponent {
  private readonly i18n = inject(I18nService);
  readonly docStore = inject(GraphDocumentStore);
  readonly runStore = inject(RunExecutionStore);
  readonly ui = inject(EditorUiStore);
  readonly editor = inject(CanvasEditorStore);
  readonly memory = inject(MemoryDialogsStore);
  readonly graphs = inject(GraphLibraryStore);
  readonly t = (text: string) => this.i18n.t(text);
  readonly search = signal('');
  readonly builtInShapes = computed(() =>
    this.editor.shapes().filter((s) => s.type !== 'memory_custom' && s.type !== 'compaction_custom')
  );
  readonly flowShapeTotal = computed(
    () => this.builtInShapes().filter((s) => !isAttachmentNode(s.type)).length
  );
  readonly memoryShapeTotal = computed(() => this.builtInShapes().filter((s) => isMemoryNode(s.type)).length);
  readonly compactionShapeTotal = computed(
    () => this.builtInShapes().filter((s) => isCompactionNode(s.type)).length
  );
  readonly filteredShapes = computed(() =>
    this.editor
      .shapes()
      .filter((s) => `${s.name} ${s.description}`.toLowerCase().includes(this.search().toLowerCase()))
  );
  readonly flowShapes = computed(() =>
    this.filteredShapes().filter(
      (s) => s.type !== 'memory_custom' && s.type !== 'compaction_custom' && !isAttachmentNode(s.type)
    )
  );
  readonly memoryShapes = computed(() =>
    this.filteredShapes().filter((s) => s.type !== 'memory_custom' && isMemoryNode(s.type))
  );
  readonly compactionShapes = computed(() =>
    this.filteredShapes().filter((s) => s.type !== 'compaction_custom' && isCompactionNode(s.type))
  );
  readonly filteredCustomMemoryTypes = computed(() =>
    this.runStore
      .customMemoryTypes()
      .filter((item) =>
        `${item.name} ${item.description} ${item.backend}`.toLowerCase().includes(this.search().toLowerCase())
      )
  );
  readonly filteredCustomCompactionTypes = computed(() =>
    this.runStore
      .customCompactionTypes()
      .filter((item) =>
        `${item.name} ${item.description} ${item.strategy}`
          .toLowerCase()
          .includes(this.search().toLowerCase())
      )
  );
}
