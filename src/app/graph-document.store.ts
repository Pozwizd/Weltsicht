import { computed, effect, inject, Injectable, signal } from '@angular/core';
import {
  defaultInputPort,
  defaultMemorySlots,
  emptyDiagram,
  formatMemorySlotsLabel,
  isAttachmentPort,
  isBranchNode,
  isCompactionNode,
  isMemoryNode,
  makeNode,
  nodeDefinition,
  parseDiagram,
  STORAGE_KEY,
  tr,
  validateWorkflow,
} from './diagram.model';
import type { CanvasLink, CanvasNode, Diagram, NodeConfig, NodeType, SavedWorkflow } from './diagram.model';
import type { WorkflowFragment } from '../../shared/fragments';
import { I18nService } from './i18n.service';

@Injectable()
export class GraphDocumentStore {
  private readonly i18n = inject(I18nService);
  private readonly undoStack = signal<Diagram[]>([]);
  private readonly redoStack = signal<Diagram[]>([]);
  private configEdit: Diagram | null = null;
  private deletionSnapshot: Diagram | null = null;
  clipboard: WorkflowFragment | null = null;

  readonly diagram = signal<Diagram>(emptyDiagram(this.i18n.locale()));
  readonly nodes = computed(() => this.diagram().nodes);
  readonly links = computed(() => this.diagram().links);
  readonly revisions = signal<Record<string, number>>({});
  readonly savedCopies = signal<Record<string, string>>({});
  readonly revision = computed(() => this.revisions()[this.diagram().id] ?? 0);
  readonly dirty = computed(() => JSON.stringify(this.diagram()) !== this.savedCopies()[this.diagram().id]);
  readonly storageStatus = signal<'saved' | 'unavailable'>('saved');
  readonly ready = signal(false);
  readonly canUndo = computed(() => this.undoStack().length > 0);
  readonly canRedo = computed(() => this.redoStack().length > 0);
  readonly issues = computed(() => validateWorkflow(this.diagram(), this.i18n.locale()));
  readonly toastUndo = signal(false);
  private readonly persistedRunId = signal('');

