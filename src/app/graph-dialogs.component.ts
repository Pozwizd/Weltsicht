import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  inject,
} from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { GraphLibraryStore } from './graph-library.store';
import { I18nService } from './i18n.service';
import { runtimeApi } from './runtime-client';

@Component({
  selector: 'app-graph-dialogs',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './graph-dialogs.component.html',
})
export class GraphDialogsComponent {
  private readonly i18n = inject(I18nService);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly ui = inject(EditorUiStore);
  private readonly editor = inject(CanvasEditorStore);
  readonly graphs = inject(GraphLibraryStore);
  readonly t = (text: string) => this.i18n.t(text);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  constructor() {
    afterNextRender(() => {
      this.host.nativeElement
        .querySelector<HTMLElement>(this.graphs.describeOpen() ? '.describe-input' : '.confirm-dialog button')
        ?.focus();
    });
  }
  @HostListener('document:keydown', ['$event'])
  trapFocus(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const focusables = this.host.nativeElement.querySelectorAll<HTMLElement>(
      'textarea, button:not([disabled])'
    );

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }
  async generateFromDescription(): Promise<void> {
    const prompt = this.graphs.describePrompt().trim();
    if (!prompt || this.graphs.describeBusy()) return;
    this.graphs.describeBusy.set(true);
    this.graphs.describeError.set('');
    try {
      const generated = await runtimeApi.draft(prompt);
      this.docStore.commit(generated);
      this.editor.resetSelection();
      this.graphs.describeOpen.set(false);
      this.graphs.describePrompt.set('');
      this.editor.fit();
      this.ui.notify(this.t('Граф собран по описанию. Проверьте узлы и при необходимости доработайте.'));
    } catch (error) {
      this.graphs.describeError.set(
        error instanceof Error ? error.message : this.t('Не удалось собрать граф по описанию.')
      );
    } finally {
      this.graphs.describeBusy.set(false);
    }
  }
}
