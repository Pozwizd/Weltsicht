import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  HostListener,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { nodeSummary } from '../../shared/workflow';
import { CanvasConnectionsStore } from './canvas-connections.store';
import { CanvasEditorStore } from './canvas-editor.store';
import { CanvasMenuStore } from './canvas-menu.store';
import { CanvasViewportStore } from './canvas-viewport.store';
import {
  CanvasLink,
  CanvasNode,
  Diagram,
  isBranchNode,
  isCompactionNode,
  isMemoryNode,
  NODE_H,
  NODE_W,
  WORLD_H,
  WORLD_W,
} from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { GraphLibraryStore } from './graph-library.store';
import { I18nService } from './i18n.service';
import { RunExecutionStore } from './run-execution.store';

@Component({
  selector: 'main[appGraphCanvas]',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './graph-canvas.component.html',
})
export class GraphCanvasComponent {
  private readonly i18n = inject(I18nService);
  readonly docStore = inject(GraphDocumentStore);
  readonly viewport = inject(CanvasViewportStore);
  private readonly runStore = inject(RunExecutionStore);
  readonly ui = inject(EditorUiStore);
  readonly editor = inject(CanvasEditorStore);
  private readonly wiring = inject(CanvasConnectionsStore);
  readonly menuStore = inject(CanvasMenuStore);
  readonly graphs = inject(GraphLibraryStore);
  private readonly destroyRef = inject(DestroyRef);
  readonly t = (text: string) => this.i18n.t(text);
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private drag: {
    id: string;
    x: number;
    y: number;
    clientX: number;
    clientY: number;
    before: Diagram;
    nodes: { id: string; x: number; y: number }[];
  } | null = null;
  private pan: { x: number; y: number; clientX: number; clientY: number } | null = null;
  private moved = false;
  private spacePressed = false;
  private connectionDrag: {
    from: string;
    output: CanvasLink['output'];
    x: number;
    y: number;
    moved: boolean;
  } | null = null;
  private suppressPortClick = false;
  readonly marquee = signal<{
    startX: number;
    startY: number;
    x: number;
    y: number;
    baseIds: string[];
  } | null>(null);
  readonly selectionRect = computed(() => {
    const m = this.marquee();
    return m
      ? {
          x: Math.min(m.startX, m.x),
          y: Math.min(m.startY, m.y),
          w: Math.abs(m.x - m.startX),
          h: Math.abs(m.y - m.startY),
        }
      : null;
  });
  readonly connectionPreview = signal<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  readonly isBranchNode = isBranchNode;
  readonly isMemoryNode = isMemoryNode;
  readonly isCompactionNode = isCompactionNode;
  readonly worldW = WORLD_W;
  readonly worldH = WORLD_H;
  readonly selectionToolbar = computed(() => {
    const node = this.editor.selectedNode();
    const link = this.editor.selectedLink();
    const path = link ? this.editor.linkPaths().find((item) => item.id === link.id) : undefined;
    if (!node && !path) return null;
    const v = this.viewport.view();
    const x = (node ? node.x + NODE_W / 2 : path!.x) * v.zoom + v.x;
    const y = (node ? node.y : path!.y) * v.zoom + v.y;
    if (x < 0 || x > this.viewport.size().w || y < -NODE_H * v.zoom || y > this.viewport.size().h)
      return null;
    return { x: Math.max(110, Math.min(this.viewport.size().w - 110, x)), y: Math.max(10, y - 45) };
  });
  readonly hint = computed(() =>
    this.t(
      this.editor.tool() === 'create'
        ? 'Нажмите на холст, чтобы добавить фигуру'
        : this.editor.tool() === 'link'
          ? this.editor.linkFrom()
            ? 'Выберите второй элемент · Esc — отмена'
            : 'Выберите первый элемент для связи'
          : this.editor.tool() === 'hand'
            ? 'Перетаскивайте холст для навигации'
            : 'Двойной клик — новый узел · ПКМ — действия · Пробел — перемещение'
    )
  );
  initializeViewport(): void {
    const element = this.canvas().nativeElement;
    const sync = (): void =>
      this.viewport.size.set({ w: Math.max(1, element.clientWidth), h: Math.max(1, element.clientHeight) });
    sync();
    if (this.docStore.nodes().length) this.editor.fit();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    this.editor.attachCanvas(element);
    this.destroyRef.onDestroy(() => observer.disconnect());
  }
  onCanvasClick(event: MouseEvent): void {
    if (this.moved) {
      this.moved = false;
      return;
    }
    const target = event.target as Element;
    if (target.closest('.element, .link-group, button, .empty-state')) return;
    this.ui.exportOpen.set(false);
    if (this.editor.tool() === 'create') {
      const p = this.worldPoint(event.clientX, event.clientY);
      this.editor.add(p.x - NODE_W / 2, p.y - NODE_H / 2, this.editor.shape());
    } else {
      this.editor.selection.set(null);
      this.editor.linkFrom.set(null);
    }
  }

