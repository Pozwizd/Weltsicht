import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  HostListener,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  CanvasLink,
  CanvasNode,
  COLORS,
  Diagram,
  diagramSvg,
  edge,
  emptyDiagram,
  makeLink,
  makeNode,
  nodeDefinition,
  defaultInputPort,
  isBranchNode,
  connectionIssue,
  NODE_H,
  NODE_W,
  NodeColor,
  parseDiagram,
  NodeType,
  NodeConfig,
  NODE_TYPES,
  TemplateKind,
  RunState,
  RunSummary,
  RuntimeHealth,
  SavedWorkflow,
  validateWorkflow,
  STORAGE_KEY,
  templateDiagram,
  WORLD_H,
  WORLD_W,
} from './diagram.model';
import { api, runtimeApi } from './runtime-client';
import { IconsComponent } from './icons.component';
import { OpenAIAuthComponent } from './openai-auth.component';
import { CanvasMenuComponent, CanvasMenu } from './canvas-menu.component';
import { RunStepComponent } from './run-step.component';
import { RunComparisonComponent } from './run-comparison.component';
import { extractFragment, instantiateFragment } from '../../shared/fragments';
import type { WorkflowFragment } from '../../shared/fragments';

type Tool = 'select' | 'create' | 'link' | 'hand';
type Selection = { type: 'node' | 'link'; id: string } | null;

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    IconsComponent,
    OpenAIAuthComponent,
    CanvasMenuComponent,
    RunStepComponent,
    RunComparisonComponent,
  ],
  templateUrl: './app.component.html',
})
export class AppComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private readonly openaiAuth = viewChild.required(OpenAIAuthComponent);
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
  private toastTimer?: ReturnType<typeof setTimeout>;
  private menuFocus: HTMLElement | null = null;
  private deletionSnapshot: Diagram | null = null;
  private connectionDrag: {
    from: string;
    output: CanvasLink['output'];
    x: number;
    y: number;
    moved: boolean;
  } | null = null;
  private suppressPortClick = false;
  private previousFocus: HTMLElement | null = null;
  private stream: EventSource | null = null;
  private configEdit: Diagram | null = null;
  private savedToOpen: SavedWorkflow | null = null;
  private pendingRequest: { id: string; workflowId: string; revision: number; input: string } | null = null;
  private pendingReplay: { id: string; runId: string; nodeId: string; revision: number } | null = null;
  private clipboard: WorkflowFragment | null = null;
  private readonly undoStack = signal<Diagram[]>([]);
  private readonly redoStack = signal<Diagram[]>([]);

  readonly diagram = signal<Diagram>(emptyDiagram());
  readonly nodes = computed(() => this.diagram().nodes);
  readonly links = computed(() => this.diagram().links);
  readonly tool = signal<Tool>('select');
  readonly shape = signal<NodeType>('agent');
  readonly selection = signal<Selection>(null);
  readonly selectionIds = signal<string[]>([]);
  readonly selectedNodeIds = computed(() =>
    this.selection()?.type === 'node'
      ? this.selectionIds().includes(this.selection()!.id)
        ? this.selectionIds()
        : [this.selection()!.id]
      : [],
  );
  readonly selectedNodes = computed(() =>
    this.nodes().filter((node) => this.selectedNodeIds().includes(node.id)),
  );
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
  readonly linkFrom = signal<string | null>(null);
  readonly editing = signal<string | null>(null);
  readonly size = signal({ w: 1, h: 1 });
  readonly view = signal({ x: 0, y: 0, zoom: 1 });
  readonly snap = signal(true);
  readonly tab = signal<'shapes' | 'templates' | 'layers' | 'graphs' | 'patterns'>('shapes');
  readonly search = signal('');
  readonly sidebarOpen = signal(false);
  readonly inspectorOpen = signal(false);
  readonly exportOpen = signal(false);
  readonly pendingAction = signal<'new' | TemplateKind | 'saved' | null>(null);
  readonly toast = signal('');
  readonly toastUndo = signal(false);
  readonly canvasMenu = signal<CanvasMenu | null>(null);
  readonly connectionPreview = signal<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  readonly storageStatus = signal<'saved' | 'unavailable'>('saved');
  readonly ready = signal(false);
  readonly shapes = NODE_TYPES;
  readonly health = signal<RuntimeHealth | null>(null);
  readonly openaiMethod = computed(
    () => this.health()?.providers.find((provider) => provider.id === 'openai')?.method ?? 'none',
  );
  readonly serverError = signal('');
  readonly library = signal<SavedWorkflow[]>([]);
  readonly fragments = signal<WorkflowFragment[]>([]);
  readonly fragmentName = signal('');
  readonly fragmentBusy = signal(false);
  readonly fragmentFormOpen = signal(false);
  readonly revisions = signal<Record<string, number>>({});
  readonly savedCopies = signal<Record<string, string>>({});
  readonly revision = computed(() => this.revisions()[this.diagram().id] ?? 0);
  readonly dirty = computed(() => JSON.stringify(this.diagram()) !== this.savedCopies()[this.diagram().id]);
  readonly saveBusy = signal(false);
  readonly runBusy = signal(false);
  readonly runnerOpen = signal(false);
  readonly runInput = signal('');
  readonly runState = signal<RunState | null>(null);
  readonly runHistory = signal<RunSummary[]>([]);
  readonly runId = signal('');
  readonly runTab = signal<'trace' | 'result' | 'history' | 'compare'>('trace');
  readonly comparisonRun = signal<RunState | null>(null);
  readonly showSkipped = signal(false);
  readonly decisionNote = signal('');
  readonly decisionBusy = signal(false);
  readonly decisionError = signal('');
  readonly visibleSteps = computed(() =>
    (this.runState()?.steps ?? []).filter((step) => this.showSkipped() || step.status !== 'skipped'),
  );
  readonly streamConnected = signal(false);
  readonly activeStep = signal('');
  readonly showValidation = signal(false);
  readonly issues = computed(() => validateWorkflow(this.diagram()));
  readonly running = computed(() => ['running', 'waiting'].includes(this.runState()?.status ?? ''));
  readonly isBranchNode = isBranchNode;
  readonly linkOutput = signal<CanvasLink['output']>('default');
  readonly colors = COLORS;
  readonly worldW = WORLD_W;
  readonly worldH = WORLD_H;
  readonly canUndo = computed(() => this.undoStack().length > 0);
  readonly canRedo = computed(() => this.redoStack().length > 0);
  readonly selectedNode = computed(() =>
    this.selection()?.type === 'node' ? this.nodes().find((n) => n.id === this.selection()!.id) : undefined,
  );
  readonly selectedLink = computed(() =>
    this.selection()?.type === 'link' ? this.links().find((l) => l.id === this.selection()!.id) : undefined,
  );
  readonly selectionToolbar = computed(() => {
    const node = this.selectedNode();
    const link = this.selectedLink();
    const path = link ? this.linkPaths().find((item) => item.id === link.id) : undefined;
    if (!node && !path) return null;
    const v = this.view();
    const x = (node ? node.x + NODE_W / 2 : path!.x) * v.zoom + v.x;
    const y = (node ? node.y : path!.y) * v.zoom + v.y;
    if (x < 0 || x > this.size().w || y < -NODE_H * v.zoom || y > this.size().h) return null;
    return { x: Math.max(110, Math.min(this.size().w - 110, x)), y: Math.max(10, y - 45) };
  });
  readonly filteredShapes = computed(() =>
    this.shapes.filter((s) =>
      `${s.name} ${s.description}`.toLowerCase().includes(this.search().toLowerCase()),
    ),
  );
  readonly filteredNodes = computed(() =>
    this.nodes().filter((n) => n.label.toLowerCase().includes(this.search().toLowerCase())),
  );
  readonly zoomPercent = computed(() => Math.round(this.view().zoom * 100));
  readonly sceneTransform = computed(
    () => `translate(${this.view().x}px, ${this.view().y}px) scale(${this.view().zoom})`,
  );
  readonly hint = computed(() =>
    this.tool() === 'create'
      ? 'Нажмите на холст, чтобы добавить фигуру'
      : this.tool() === 'link'
        ? this.linkFrom()
          ? 'Выберите второй элемент · Esc — отмена'
          : 'Выберите первый элемент для связи'
        : this.tool() === 'hand'
          ? 'Перетаскивайте холст для навигации'
          : 'Двойной клик — новый узел · ПКМ — действия · Пробел — перемещение',
  );
  readonly linkPaths = computed(() =>
    this.links().flatMap((link) => {
      const from = this.nodes().find((n) => n.id === link.from);
      const to = this.nodes().find((n) => n.id === link.to);
      return from && to ? [{ ...link, ...edge(from, to, link.style, link.output) }] : [];
    }),
  );

  constructor() {
    afterNextRender(() => {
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
          if (typeof draft.runId === 'string') this.runId.set(draft.runId);
        }
      } catch {
        this.notify('Сохранённую диаграмму не удалось открыть. Можно импортировать JSON-файл.');
      }
      this.ready.set(true);
      const element = this.canvas().nativeElement;
      const sync = (): void =>
        this.size.set({ w: Math.max(1, element.clientWidth), h: Math.max(1, element.clientHeight) });
      sync();
      if (this.nodes().length) this.fit();
      const observer = new ResizeObserver(sync);
      observer.observe(element);
      this.destroyRef.onDestroy(() => {
        observer.disconnect();
        clearTimeout(this.toastTimer);
        this.stream?.close();
      });
      void this.refreshRuntime();
    });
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
            runId: this.runId(),
          }),
        );
        this.storageStatus.set('saved');
      } catch {
        if (this.storageStatus() !== 'unavailable') {
          this.notify('Автосохранение недоступно. Скачайте JSON, чтобы сохранить диаграмму.');
        }
        this.storageStatus.set('unavailable');
      }
    });
    effect((onCleanup) => {
      const action = this.pendingAction();
      const timer = setTimeout(() => {
        if (action) document.querySelector<HTMLButtonElement>('.confirm-dialog button')?.focus();
        else {
          this.previousFocus?.focus();
          this.previousFocus = null;
        }
      });
      onCleanup(() => clearTimeout(timer));
    });
  }

  setTool(tool: Tool): void {
    this.closeCanvasMenu(false);
    this.tool.set(tool);
    this.linkFrom.set(null);
    this.editing.set(null);
  }

  addShape(kind: NodeType): void {
    if (this.nodes().length >= 200) {
      this.notify('В графе уже 200 узлов.');
      return;
    }
    this.shape.set(kind);
    const { w, h } = this.size();
    const v = this.view();
    const offset = (this.nodes().length % 5) * 24;
    const position = this.freePosition(
      (w / 2 - v.x) / v.zoom - NODE_W / 2 + offset,
      (h / 2 - v.y) / v.zoom - NODE_H / 2 + offset,
    );
    this.add(position.x, position.y, kind);
    this.revealNode(this.selectedNode()!);
    this.setTool('select');
    this.sidebarOpen.set(false);
  }

  onCanvasClick(event: MouseEvent): void {
    if (this.moved) {
      this.moved = false;
      return;
    }
    const target = event.target as Element;
    if (target.closest('.element, .link-group, button, .empty-state')) return;
    this.exportOpen.set(false);
    if (this.tool() === 'create') {
      const p = this.worldPoint(event.clientX, event.clientY);
      this.add(p.x - NODE_W / 2, p.y - NODE_H / 2, this.shape());
    } else {
      this.selection.set(null);
      this.linkFrom.set(null);
    }
  }

  onCanvasDoubleClick(event: MouseEvent): void {
    if (
      (event.target as Element).closest('.element, .link-group, button, .empty-state') ||
      this.tool() === 'create' ||
      this.tool() === 'hand'
    )
      return;
    event.preventDefault();
    this.openPicker(event.clientX, event.clientY, this.worldPoint(event.clientX, event.clientY));
  }

  openFirstNode(event: MouseEvent): void {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    this.openPicker(
      event.clientX,
      event.clientY,
      this.worldPoint(rect.left + this.size().w / 2, rect.top + this.size().h / 2),
    );
  }

  openCanvasContext(event: MouseEvent, type: 'canvas' | 'node' | 'link' = 'canvas', id?: string): void {
    if ((event.target as Element | null)?.closest('input, textarea, [contenteditable="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    this.finishConfigEdit();
    this.onPointerUp();
    if (type === 'node' && id && !this.selectedNodeIds().includes(id)) this.selectNode(id);
    else if (type === 'link' && id) this.selectLink(event, id);
    else if (type === 'canvas') this.resetSelection();
    const node = this.selectedNode();
    const group = this.selectedNodes().length > 1;
    const actions: CanvasMenu['actions'] =
      type === 'canvas'
        ? [
            { id: 'add', label: 'Добавить узел…', icon: 'plus', shortcut: 'Двойной клик' },
            { id: 'undo', label: 'Отменить', icon: 'undo', shortcut: 'Ctrl Z', disabled: !this.canUndo() },
            {
              id: 'redo',
              label: 'Повторить',
              icon: 'redo',
              shortcut: 'Ctrl Shift Z',
              disabled: !this.canRedo(),
            },
            { id: 'fit', label: 'Показать весь граф', icon: 'flow', shortcut: 'F' },
          ]
        : type === 'node'
          ? group
            ? [
                { id: 'save-fragment', label: 'Сохранить как приём…', icon: 'layers' },
                { id: 'copy', label: 'Скопировать фрагмент', icon: 'copy', shortcut: 'Ctrl C' },
                { id: 'duplicate', label: 'Дублировать фрагмент', icon: 'copy', shortcut: 'Ctrl D' },
                {
                  id: 'delete',
                  label: `Удалить узлы (${this.selectedNodes().length})`,
                  icon: 'trash',
                  shortcut: 'Del',
                  danger: true,
                },
              ]
            : [
                { id: 'configure', label: 'Настроить узел', icon: 'settings', shortcut: 'Enter' },
                { id: 'rename', label: 'Переименовать', icon: 'note', shortcut: 'F2' },
                ...(node && isBranchNode(node.type)
                  ? [
                      { id: 'next-true', label: 'Добавить в ветку «Да»…', icon: 'plus' },
                      { id: 'next-false', label: 'Добавить в ветку «Нет»…', icon: 'plus' },
                    ]
                  : node?.type !== 'output'
                    ? [{ id: 'next', label: 'Добавить следующий шаг…', icon: 'plus' }]
                    : []),
                { id: 'duplicate', label: 'Дублировать', icon: 'copy', shortcut: 'Ctrl D' },
                { id: 'copy', label: 'Скопировать', icon: 'copy', shortcut: 'Ctrl C' },
                { id: 'save-fragment', label: 'Сохранить как приём…', icon: 'layers' },
                ...(this.canBypass()
                  ? [{ id: 'bypass', label: 'Удалить и соединить соседей', icon: 'link', danger: true }]
                  : []),
                { id: 'delete', label: 'Удалить узел', icon: 'trash', shortcut: 'Del', danger: true },
              ]
          : [
              { id: 'insert', label: 'Вставить шаг в связь…', icon: 'plus' },
              { id: 'configure', label: 'Настроить связь', icon: 'settings' },
              { id: 'delete', label: 'Удалить связь', icon: 'trash', shortcut: 'Del', danger: true },
            ];
    this.showCanvasMenu({
      x: event.clientX,
      y: event.clientY,
      point: this.worldPoint(event.clientX, event.clientY),
      title:
        type === 'canvas'
          ? 'Холст'
          : type === 'link'
            ? 'Связь шагов'
            : group
              ? `Выбрано узлов: ${this.selectedNodes().length}`
              : node?.label || 'Узел',
      actions,
    });
  }

  menuAction(action: string): void {
    const menu = this.canvasMenu();
    if (!menu) return;
    if (action === 'add') {
      this.openPicker(menu.x, menu.y, menu.point);
      return;
    }
    if (action === 'next' || action.startsWith('next-')) {
      const node = this.selectedNode();
      if (node)
        this.addNext(
          node.id,
          undefined,
          action === 'next-false' ? 'false' : isBranchNode(node.type) ? 'true' : 'default',
        );
      return;
    }
    if (action === 'insert') {
      this.insertStep();
      return;
    }
    this.closeCanvasMenu(false);
    if (action === 'save-fragment') {
      this.openFragmentForm();
      return;
    }
    if (action === 'configure') this.configureSelection();
    else if (action === 'rename' && this.selectedNode()) this.startEditing(null, this.selectedNode()!.id);
    else if (action === 'duplicate') this.duplicate();
    else if (action === 'copy') this.copySelection();
    else if (action === 'delete' || action === 'bypass') this.removeSelected(action === 'bypass');
    else if (action === 'undo') this.undo();
    else if (action === 'redo') this.redo();
    else if (action === 'fit') this.fit();
    if (action !== 'configure' && action !== 'rename') this.focusCanvas();
  }

  closeCanvasMenu(restoreFocus = true): void {
    if (!this.canvasMenu()) return;
    this.canvasMenu.set(null);
    if (restoreFocus) {
      if (this.menuFocus?.isConnected && this.menuFocus !== document.body) this.menuFocus.focus();
      else this.focusCanvas();
    }
  }

  private showCanvasMenu(menu: CanvasMenu): void {
    if (!this.canvasMenu()) this.menuFocus = document.activeElement as HTMLElement | null;
    this.exportOpen.set(false);
    this.canvasMenu.set(menu);
  }

  private openPicker(
    x: number,
    y: number,
    point: { x: number; y: number },
    source?: string,
    output: CanvasLink['output'] = 'default',
    linkId?: string,
  ): void {
    const choices = this.shapes
      .filter(
        (item) =>
          (!source || item.inputs.length > 0) &&
          (!linkId || (item.outputs.length === 1 && item.outputs[0].id === 'default')),
      )
      .map((item) => item.type);
    this.showCanvasMenu({
      x,
      y,
      point,
      source,
      output,
      linkId,
      title: linkId
        ? 'Вставить шаг в связь'
        : source
          ? output === 'true'
            ? 'Следующий шаг · Да'
            : output === 'false'
              ? 'Следующий шаг · Нет'
              : 'Следующий шаг'
          : 'Добавить узел',
      actions: [],
      choices,
    });
  }

  addNext(id: string, event?: MouseEvent, output: CanvasLink['output'] = 'default'): void {
    event?.stopPropagation();
    const node = this.nodes().find((item) => item.id === id);
    if (!node || node.type === 'output') return;
    this.selectNode(id);
    const branch = isBranchNode(node.type) ? (output === 'false' ? 'false' : 'true') : 'default';
    const point = {
      x: node.x + NODE_W + 100 + NODE_W / 2,
      y: node.y + NODE_H / 2 + (branch === 'true' ? -100 : branch === 'false' ? 100 : 0),
    };
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const v = this.view();
    this.openPicker(
      event?.clientX ?? rect.left + (node.x + NODE_W) * v.zoom + v.x,
      event?.clientY ?? rect.top + node.y * v.zoom + v.y,
      point,
      id,
      branch,
    );
  }

  insertStep(event?: MouseEvent): void {
    event?.stopPropagation();
    const link = this.selectedLink();
    const path = this.linkPaths().find((item) => item.id === link?.id);
    if (!link || !path) return;
    const menu = this.canvasMenu();
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const v = this.view();
    this.openPicker(
      event?.clientX ?? menu?.x ?? rect.left + path.x * v.zoom + v.x,
      event?.clientY ?? menu?.y ?? rect.top + path.y * v.zoom + v.y,
      { x: path.x, y: path.y },
      link.from,
      link.output,
      link.id,
    );
  }

  createFromMenu(type: NodeType): void {
    const menu = this.canvasMenu();
    if (!menu?.choices?.includes(type)) return;
    if (this.nodes().length >= 200 || this.links().length + (menu.source ? 1 : 0) > 600) {
      this.notify('Достигнут лимит: 200 узлов и 600 связей.');
      return;
    }
    if (menu.source && !this.nodes().some((node) => node.id === menu.source)) return;
    const position = this.freePosition(menu.point.x - NODE_W / 2, menu.point.y - NODE_H / 2);
    const node = makeNode(type, position.x, position.y);
    let links = this.links();
    if (menu.linkId) {
      const link = links.find((item) => item.id === menu.linkId);
      if (!link) return;
      links = [
        ...links.map((item) =>
          item.id === link.id ? { ...item, to: node.id, targetPort: defaultInputPort(node.type) } : item,
        ),
        makeLink(node.id, link.to, 'default', link.targetPort),
      ];
    } else if (menu.source)
      links = [...links, makeLink(menu.source, node.id, menu.output, defaultInputPort(node.type))];
    this.commit({ ...this.diagram(), nodes: [...this.nodes(), node], links });
    this.closeCanvasMenu(false);
    this.resetSelection();
    this.selectNode(node.id);
    this.revealNode(node);
    this.focusCanvas();
  }

  configureSelection(): void {
    if (this.selectedNodes().length > 1) {
      this.openFragmentForm();
      return;
    }
    this.inspectorOpen.set(true);
    this.sidebarOpen.set(false);
    setTimeout(() =>
      document
        .querySelector<HTMLInputElement>(
          this.selectedNode() ? 'input[aria-label="Название узла"]' : 'input[aria-label="Подпись связи"]',
        )
        ?.focus(),
    );
  }

  private freePosition(x: number, y: number) {
    for (let radius = 0; radius <= 18; radius++) {
      const offsets =
        radius === 0
          ? [[0, 0]]
          : [
              [0, radius],
              [0, -radius],
              [radius, 0],
              [-radius, 0],
              [radius, radius],
              [-radius, radius],
            ];
      for (const [dx, dy] of offsets) {
        const p = this.clamp(x + dx * (NODE_W + 40), y + dy * (NODE_H + 40));
        if (
          !this.nodes().some(
            (node) => Math.abs(node.x - p.x) < NODE_W + 24 && Math.abs(node.y - p.y) < NODE_H + 24,
          )
        )
          return p;
      }
    }
    return this.clamp(x, y);
  }

  private revealNode(node: CanvasNode): void {
    const v = this.view();
    const left = node.x * v.zoom + v.x;
    const top = node.y * v.zoom + v.y;
    const right = left + NODE_W * v.zoom;
    const bottom = top + NODE_H * v.zoom;
    this.view.set({
      ...v,
      x: v.x + (left < 50 ? 50 - left : right > this.size().w - 50 ? this.size().w - 50 - right : 0),
      y: v.y + (top < 65 ? 65 - top : bottom > this.size().h - 100 ? this.size().h - 100 - bottom : 0),
    });
  }

  private focusCanvas(): void {
    this.canvas().nativeElement.focus({ preventScroll: true });
  }

  onCanvasPointerDown(event: PointerEvent): void {
    this.moved = false;
    const target = event.target as Element;
    if (target.closest('button, input, textarea, .empty-state')) return;
    if (this.tool() !== 'hand' && !this.spacePressed && event.button !== 1) {
      if (event.button === 0 && this.tool() === 'select' && !target.closest('.element, .link-group')) {
        const point = this.worldPoint(event.clientX, event.clientY);
        this.marquee.set({
          startX: point.x,
          startY: point.y,
          x: point.x,
          y: point.y,
          baseIds: event.shiftKey ? [...this.selectedNodeIds()] : [],
        });
        this.canvas().nativeElement.setPointerCapture(event.pointerId);
      }
      return;
    }
    event.preventDefault();
    this.pan = { ...this.view(), clientX: event.clientX, clientY: event.clientY };
    this.canvas().nativeElement.setPointerCapture(event.pointerId);
  }

  onPointerDown(event: PointerEvent, id: string): void {
    if (this.tool() === 'hand' || this.spacePressed || event.button === 1) return;
    if (event.button !== 0) return;
    event.stopPropagation();
    if ((event.target as Element).closest('input, button')) return;
    if (this.tool() === 'link') {
      this.pickLink(id);
      return;
    }
    const node = this.nodes().find((n) => n.id === id);
    if (!node) return;
    if (event.shiftKey) {
      this.selectNode(id, false, true);
      return;
    }
    if (!this.selectedNodeIds().includes(id)) this.selectNode(id);
    this.finishConfigEdit();
    this.moved = false;
    this.drag = {
      id,
      x: node.x,
      y: node.y,
      clientX: event.clientX,
      clientY: event.clientY,
      before: structuredClone(this.diagram()),
      nodes: this.selectedNodes().map(({ id, x, y }) => ({ id, x, y })),
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  onPointerMove(event: PointerEvent): void {
    if (this.marquee()) {
      const m = this.marquee()!;
      const point = this.worldPoint(event.clientX, event.clientY);
      if (Math.hypot(point.x - m.startX, point.y - m.startY) * this.view().zoom > 4) this.moved = true;
      this.marquee.set({ ...m, x: point.x, y: point.y });
    } else if (this.connectionDrag) {
      const drag = this.connectionDrag;
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5 && !drag.moved) return;
      drag.moved = true;
      const from = this.nodes().find((node) => node.id === drag.from);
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
      this.view.update((v) => ({
        ...v,
        x: this.pan!.x + event.clientX - this.pan!.clientX,
        y: this.pan!.y + event.clientY - this.pan!.clientY,
      }));
    } else if (this.drag) {
      const dx = (event.clientX - this.drag.clientX) / this.view().zoom;
      const dy = (event.clientY - this.drag.clientY) / this.view().zoom;
      if (Math.abs(dx) + Math.abs(dy) < 3 && !this.moved) return;
      this.moved = true;
      const moving = this.drag.nodes;
      const safeX = Math.max(
        -Math.min(...moving.map((n) => n.x)),
        Math.min(WORLD_W - NODE_W - Math.max(...moving.map((n) => n.x)), dx),
      );
      const safeY = Math.max(
        -Math.min(...moving.map((n) => n.y)),
        Math.min(WORLD_H - NODE_H - Math.max(...moving.map((n) => n.y)), dy),
      );
      this.diagram.update((d) => ({
        ...d,
        nodes: d.nodes.map((n) => {
          const before = moving.find((item) => item.id === n.id);
          return before ? { ...n, ...this.clamp(before.x + safeX, before.y + safeY) } : n;
        }),
      }));
    }
  }

  onPointerUp(event?: PointerEvent): void {
    const marquee = this.marquee();
    const rect = this.selectionRect();
    this.marquee.set(null);
    if (marquee && rect && this.moved && event) {
      const selected = this.nodes()
        .filter(
          (node) =>
            node.x < rect.x + rect.w &&
            node.x + NODE_W > rect.x &&
            node.y < rect.y + rect.h &&
            node.y + NODE_H > rect.y,
        )
        .map((node) => node.id);
      this.selectMany([...new Set([...marquee.baseIds, ...selected])]);
    }
    if (this.drag && this.moved) this.remember(this.drag.before);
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
      this.connectFrom(connection.from, undefined, connection.output);
      this.pickLink(nodeId);
      this.tool.set('select');
      this.linkFrom.set(null);
    } else if (target?.closest('.canvas') && !target.closest('button, .empty-state')) {
      this.openPicker(
        event.clientX,
        event.clientY,
        this.worldPoint(event.clientX, event.clientY),
        connection.from,
        connection.output,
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
    this.closeCanvasMenu(false);
    this.selectNode(id);
    this.connectionDrag = { from: id, output, x: event.clientX, y: event.clientY, moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  onPortClick(id: string, event: MouseEvent, output: CanvasLink['output'] = 'default'): void {
    event.stopPropagation();
    if (this.suppressPortClick) {
      this.suppressPortClick = false;
      return;
    }
    this.connectFrom(id, event, output);
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.closeCanvasMenu(false);
    if (event.ctrlKey || event.metaKey) {
      const rect = this.canvas().nativeElement.getBoundingClientRect();
      this.zoomTo(
        this.view().zoom * Math.exp(-event.deltaY * 0.008),
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
    } else this.view.update((v) => ({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }));
  }

  selectNode(id: string, reveal = false, additive = false): void {
    this.finishConfigEdit();
    const ids = additive
      ? this.selectedNodeIds().includes(id)
        ? this.selectedNodeIds().filter((item) => item !== id)
        : [...this.selectedNodeIds(), id]
      : [id];
    this.selectMany(ids);
    this.editing.set(null);
    if (reveal) {
      const n = this.nodes().find((item) => item.id === id)!;
      const { w, h } = this.size();
      this.view.update((v) => ({
        ...v,
        x: w / 2 - (n.x + NODE_W / 2) * v.zoom,
        y: h / 2 - (n.y + NODE_H / 2) * v.zoom,
      }));
      this.sidebarOpen.set(false);
    }
  }

  selectMany(ids: string[]): void {
    const checked = [...new Set(ids)].filter((id) => this.nodes().some((node) => node.id === id));
    this.selectionIds.set(checked);
    this.selection.set(checked.length ? { type: 'node', id: checked[0] } : null);
    this.editing.set(null);
  }

  activateNode(id: string): void {
    if (this.tool() === 'link') this.pickLink(id);
    else this.selectNode(id);
  }

  selectLink(event: Event, id: string): void {
    event.stopPropagation();
    this.selection.set({ type: 'link', id });
    this.linkFrom.set(null);
  }

  startEditing(event: Event | null, id: string): void {
    event?.stopPropagation();
    if (this.tool() === 'link') return;
    this.selectNode(id);
    this.editing.set(id);
    setTimeout(() => {
      const input = this.canvas().nativeElement.querySelector<HTMLInputElement>('.node-name-input');
      input?.focus();
      input?.select();
    });
  }

  textValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
  numberValue(event: Event): number {
    return Number(this.textValue(event));
  }

  renameTitle(event: Event): void {
    const title = this.textValue(event).trim() || 'Новая диаграмма';
    this.commit({ ...this.diagram(), title });
  }

  updateNode(patch: Partial<Omit<CanvasNode, 'id'>>, id = this.selectedNode()?.id): void {
    if (!id) return;
    const node = this.nodes().find((n) => n.id === id);
    if (!node) return;
    const updated = { ...node, ...patch };
    const position = this.clamp(updated.x, updated.y);
    this.commit({
      ...this.diagram(),
      nodes: this.nodes().map((n) =>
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

  updateLink(patch: Partial<Omit<CanvasLink, 'id' | 'from' | 'to'>>): void {
    const selected = this.selectedLink();
    if (selected)
      this.commit({
        ...this.diagram(),
        links: this.links().map((l) => (l.id === selected.id ? { ...l, ...patch } : l)),
      });
  }

  changeKind(event: Event): void {
    const type = this.textValue(event) as NodeType;
    const definition = NODE_TYPES.find((item) => item.type === type)!;
    const fresh = makeNode(type, 0, 0);
    this.updateNode({
      type,
      schemaVersion: definition.version,
      kind: definition.kind,
      color: definition.color,
      config: fresh.config,
    });
    this.diagram.update((graph) => ({
      ...graph,
      links: graph.links.map((link) =>
        link.to === this.selectedNode()?.id ? { ...link, targetPort: defaultInputPort(type) } : link,
      ),
    }));
  }
  setColor(color: NodeColor): void {
    this.updateNode({ color });
  }

  connectFrom(id: string, event?: Event, output: CanvasLink['output'] = 'default'): void {
    event?.stopPropagation();
    const node = this.nodes().find((item) => item.id === id);
    if (!node || node.type === 'output') return;
    this.tool.set('link');
    this.linkFrom.set(id);
    this.linkOutput.set(isBranchNode(node.type) ? (output === 'default' ? 'true' : output) : 'default');
    this.selection.set({ type: 'node', id });
  }

  private pickLink(id: string): void {
    const from = this.linkFrom();
    if (!from || from === id) {
      if (from === id) this.linkFrom.set(null);
      else this.connectFrom(id);
      return;
    }
    if (this.nodes().find((n) => n.id === id)?.type === 'input') {
      this.notify('У задачи нет входящих связей.');
      return;
    }
    if (this.links().some((l) => l.from === from && l.to === id && l.output === this.linkOutput())) {
      this.notify('Эти элементы уже связаны');
      return;
    }
    const target = this.nodes().find((node) => node.id === id)!;
    if (this.links().length >= 600) {
      this.notify('В графе уже 600 связей.');
      return;
    }
    const link = makeLink(from, id, this.linkOutput(), defaultInputPort(target.type));
    const issue = connectionIssue(this.diagram(), link);
    if (issue) {
      this.notify(issue);
      return;
    }
    this.commit({ ...this.diagram(), links: [...this.links(), link] });
    this.selection.set({ type: 'link', id: link.id });
    this.linkFrom.set(null);
  }

  duplicate(): void {
    if (this.selectedNodes().length > 1) {
      this.insertFragment(extractFragment(this.diagram(), this.selectedNodeIds(), 'Копия фрагмента'));
      return;
    }
    const node = this.selectedNode();
    if (!node) return;
    if (this.nodes().length >= 200) {
      this.notify('В графе уже 200 узлов.');
      return;
    }
    const copy = {
      ...structuredClone(node),
      id: crypto.randomUUID(),
      ...this.freePosition(node.x + 32, node.y + 32),
    };
    this.commit({ ...this.diagram(), nodes: [...this.nodes(), copy] });
    this.selection.set({ type: 'node', id: copy.id });
    this.revealNode(copy);
  }

  canBypass(): boolean {
    if (this.selectedNodes().length !== 1) return false;
    const node = this.selectedNode();
    if (!node || !['agent', 'context', 'wait', 'transform'].includes(node.type)) return false;
    const incoming = this.links().filter((link) => link.to === node.id);
    const outgoing = this.links().filter((link) => link.from === node.id);
    if (
      incoming.length !== 1 ||
      outgoing.length !== 1 ||
      incoming[0].from === outgoing[0].to ||
      outgoing[0].output !== 'default'
    )
      return false;
    return !this.links().some(
      (link) =>
        link.from === incoming[0].from && link.to === outgoing[0].to && link.output === incoming[0].output,
    );
  }

  removeSelected(bypass = false): void {
    const selection = this.selection();
    if (!selection) return;
    const ids = new Set(this.selectedNodeIds());
    if (bypass && !this.canBypass()) return;
    const incoming = bypass ? this.links().find((link) => link.to === selection.id) : undefined;
    const outgoing = bypass ? this.links().find((link) => link.from === selection.id) : undefined;
    let links = this.links().filter((link) =>
      selection.type === 'link' ? link.id !== selection.id : !ids.has(link.from) && !ids.has(link.to),
    );
    const removedLinks = this.links().length - links.length;
    if (incoming && outgoing) {
      links = this.links().flatMap((link) =>
        link.id === incoming.id
          ? [{ ...incoming, to: outgoing.to, targetPort: outgoing.targetPort }]
          : link.from === selection.id || link.to === selection.id
            ? []
            : [link],
      );
    }
    this.commit({
      ...this.diagram(),
      nodes: selection.type === 'node' ? this.nodes().filter((n) => !ids.has(n.id)) : this.nodes(),
      links,
    });
    this.resetSelection();
    this.notify(
      selection.type === 'link'
        ? 'Связь удалена'
        : bypass
          ? 'Узел удалён, соседние шаги соединены'
          : `${ids.size > 1 ? `Удалено узлов: ${ids.size}` : 'Узел удалён'}${removedLinks ? ` · связей удалено: ${removedLinks}` : ''}`,
    );
    this.deletionSnapshot = this.diagram();
    this.toastUndo.set(true);
  }

  undoDeletion(): void {
    if (this.toastUndo() && this.deletionSnapshot === this.diagram()) {
      this.undo();
      this.notify('Удаление отменено');
      this.focusCanvas();
    }
  }

  undo(): void {
    this.finishConfigEdit();
    const previous = this.undoStack().at(-1);
    if (!previous) return;
    this.redoStack.update((stack) => [...stack, structuredClone(this.diagram())]);
    this.undoStack.update((stack) => stack.slice(0, -1));
    this.diagram.set(previous);
    this.toastUndo.set(false);
    this.resetSelection();
  }

  redo(): void {
    this.finishConfigEdit();
    const next = this.redoStack().at(-1);
    if (!next) return;
    this.undoStack.update((stack) => [...stack, structuredClone(this.diagram())]);
    this.redoStack.update((stack) => stack.slice(0, -1));
    this.diagram.set(next);
    this.toastUndo.set(false);
    this.resetSelection();
  }

  zoomBy(delta: number): void {
    this.zoomTo(this.view().zoom + delta);
  }
  resetZoom(): void {
    this.zoomTo(1);
  }

  private zoomTo(zoom: number, cx = this.size().w / 2, cy = this.size().h / 2): void {
    const v = this.view();
    const next = Math.max(0.25, Math.min(2, zoom));
    this.view.set({ x: cx - ((cx - v.x) * next) / v.zoom, y: cy - ((cy - v.y) * next) / v.zoom, zoom: next });
  }

  fit(): void {
    if (!this.nodes().length) {
      this.view.set({ x: 0, y: 0, zoom: 1 });
      return;
    }
    const minX = Math.min(...this.nodes().map((n) => n.x));
    const minY = Math.min(...this.nodes().map((n) => n.y));
    const width = Math.max(...this.nodes().map((n) => n.x + NODE_W)) - minX;
    const height = Math.max(...this.nodes().map((n) => n.y + NODE_H)) - minY;
    const { w, h } = this.size();
    const zoom = Math.max(0.25, Math.min(1, (w - 96) / width, (h - 140) / height));
    this.view.set({
      x: (w - width * zoom) / 2 - minX * zoom,
      y: (h - height * zoom) / 2 - minY * zoom,
      zoom,
    });
  }

  requestDiagram(action: 'new' | TemplateKind): void {
    if (this.nodes().length) {
      this.previousFocus = document.activeElement as HTMLElement | null;
      this.pendingAction.set(action);
    } else this.loadDiagram(action);
  }

  confirmDiagram(): void {
    const action = this.pendingAction();
    if (action === 'saved' && this.savedToOpen) this.openSaved(this.savedToOpen);
    else if (action && action !== 'saved') this.loadDiagram(action);
    this.pendingAction.set(null);
  }

  private loadDiagram(action: 'new' | TemplateKind): void {
    const graph = action === 'new' ? emptyDiagram() : templateDiagram(action);
    if (this.size().w < 600 && (action === 'starter' || action === 'research')) {
      graph.nodes = graph.nodes.map((node, index) => ({ ...node, x: 100, y: 80 + index * 180 }));
    }
    this.commit(graph);
    this.resetSelection();
    this.sidebarOpen.set(false);
    this.fit();
    this.notify(
      action === 'new' ? 'Новый граф создан' : 'Структура добавлена. Настройте узлы под свою задачу.',
    );
  }

  async importFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 5_000_000) throw new Error('Файл слишком большой. Максимум — 5 МБ.');
      const diagram = parseDiagram(JSON.parse(await file.text()));
      this.commit(diagram);
      this.resetSelection();
      this.fit();
      this.notify('Граф импортирован. Предыдущий черновик можно вернуть через отмену.');
    } catch (error) {
      this.notify(
        error instanceof SyntaxError
          ? 'Файл содержит некорректный JSON.'
          : error instanceof Error
            ? error.message
            : 'Не удалось открыть файл.',
      );
    } finally {
      input.value = '';
    }
  }

  exportFile(format: 'json' | 'svg'): void {
    const content = format === 'json' ? JSON.stringify(this.diagram(), null, 2) : diagramSvg(this.diagram());
    const blob = new Blob([content], {
      type: format === 'json' ? 'application/json' : 'image/svg+xml;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${
      this.diagram()
        .title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
        .trim() || 'diagram'
    }.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.exportOpen.set(false);
    this.notify(format === 'svg' ? 'SVG готов к скачиванию' : 'JSON готов к скачиванию');
  }

  definition(type: NodeType) {
    return nodeDefinition(type);
  }
  openFragmentForm(): void {
    if (!this.selectedNodes().length) return;
    this.fragmentFormOpen.set(true);
    this.inspectorOpen.set(true);
    this.sidebarOpen.set(false);
    setTimeout(() => document.querySelector<HTMLInputElement>('[aria-label="Название приёма"]')?.focus());
  }
  copySelection(): void {
    if (!this.selectedNodes().length) return;
    this.finishConfigEdit();
    this.clipboard = extractFragment(this.diagram(), this.selectedNodeIds(), 'Фрагмент');
    this.notify(`Скопировано узлов: ${this.selectedNodes().length}. Ctrl V — вставить на холст.`);
  }
  async saveFragment(): Promise<void> {
    if (this.fragmentBusy() || !this.selectedNodes().length) return;
    this.finishConfigEdit();
    this.fragmentBusy.set(true);
    const graph = structuredClone(this.diagram());
    const ids = [...this.selectedNodeIds()];
    const title =
      this.fragmentName().trim() ||
      (ids.length === 1 ? this.selectedNodes()[0].label : `Приём из ${ids.length} шагов`);
    try {
      const saved = await api<WorkflowFragment>('/fragments', {
        method: 'POST',
        body: JSON.stringify({ graph, nodeIds: ids, title }),
      });
      this.fragments.update((all) => [saved, ...all]);
      this.fragmentName.set('');
      this.tab.set('patterns');
      this.notify('Приём сохранён в библиотеке.');
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось сохранить приём.');
    } finally {
      this.fragmentBusy.set(false);
    }
  }
  async deleteFragment(id: string): Promise<void> {
    try {
      await api(`/fragments/${id}`, { method: 'DELETE', body: '{}' });
      this.fragments.update((all) => all.filter((item) => item.id !== id));
      this.notify('Приём удалён из библиотеки. Узлы на холсте сохранены.');
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось удалить приём.');
    }
  }
  insertFragment(fragment: WorkflowFragment): void {
    if (
      this.nodes().length + fragment.nodes.length > 200 ||
      this.links().length + fragment.links.length > 600
    ) {
      this.notify('Недостаточно места: максимум 200 узлов и 600 связей.');
      return;
    }
    const width = Math.max(...fragment.nodes.map((node) => node.x + NODE_W));
    const height = Math.max(...fragment.nodes.map((node) => node.y + NODE_H));
    const v = this.view();
    let point = this.clamp((this.size().w / 2 - v.x) / v.zoom, (this.size().h / 2 - v.y) / v.zoom);
    point.x = Math.min(point.x, WORLD_W - width);
    point.y = Math.min(point.y, WORLD_H - height);
    const free = (x: number, y: number) =>
      !this.nodes().some(
        (node) =>
          node.x < x + width + 24 &&
          node.x + NODE_W + 24 > x &&
          node.y < y + height + 24 &&
          node.y + NODE_H + 24 > y,
      );
    if (!free(point.x, point.y)) {
      search: for (let y = 40; y <= WORLD_H - height; y += 80)
        for (let x = 40; x <= WORLD_W - width; x += 120)
          if (free(x, y)) {
            point = { x, y };
            break search;
          }
    }
    const created = instantiateFragment(fragment, point.x, point.y);
    this.commit({
      ...this.diagram(),
      nodes: [...this.nodes(), ...created.nodes],
      links: [...this.links(), ...created.links],
    });
    this.resetSelection();
    this.selectMany(created.nodes.map((node) => node.id));
    this.sidebarOpen.set(false);
    this.fit();
    this.focusCanvas();
    this.notify('Приём добавлен. Подключите его свободные входы и выходы.');
  }
  linkPortNames(link: CanvasLink): string {
    const source = this.nodes().find((node) => node.id === link.from);
    const target = this.nodes().find((node) => node.id === link.to);
    return `${source ? (this.definition(source.type).outputs.find((port) => port.id === link.output)?.name ?? 'Неизвестный выход') : 'Нет узла'} → ${target ? (this.definition(target.type).inputs.find((port) => port.id === link.targetPort)?.name ?? 'Неизвестный вход') : 'Нет узла'}`;
  }
  showNodeResult(id: string): void {
    const step = this.runState()?.steps.find((item) => item.nodeId === id);
    if (!step) {
      this.notify('В выбранном запуске ещё нет результата этого шага.');
      return;
    }
    this.activeStep.set(step.id);
    this.showSkipped.set(step.status === 'skipped');
    this.runnerOpen.set(true);
    this.runTab.set('trace');
  }
  canReplayStep(nodeId: string): boolean {
    return (
      !!this.runState()?.graph &&
      this.runState()?.workflowId === this.diagram().id &&
      !this.running() &&
      !this.runBusy() &&
      this.nodes().some((node) => node.id === nodeId)
    );
  }
  async replayStep(nodeId: string): Promise<void> {
    const parent = this.runState();
    if (!parent || !this.canReplayStep(nodeId)) return;
    if (this.issues().length) {
      this.showValidation.set(true);
      this.notify('Исправьте граф перед повтором.');
      return;
    }
    this.runBusy.set(true);
    try {
      const saved = await this.saveGraph();
      if (!saved) return;
      if (
        !this.pendingReplay ||
        this.pendingReplay.runId !== parent.id ||
        this.pendingReplay.nodeId !== nodeId ||
        this.pendingReplay.revision !== saved.revision
      )
        this.pendingReplay = { id: crypto.randomUUID(), runId: parent.id, nodeId, revision: saved.revision };
      const next = await runtimeApi.replay(parent.id, nodeId, saved.revision, this.pendingReplay.id);
      this.pendingReplay = null;
      this.comparisonRun.set(parent);
      this.attachRun(next);
      this.runTab.set('trace');
      this.activeStep.set('');
      this.runnerOpen.set(true);
      void this.refreshRuns();
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось повторить шаг.');
    } finally {
      this.runBusy.set(false);
    }
  }
  async compareWith(id: string): Promise<void> {
    if (!id) {
      this.comparisonRun.set(null);
      return;
    }
    try {
      this.comparisonRun.set(await api<RunState>(`/runs/${id}`));
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось открыть сравнение.');
    }
  }
  async answerHuman(answer: 'true' | 'false'): Promise<void> {
    const run = this.runState();
    const request = run?.pending;
    if (!run || !request || request.answer || this.decisionBusy()) return;
    this.decisionBusy.set(true);
    this.decisionError.set('');
    try {
      await runtimeApi.answer(run.id, request.id, answer, this.decisionNote());
      this.decisionNote.set('');
    } catch (error) {
      this.decisionError.set(error instanceof Error ? error.message : 'Не удалось сохранить решение.');
    } finally {
      this.decisionBusy.set(false);
    }
  }
  openAuth(): void {
    void this.openaiAuth().open();
  }
  nodeSummary(node: CanvasNode): string {
    if (node.type === 'agent') return `${node.config.provider} / ${node.config.model}`;
    if (node.type === 'context') return node.config.text ? 'Контекст настроен' : 'Добавьте контекст';
    if (node.type === 'condition')
      return node.config.value
        ? `${node.config.operator === 'contains' ? 'Содержит' : 'Равно'}: ${node.config.value}`
        : 'Настройте условие';
    if (node.type === 'wait') return `${node.config.seconds} сек. · с восстановлением`;
    return this.definition(node.type).description;
  }
  setConfig(field: keyof NodeConfig, event: Event): void {
    const node = this.selectedNode();
    if (node)
      this.updateNode({
        config: {
          ...node.config,
          [field]:
            field === 'seconds'
              ? Math.max(0, Math.min(86400, this.numberValue(event)))
              : this.textValue(event),
        },
      });
  }

  editConfig(field: keyof NodeConfig, event: Event): void {
    const node = this.selectedNode();
    if (!node) return;
    this.toastUndo.set(false);
    this.configEdit ??= structuredClone(this.diagram());
    this.diagram.update((graph) => ({
      ...graph,
      nodes: graph.nodes.map((item) =>
        item.id === node.id ? { ...item, config: { ...item.config, [field]: this.textValue(event) } } : item,
      ),
    }));
  }

  finishConfigEdit(): void {
    const before = this.configEdit;
    this.configEdit = null;
    if (before && JSON.stringify(before) !== JSON.stringify(this.diagram())) this.remember(before);
  }
  pickTarget(id: string, event: Event): void {
    event.stopPropagation();
    if (this.linkFrom()) this.pickLink(id);
    else this.selectNode(id);
  }
  changeOutput(event: Event): void {
    this.updateLink({ output: this.textValue(event) as CanvasLink['output'] });
  }
  sourceIsCondition(): boolean {
    const node = this.nodes().find((n) => n.id === this.selectedLink()?.from);
    return !!node && isBranchNode(node.type);
  }
  nodeHasIssue(id: string): boolean {
    return this.showValidation() && this.issues().some((issue) => issue.nodeId === id);
  }
  nodeStep(id: string) {
    const run = this.runState();
    return run?.workflowId === this.diagram().id && !this.dirty() && run.revision === this.revision()
      ? run.steps.filter((step) => step.nodeId === id).at(-1)
      : undefined;
  }
  currentStep() {
    const steps = this.visibleSteps();
    return steps.find((step) => step.id === this.activeStep()) ?? steps.at(-1);
  }
  statusLabel(status?: string): string {
    return (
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
  formatTime(value: number): string {
    return new Date(value).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  async refreshRuntime(): Promise<void> {
    try {
      this.health.set(await runtimeApi.health());
      this.library.set(await runtimeApi.list());
      this.fragments.set(await api<WorkflowFragment[]>('/fragments'));
      this.serverError.set('');
      const runId = this.runId();
      if (runId && !this.stream) {
        try {
          this.attachRun(await api<RunState>(`/runs/${runId}`));
        } catch {
          this.runId.set('');
          this.runState.set(null);
        }
      }
    } catch {
      this.health.set(null);
      this.serverError.set('Сервер Pi Durable недоступен. Черновик доступен локально.');
    }
  }

  async saveGraph(): Promise<SavedWorkflow | undefined> {
    this.finishConfigEdit();
    if (this.saveBusy()) return undefined;
    const graph = structuredClone(this.diagram());
    if (!this.dirty() && this.revision()) {
      const saved = this.library().find(
        (item) => item.workflow.id === graph.id && item.revision === this.revision(),
      );
      if (saved) return saved;
    }
    this.saveBusy.set(true);
    try {
      const saved = await runtimeApi.save(graph, this.revisions()[graph.id] ?? 0);
      this.revisions.update((all) => ({ ...all, [graph.id]: saved.revision }));
      this.savedCopies.update((all) => ({ ...all, [graph.id]: JSON.stringify(saved.workflow) }));
      this.library.update((all) => [saved, ...all.filter((item) => item.workflow.id !== graph.id)]);
      this.serverError.set('');
      return saved;
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось сохранить граф.');
      return undefined;
    } finally {
      this.saveBusy.set(false);
    }
  }

  requestSaved(saved: SavedWorkflow): void {
    if (saved.workflow.id === this.diagram().id && !this.dirty()) return;
    if (this.dirty() && this.nodes().length) {
      this.savedToOpen = saved;
      this.previousFocus = document.activeElement as HTMLElement;
      this.pendingAction.set('saved');
    } else this.openSaved(saved);
  }

  private openSaved(saved: SavedWorkflow): void {
    this.commit(structuredClone(saved.workflow));
    this.revisions.update((all) => ({ ...all, [saved.workflow.id]: saved.revision }));
    this.savedCopies.update((all) => ({ ...all, [saved.workflow.id]: JSON.stringify(saved.workflow) }));
    this.resetSelection();
    this.sidebarOpen.set(false);
    this.fit();
  }

  openRunner(): void {
    this.runnerOpen.set(true);
    void this.refreshRuns();
    setTimeout(() => {
      document.querySelector<HTMLTextAreaElement>('.run-input')?.focus();
    });
  }

  async refreshRuns(): Promise<void> {
    try {
      this.runHistory.set(await runtimeApi.runs(this.diagram().id));
    } catch {
      this.runHistory.set([]);
    }
  }

  async launch(): Promise<void> {
    if (this.running() || this.runBusy() || this.saveBusy()) return;
    this.showValidation.set(true);
    if (this.issues().length) {
      this.notify('Проверьте граф: есть неподключённые или ненастроенные узлы.');
      return;
    }
    if (!this.runInput().trim()) {
      this.openRunner();
      return;
    }
    this.runBusy.set(true);
    try {
      const saved = await this.saveGraph();
      if (!saved) return;
      const input = this.runInput().trim();
      if (
        !this.pendingRequest ||
        this.pendingRequest.workflowId !== saved.workflow.id ||
        this.pendingRequest.revision !== saved.revision ||
        this.pendingRequest.input !== input
      )
        this.pendingRequest = {
          id: crypto.randomUUID(),
          workflowId: saved.workflow.id,
          revision: saved.revision,
          input,
        };
      const run = await runtimeApi.start(saved.workflow.id, saved.revision, input, this.pendingRequest.id);
      this.pendingRequest = null;
      this.attachRun(run);
      this.runTab.set('trace');
      this.activeStep.set('');
      this.runnerOpen.set(true);
      void this.refreshRuns();
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось запустить граф.');
    } finally {
      this.runBusy.set(false);
    }
  }

  async showRun(id: string): Promise<void> {
    try {
      this.attachRun(await api<RunState>(`/runs/${id}`));
      this.runTab.set('trace');
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось открыть запуск.');
    }
  }

  async stopRun(): Promise<void> {
    const run = this.runState();
    if (!run || !['running', 'waiting'].includes(run.status)) return;
    try {
      await runtimeApi.stop(run.id);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось остановить запуск.');
    }
  }

  private attachRun(run: RunState): void {
    if (this.comparisonRun()?.id === run.id) this.comparisonRun.set(null);
    this.stream?.close();
    this.stream = null;
    this.runState.set(run);
    this.runId.set(run.id);
    this.streamConnected.set(true);
    if (!['running', 'waiting'].includes(run.status)) return;
    const stream = new EventSource(`/api/runs/${run.id}/events`);
    this.stream = stream;
    stream.onmessage = (event) => {
      if (this.stream !== stream) return;
      try {
        const next = JSON.parse(event.data) as RunState;
        this.runState.set(next);
        this.streamConnected.set(true);
        if (!['running', 'waiting'].includes(next.status)) {
          stream.close();
          this.stream = null;
          void this.refreshRuns();
        }
      } catch {
        this.streamConnected.set(false);
      }
    };
    stream.onerror = () => this.streamConnected.set(false);
  }

  @HostListener('document:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (document.querySelector('dialog[open]')) return;
    if (this.canvasMenu()) {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeCanvasMenu();
      }
      return;
    }
    const target = event.target as HTMLElement;
    if (event.key === 'Escape') {
      if (this.editing()) return;
      this.onPointerCancel();
      this.pendingAction.set(null);
      this.exportOpen.set(false);
      this.sidebarOpen.set(false);
      this.inspectorOpen.set(false);
      this.resetSelection();
      return;
    }
    if (this.pendingAction()) {
      if (event.key === 'Tab') {
        const buttons = document.querySelectorAll<HTMLButtonElement>('.confirm-dialog button');
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
      return;
    }
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const mod = event.ctrlKey || event.metaKey;
    const canvasFocus =
      !!target.closest('.canvas, .selection-toolbar, .tools, .layer-list') || target === document.body;
    if (mod && event.code === 'KeyA' && canvasFocus) {
      event.preventDefault();
      this.selectMany(this.nodes().map((node) => node.id));
    } else if (
      mod &&
      event.code === 'KeyC' &&
      canvasFocus &&
      window.getSelection()?.isCollapsed !== false &&
      this.selectedNodes().length
    ) {
      event.preventDefault();
      this.copySelection();
    } else if (mod && event.code === 'KeyV' && canvasFocus && this.clipboard) {
      event.preventDefault();
      this.insertFragment(this.clipboard);
    } else if (event.key === 'F2' && this.selectedNode()) {
      event.preventDefault();
      this.startEditing(null, this.selectedNode()!.id);
    } else if (event.key === 'Enter' && target === this.canvas().nativeElement && this.selection()) {
      event.preventDefault();
      this.configureSelection();
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const node = this.selectedNode();
      const toolbar = this.selectionToolbar();
      const rect = this.canvas().nativeElement.getBoundingClientRect();
      this.openCanvasContext(
        new MouseEvent('contextmenu', {
          clientX: rect.left + (toolbar?.x ?? this.size().w / 2),
          clientY: rect.top + (toolbar?.y ?? this.size().h / 2),
        }),
        node ? 'node' : this.selectedLink() ? 'link' : 'canvas',
        this.selection()?.id,
      );
    } else if (mod && event.code === 'KeyZ') {
      event.preventDefault();
      event.shiftKey ? this.redo() : this.undo();
    } else if (mod && event.code === 'KeyY') {
      event.preventDefault();
      this.redo();
    } else if (mod && event.code === 'KeyD') {
      event.preventDefault();
      this.duplicate();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      this.removeSelected();
    } else if (event.code === 'Space' && target.tagName !== 'BUTTON') {
      event.preventDefault();
      this.spacePressed = true;
    } else if (!mod && !event.altKey) {
      if (event.key === '/') {
        event.preventDefault();
        if (this.tab() === 'templates') this.tab.set('shapes');
        this.inspectorOpen.set(false);
        if (window.innerWidth <= 760) this.sidebarOpen.set(true);
        setTimeout(() => document.querySelector<HTMLInputElement>('.search-field input')?.focus());
      } else if (event.code === 'KeyV') this.setTool('select');
      else if (event.code === 'KeyH') this.setTool('hand');
      else if (event.code === 'KeyC') this.setTool('create');
      else if (event.code === 'KeyL') this.setTool('link');
      else if (event.code === 'KeyF') this.fit();
      else if (event.key.startsWith('Arrow') && this.selectedNode()) {
        event.preventDefault();
        const n = this.selectedNode()!;
        const step = event.shiftKey ? 32 : 8;
        this.updateNode(
          event.key === 'ArrowRight' || event.key === 'ArrowLeft'
            ? { x: n.x + (event.key === 'ArrowRight' ? step : -step) }
            : { y: n.y + (event.key === 'ArrowDown' ? step : -step) },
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

  @HostListener('window:resize')
  onResize(): void {
    if (window.innerWidth > 760) this.sidebarOpen.set(false);
    if (window.innerWidth > 1000) this.inspectorOpen.set(false);
  }

  @HostListener('document:pointerdown', ['$event'])
  closeExportOnOutsideClick(event: PointerEvent): void {
    if (!(event.target as Element).closest('.export-wrapper')) this.exportOpen.set(false);
  }

  private add(x: number, y: number, kind: NodeType): void {
    if (this.nodes().length >= 200) {
      this.notify('В графе уже 200 узлов.');
      return;
    }
    const p = this.clamp(x, y);
    const node = makeNode(kind, p.x, p.y);
    this.commit({ ...this.diagram(), nodes: [...this.nodes(), node] });
    this.selection.set({ type: 'node', id: node.id });
  }

  private worldPoint(clientX: number, clientY: number) {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const v = this.view();
    return { x: (clientX - rect.left - v.x) / v.zoom, y: (clientY - rect.top - v.y) / v.zoom };
  }

  private clamp(x: number, y: number) {
    const step = this.snap() ? 8 : 1;
    return {
      x: Math.max(0, Math.min(WORLD_W - NODE_W, Math.round((Number.isFinite(x) ? x : 0) / step) * step)),
      y: Math.max(0, Math.min(WORLD_H - NODE_H, Math.round((Number.isFinite(y) ? y : 0) / step) * step)),
    };
  }

  private commit(next: Diagram): void {
    this.finishConfigEdit();
    if (JSON.stringify(next) === JSON.stringify(this.diagram())) return;
    this.remember(this.diagram());
    this.diagram.set(next);
  }
  private remember(before: Diagram): void {
    this.toastUndo.set(false);
    this.undoStack.update((stack) => [...stack.slice(-79), structuredClone(before)]);
    this.redoStack.set([]);
  }
  private resetSelection(): void {
    this.closeCanvasMenu(false);
    this.finishConfigEdit();
    this.selection.set(null);
    this.selectionIds.set([]);
    this.linkFrom.set(null);
    this.editing.set(null);
    this.tool.set('select');
  }
  private notify(message: string): void {
    clearTimeout(this.toastTimer);
    this.toastUndo.set(false);
    this.toast.set(message);
    this.toastTimer = setTimeout(() => {
      this.toast.set('');
      this.toastUndo.set(false);
    }, 6000);
  }
}
