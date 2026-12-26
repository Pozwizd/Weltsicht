import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { EditorUiStore } from './editor-ui.store';
import { I18nService } from './i18n.service';
import { InspectorFocusDirective } from './inspector-focus.directive';
import { RunExecutionStore } from './run-execution.store';

@Component({
  selector: 'app-fragment-form',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InspectorFocusDirective],
  templateUrl: './fragment-form.component.html',
})
export class FragmentFormComponent {
  private readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  readonly editor = inject(CanvasEditorStore);
  readonly ui = inject(EditorUiStore);
  readonly runStore = inject(RunExecutionStore);

  async saveFragment(): Promise<void> {
    if (this.ui.fragmentBusy() || !this.editor.selectedNodes().length) return;
    this.ui.fragmentBusy.set(true);
    const ids = [...this.editor.selectedNodeIds()];
    const title =
      this.ui.fragmentName().trim() ||
      (ids.length === 1
        ? this.editor.selectedNodes()[0].label
        : `${this.t('Приём из')} ${ids.length} ${this.t('шагов')}`);
    try {
      await this.runStore.saveFragment(ids, title);
      this.ui.fragmentName.set('');
      this.ui.tab.set('patterns');
      this.ui.notify(this.t('Приём сохранён в библиотеке.'));
    } catch (error) {
      this.ui.notify(error instanceof Error ? error.message : this.t('Не удалось сохранить приём.'));
    } finally {
      this.ui.fragmentBusy.set(false);
    }
  }
}
