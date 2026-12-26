import { computed, inject, Injectable, linkedSignal, signal } from '@angular/core';
import { extractFragment, instantiateFragment, type WorkflowFragment } from '../../shared/fragments';
import { type CanvasMenu } from './canvas-menu.component';
import { CanvasViewportStore } from './canvas-viewport.store';
import {
  CanvasNode,
  CustomCompactionTypeSpec,
  CustomMemoryTypeSpec,
  edge,
  instantiateCustomCompactionNode,
  instantiateCustomMemoryNode,
  isAttachmentNode,
  isCompactionNode,
  isMemoryNode,
  layoutDiagram,
  localizeNodeDefinition,
  makeCompactionLink,
  makeMemoryLink,
  makeNode,
  MemorySlot,
  NODE_H,
  NODE_TYPES,
  NODE_W,
  NodeType,
  nodeDefinition,
} from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';

type Tool = 'select' | 'create' | 'link' | 'hand';
type Selection = { type: 'node' | 'link'; id: string } | null;

@Injectable()
export class CanvasEditorStore {
  private readonly i18n = inject(I18nService);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly viewport = inject(CanvasViewportStore);
  private readonly ui = inject(EditorUiStore);
  private readonly t = (text: string) => this.i18n.t(text);
  readonly tool = signal<Tool>('select');
  readonly shape = signal<NodeType>('agent');
  readonly selection = signal<Selection>(null);
  readonly inspectorFocus = linkedSignal<Selection, 'name' | 'fragment' | null>({
    source: this.selection,
    computation: () => null,
  });
  readonly selectionIds = signal<string[]>([]);
  readonly selectedNodeIds = computed(() =>
    this.selection()?.type === 'node'
      ? this.selectionIds().includes(this.selection()!.id)
        ? this.selectionIds()
        : [this.selection()!.id]
      : [],
  );
  readonly selectedNodes = computed(() =>
    this.docStore.nodes().filter((node) => this.selectedNodeIds().includes(node.id)),
  );
  readonly linkFrom = signal<string | null>(null);
  readonly editing = signal<string | null>(null);
  readonly canvasMenu = signal<CanvasMenu | null>(null);
  readonly shapes = computed(() => {
    const locale = this.i18n.locale();
    this.i18n.revision();
    return NODE_TYPES.map((s) => localizeNodeDefinition(s, locale));
  });
  readonly selectedNode = computed(() =>
    this.selection()?.type === 'node'
      ? this.docStore.nodes().find((n) => n.id === this.selection()!.id)
      : undefined,
  );
  readonly selectedLink = computed(() =>
    this.selection()?.type === 'link'
      ? this.docStore.links().find((l) => l.id === this.selection()!.id)
      : undefined,
  );
  readonly linkPaths = computed(() =>
    this.docStore.links().flatMap((link) => {
      const from = this.docStore.nodes().find((n) => n.id === link.from);
      const to = this.docStore.nodes().find((n) => n.id === link.to);
      return from && to
        ? [{ ...link, ...edge(from, to, link.style, link.output, Boolean(link.loop), link.targetPort) }]
        : [];
    }),
  );

  private canvasElement?: HTMLElement;

  attachCanvas(element: HTMLElement): void {
    this.canvasElement = element;
  }

  canvasBounds(): DOMRect {
    return this.canvasElement!.getBoundingClientRect();
  }

  focusCanvas(): void {
    this.canvasElement?.focus({ preventScroll: true });
  }

  configureSelection(): void {
    if (this.selectedNodes().length > 1) {
      this.openFragmentForm();
      return;
    }
    this.ui.inspectorOpen.set(true);
    this.ui.sidebarOpen.set(false);
    this.inspectorFocus.set('name');
  }

  openFragmentForm(): void {
    if (!this.selectedNodes().length) return;
    this.ui.fragmentFormOpen.set(true);
    this.ui.inspectorOpen.set(true);
    this.ui.sidebarOpen.set(false);
    this.inspectorFocus.set('fragment');
  }
  setTool(tool: Tool): void {
    this.canvasMenu.set(null);
    this.tool.set(tool);
    this.linkFrom.set(null);
    this.editing.set(null);
  }

