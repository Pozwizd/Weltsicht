import {
  afterNextRender,
  ChangeDetectionStrategy,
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
  AgentReadinessIssue,
  AgentReadinessReport,
  buildHarnessBundle,
  CanvasLink,
  CanvasNode,
  COLORS,
  collectTransitiveGraphs,
  CompactionStrategy,
  ConditionOperator,
  Diagram,
  defaultInputPort,
  diagramSvg,
  diffWorkflows,
  edge,
  emptyDiagram,
  EvalCase,
  EvalModelOverride,
  evaluateAgentReadiness,
  generatePiExtensionTs,
  isBranchNode,
  connectionIssue,
  layoutDiagram,
  makeLink,
  makeNode,
  NODE_H,
  NODE_TYPES,
  NODE_W,
  NodeColor,
  NodeConfig,
  NodeType,
  nodeDefinition,
  normalizeStopPolicy,
  parseDiagram,
  parseHarnessBundle,
  PublishedEndpoint,
  SavedWorkflow,
  SessionJson,
  StopOutcomeMode,
  subworkflowToolName,
  TemplateKind,
  templateDiagram,
  ToolExecutionModeChoice,
  ToolPolicy,
  ToolPolicyRule,
  WorkflowDiff,
  WorkflowRevisionSnapshot,
  WorkflowSchedule,
  WorkflowStopPolicy,
  WORLD_H,
  WORLD_W,
} from './diagram.model';
import { IconsComponent } from './icons.component';
import { OpenAIAuthComponent } from './openai-auth.component';
import { ProvidersAuthComponent } from './providers-auth.component';
import { CanvasMenuComponent, CanvasMenu } from './canvas-menu.component';
import { RunStepComponent } from './run-step.component';
import { RunComparisonComponent } from './run-comparison.component';
import { EvalPanelComponent } from './eval-panel.component';
import { SessionPanelComponent } from './session-panel.component';
import { SessionTreeComponent } from './session-tree.component';
import { ContextXrayComponent } from './context-xray.component';
import { McpManagerComponent } from './mcp-manager.component';
import { extractFragment, instantiateFragment } from '../../shared/fragments';
import type { WorkflowFragment } from '../../shared/fragments';
import { CanvasViewportStore } from './canvas-viewport.store';
import { GraphDocumentStore } from './graph-document.store';
import { RunExecutionStore } from './run-execution.store';
import { SessionStore, type CreateSessionPayload } from './session.store';
import { runtimeApi } from './runtime-client';

type Tool = 'select' | 'create' | 'link' | 'hand';
type Selection = { type: 'node' | 'link'; id: string } | null;

