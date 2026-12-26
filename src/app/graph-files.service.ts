import { inject, Injectable } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { type Diagram, parseDiagram } from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { GraphLibraryStore } from './graph-library.store';
import { I18nService } from './i18n.service';
import { SessionStore } from './session.store';

@Injectable()
export class GraphFilesService {
  private readonly i18n = inject(I18nService);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly sessionStore = inject(SessionStore);
  private readonly ui = inject(EditorUiStore);
  private readonly editor = inject(CanvasEditorStore);
  private readonly graphs = inject(GraphLibraryStore);
  private readonly t = (text: string) => this.i18n.t(text);
  async importFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 5_000_000) throw new Error(this.t('Файл слишком большой. Максимум — 5 МБ.'));
      const raw: unknown = JSON.parse(await file.text());
      if (raw && typeof raw === 'object' && (raw as { kind?: unknown }).kind === 'weltsicht.harness-bundle') {
        const { parseHarnessBundle } = await import('../../shared/pi-export');
        const bundle = parseHarnessBundle(raw);
        this.importDiagram(bundle.workflow);
        if (bundle.session && this.sessionStore.activeSession()) {
          await this.sessionStore.updateActiveSession({
            toolPolicy: bundle.session.toolPolicy,
            toolRules: bundle.session.toolRules,
            compactionStrategy: bundle.session.compactionStrategy,
          });
        }
        this.ui.notify(this.t('Пакет харнеса импортирован.'));
      } else {
        this.importDiagram(parseDiagram(raw));
        this.ui.notify(this.t('Граф импортирован. Предыдущий черновик можно вернуть через отмену.'));
      }
    } catch (error) {
      this.ui.notify(
        error instanceof SyntaxError
          ? this.t('Файл содержит некорректный JSON.')
          : error instanceof Error
            ? error.message
            : this.t('Не удалось открыть файл.'),
      );
    } finally {
      input.value = '';
    }
  }

  private importDiagram(diagram: Diagram): void {
    this.docStore.commit(diagram);
    this.editor.resetSelection();
    void this.graphs.loadRevisions(diagram.id);
    this.editor.fit();
  }
}
