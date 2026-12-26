import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { EditorUiStore } from './editor-ui.store';
import { I18nService } from './i18n.service';
import { RunExecutionStore } from './run-execution.store';

@Component({
  selector: 'app-patterns-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './patterns-panel.component.html',
})
export class PatternsPanelComponent {
  private readonly i18n = inject(I18nService);
  readonly runStore = inject(RunExecutionStore);
  readonly ui = inject(EditorUiStore);
  readonly editor = inject(CanvasEditorStore);
  readonly t = (text: string) => this.i18n.t(text);
  readonly knowledgeFormOpen = signal(false);
  readonly knowledgeName = signal('');
  readonly knowledgeContent = signal('');
  readonly knowledgeBusy = signal(false);
  async deleteFragment(id: string): Promise<void> {
    try {
      await this.runStore.deleteFragment(id);
      this.ui.notify(this.t('Приём удалён из библиотеки. Узлы на холсте сохранены.'));
    } catch (error) {
      this.ui.notify(error instanceof Error ? error.message : this.t('Не удалось удалить приём.'));
    }
  }

  async saveKnowledge(): Promise<void> {
    if (this.knowledgeBusy()) return;
    const name = this.knowledgeName().trim();
    const content = this.knowledgeContent();
    if (!name || !content.trim()) {
      this.ui.notify(this.t('Укажите имя файла (например, rules.md) и текст документа.'));
      return;
    }
    this.knowledgeBusy.set(true);
    try {
      await this.runStore.saveKnowledgeDoc(name, content);
      this.knowledgeName.set('');
      this.knowledgeContent.set('');
      this.knowledgeFormOpen.set(false);
      this.ui.notify(`${this.t('Документ')} «${name}» ${this.t('сохранён в базе знаний.')}`);
    } catch (error) {
      this.ui.notify(error instanceof Error ? error.message : this.t('Не удалось сохранить документ.'));
    } finally {
      this.knowledgeBusy.set(false);
    }
  }

  async uploadKnowledgeFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 500_000) throw new Error(this.t('Файл превышает лимит 500 КБ.'));
      const text = await file.text();
      await this.runStore.saveKnowledgeDoc(file.name, text);
      this.ui.notify(`${this.t('Документ')} «${file.name}» ${this.t('добавлен в базу знаний.')}`);
    } catch (error) {
      this.ui.notify(
        error instanceof Error ? error.message : this.t('Не удалось загрузить файл в базу знаний.')
      );
    } finally {
      input.value = '';
    }
  }

  async deleteKnowledge(name: string): Promise<void> {
    try {
      await this.runStore.deleteKnowledgeDoc(name);
      this.ui.notify(`${this.t('Документ')} «${name}» ${this.t('удалён из базы знаний.')}`);
    } catch (error) {
      this.ui.notify(error instanceof Error ? error.message : this.t('Не удалось удалить документ.'));
    }
  }
}