  addShape(kind: NodeType): void {
    if (this.docStore.nodes().length >= 200) {
      this.ui.notify(this.t('В графе уже 200 узлов.'));
      return;
    }
    this.shape.set(kind);
    const targetAgent = this.selectedNode()?.type === 'agent' ? this.selectedNode() : undefined;
    if (targetAgent && isAttachmentNode(kind)) {
      const pos = this.viewport.freePosition(targetAgent.x - 10, targetAgent.y - 160, this.docStore.nodes());
      const node = makeNode(kind, pos.x, pos.y, undefined, this.i18n.locale());
      this.placeNodeOnCanvas(node, targetAgent.id);
      this.setTool('select');
      this.ui.sidebarOpen.set(false);
      return;
    }
    const position = this.centerFreePosition();
    this.add(position.x, position.y, kind);
    this.viewport.revealNode(this.selectedNode()!);
    this.setTool('select');
    this.ui.sidebarOpen.set(false);
  }

  selectNode(id: string, reveal = false, additive = false): void {
    this.docStore.finishConfigEdit();
    const ids = additive
      ? this.selectedNodeIds().includes(id)
        ? this.selectedNodeIds().filter((item) => item !== id)
        : [...this.selectedNodeIds(), id]
      : [id];
    this.selectMany(ids);
    this.editing.set(null);
    if (reveal) {
      this.viewport.centerOnNode(this.docStore.nodes().find((item) => item.id === id)!);
      this.ui.sidebarOpen.set(false);
    }
  }

  selectMany(ids: string[]): void {
    const checked = [...new Set(ids)].filter((id) => this.docStore.nodes().some((node) => node.id === id));
    this.selectionIds.set(checked);
    this.selection.set(checked.length ? { type: 'node', id: checked[0] } : null);
    this.editing.set(null);
  }

  selectLink(event: Event, id: string): void {
    event.stopPropagation();
    this.selection.set({ type: 'link', id });
    this.linkFrom.set(null);
  }

  updateNode(patch: Partial<Omit<CanvasNode, 'id'>>, id = this.selectedNode()?.id): void {
    if (!id) return;
    const node = this.docStore.nodes().find((n) => n.id === id);
    if (!node) return;
    const updated = { ...node, ...patch };
    const position = this.viewport.clamp(updated.x, updated.y);
    this.docStore.commit({
      ...this.docStore.diagram(),
      nodes: this.docStore.nodes().map((n) =>
        n.id === id
          ? {
              ...updated,
              x: patch.x === undefined ? node.x : position.x,
              y: patch.y === undefined ? node.y : position.y,
            }
          : n,
      ),
    });
  }

  duplicate(): void {
    if (this.selectedNodes().length > 1) {
      this.insertFragment(
        extractFragment(this.docStore.diagram(), this.selectedNodeIds(), this.t('Копия фрагмента')),
      );
      return;
    }
    const node = this.selectedNode();
    if (!node) return;
    if (this.docStore.nodes().length >= 200) {
      this.ui.notify(this.t('В графе уже 200 узлов.'));
      return;
    }
    const copy = {
      ...structuredClone(node),
      id: crypto.randomUUID(),
      ...this.viewport.freePosition(node.x + 32, node.y + 32, this.docStore.nodes()),
    };
    this.docStore.commit({ ...this.docStore.diagram(), nodes: [...this.docStore.nodes(), copy] });
    this.selection.set({ type: 'node', id: copy.id });
    this.viewport.revealNode(copy);
  }

  canBypass(): boolean {
    if (this.selectedNodes().length !== 1) return false;
    const node = this.selectedNode();
    if (!node || !['agent', 'context', 'wait', 'transform'].includes(node.type)) return false;
    const incoming = this.docStore
      .links()
      .filter((link) => link.to === node.id && link.targetPort !== 'memory');
    const outgoing = this.docStore.links().filter((link) => link.from === node.id);
    if (
      incoming.length !== 1 ||
      outgoing.length !== 1 ||
      incoming[0].from === outgoing[0].to ||
      outgoing[0].output !== 'default'
    )
      return false;
    return !this.docStore
      .links()
      .some(
        (link) =>
          link.from === incoming[0].from && link.to === outgoing[0].to && link.output === incoming[0].output,
      );
  }

