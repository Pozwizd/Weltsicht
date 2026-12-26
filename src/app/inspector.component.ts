import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { ConditionOperator, normalizeStopPolicy, StopOutcomeMode, WorkflowStopPolicy } from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { GraphLibraryStore } from './graph-library.store';
import { I18nService } from './i18n.service';
import { LinkInspectorComponent } from './link-inspector.component';
import { MemoryDialogsStore } from './memory-dialogs.store';
import { NodeInspectorComponent } from './node-inspector.component';
import { RunExecutionStore } from './run-execution.store';
import { RuntimeConnectionsStore } from './runtime-connections.store';
import { WorkflowOpsPanelComponent } from './workflow-ops-panel.component';

@Component({
  selector: 'aside[appInspector]',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NodeInspectorComponent, LinkInspectorComponent, WorkflowOpsPanelComponent],
  templateUrl: './inspector.component.html',
})
export class InspectorComponent {
  private readonly i18n = inject(I18nService);
  readonly docStore = inject(GraphDocumentStore);
  readonly runStore = inject(RunExecutionStore);
  readonly ui = inject(EditorUiStore);
  readonly editor = inject(CanvasEditorStore);
  readonly memory = inject(MemoryDialogsStore);
  readonly graphs = inject(GraphLibraryStore);
  readonly connections = inject(RuntimeConnectionsStore);
  readonly t = (text: string) => this.i18n.t(text);
  readonly openAuth = output<void>();
  isSubworkflowSaved(workflowId: string): boolean {
    return this.runStore.library().some((item) => item.workflow.id === workflowId);
  }

  conditionOperatorValue(event: Event): ConditionOperator {
    return (event.target as HTMLSelectElement).value as ConditionOperator;
  }

  stopOutcomeValue(event: Event): StopOutcomeMode {
    return (event.target as HTMLSelectElement).value === 'failed' ? 'failed' : 'completed';
  }

  optionalIntOrUndefined(raw: string): number | undefined {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : undefined;
  }

  updateStopPolicy(patch: Partial<WorkflowStopPolicy>): void {
    const base = this.docStore.diagram();
    const candidate = { ...(base.stopPolicy ?? {}), ...patch };
    let normalized: WorkflowStopPolicy | undefined;
    try {
      normalized = normalizeStopPolicy(candidate);
    } catch {
      return;
    }
    const { stopPolicy: _prev, ...rest } = base;
    this.docStore.commit(normalized ? { ...rest, stopPolicy: normalized } : rest);
  }
}