  onCanvasDoubleClick(event: MouseEvent): void {
    if (
      (event.target as Element).closest('.element, .link-group, button, .empty-state') ||
      this.editor.tool() === 'create' ||
      this.editor.tool() === 'hand'
    )
      return;
    event.preventDefault();
    this.menuStore.openPicker(event.clientX, event.clientY, this.worldPoint(event.clientX, event.clientY));
  }

  openFirstNode(event: MouseEvent): void {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    this.menuStore.openPicker(
      event.clientX,
      event.clientY,
      this.worldPoint(rect.left + this.viewport.size().w / 2, rect.top + this.viewport.size().h / 2)
    );
  }

  openCanvasContext(event: MouseEvent, type: 'canvas' | 'node' | 'link' = 'canvas', id?: string): void {
    if ((event.target as Element | null)?.closest('input, textarea, [contenteditable="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    this.docStore.finishConfigEdit();
    this.onPointerUp();
    this.menuStore.openContext(event, type, id);
  }
  menuAction(action: string): void {
    const menu = this.editor.canvasMenu();
    if (!menu) return;
    if (action === 'add') {
      this.menuStore.openPicker(menu.x, menu.y, menu.point);
      return;
    }
    if (action === 'next' || action.startsWith('next-')) {
      const node = this.editor.selectedNode();
      if (node)
        this.menuStore.addNext(
          node.id,
          undefined,
          action === 'next-false' ? 'false' : isBranchNode(node.type) ? 'true' : 'default'
        );
      return;
    }
    if (action === 'insert') {
      this.menuStore.insertStep();
      return;
    }
    this.menuStore.closeCanvasMenu(false);
    if (action === 'save-fragment') {
      this.editor.openFragmentForm();
      return;
    }
    if (action === 'configure') this.editor.configureSelection();
    else if (action === 'rename' && this.editor.selectedNode())
      this.startEditing(null, this.editor.selectedNode()!.id);
    else if (action === 'duplicate') this.editor.duplicate();
    else if (action === 'copy') this.editor.copySelection();
    else if (action === 'delete' || action === 'bypass') this.editor.removeSelected(action === 'bypass');
    else if (action === 'undo') this.editor.undo();
    else if (action === 'redo') this.editor.redo();
    else if (action === 'layout') this.editor.autoLayout();
    else if (action === 'fit') this.editor.fit();
    if (action !== 'configure' && action !== 'rename') this.editor.focusCanvas();
  }

  onCanvasPointerDown(event: PointerEvent): void {
    this.moved = false;
    const target = event.target as Element;
    if (target.closest('button, input, textarea, .empty-state')) return;
    if (this.editor.tool() !== 'hand' && !this.spacePressed && event.button !== 1) {
      if (event.button === 0 && this.editor.tool() === 'select' && !target.closest('.element, .link-group')) {
        const point = this.worldPoint(event.clientX, event.clientY);
        this.marquee.set({
          startX: point.x,
          startY: point.y,
          x: point.x,
          y: point.y,
          baseIds: event.shiftKey ? [...this.editor.selectedNodeIds()] : [],
        });
        this.canvas().nativeElement.setPointerCapture(event.pointerId);
      }
      return;
    }
    event.preventDefault();
    this.pan = { ...this.viewport.view(), clientX: event.clientX, clientY: event.clientY };
    this.canvas().nativeElement.setPointerCapture(event.pointerId);
  }

  onPointerDown(event: PointerEvent, id: string): void {
    if (this.editor.tool() === 'hand' || this.spacePressed || event.button === 1) return;
    if (event.button !== 0) return;
    event.stopPropagation();
    if ((event.target as Element).closest('input, button')) return;
    if (this.editor.tool() === 'link') {
      this.wiring.pickLink(id);
      return;
    }
    const node = this.docStore.nodes().find((n) => n.id === id);
    if (!node) return;
    if (event.shiftKey) {
      this.editor.selectNode(id, false, true);
      return;
    }
    if (!this.editor.selectedNodeIds().includes(id)) this.editor.selectNode(id);
    this.docStore.finishConfigEdit();
    this.moved = false;
    this.drag = {
      id,
      x: node.x,
      y: node.y,
      clientX: event.clientX,
      clientY: event.clientY,
      before: structuredClone(this.docStore.diagram()),
      nodes: this.editor.selectedNodes().map(({ id, x, y }) => ({ id, x, y })),
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  onPointerMove(event: PointerEvent): void {
    if (this.marquee()) {
      const m = this.marquee()!;
      const point = this.worldPoint(event.clientX, event.clientY);
      if (Math.hypot(point.x - m.startX, point.y - m.startY) * this.viewport.view().zoom > 4)
        this.moved = true;
      this.marquee.set({ ...m, x: point.x, y: point.y });
    } else if (this.connectionDrag) {
      const drag = this.connectionDrag;
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5 && !drag.moved) return;
      drag.moved = true;
      const from = this.docStore.nodes().find((node) => node.id === drag.from);
      if (!from) return;
      const point = this.worldPoint(event.clientX, event.clientY);
      this.connectionPreview.set({
        x1: from.x + NODE_W,
        y1: from.y + (drag.output === 'true' ? 34 : drag.output === 'false' ? 74 : NODE_H / 2),
        x2: point.x,
        y2: point.y,
      });
    } else if (this.pan) {
      this.moved = true;
      this.viewport.view.update((v) => ({
        ...v,
        x: this.pan!.x + event.clientX - this.pan!.clientX,
        y: this.pan!.y + event.clientY - this.pan!.clientY,
      }));
    } else if (this.drag) {
      const dx = (event.clientX - this.drag.clientX) / this.viewport.view().zoom;
      const dy = (event.clientY - this.drag.clientY) / this.viewport.view().zoom;
      if (Math.abs(dx) + Math.abs(dy) < 3 && !this.moved) return;
      this.moved = true;
      const moving = this.drag.nodes;
      const safeX = Math.max(
        -Math.min(...moving.map((n) => n.x)),
        Math.min(WORLD_W - NODE_W - Math.max(...moving.map((n) => n.x)), dx)
      );
      const safeY = Math.max(
        -Math.min(...moving.map((n) => n.y)),
        Math.min(WORLD_H - NODE_H - Math.max(...moving.map((n) => n.y)), dy)
      );
      this.docStore.dragMoveNodes(moving, safeX, safeY, (x, y) => this.viewport.clamp(x, y));
    }
  }

  onPointerUp(event?: PointerEvent): void {
    const marquee = this.marquee();
    const rect = this.selectionRect();
    this.marquee.set(null);
    if (marquee && rect && this.moved && event) {
      const selected = this.docStore
        .nodes()
        .filter(
          (node) =>
            node.x < rect.x + rect.w &&
            node.x + NODE_W > rect.x &&
            node.y < rect.y + rect.h &&
            node.y + NODE_H > rect.y
        )
        .map((node) => node.id);
      this.editor.selectMany([...new Set([...marquee.baseIds, ...selected])]);
    }
    if (this.drag && this.moved) this.docStore.remember(this.drag.before);
    this.drag = null;
    this.pan = null;
    const connection = this.connectionDrag;
    this.connectionDrag = null;
    this.connectionPreview.set(null);
    if (!connection?.moved || !event) return;
    this.moved = true;
    this.suppressPortClick = true;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const nodeId = target?.closest<HTMLElement>('.thinking-node')?.dataset['nodeId'];
    if (nodeId) {
      if (nodeId === connection.from) return;
      this.wiring.connectFrom(connection.from, undefined, connection.output);
      this.wiring.pickLink(nodeId);
      this.editor.tool.set('select');
      this.editor.linkFrom.set(null);
    } else if (target?.closest('.canvas') && !target.closest('button, .empty-state')) {
      this.menuStore.openPicker(
        event.clientX,
        event.clientY,
        this.worldPoint(event.clientX, event.clientY),
        connection.from,
        connection.output
      );
    }
  }

  onPointerCancel(): void {
    this.marquee.set(null);
    this.connectionDrag = null;
    this.connectionPreview.set(null);
    this.onPointerUp();
  }

  startConnection(event: PointerEvent, id: string, output: CanvasLink['output'] = 'default'): void {
    event.stopPropagation();
    if (event.button !== 0) return;
    this.suppressPortClick = false;
    this.menuStore.closeCanvasMenu(false);
    this.editor.selectNode(id);
    this.connectionDrag = { from: id, output, x: event.clientX, y: event.clientY, moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  onPortClick(id: string, event: MouseEvent, output: CanvasLink['output'] = 'default'): void {
    event.stopPropagation();
    if (this.suppressPortClick) {
      this.suppressPortClick = false;
      return;
    }
    this.wiring.connectFrom(id, event, output);
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.menuStore.closeCanvasMenu(false);
    if (event.ctrlKey || event.metaKey) {
      const rect = this.canvas().nativeElement.getBoundingClientRect();
      this.viewport.zoomTo(
        this.viewport.view().zoom * Math.exp(-event.deltaY * 0.008),
        event.clientX - rect.left,
        event.clientY - rect.top
      );
    } else this.viewport.panByWheel(event.deltaX, event.deltaY);
  }

  activateNode(id: string): void {
    if (this.editor.tool() === 'link') this.wiring.pickLink(id);
    else this.editor.selectNode(id);
  }

  startEditing(event: Event | null, id: string): void {
    event?.stopPropagation();
    if (this.editor.tool() === 'link') return;
    this.editor.selectNode(id);
    this.editor.editing.set(id);
    setTimeout(() => {
      const input = this.canvas().nativeElement.querySelector<HTMLInputElement>('.node-name-input');
      input?.focus();
      input?.select();
    });
  }

  showNodeResult(id: string): void {
    const step = this.runStore
      .runState()
      ?.steps.filter((item) => item.nodeId === id)
      .at(-1);
    if (!step) {
      this.ui.notify(this.t('В выбранном запуске ещё нет результата этого шага.'));
      return;
    }
    this.runStore.activeStep.set(step.id);
    this.runStore.showSkipped.set(step.status === 'skipped');
    this.runStore.runnerOpen.set(true);
    this.runStore.runTab.set('trace');
  }

  nodeSummary(node: CanvasNode): string {
    return nodeSummary(node, this.i18n.locale());
  }

  pickTarget(id: string, event: Event): void {
    event.stopPropagation();
    if (this.editor.linkFrom()) this.wiring.pickLink(id);
    else this.editor.selectNode(id);
  }

  nodeHasIssue(id: string): boolean {
    return this.ui.showValidation() && this.docStore.issues().some((issue) => issue.nodeId === id);
  }

  nodeStep(id: string) {
    const run = this.runStore.runState();
    return run?.workflowId === this.docStore.diagram().id &&
      !this.docStore.dirty() &&
      run.revision === this.docStore.revision()
      ? run.steps.filter((step) => step.nodeId === id).at(-1)
      : undefined;
  }

  statusLabel(status?: string): string {
    return this.t(
      (
        {
          running: 'Выполняется',
          waiting: 'Ожидание',
          completed: 'Завершён',
          failed: 'Ошибка',
          aborted: 'Остановлен',
          skipped: 'Пропущен',
        } as Record<string, string>
      )[status ?? ''] ?? 'Готов к запуску'
    );
  }

  @HostListener('document:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (document.querySelector('dialog[open]')) return;
    if (this.editor.canvasMenu()) {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.menuStore.closeCanvasMenu();
      }
      return;
    }
    const target = event.target as HTMLElement;
    if (event.key === 'Escape') {
      if (this.editor.editing()) return;
      this.onPointerCancel();
      this.graphs.pendingAction.set(null);
      if (!this.graphs.describeBusy()) this.graphs.describeOpen.set(false);
      this.ui.exportOpen.set(false);
      this.ui.sidebarOpen.set(false);
      this.ui.inspectorOpen.set(false);
      this.editor.resetSelection();
      return;
    }
    if (this.graphs.describeOpen() || this.graphs.pendingAction()) return;
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const mod = event.ctrlKey || event.metaKey;
    const canvasFocus =
      !!target.closest('.canvas, .selection-toolbar, .tools, .layer-list') || target === document.body;
    if (mod && event.code === 'KeyA' && canvasFocus) {
      event.preventDefault();
      this.editor.selectMany(this.docStore.nodes().map((node) => node.id));
    } else if (
      mod &&
      event.code === 'KeyC' &&
      canvasFocus &&
      window.getSelection()?.isCollapsed !== false &&
      this.editor.selectedNodes().length
    ) {
      event.preventDefault();
      this.editor.copySelection();
    } else if (mod && event.code === 'KeyV' && canvasFocus && this.docStore.clipboard) {
      event.preventDefault();
      this.editor.insertFragment(this.docStore.clipboard);
    } else if (event.key === 'F2' && this.editor.selectedNode()) {
      event.preventDefault();
      this.startEditing(null, this.editor.selectedNode()!.id);
    } else if (event.key === 'Enter' && target === this.canvas().nativeElement && this.editor.selection()) {
      event.preventDefault();
      this.editor.configureSelection();
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const node = this.editor.selectedNode();
      const toolbar = this.selectionToolbar();
      const rect = this.canvas().nativeElement.getBoundingClientRect();
      this.openCanvasContext(
        new MouseEvent('contextmenu', {
          clientX: rect.left + (toolbar?.x ?? this.viewport.size().w / 2),
          clientY: rect.top + (toolbar?.y ?? this.viewport.size().h / 2),
        }),
        node ? 'node' : this.editor.selectedLink() ? 'link' : 'canvas',
        this.editor.selection()?.id
      );
    } else if (mod && event.code === 'KeyZ') {
      event.preventDefault();
      event.shiftKey ? this.editor.redo() : this.editor.undo();
    } else if (mod && event.code === 'KeyY') {
      event.preventDefault();
      this.editor.redo();
    } else if (mod && event.code === 'KeyD') {
      event.preventDefault();
      this.editor.duplicate();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      this.editor.removeSelected();
    } else if (event.code === 'Space' && target.tagName !== 'BUTTON') {
      event.preventDefault();
      this.spacePressed = true;
    } else if (!mod && !event.altKey) {
      if (event.key === '/') {
        event.preventDefault();
        if (this.ui.tab() === 'templates') this.ui.tab.set('shapes');
        this.ui.inspectorOpen.set(false);
        if (window.innerWidth <= 760) this.ui.sidebarOpen.set(true);
        setTimeout(() => document.querySelector<HTMLInputElement>('.search-field input')?.focus());
      } else if (event.code === 'KeyV') this.editor.setTool('select');
      else if (event.code === 'KeyH') this.editor.setTool('hand');
      else if (event.code === 'KeyC') this.editor.setTool('create');
      else if (event.code === 'KeyL') this.editor.setTool('link');
      else if (event.code === 'KeyF') this.editor.fit();
      else if (event.key.startsWith('Arrow') && this.editor.selectedNode()) {
        event.preventDefault();
        const n = this.editor.selectedNode()!;
        const step = event.shiftKey ? 32 : 8;
        this.editor.updateNode(
          event.key === 'ArrowRight' || event.key === 'ArrowLeft'
            ? { x: n.x + (event.key === 'ArrowRight' ? step : -step) }
            : { y: n.y + (event.key === 'ArrowDown' ? step : -step) }
        );
      }
    }
  }

  @HostListener('document:keyup', ['$event'])
  onKeyUp(event: KeyboardEvent): void {
    if (event.code === 'Space') this.spacePressed = false;
  }

  @HostListener('window:blur')
  onBlur(): void {
    this.spacePressed = false;
    this.onPointerCancel();
  }

  private worldPoint(clientX: number, clientY: number) {
    return this.viewport.worldPoint(this.canvas().nativeElement.getBoundingClientRect(), clientX, clientY);
  }
}