  removeSelected(bypass = false): void {
    const selection = this.selection();
    if (!selection) return;
    const ids = new Set(this.selectedNodeIds());
    if (bypass && !this.canBypass()) return;
    const incoming = bypass
      ? this.docStore.links().find((link) => link.to === selection.id && link.targetPort !== 'memory')
      : undefined;
    const outgoing = bypass ? this.docStore.links().find((link) => link.from === selection.id) : undefined;
    let links = this.docStore
      .links()
      .filter((link) =>
        selection.type === 'link' ? link.id !== selection.id : !ids.has(link.from) && !ids.has(link.to),
      );
    const removedLinks = this.docStore.links().length - links.length;
    if (incoming && outgoing) {
      links = this.docStore
        .links()
        .flatMap((link) =>
          link.id === incoming.id
            ? [{ ...incoming, to: outgoing.to, targetPort: outgoing.targetPort }]
            : link.from === selection.id || link.to === selection.id
              ? []
              : [link],
        );
    }
    this.docStore.commit({
      ...this.docStore.diagram(),
      nodes:
        selection.type === 'node'
          ? this.docStore.nodes().filter((n) => !ids.has(n.id))
          : this.docStore.nodes(),
      links,
    });
    this.resetSelection();
    this.ui.notify(
      this.t(
        selection.type === 'link'
          ? 'Связь удалена'
          : bypass
            ? 'Узел удалён, соседние шаги соединены'
            : `${ids.size > 1 ? `${this.t('Удалено узлов:')} ${ids.size}` : this.t('Узел удалён')}${removedLinks ? ` · ${this.t('связей удалено:')} ${removedLinks}` : ''}`,
      ),
    );
    this.docStore.markDeletionSnapshot();
  }

  undoDeletion(): void {
    if (this.docStore.canUndoDeletion()) {
      this.undo();
      this.ui.notify(this.t('Удаление отменено'));
      this.focusCanvas();
    }
  }

  undo(): void {
    if (!this.docStore.undo()) return;
    this.resetSelection();
  }

  redo(): void {
    if (!this.docStore.redo()) return;
    this.resetSelection();
  }

  fit(): void {
    this.viewport.fit(this.docStore.nodes());
  }

  autoLayout(): void {
    if (this.docStore.nodes().length < 2) return;
    this.docStore.commit(layoutDiagram(this.docStore.diagram()));
    this.fit();
    this.ui.notify(this.t('Узлы выровнены по структуре графа.'));
  }

  definition(type: NodeType) {
    const locale = this.i18n.locale();
    this.i18n.revision();
    return nodeDefinition(type, locale);
  }

  copySelection(): void {
    if (!this.selectedNodes().length) return;
    this.docStore.finishConfigEdit();
    this.docStore.clipboard = extractFragment(
      this.docStore.diagram(),
      this.selectedNodeIds(),
      this.t('Фрагмент'),
    );
    this.ui.notify(
      `${this.t('Скопировано узлов:')} ${this.selectedNodes().length}. ${this.t('Ctrl V — вставить на холст.')}`,
    );
  }

  insertFragment(fragment: WorkflowFragment): void {
    if (
      this.docStore.nodes().length + fragment.nodes.length > 200 ||
      this.docStore.links().length + fragment.links.length > 600
    ) {
      this.ui.notify(this.t('Недостаточно места: максимум 200 узлов и 600 связей.'));
      return;
    }
    const width = Math.max(...fragment.nodes.map((node) => node.x + NODE_W));
    const height = Math.max(...fragment.nodes.map((node) => node.y + NODE_H));
    const point = this.viewport.freeArea(width, height, this.docStore.nodes());
    const created = instantiateFragment(fragment, point.x, point.y);
    this.docStore.commit({
      ...this.docStore.diagram(),
      nodes: [...this.docStore.nodes(), ...created.nodes],
      links: [...this.docStore.links(), ...created.links],
    });
    this.resetSelection();
    this.selectMany(created.nodes.map((node) => node.id));
    this.ui.sidebarOpen.set(false);
    this.fit();
    this.focusCanvas();
    this.ui.notify(this.t('Приём добавлен. Подключите его свободные входы и выходы.'));
  }

