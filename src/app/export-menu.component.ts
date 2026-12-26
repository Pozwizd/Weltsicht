import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { diagramSvg } from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';
import { RunExecutionStore } from './run-execution.store';
import { SessionStore } from './session.store';

@Component({
  selector: 'app-export-menu',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './export-menu.component.html',
})
export class ExportMenuComponent {
  private readonly i18n = inject(I18nService);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly runStore = inject(RunExecutionStore);
  private readonly sessionStore = inject(SessionStore);
  private readonly ui = inject(EditorUiStore);
  readonly t = (text: string) => this.i18n.t(text);
  async exportFile(format: 'json' | 'svg' | 'ts' | 'bundle'): Promise<void> {
    const slug =
      this.docStore
        .diagram()
        .title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
        .trim() || 'diagram';
    let content: string;
    let mime: string;
    let filename: string;
    let message: string;
    if (format === 'ts' || format === 'bundle') {
      const { buildHarnessBundle, generatePiExtensionTs } = await import('../../shared/pi-export');
      const compId = this.sessionStore.activeSession()?.compactionWorkflowId;
      const compWf = compId
        ? this.runStore.library().find((w) => w.workflow.id === compId)?.workflow
        : undefined;
      const bundle = buildHarnessBundle({
        workflow: this.docStore.diagram(),
        session: this.sessionStore.activeSession(),
        compactionWorkflow: compWf,
      });
      if (format === 'ts') {
        content = generatePiExtensionTs(bundle);
        mime = 'text/typescript;charset=utf-8';
        filename = `${slug}.pi-extension.ts`;
        message = this.t('TypeScript-расширение pi.dev готово к скачиванию');
      } else {
        content = JSON.stringify(bundle, null, 2);
        mime = 'application/json';
        filename = `${slug}.harness.json`;
        message = this.t('Пакет харнеса готов к скачиванию');
      }
    } else {
      content =
        format === 'json'
          ? JSON.stringify(this.docStore.diagram(), null, 2)
          : diagramSvg(this.docStore.diagram());
      mime = format === 'json' ? 'application/json' : 'image/svg+xml;charset=utf-8';
      filename = `${slug}.${format}`;
      message = this.t(format === 'svg' ? 'SVG готов к скачиванию' : 'JSON готов к скачиванию');
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.ui.exportOpen.set(false);
    this.ui.notify(message);
  }
}