  constructor() {
    effect(() => {
      const diagram = this.diagram();
      if (!this.ready()) return;
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            graph: diagram,
            revision: this.revision(),
            savedSignature: this.savedCopies()[diagram.id] ?? '',
            runId: this.persistedRunId(),
          }),
        );
        this.storageStatus.set('saved');
      } catch {
        this.storageStatus.set('unavailable');
      }
    });
  }

  hydrate(): { runId: string; error: string | null } {
    let runId = '';
    let error: string | null = null;
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const draft = JSON.parse(stored);
        const graph = parseDiagram(draft.graph);
        this.diagram.set(graph);
        this.revisions.update((all) => ({
          ...all,
          [graph.id]: Number.isSafeInteger(draft.revision) ? draft.revision : 0,
        }));
        this.savedCopies.update((all) => ({
          ...all,
          [graph.id]: typeof draft.savedSignature === 'string' ? draft.savedSignature : '',
        }));
        if (typeof draft.runId === 'string') {
          runId = draft.runId;
          this.persistedRunId.set(draft.runId);
        }
      }
    } catch {
      error = this.i18n.t('Сохранённую диаграмму не удалось открыть. Можно импортировать JSON-файл.');
    }
    this.ready.set(true);
    return { runId, error };
  }

  setPersistedRunId(id: string): void {
    this.persistedRunId.set(id);
  }

  commit(next: Diagram): void {
    this.finishConfigEdit();
    if (JSON.stringify(next) === JSON.stringify(this.diagram())) return;
    this.remember(this.diagram());
    this.diagram.set(next);
  }

  remember(before: Diagram): void {
    this.toastUndo.set(false);
    this.undoStack.update((stack) => [...stack.slice(-79), structuredClone(before)]);
    this.redoStack.set([]);
  }

  markDeletionSnapshot(): void {
    this.deletionSnapshot = this.diagram();
    this.toastUndo.set(true);
  }

  canUndoDeletion(): boolean {
    return this.toastUndo() && this.deletionSnapshot === this.diagram();
  }

  undo(): boolean {
    this.finishConfigEdit();
    const previous = this.undoStack().at(-1);
    if (!previous) return false;
    this.redoStack.update((stack) => [...stack, structuredClone(this.diagram())]);
    this.undoStack.update((stack) => stack.slice(0, -1));
    this.diagram.set(previous);
    this.toastUndo.set(false);
    return true;
  }

  redo(): boolean {
    this.finishConfigEdit();
    const next = this.redoStack().at(-1);
    if (!next) return false;
    this.undoStack.update((stack) => [...stack, structuredClone(this.diagram())]);
    this.redoStack.update((stack) => stack.slice(0, -1));
    this.diagram.set(next);
    this.toastUndo.set(false);
    return true;
  }

  editConfig(id: string, field: Exclude<keyof NodeConfig, 'tools'>, value: string): void {
    this.toastUndo.set(false);
    this.configEdit ??= structuredClone(this.diagram());
    this.diagram.update((graph) => ({
      ...graph,
      nodes: graph.nodes.map((item) =>
        item.id === id ? { ...item, config: { ...item.config, [field]: value } } : item,
      ),
    }));
  }

  finishConfigEdit(): void {
    const before = this.configEdit;
    this.configEdit = null;
    if (before && JSON.stringify(before) !== JSON.stringify(this.diagram())) this.remember(before);
  }

  dragMoveNodes(
    moving: { id: string; x: number; y: number }[],
    safeX: number,
    safeY: number,
    clamp: (x: number, y: number) => { x: number; y: number },
  ): void {
    this.diagram.update((d) => ({
      ...d,
      nodes: d.nodes.map((n) => {
        const before = moving.find((item) => item.id === n.id);
        return before ? { ...n, ...clamp(before.x + safeX, before.y + safeY) } : n;
      }),
    }));
  }

  changeNodeType(id: string, type: NodeType): void {
    const current = this.diagram();
    const node = current.nodes.find((item) => item.id === id);
    if (!node || node.type === type) return;
    const definition = nodeDefinition(type);
    const fresh = makeNode(type, 0, 0);
    const wasBranch = isBranchNode(node.type);
    const nextIsBranch = isBranchNode(type);
    const nodes: CanvasNode[] = current.nodes.map((item) =>
      item.id === id
        ? {
            ...item,
            type,
            schemaVersion: definition.version,
            kind: definition.kind,
            color: definition.color,
            config: fresh.config,
          }
        : item,
    );
    let hasIncoming = false;
    let branchIndex = 0;
    const seen = new Set<string>();
    const links: CanvasLink[] = [];
    for (const link of current.links) {
      const next = { ...link };
      if (next.to === id) {
        if (isAttachmentPort(next.targetPort)) {
          if (type !== 'agent') continue;
        } else {
          if (!definition.inputs.length) continue;
          if (!definition.inputs[0].multiple) {
            if (hasIncoming) continue;
            hasIncoming = true;
          }
          next.targetPort = defaultInputPort(type);
        }
      }
      if (next.from === id) {
        if (!definition.outputs.length) continue;
        const target = nodes.find((item) => item.id === next.to);
        if (isMemoryNode(type)) {
          if (!target || target.type !== 'agent') continue;
          next.output = 'default';
          next.targetPort = 'memory';
          next.dashed = true;
          const slots = defaultMemorySlots(type, fresh.config.memoryBackend);
          next.memorySlots = slots;
          next.label = formatMemorySlotsLabel(slots);
        } else if (isCompactionNode(type)) {
          if (!target || target.type !== 'agent') continue;
          next.output = 'default';
          next.targetPort = 'compaction';
          next.dashed = true;
          delete next.memorySlots;
          next.label = tr('Сжатие', this.i18n.locale());
        } else {
          if (isMemoryNode(node.type) || isCompactionNode(node.type)) {
            if (!target || !nodeDefinition(target.type).inputs.length) continue;
            next.targetPort = defaultInputPort(target.type);
            next.dashed = false;
            delete next.memorySlots;
            next.label = '';
          }
          if (!nextIsBranch) {
            if (
              wasBranch &&
              (next.label === 'Да' || next.label === 'Нет' || next.label === 'Yes' || next.label === 'No')
            )
              next.label = '';
            next.output = 'default';
          } else if (next.output === 'default') {
            const branch: 'true' | 'false' = branchIndex === 0 ? 'true' : 'false';
            branchIndex += 1;
            next.output = branch;
            if (!next.label) next.label = tr(branch === 'true' ? 'Да' : 'Нет', this.i18n.locale());
          }
        }
      }
      const key = `${next.from}:${next.output}->${next.to}:${next.targetPort}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push(next);
    }
    this.commit({ ...current, nodes, links });
  }

  markSaved(saved: SavedWorkflow): void {
    this.revisions.update((all) => ({ ...all, [saved.workflow.id]: saved.revision }));
    this.savedCopies.update((all) => ({ ...all, [saved.workflow.id]: JSON.stringify(saved.workflow) }));
  }

  markDeleted(id: string): void {
    this.revisions.update((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
    this.savedCopies.update((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
  }

  openSaved(saved: SavedWorkflow): void {
    this.commit(structuredClone(saved.workflow));
    this.markSaved(saved);
  }
}