  addCustomMemory(spec: CustomMemoryTypeSpec): void {
    const targetAgent = this.selectedNode()?.type === 'agent' ? this.selectedNode() : undefined;
    const pos = targetAgent
      ? this.viewport.freePosition(targetAgent.x - 10, targetAgent.y - 160, this.docStore.nodes())
      : this.centerFreePosition();
    const node = instantiateCustomMemoryNode(spec, pos.x, pos.y);
    this.placeNodeOnCanvas(node, targetAgent?.id, spec.defaultSlots);
    this.setTool('select');
    this.ui.sidebarOpen.set(false);
  }

  addCustomCompaction(spec: CustomCompactionTypeSpec): void {
    const targetAgent = this.selectedNode()?.type === 'agent' ? this.selectedNode() : undefined;
    const pos = targetAgent
      ? this.viewport.freePosition(targetAgent.x + 120, targetAgent.y - 160, this.docStore.nodes())
      : this.centerFreePosition();
    const node = instantiateCustomCompactionNode(spec, pos.x, pos.y);
    this.placeNodeOnCanvas(node, targetAgent?.id);
    this.setTool('select');
    this.ui.sidebarOpen.set(false);
  }

  attachBuiltInCompactionToSelected(
    kind: 'compaction_sliding' | 'compaction_structured' | 'compaction_llm',
  ): void {
    const targetAgent = this.selectedNode();
    if (!targetAgent || targetAgent.type !== 'agent') return;
    const pos = this.viewport.freePosition(targetAgent.x + 120, targetAgent.y - 160, this.docStore.nodes());
    this.placeNodeOnCanvas(makeNode(kind, pos.x, pos.y, undefined, this.i18n.locale()), targetAgent.id);
  }

  private centerFreePosition(): { x: number; y: number } {
    const { w, h } = this.viewport.size();
    const v = this.viewport.view();
    const offset = (this.docStore.nodes().length % 5) * 24;
    return this.viewport.freePosition(
      (w / 2 - v.x) / v.zoom - NODE_W / 2 + offset,
      (h / 2 - v.y) / v.zoom - NODE_H / 2 + offset,
      this.docStore.nodes(),
    );
  }

  private placeNodeOnCanvas(node: CanvasNode, attachAgentId?: string, defaultSlots?: MemorySlot[]): void {
    const locale = this.i18n.locale();
    if (this.docStore.nodes().length >= 200) {
      this.ui.notify(this.t('В графе уже 200 узлов.'));
      return;
    }
    const p = this.viewport.clamp(node.x, node.y);
    const placed: CanvasNode = { ...node, x: p.x, y: p.y };
    const nextNodes = [...this.docStore.nodes(), placed];
    let nextLinks = this.docStore.links();
    if (attachAgentId) {
      if (isMemoryNode(placed.type)) {
        nextLinks = [
          ...nextLinks,
          makeMemoryLink(placed.id, attachAgentId, placed.type, defaultSlots, placed.config.memoryBackend),
        ];
      } else if (isCompactionNode(placed.type)) {
        const existingComp = nextLinks.some((l) => l.to === attachAgentId && l.targetPort === 'compaction');
        if (existingComp) {
          this.ui.notify(
            this.t('К AI-узлу уже подключён модуль сжатия (удалите старую связь, чтобы заменить).'),
          );
        } else {
          nextLinks = [...nextLinks, makeCompactionLink(placed.id, attachAgentId, placed.label, locale)];
        }
      }
    }
    this.docStore.commit({ ...this.docStore.diagram(), nodes: nextNodes, links: nextLinks });
    this.selection.set({ type: 'node', id: placed.id });
    this.viewport.revealNode(placed);
  }

  add(x: number, y: number, kind: NodeType): void {
    if (this.docStore.nodes().length >= 200) {
      this.ui.notify(this.t('В графе уже 200 узлов.'));
      return;
    }
    const p = this.viewport.clamp(x, y);
    const node = makeNode(kind, p.x, p.y, undefined, this.i18n.locale());
    this.docStore.commit({ ...this.docStore.diagram(), nodes: [...this.docStore.nodes(), node] });
    this.selection.set({ type: 'node', id: node.id });
  }

  resetSelection(): void {
    this.canvasMenu.set(null);
    this.docStore.finishConfigEdit();
    this.selection.set(null);
    this.selectionIds.set([]);
    this.linkFrom.set(null);
    this.editing.set(null);
    this.tool.set('select');
  }
}