@Component({
  selector: 'app-root',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [GraphDocumentStore, CanvasViewportStore, RunExecutionStore, SessionStore],
  imports: [
    IconsComponent,
    OpenAIAuthComponent,
    ProvidersAuthComponent,
    CanvasMenuComponent,
    RunStepComponent,
    RunComparisonComponent,
    EvalPanelComponent,
    SessionPanelComponent,
    SessionTreeComponent,
    ContextXrayComponent,
    McpManagerComponent,
  ],
  templateUrl: './app.component.html',
})
export class AppComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly viewport = inject(CanvasViewportStore);
  private readonly runStore = inject(RunExecutionStore);
  private readonly sessionStore = inject(SessionStore);
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private readonly openaiAuth = viewChild.required(OpenAIAuthComponent);
  readonly providersAuthOpen = signal(false);
  readonly providersAuthInitial = signal<string | undefined>(undefined);
  readonly connectedProvidersCount = computed(
    () => this.providers().filter((item) => item.configured).length,
  );
  readonly mcpManagerOpen = signal(false);
  readonly mcpManagerInitialName = signal<string | undefined>(undefined);
  readonly mcpBusy = signal(false);
  readonly mcpError = signal('');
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
  private connectionDrag: {
    from: string;
    output: CanvasLink['output'];
    x: number;
    y: number;
    moved: boolean;
  } | null = null;
  private suppressPortClick = false;
  private previousFocus: HTMLElement | null = null;
  private savedToOpen: SavedWorkflow | null = null;
  private storageNotified = false;

  readonly diagram = this.docStore.diagram;
  readonly nodes = this.docStore.nodes;
  readonly links = this.docStore.links;
  readonly revision = this.docStore.revision;
  readonly dirty = this.docStore.dirty;
  readonly storageStatus = this.docStore.storageStatus;
  readonly canUndo = this.docStore.canUndo;
  readonly canRedo = this.docStore.canRedo;
  readonly issues = this.docStore.issues;
  readonly toastUndo = this.docStore.toastUndo;

  readonly size = this.viewport.size;
  readonly view = this.viewport.view;
  readonly snap = this.viewport.snap;
  readonly zoomPercent = this.viewport.zoomPercent;
  readonly sceneTransform = this.viewport.sceneTransform;

  readonly health = this.runStore.health;
  readonly openaiMethod = this.runStore.openaiMethod;
  readonly providers = this.runStore.providers;
  readonly modelsByProvider = this.runStore.modelsByProvider;
  readonly serverError = this.runStore.serverError;
  readonly library = this.runStore.library;
  readonly fragments = this.runStore.fragments;
  readonly availableTools = this.runStore.availableTools;
  readonly knowledgeDocs = this.runStore.knowledgeDocs;
  readonly mcpServers = this.runStore.mcpServers;
  readonly workspaceExtensions = this.runStore.workspaceExtensions;
  readonly connectedMcpCount = computed(() => this.mcpServers().filter((s) => s.connected).length);
  readonly evalSuite = this.runStore.evalSuite;
  readonly evalBusy = this.runStore.evalBusy;
  readonly evalError = this.runStore.evalError;
  readonly saveBusy = this.runStore.saveBusy;
  readonly runBusy = this.runStore.runBusy;
  readonly runnerOpen = this.runStore.runnerOpen;
  readonly runInput = this.runStore.runInput;
  readonly runState = this.runStore.runState;
  readonly runHistory = this.runStore.runHistory;
  readonly runTab = this.runStore.runTab;
  readonly comparisonRun = this.runStore.comparisonRun;
  readonly showSkipped = this.runStore.showSkipped;
  readonly decisionNote = this.runStore.decisionNote;
  readonly decisionDraft = this.runStore.decisionDraft;
  readonly decisionBusy = this.runStore.decisionBusy;
  readonly decisionError = this.runStore.decisionError;
  readonly visibleSteps = this.runStore.visibleSteps;
  readonly streamConnected = this.runStore.streamConnected;
  readonly activeStep = this.runStore.activeStep;
  readonly running = this.runStore.running;
  readonly currentStep = this.runStore.currentStep;

  readonly sessions = this.sessionStore.sessions;
  readonly activeSession = this.sessionStore.activeSession;
  readonly sessionSnapshot = this.sessionStore.snapshot;
  readonly sessionContext = this.sessionStore.contextView;
  readonly sessionBusy = this.sessionStore.busy;
  readonly sessionError = this.sessionStore.error;
  readonly compareTargetId = this.sessionStore.compareTargetId;
  readonly branchComparison = this.sessionStore.branchComparison;
  readonly compareLoading = this.sessionStore.compareLoading;
  readonly revisions = signal<WorkflowRevisionSnapshot[]>([]);
  readonly revisionsLoading = signal(false);
  readonly selectedRevision = signal<number | null>(null);
  readonly restoreBusy = signal(false);
  readonly publishedEndpoints = signal<PublishedEndpoint[]>([]);
  readonly publishSlug = signal('');
  readonly publishPinned = signal(false);
  readonly publishRequireAuth = signal(true);
  readonly publishBusy = signal(false);
  readonly publishError = signal('');
  readonly publishedToken = signal<string | null>(null);
  readonly publishSnippetMode = signal<'run' | 'stream' | 'mcp'>('run');
  readonly publishTriggerOperator = signal<ConditionOperator>('contains');
  readonly publishTriggerValue = signal('');
  readonly publishInputTemplate = signal('');
  readonly schedules = signal<WorkflowSchedule[]>([]);
  readonly scheduleInput = signal('');
  readonly scheduleInterval = signal(60);
  readonly scheduleWindowStart = signal('');
  readonly scheduleWindowEnd = signal('');
  readonly scheduleMaxRuns = signal('');
  readonly scheduleMaxFailures = signal('');
  readonly scheduleStopOperator = signal<ConditionOperator>('contains');
  readonly scheduleStopMatch = signal('');
  readonly scheduleBusy = signal(false);
  readonly scheduleError = signal('');
  readonly currentSchedules = computed(() =>
    this.schedules().filter((item) => item.workflowId === this.diagram().id),
  );
  readonly agentReadiness = computed<AgentReadinessReport | null>(() => {
    if (!this.health() || !this.nodes().length) return null;
    const lib = this.library();
    return evaluateAgentReadiness(this.diagram(), {
      providers: this.providers(),
      mcpServers: this.mcpServers(),
      savedWorkflowIds: lib.map((item) => item.workflow.id),
      extraGraphs: collectTransitiveGraphs(
        this.diagram(),
        (id) => lib.find((item) => item.workflow.id === id)?.workflow,
      ),
    });
  });
  readonly hasAgentDependencies = computed(() => {
    const report = this.agentReadiness();
    if (!report) return false;
    return (
      report.requirements.providers.length > 0 ||
      report.requirements.mcpServers.length > 0 ||
      report.requirements.subworkflowIds.length > 0 ||
      report.missing.length > 0
    );
  });
  readonly currentPublished = computed(
    () => this.publishedEndpoints().find((ep) => ep.workflowId === this.diagram().id) ?? null,
  );
  readonly publishCurlSnippet = computed(() => {
    const ep = this.currentPublished();
    if (!ep) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3001';
    const tokenHint = this.publishedToken() ?? (ep.requireAuth ? '<BEARER_TOKEN>' : '');
    const mode = this.publishSnippetMode();
    if (mode === 'mcp') {
      return JSON.stringify(
        {
          url: `${origin}/api/published/${ep.slug}/mcp`,
          ...(ep.requireAuth ? { headers: { Authorization: `Bearer ${tokenHint}` } } : {}),
        },
        null,
        2,
      );
    }
    const authHeader = ep.requireAuth ? ` -H "Authorization: Bearer ${tokenHint}"` : '';
    const flag = mode === 'stream' ? '-N ' : '';
    return `curl ${flag}-X POST ${origin}/api/published/${ep.slug}/${mode} -H "Content-Type: application/json"${authHeader} -d '{"input":"Привет"}'`;
  });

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
  readonly tab = signal<'shapes' | 'templates' | 'layers' | 'graphs' | 'patterns'>('shapes');
  readonly search = signal('');
  readonly sidebarOpen = signal(false);
  readonly inspectorOpen = signal(false);
  readonly exportOpen = signal(false);
  readonly pendingAction = signal<'new' | TemplateKind | 'saved' | null>(null);
  readonly describeOpen = signal(false);
  readonly describePrompt = signal('');
  readonly describeBusy = signal(false);
  readonly describeError = signal('');
  readonly toast = signal('');
  readonly canvasMenu = signal<CanvasMenu | null>(null);
  readonly connectionPreview = signal<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  readonly shapes = NODE_TYPES;
  readonly templates: readonly {
    id: TemplateKind;
    tag: string;
    title: string;
    subtitle: string;
    art?: 'flow-art' | 'branch-art' | 'mindmap-art';
  }[] = [
    {
      id: 'verify_fix',
      tag: '5 узлов · цикл',
      title: 'Код → Проверка → Правка (цикл)',
      subtitle: 'Исполнитель и ревьюер повторяют правки до PASS или лимита итераций',
    },
    {
      id: 'webhook_triage',
      tag: '5 узлов · JSON + ветвление',
      title: 'Webhook-триаж инцидентов',
      subtitle: 'Строгий JSON-классификатор с проверкой onYield и веткой эскалации по json_path',
    },
    {
      id: 'scheduled_monitor',
      tag: '4 узла · цикл + стоп-политика',
      title: 'Циклический монитор со стоп-политикой',
      subtitle: 'Перепроверяет цель по циклу до STATUS: OK или достижения лимитов stopPolicy',
    },
    {
      id: 'codemode_research',
      tag: '3 узла · Code Mode',
      title: 'Code Mode синтез по базе знаний',
      subtitle: 'QuickJS-песочница объединяет knowledge_list/read и calculator с проверкой onYield',
    },
    {
      id: 'perspectives',
      tag: '5 узлов · без модели',
      title: 'Две точки зрения → общий вывод',
      subtitle: 'Возможности и риски собираются в один результат',
    },
    {
      id: 'compaction',
      tag: '5 узлов · без API-ключа',
      title: 'Граф-компрессор контекста',
      subtitle: 'Извлекает цели, решения и файлы из истории сессии в сжатое резюме',
    },
    {
      id: 'research',
      tag: '5 узлов · нужна модель',
      title: 'Исследование → критика → синтез',
      subtitle: 'Три роли и общий результат',
      art: 'flow-art',
    },
    {
      id: 'decision',
      tag: '4 узла · без API-ключа',
      title: 'Разбор по условию',
      subtitle: 'Разные пути для разных задач',
      art: 'branch-art',
    },
    {
      id: 'starter',
      tag: '3 узла · без API-ключа',
      title: 'Первый граф',
      subtitle: 'Задача, контекст и результат',
      art: 'mindmap-art',
    },
  ];
  readonly nodeSelectableTools = computed(() => {
    const selfTool = subworkflowToolName(this.diagram().id);
    const selected = new Set(this.selectedNode()?.config.tools ?? []);
    return this.availableTools().filter((tool) => tool.name !== selfTool || selected.has(tool.name));
  });
  readonly fragmentName = signal('');
  readonly fragmentBusy = signal(false);
  readonly fragmentFormOpen = signal(false);
  readonly knowledgeFormOpen = signal(false);
  readonly knowledgeName = signal('');
  readonly knowledgeContent = signal('');
  readonly knowledgeBusy = signal(false);
  readonly showValidation = signal(false);
  readonly isBranchNode = isBranchNode;
  readonly linkOutput = signal<CanvasLink['output']>('default');
  readonly colors = COLORS;
  readonly worldW = WORLD_W;
  readonly worldH = WORLD_H;

  readonly selectedNode = computed(() =>
    this.selection()?.type === 'node' ? this.nodes().find((n) => n.id === this.selection()!.id) : undefined,
  );
  readonly providerOptions = computed(() => {
    const list = this.providers();
    const options = list.length
      ? list.map((item) => ({
          value: item.id,
          label: item.configured ? `${item.name} ✓` : item.name,
        }))
      : [
          { value: 'openai', label: 'OpenAI' },
          { value: 'anthropic', label: 'Anthropic' },
        ];
    const current = this.selectedNode();
    if (
      current?.type === 'agent' &&
      current.config.provider &&
      !options.some((o) => o.value === current.config.provider)
    )
      return [...options, { value: current.config.provider, label: current.config.provider }];
    return options;
  });
  readonly selectedProviderInfo = computed(() => {
    const node = this.selectedNode();
    return node?.type === 'agent' ? this.providers().find((p) => p.id === node.config.provider) : undefined;
  });
  readonly selectedProviderModels = computed(() => {
    const node = this.selectedNode();
    return node?.type === 'agent' ? (this.modelsByProvider()[node.config.provider] ?? []) : [];
  });
  readonly availableModelCount = computed(
    () => this.selectedProviderModels().filter((model) => model.available).length,
  );
  readonly hasSelectedCatalogModel = computed(() => {
    const node = this.selectedNode();
    return (
      node?.type === 'agent' && this.selectedProviderModels().some((model) => model.id === node.config.model)
    );
  });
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
      return from && to ? [{ ...link, ...edge(from, to, link.style, link.output, Boolean(link.loop)) }] : [];
    }),
  );

  constructor() {
    afterNextRender(() => {
      const { runId, error } = this.docStore.hydrate();
      if (runId) this.runStore.runId.set(runId);
      if (error) this.notify(error);
      const element = this.canvas().nativeElement;
      const sync = (): void =>
        this.viewport.size.set({ w: Math.max(1, element.clientWidth), h: Math.max(1, element.clientHeight) });
      sync();
      if (this.nodes().length) this.fit();
      const observer = new ResizeObserver(sync);
      observer.observe(element);
      this.destroyRef.onDestroy(() => {
        observer.disconnect();
        clearTimeout(this.toastTimer);
      });
      void this.refreshRuntime();
    });
    effect(() => {
      if (this.storageStatus() === 'unavailable') {
        if (!this.storageNotified) {
          this.storageNotified = true;
          this.notify('Автосохранение недоступно. Скачайте JSON, чтобы сохранить диаграмму.');
        }
      } else {
        this.storageNotified = false;
      }
    });
    effect((onCleanup) => {
      const action = this.pendingAction();
      const describe = this.describeOpen();
      const timer = setTimeout(() => {
        if (action) document.querySelector<HTMLButtonElement>('.confirm-dialog button')?.focus();
        else if (describe) document.querySelector<HTMLTextAreaElement>('.describe-input')?.focus();
        else {
          this.previousFocus?.focus();
          this.previousFocus = null;
        }
      });
      onCleanup(() => clearTimeout(timer));
    });
    effect(() => {
      const node = this.selectedNode();
      if (node?.type === 'agent' && node.config.provider)
        void this.runStore.loadProviderModels(node.config.provider);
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
    const position = this.viewport.freePosition(
      (w / 2 - v.x) / v.zoom - NODE_W / 2 + offset,
      (h / 2 - v.y) / v.zoom - NODE_H / 2 + offset,
      this.nodes(),
    );
    this.add(position.x, position.y, kind);
    this.viewport.revealNode(this.selectedNode()!);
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
            {
              id: 'layout',
              label: 'Выровнять граф',
              icon: 'flow',
              disabled: this.nodes().length < 2,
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
    else if (action === 'layout') this.autoLayout();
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
    const position = this.viewport.freePosition(
      menu.point.x - NODE_W / 2,
      menu.point.y - NODE_H / 2,
      this.nodes(),
    );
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
    this.docStore.commit({ ...this.diagram(), nodes: [...this.nodes(), node], links });
    this.closeCanvasMenu(false);
    this.resetSelection();
    this.selectNode(node.id);
    this.viewport.revealNode(node);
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
      this.viewport.view.update((v) => ({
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
      this.docStore.dragMoveNodes(moving, safeX, safeY, (x, y) => this.viewport.clamp(x, y));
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
      this.viewport.zoomTo(
        this.view().zoom * Math.exp(-event.deltaY * 0.008),
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
    } else this.viewport.panByWheel(event.deltaX, event.deltaY);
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
      this.viewport.centerOnNode(this.nodes().find((item) => item.id === id)!);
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
    this.docStore.commit({ ...this.diagram(), title });
  }

  updateNode(patch: Partial<Omit<CanvasNode, 'id'>>, id = this.selectedNode()?.id): void {
    if (!id) return;
    const node = this.nodes().find((n) => n.id === id);
    if (!node) return;
    const updated = { ...node, ...patch };
    const position = this.viewport.clamp(updated.x, updated.y);
    this.docStore.commit({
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
      this.docStore.commit({
        ...this.diagram(),
        links: this.links().map((l) => (l.id === selected.id ? { ...l, ...patch } : l)),
      });
  }

  changeKind(event: Event): void {
    const node = this.selectedNode();
    if (!node) return;
    this.docStore.changeNodeType(node.id, this.textValue(event) as NodeType);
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
    const source = this.nodes().find((node) => node.id === from);
    if (this.links().length >= 600) {
      this.notify('В графе уже 600 связей.');
      return;
    }
    const link = makeLink(from, id, this.linkOutput(), defaultInputPort(target.type));
    const issue = connectionIssue(this.diagram(), link);
    let finalLink = link;
    if (issue) {
      const loopCandidate: CanvasLink = {
        ...link,
        loop: true,
        dashed: true,
        label: link.label ? `${link.label} · повтор` : 'Повтор',
      };
      if (source && isBranchNode(source.type) && !connectionIssue(this.diagram(), loopCandidate)) {
        finalLink = loopCandidate;
        this.notify('Создана обратная связь цикла (с ограничением итераций).');
      } else {
        this.notify(issue);
        return;
      }
    }
    this.docStore.commit({ ...this.diagram(), links: [...this.links(), finalLink] });
    this.selection.set({ type: 'link', id: finalLink.id });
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
      ...this.viewport.freePosition(node.x + 32, node.y + 32, this.nodes()),
    };
    this.docStore.commit({ ...this.diagram(), nodes: [...this.nodes(), copy] });
    this.selection.set({ type: 'node', id: copy.id });
    this.viewport.revealNode(copy);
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
    this.docStore.commit({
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
    this.docStore.markDeletionSnapshot();
  }

  undoDeletion(): void {
    if (this.docStore.canUndoDeletion()) {
      this.undo();
      this.notify('Удаление отменено');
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

  zoomBy(delta: number): void {
    this.viewport.zoomBy(delta);
  }

  resetZoom(): void {
    this.viewport.resetZoom();
  }

  fit(): void {
    this.viewport.fit(this.nodes());
  }

  autoLayout(): void {
    if (this.nodes().length < 2) return;
    this.docStore.commit(layoutDiagram(this.diagram()));
    this.fit();
    this.notify('Узлы выровнены по структуре графа.');
  }

  openDescribe(): void {
    this.previousFocus = document.activeElement as HTMLElement | null;
    this.describeError.set('');
    this.describeOpen.set(true);
    this.sidebarOpen.set(false);
  }

  closeDescribe(): void {
    if (this.describeBusy()) return;
    this.describeOpen.set(false);
  }

  async generateFromDescription(): Promise<void> {
    const prompt = this.describePrompt().trim();
    if (!prompt || this.describeBusy()) return;
    this.describeBusy.set(true);
    this.describeError.set('');
    try {
      const generated = await runtimeApi.draft(prompt);
      this.docStore.commit(generated);
      this.resetSelection();
      this.describeOpen.set(false);
      this.describePrompt.set('');
      this.fit();
      this.notify('Граф собран по описанию. Проверьте узлы и при необходимости доработайте.');
    } catch (error) {
      this.describeError.set(error instanceof Error ? error.message : 'Не удалось собрать граф по описанию.');
    } finally {
      this.describeBusy.set(false);
    }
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
    this.docStore.commit(graph);
    this.resetSelection();
    this.revisions.set([]);
    this.selectedRevision.set(null);
    this.publishedToken.set(null);
    this.publishError.set('');
    this.syncPublishForm();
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
      const raw: unknown = JSON.parse(await file.text());
      if (raw && typeof raw === 'object' && (raw as { kind?: unknown }).kind === 'weltsicht.harness-bundle') {
        const bundle = parseHarnessBundle(raw);
        this.docStore.commit(bundle.workflow);
        this.resetSelection();
        if (this.revision() > 0) void this.loadRevisions(bundle.workflow.id);
        else {
          this.revisions.set([]);
          this.selectedRevision.set(null);
        }
        this.publishedToken.set(null);
        this.publishError.set('');
        this.syncPublishForm();
        this.fit();
        if (bundle.session && this.activeSession()) {
          await this.sessionStore.updateActiveSession({
            toolPolicy: bundle.session.toolPolicy,
            toolRules: bundle.session.toolRules,
            compactionStrategy: bundle.session.compactionStrategy,
          });
        }
        this.notify('Пакет харнеса импортирован.');
      } else {
        const diagram = parseDiagram(raw);
        this.docStore.commit(diagram);
        this.resetSelection();
        if (this.revision() > 0) void this.loadRevisions(diagram.id);
        else {
          this.revisions.set([]);
          this.selectedRevision.set(null);
        }
        this.publishedToken.set(null);
        this.publishError.set('');
        this.syncPublishForm();
        this.fit();
        this.notify('Граф импортирован. Предыдущий черновик можно вернуть через отмену.');
      }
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

  exportFile(format: 'json' | 'svg' | 'ts' | 'bundle'): void {
    const slug =
      this.diagram()
        .title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
        .trim() || 'diagram';
    let content: string;
    let mime: string;
    let filename: string;
    let message: string;
    if (format === 'ts' || format === 'bundle') {
      const compId = this.activeSession()?.compactionWorkflowId;
      const compWf = compId ? this.library().find((w) => w.workflow.id === compId)?.workflow : undefined;
      const bundle = buildHarnessBundle({
        workflow: this.diagram(),
        session: this.activeSession(),
        compactionWorkflow: compWf,
      });
      if (format === 'ts') {
        content = generatePiExtensionTs(bundle);
        mime = 'text/typescript;charset=utf-8';
        filename = `${slug}.pi-extension.ts`;
        message = 'TypeScript-расширение pi.dev готово к скачиванию';
      } else {
        content = JSON.stringify(bundle, null, 2);
        mime = 'application/json';
        filename = `${slug}.harness.json`;
        message = 'Пакет харнеса готов к скачиванию';
      }
    } else {
      content = format === 'json' ? JSON.stringify(this.diagram(), null, 2) : diagramSvg(this.diagram());
      mime = format === 'json' ? 'application/json' : 'image/svg+xml;charset=utf-8';
      filename = `${slug}.${format}`;
      message = format === 'svg' ? 'SVG готов к скачиванию' : 'JSON готов к скачиванию';
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.exportOpen.set(false);
    this.notify(message);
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
    this.docStore.clipboard = extractFragment(this.diagram(), this.selectedNodeIds(), 'Фрагмент');
    this.notify(`Скопировано узлов: ${this.selectedNodes().length}. Ctrl V — вставить на холст.`);
  }

  async saveFragment(): Promise<void> {
    if (this.fragmentBusy() || !this.selectedNodes().length) return;
    this.fragmentBusy.set(true);
    const ids = [...this.selectedNodeIds()];
    const title =
      this.fragmentName().trim() ||
      (ids.length === 1 ? this.selectedNodes()[0].label : `Приём из ${ids.length} шагов`);
    try {
      await this.runStore.saveFragment(ids, title);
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
      await this.runStore.deleteFragment(id);
      this.notify('Приём удалён из библиотеки. Узлы на холсте сохранены.');
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось удалить приём.');
    }
  }

  toggleNodeTool(toolName: string): void {
    const node = this.selectedNode();
    if (!node || node.type !== 'agent') return;
    const current = node.config.tools ?? [];
    const next = current.includes(toolName)
      ? current.filter((item) => item !== toolName)
      : [...current, toolName];
    this.updateNode({ config: { ...node.config, tools: next } });
  }

  async saveKnowledge(): Promise<void> {
    if (this.knowledgeBusy()) return;
    const name = this.knowledgeName().trim();
    const content = this.knowledgeContent();
    if (!name || !content.trim()) {
      this.notify('Укажите имя файла (например, rules.md) и текст документа.');
      return;
    }
    this.knowledgeBusy.set(true);
    try {
      await this.runStore.saveKnowledgeDoc(name, content);
      this.knowledgeName.set('');
      this.knowledgeContent.set('');
      this.knowledgeFormOpen.set(false);
      this.notify(`Документ «${name}» сохранён в базе знаний.`);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось сохранить документ.');
    } finally {
      this.knowledgeBusy.set(false);
    }
  }

  async uploadKnowledgeFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 500_000) throw new Error('Файл превышает лимит 500 КБ.');
      const text = await file.text();
      await this.runStore.saveKnowledgeDoc(file.name, text);
      this.notify(`Документ «${file.name}» добавлен в базу знаний.`);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось загрузить файл в базу знаний.');
    } finally {
      input.value = '';
    }
  }

  async deleteKnowledge(name: string): Promise<void> {
    try {
      await this.runStore.deleteKnowledgeDoc(name);
      this.notify(`Документ «${name}» удалён из базы знаний.`);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось удалить документ.');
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
    const point = this.viewport.freeArea(width, height, this.nodes());
    const created = instantiateFragment(fragment, point.x, point.y);
    this.docStore.commit({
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
    const step = this.runState()
      ?.steps.filter((item) => item.nodeId === id)
      .at(-1);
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
    if (!this.canReplayStep(nodeId)) return;
    if (this.issues().length) {
      this.showValidation.set(true);
      this.notify('Исправьте граф перед повтором.');
      return;
    }
    try {
      await this.runStore.replayFrom(nodeId);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось повторить шаг.');
    }
  }

  async compareWith(id: string): Promise<void> {
    try {
      await this.runStore.compareWith(id);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось открыть сравнение.');
    }
  }

  async answerHuman(answer: 'true' | 'false'): Promise<void> {
    await this.runStore.answerHuman(answer);
  }

  resetDecisionDraft(): void {
    this.runStore.resetDecisionDraft();
  }

  openAuth(): void {
    void this.openaiAuth().open();
  }

  openProvidersAuth(providerId?: string): void {
    this.providersAuthInitial.set(providerId);
    this.providersAuthOpen.set(true);
  }

  closeProvidersAuth(): void {
    this.providersAuthOpen.set(false);
    this.providersAuthInitial.set(undefined);
  }

  nodeSummary(node: CanvasNode): string {
    if (node.type === 'agent') {
      const modeSuffix =
        node.config.toolExecutionMode === 'codemode'
          ? ' · Code Mode'
          : node.config.toolExecutionMode === 'tool_search'
            ? ' · tool_search'
            : '';
      return `${node.config.provider} / ${node.config.model}${modeSuffix}`;
    }
    if (node.type === 'context') return node.config.text ? 'Контекст настроен' : 'Добавьте контекст';
    if (node.type === 'condition')
      return node.config.value
        ? `${node.config.operator === 'contains' ? 'Содержит' : 'Равно'}: ${node.config.value}`
        : 'Настройте условие';
    if (node.type === 'wait') return `${node.config.seconds} сек. · с восстановлением`;
    if (node.type === 'compact') {
      const strategy = node.config.compactionStrategy ?? 'default';
      if (strategy === 'prune_tools') return 'Свернуть инструменты';
      if (strategy === 'structured_memory') return 'Структурированная память';
      if (strategy === 'workflow') return 'Граф-компрессор';
      return 'Стандартное сжатие';
    }
    return this.definition(node.type).description;
  }

  setProvider(event: Event): void {
    const node = this.selectedNode();
    if (!node || node.type !== 'agent') return;
    const prevProvider = node.config.provider;
    const nextProvider = this.textValue(event);
    if (prevProvider === nextProvider) return;
    const currentModel = node.config.model;
    const prevCatalog = this.modelsByProvider()[prevProvider] ?? [];
    const shouldReplaceModel =
      !currentModel.trim() ||
      (prevProvider === 'openai' && currentModel === 'gpt-6-sol') ||
      prevCatalog.some((item) => item.id === currentModel);
    this.updateNode({ config: { ...node.config, provider: nextProvider } });
    void this.runStore.loadProviderModels(nextProvider).then((models) => {
      if (!shouldReplaceModel || !models.length) return;
      const latest = this.nodes().find((n) => n.id === node.id);
      if (!latest || latest.config.provider !== nextProvider || latest.config.model !== currentModel) return;
      const preferred = models.find((model) => model.available) ?? models[0];
      if (preferred) this.updateNode({ config: { ...latest.config, model: preferred.id } });
    });
  }

  selectCatalogModel(event: Event): void {
    const node = this.selectedNode();
    const model = this.textValue(event);
    if (!node || !model) return;
    this.updateNode({ config: { ...node.config, model } });
  }

  formatContextWindow(tokens: number): string {
    if (!tokens) return '';
    if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
    return `${Math.round(tokens / 1000)}k`;
  }

  setConfig(field: Exclude<keyof NodeConfig, 'tools'>, event: Event): void {
    const node = this.selectedNode();
    if (node)
      this.updateNode({
        config: {
          ...node.config,
          [field]:
            field === 'seconds'
              ? Math.max(0, Math.min(86400, this.numberValue(event)))
              : field === 'maxIterations'
                ? Math.max(1, Math.min(50, Math.round(this.numberValue(event)) || 1))
                : field === 'maxTurns'
                  ? Math.max(0, Math.min(50, Math.round(this.numberValue(event)) || 0))
                  : this.textValue(event),
        },
      });
  }

  editConfig(field: Exclude<keyof NodeConfig, 'tools'>, event: Event): void {
    const node = this.selectedNode();
    if (!node) return;
    this.docStore.editConfig(node.id, field, this.textValue(event));
  }

  finishConfigEdit(): void {
    this.docStore.finishConfigEdit();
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
    await this.runStore.refreshRuntime();
    void this.sessionStore.refreshSessions();
    void this.loadPublished();
    void this.loadSchedules();
    if (this.revision() > 0) void this.loadRevisions(this.diagram().id);
  }

  async saveGraph(): Promise<SavedWorkflow | undefined> {
    try {
      const saved = await this.runStore.saveWorkflow();
      if (saved) {
        void this.loadRevisions(saved.workflow.id);
        this.syncPublishForm();
      }
      return saved;
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось сохранить граф.');
      return undefined;
    }
  }

  async deleteSavedGraph(id: string): Promise<void> {
    try {
      const current = id === this.diagram().id;
      await this.runStore.deleteWorkflow(id);
      this.publishedEndpoints.update((all) => all.filter((ep) => ep.workflowId !== id));
      this.schedules.update((all) => all.filter((item) => item.workflowId !== id));
      if (current) {
        this.revisions.set([]);
        this.selectedRevision.set(null);
        this.publishedToken.set(null);
        this.publishError.set('');
        this.syncPublishForm();
      }
      this.notify(
        current ? 'Граф удалён из библиотеки. Черновик на холсте сохранён.' : 'Граф удалён из библиотеки.',
      );
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось удалить граф.');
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
    this.docStore.openSaved(saved);
    this.resetSelection();
    this.selectedRevision.set(null);
    this.publishedToken.set(null);
    this.publishError.set('');
    this.syncPublishForm();
    this.sidebarOpen.set(false);
    this.fit();
    void this.loadRevisions(saved.workflow.id);
    if (this.runTab() === 'eval') void this.refreshEvals();
  }

  async loadRevisions(workflowId = this.diagram().id): Promise<void> {
    if (!workflowId || this.revision() <= 0) {
      this.revisions.set([]);
      return;
    }
    this.revisionsLoading.set(true);
    try {
      const list = await runtimeApi.workflowRevisions(workflowId);
      if (this.diagram().id === workflowId) {
        this.revisions.set(list);
      }
    } catch {
      // Ignore transient revision load error when offline or unsaved.
    } finally {
      this.revisionsLoading.set(false);
    }
  }

  toggleRevision(rev: number): void {
    this.selectedRevision.update((current) => (current === rev ? null : rev));
  }

  revisionDiff(rev: WorkflowRevisionSnapshot): WorkflowDiff {
    return diffWorkflows(rev.workflow, this.diagram());
  }

  revisionDiffSummary(rev: WorkflowRevisionSnapshot): string {
    const diff = this.revisionDiff(rev);
    const parts: string[] = [];
    if (diff.addedNodes.length) parts.push(`+${diff.addedNodes.length} узл.`);
    if (diff.removedNodes.length) parts.push(`−${diff.removedNodes.length} узл.`);
    const modCount = diff.changedNodes.length + (diff.titleChanged ? 1 : 0);
    if (modCount) parts.push(`~${modCount} изм.`);
    const linkMods = diff.addedLinks + diff.removedLinks + diff.changedLinks;
    if (linkMods && !parts.length) parts.push(`${linkMods} связ.`);
    return parts.length ? parts.join(' · ') : 'совпадает с холстом';
  }

  async restoreRevision(targetRev: number): Promise<void> {
    const id = this.diagram().id;
    this.restoreBusy.set(true);
    try {
      const saved = await runtimeApi.restoreWorkflowRevision(id, targetRev, this.revision());
      this.docStore.openSaved(saved);
      this.runStore.library.update((all) => [saved, ...all.filter((item) => item.workflow.id !== id)]);
      void this.runStore.refreshTools();
      this.resetSelection();
      this.selectedRevision.set(null);
      await this.loadRevisions(id);
      this.notify(`Граф восстановлен из версии v${targetRev} (новая версия v${saved.revision}).`);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось восстановить версию графа.');
    } finally {
      this.restoreBusy.set(false);
    }
  }

  isSubworkflowSaved(workflowId: string): boolean {
    return this.library().some((item) => item.workflow.id === workflowId);
  }

  async loadPublished(): Promise<void> {
    try {
      const list = await runtimeApi.published();
      this.publishedEndpoints.set(list);
      this.syncPublishForm();
    } catch {
      // Ignore transient load error when runtime is offline.
    }
  }

  private syncPublishForm(): void {
    const ep = this.currentPublished();
    if (ep) {
      this.publishSlug.set(ep.slug);
      this.publishPinned.set(ep.pinnedRevision !== null);
      this.publishRequireAuth.set(ep.requireAuth);
      this.publishTriggerOperator.set(ep.triggerOperator ?? 'contains');
      this.publishTriggerValue.set(ep.triggerValue ?? '');
      this.publishInputTemplate.set(ep.inputTemplate ?? '');
      return;
    }
    this.publishSlug.set(this.defaultSlug(this.diagram().id));
    this.publishPinned.set(false);
    this.publishRequireAuth.set(true);
    this.publishTriggerOperator.set('contains');
    this.publishTriggerValue.set('');
    this.publishInputTemplate.set('');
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
    const base = this.diagram();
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

  scheduleStopLabel(reason: WorkflowSchedule['stoppedReason']): string {
    if (reason === 'max_runs') return 'Авто-стоп: лимит запусков';
    if (reason === 'consecutive_failures') return 'Авто-стоп: ошибки подряд';
    if (reason === 'goal_reached') return 'Авто-стоп: цель достигнута';
    return '';
  }

  private defaultSlug(workflowId: string): string {
    const clean = workflowId
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/^[^a-z0-9]+/, '');
    return (clean.length >= 2 ? clean : `wf-${clean || 'api'}`).slice(0, 64);
  }

  checkedValue(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  async publishCurrentWorkflow(rotateToken = false): Promise<void> {
    const workflowId = this.diagram().id;
    const slug = (this.currentPublished()?.slug || this.publishSlug()).trim().toLowerCase();
    if (!slug) {
      this.publishError.set('Укажите адрес API (slug).');
      return;
    }
    this.publishBusy.set(true);
    this.publishError.set('');
    try {
      const result = await runtimeApi.publishWorkflow(slug, {
        workflowId,
        pinnedRevision: this.publishPinned() ? this.revision() : null,
        requireAuth: this.publishRequireAuth(),
        rotateToken,
        triggerOperator: this.publishTriggerOperator(),
        triggerValue: this.publishTriggerValue(),
        inputTemplate: this.publishInputTemplate(),
      });
      this.publishedEndpoints.update((all) => [
        result.endpoint,
        ...all.filter((ep) => ep.slug !== result.endpoint.slug),
      ]);
      if (result.token) {
        this.publishedToken.set(result.token);
      } else if (!result.endpoint.requireAuth) {
        this.publishedToken.set(null);
      }
      this.syncPublishForm();
      this.notify(
        rotateToken
          ? 'Выпущен новый Bearer-токен.'
          : result.token
            ? `Граф опубликован на /api/published/${result.endpoint.slug}/run.`
            : 'Настройки публикации обновлены.',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось опубликовать HTTP API.';
      this.publishError.set(message);
      this.notify(message);
    } finally {
      this.publishBusy.set(false);
    }
  }

  async unpublishCurrentWorkflow(): Promise<void> {
    const ep = this.currentPublished();
    if (!ep) return;
    this.publishBusy.set(true);
    this.publishError.set('');
    try {
      await runtimeApi.unpublishWorkflow(ep.slug);
      this.publishedEndpoints.update((all) => all.filter((item) => item.slug !== ep.slug));
      this.publishedToken.set(null);
      this.syncPublishForm();
      this.notify(`Публикация /api/published/${ep.slug}/run снята.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось снять публикацию.';
      this.publishError.set(message);
      this.notify(message);
    } finally {
      this.publishBusy.set(false);
    }
  }

  async copyText(value: string, label: string): Promise<void> {
    try {
      await navigator.clipboard?.writeText(value);
      this.notify(`${label} скопирован в буфер обмена.`);
    } catch {
      this.notify(`Не удалось скопировать ${label.toLowerCase()}.`);
    }
  }

  async loadSchedules(): Promise<void> {
    try {
      this.schedules.set(await runtimeApi.schedules());
    } catch {
      // Ignore transient schedule fetch error when offline.
    }
  }

  async createSchedule(): Promise<void> {
    const input = this.scheduleInput().trim();
    const intervalMinutes = Math.round(this.scheduleInterval());
    if (!input || this.scheduleBusy()) return;
    this.scheduleBusy.set(true);
    this.scheduleError.set('');
    try {
      const windowStartHour = this.optionalIntOrUndefined(this.scheduleWindowStart());
      const windowEndHour = this.optionalIntOrUndefined(this.scheduleWindowEnd());
      const maxRuns = this.optionalIntOrUndefined(this.scheduleMaxRuns());
      const stopOnConsecutiveFailures = this.optionalIntOrUndefined(this.scheduleMaxFailures());
      const stopWhenOutputMatches = this.scheduleStopMatch().trim();
      const created = await runtimeApi.createSchedule({
        workflowId: this.diagram().id,
        input,
        intervalMinutes,
        ...(windowStartHour !== undefined && windowEndHour !== undefined
          ? { windowStartHour, windowEndHour }
          : {}),
        ...(maxRuns !== undefined && maxRuns > 0 ? { maxRuns } : {}),
        ...(stopOnConsecutiveFailures !== undefined && stopOnConsecutiveFailures > 0
          ? { stopOnConsecutiveFailures }
          : {}),
        ...(stopWhenOutputMatches
          ? {
              stopOutputOperator: this.scheduleStopOperator(),
              stopWhenOutputMatches,
            }
          : {}),
      });
      this.schedules.update((all) => [created, ...all.filter((item) => item.id !== created.id)]);
      this.scheduleInput.set('');
      this.scheduleWindowStart.set('');
      this.scheduleWindowEnd.set('');
      this.scheduleMaxRuns.set('');
      this.scheduleMaxFailures.set('');
      this.scheduleStopMatch.set('');
      this.notify(`Расписание добавлено (каждые ${created.intervalMinutes} мин).`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось создать расписание.';
      this.scheduleError.set(message);
      this.notify(message);
    } finally {
      this.scheduleBusy.set(false);
    }
  }

  async toggleSchedule(item: WorkflowSchedule): Promise<void> {
    this.scheduleBusy.set(true);
    this.scheduleError.set('');
    try {
      const updated = await runtimeApi.updateSchedule(item.id, {
        workflowId: item.workflowId,
        input: item.input,
        intervalMinutes: item.intervalMinutes,
        enabled: !item.enabled,
      });
      this.schedules.update((all) => [updated, ...all.filter((s) => s.id !== updated.id)]);
      this.notify(updated.enabled ? 'Расписание включено.' : 'Расписание приостановлено.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось обновить расписание.';
      this.scheduleError.set(message);
      this.notify(message);
    } finally {
      this.scheduleBusy.set(false);
    }
  }

  async runScheduleNow(item: WorkflowSchedule): Promise<void> {
    this.scheduleBusy.set(true);
    this.scheduleError.set('');
    try {
      const res = await runtimeApi.runScheduleNow(item.id);
      this.schedules.update((all) => [res.schedule, ...all.filter((s) => s.id !== res.schedule.id)]);
      void this.runStore.refreshRuns();
      this.notify(`Запуск по расписанию завершён: ${this.statusLabel(res.run.status)}.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось запустить по расписанию.';
      this.scheduleError.set(message);
      this.notify(message);
    } finally {
      this.scheduleBusy.set(false);
    }
  }

  async deleteSchedule(id: string): Promise<void> {
    this.scheduleBusy.set(true);
    this.scheduleError.set('');
    try {
      await runtimeApi.deleteSchedule(id);
      this.schedules.update((all) => all.filter((item) => item.id !== id));
      this.notify('Расписание удалено.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось удалить расписание.';
      this.scheduleError.set(message);
      this.notify(message);
    } finally {
      this.scheduleBusy.set(false);
    }
  }

  openRunner(): void {
    this.runnerOpen.set(true);
    void this.refreshRuns();
    setTimeout(() => {
      document.querySelector<HTMLTextAreaElement>('.run-input')?.focus();
    });
  }

  async refreshRuns(): Promise<void> {
    await this.runStore.refreshRuns();
  }

  async refreshEvals(): Promise<void> {
    await Promise.all([this.runStore.refreshEvals(), this.loadRevisions()]);
  }

  async saveEvalCases(cases: EvalCase[]): Promise<void> {
    try {
      await this.runStore.saveEvalCases(cases);
      this.notify('Набор тестов сохранён.');
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось сохранить набор тестов.');
    }
  }

  async runEvalSuite(
    payload: EvalCase[] | { cases: EvalCase[]; revision?: number; modelOverride?: EvalModelOverride },
  ): Promise<void> {
    try {
      const result = await this.runStore.runEvalSuite(payload);
      const latest = result?.batches[0];
      if (latest) {
        this.notify(`Проверка завершена: пройдено ${latest.passedCount} из ${latest.totalCount}.`);
      }
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось выполнить пакетную проверку.');
    }
  }

  async reloadMcp(): Promise<void> {
    this.mcpBusy.set(true);
    this.mcpError.set('');
    try {
      const status = await this.runStore.reloadMcp();
      const connected = status.filter((item) => item.connected).length;
      this.notify(
        status.length
          ? `MCP обновлён: подключено серверов ${connected} из ${status.length}.`
          : 'Конфигурация MCP (.mcp.json) не содержит серверов.',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось обновить MCP.';
      this.mcpError.set(message);
      this.notify(message);
    } finally {
      this.mcpBusy.set(false);
    }
  }

  async saveMcpServer(event: { name: string; url: string; headers?: Record<string, string> }): Promise<void> {
    this.mcpBusy.set(true);
    this.mcpError.set('');
    try {
      const status = await this.runStore.saveMcpServer(event.name, event.url, event.headers);
      const saved = status.find((item) => item.name === event.name);
      this.notify(
        saved?.connected
          ? `MCP «${event.name}» подключён (инструментов: ${saved.toolCount}).`
          : `MCP «${event.name}» сохранён${saved?.error ? `: ${saved.error}` : ''}.`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось сохранить MCP-сервер.';
      this.mcpError.set(message);
      this.notify(message);
    } finally {
      this.mcpBusy.set(false);
    }
  }

  async deleteMcpServer(name: string): Promise<void> {
    this.mcpBusy.set(true);
    this.mcpError.set('');
    try {
      await this.runStore.deleteMcpServer(name);
      this.notify(`MCP «${name}» удалён.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось удалить MCP-сервер.';
      this.mcpError.set(message);
      this.notify(message);
    } finally {
      this.mcpBusy.set(false);
    }
  }

  openMcpManager(serverName?: string): void {
    this.mcpError.set('');
    this.mcpManagerInitialName.set(serverName);
    this.mcpManagerOpen.set(true);
  }

  closeMcpManager(): void {
    this.mcpManagerOpen.set(false);
    this.mcpManagerInitialName.set(undefined);
  }

  providerLabel(providerId: string): string {
    return this.providers().find((item) => item.id === providerId)?.name ?? providerId;
  }

  isProviderReady(providerId: string): boolean {
    return Boolean(this.providers().find((item) => item.id === providerId)?.configured);
  }

  isMcpReady(serverName: string): boolean {
    return Boolean(this.mcpServers().find((item) => item.name === serverName)?.connected);
  }

  resolveReadinessIssue(issue: AgentReadinessIssue): void {
    if (issue.kind === 'provider') {
      this.openProvidersAuth(issue.targetId);
    } else if (issue.kind === 'mcp') {
      this.openMcpManager(issue.targetId);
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
    try {
      const active = this.activeSession();
      if (active) {
        const saved = await this.saveGraph();
        if (!saved) return;
        const run = await this.sessionStore.runGraphTurn(
          this.runInput().trim(),
          saved.workflow.id,
          saved.revision,
        );
        this.runStore.attachRun(run);
      } else {
        await this.runStore.startRun();
      }
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось запустить граф.');
    }
  }

  async showRun(id: string): Promise<void> {
    try {
      await this.runStore.showRun(id);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось открыть запуск.');
    }
  }

  async stopRun(): Promise<void> {
    try {
      await this.runStore.stopRun();
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось остановить запуск.');
    }
  }

  async selectSession(id: string): Promise<void> {
    try {
      await this.sessionStore.selectSession(id);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось переключить сессию.');
    }
  }

  async createSession(input: CreateSessionPayload): Promise<void> {
    try {
      const created = await this.sessionStore.createSession(input);
      this.notify(`Сессия «${created.title}» создана.`);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось создать сессию.');
    }
  }

  async updateSession(
    patch: Partial<{
      toolExecutionMode: ToolExecutionModeChoice;
      maxTurns: number;
      toolPolicy: ToolPolicy;
      toolRules: ToolPolicyRule[];
      compactionStrategy: CompactionStrategy;
      compactionWorkflowId: string;
    }>,
  ): Promise<void> {
    try {
      await this.sessionStore.updateActiveSession(patch);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось обновить сессию.');
    }
  }

  async continueSession(): Promise<void> {
    try {
      await this.sessionStore.continueRun();
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось продолжить генерацию сессии.');
    }
  }

  async deleteSession(id: string): Promise<void> {
    try {
      await this.sessionStore.deleteSession(id);
      this.notify('Сессия удалена.');
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось удалить сессию.');
    }
  }

  async steerSession(event: { content: string; mode: 'steer' | 'followUp' }): Promise<void> {
    try {
      await this.sessionStore.steer(event.content, event.mode);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось отправить сообщение в сессию.');
    }
  }

  async abortSession(): Promise<void> {
    try {
      await this.sessionStore.abort();
      this.notify('Активный ход сессии прерван.');
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось прервать сессию.');
    }
  }

  async resetSession(handoff?: string): Promise<void> {
    try {
      await this.sessionStore.reset(handoff);
      this.notify('Контекст сессии сброшен.');
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось сбросить сессию.');
    }
  }

  async forkSession(event: { at: number; title?: string }): Promise<void> {
    try {
      const child = await this.sessionStore.fork(event.at, event.title);
      if (child) this.notify(`Создана ветка «${child.title}».`);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось создать ветку сессии.');
    }
  }

  async compactSession(event: {
    strategy: CompactionStrategy;
    instructions?: string;
    compactionWorkflowId?: string;
  }): Promise<void> {
    try {
      const res = await this.sessionStore.compact(
        event.strategy,
        event.instructions,
        event.compactionWorkflowId,
      );
      if (res) {
        this.notify(res.compacted ? 'Контекст сжат.' : 'Нечего сжимать: записей недостаточно.');
      }
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось выполнить сжатие.');
    }
  }

  async editSessionContext(event: {
    target: number;
    action: 'omit' | 'replace';
    text?: string;
  }): Promise<void> {
    try {
      await this.sessionStore.editContext(event.target, event.action, event.text);
      this.notify(event.action === 'omit' ? 'Запись скрыта из контекста.' : 'Запись контекста обновлена.');
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось изменить контекст.');
    }
  }

  async decideSessionTool(event: {
    approvalId: string;
    decision: 'allow' | 'allow_session' | 'deny';
    args?: Record<string, SessionJson>;
    reason?: string;
  }): Promise<void> {
    try {
      await this.sessionStore.decideTool(event.approvalId, event.decision, event.args, event.reason);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось отправить решение.');
    }
  }

  async refreshSessionContext(): Promise<void> {
    await this.sessionStore.refreshContext();
  }

  async compareSessions(otherId: string): Promise<void> {
    await this.sessionStore.compareWith(otherId);
  }

  async loadWorkspaceExtensions(cwd: string): Promise<void> {
    try {
      const list = await this.runStore.loadExtensions(cwd);
      const loaded = list.filter((item) => item.loaded).length;
      this.notify(
        list.length
          ? `Расширения загружены: ${loaded} из ${list.length}.`
          : 'В .weltsicht/extensions не найдено файлов расширений.',
      );
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось загрузить расширения.');
    }
  }

  async clearWorkspaceExtensions(): Promise<void> {
    try {
      await this.runStore.clearExtensions();
      this.notify('Расширения рабочего пространства выгружены.');
    } catch (error) {
      this.notify(error instanceof Error ? error.message : 'Не удалось выгрузить расширения.');
    }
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
      if (!this.describeBusy()) this.describeOpen.set(false);
      this.exportOpen.set(false);
      this.sidebarOpen.set(false);
      this.inspectorOpen.set(false);
      this.resetSelection();
      return;
    }
    if (this.describeOpen()) {
      if (event.key === 'Tab') {
        const focusables = document.querySelectorAll<HTMLElement>(
          '.describe-dialog textarea, .describe-dialog button:not([disabled])',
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
    } else if (mod && event.code === 'KeyV' && canvasFocus && this.docStore.clipboard) {
      event.preventDefault();
      this.insertFragment(this.docStore.clipboard);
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
    const p = this.viewport.clamp(x, y);
    const node = makeNode(kind, p.x, p.y);
    this.docStore.commit({ ...this.diagram(), nodes: [...this.nodes(), node] });
    this.selection.set({ type: 'node', id: node.id });
  }

  private worldPoint(clientX: number, clientY: number) {
    return this.viewport.worldPoint(this.canvas().nativeElement.getBoundingClientRect(), clientX, clientY);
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
