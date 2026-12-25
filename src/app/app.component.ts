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
  CanvasLink,
  CanvasNode,
  COLORS,
  collectTransitiveGraphs,
  CompactionStrategy,
  ConditionOperator,
  CustomCompactionTypeSpec,
  CustomMemoryTypeSpec,
  Diagram,
  defaultInputPort,
  defaultMemorySlots,
  diagramSvg,
  edge,
  emptyDiagram,
  evaluateAgentReadiness,
  ExternalMemoryBackend,
  formatMemorySlotsLabel,
  instantiateCustomCompactionNode,
  instantiateCustomMemoryNode,
  isAttachmentNode,
  isAttachmentPort,
  isBranchNode,
  isCompactionNode,
  isMemoryNode,
  connectionIssue,
  layoutDiagram,
  localizeColors,
  localizeNodeDefinition,
  localizeReadinessReport,
  makeCompactionLink,
  makeLink,
  makeMemoryLink,
  makeNode,
  MAX_MEMORY_PUSH_TOKENS,
  MEMORY_SLOTS,
  MemorySlot,
  NODE_H,
  NODE_TYPES,
  NODE_W,
  NodeColor,
  NodeConfig,
  NodeType,
  nodeDefinition,
  normalizeStopPolicy,
  parseDiagram,
  PublishedEndpoint,
  requiresMemoryConnection,
  resolveMemoryConnectionId,
  SavedWorkflow,
  StopOutcomeMode,
  subworkflowToolName,
  TemplateKind,
  WARN_MEMORY_PUSH_TOKENS,
  WorkflowRevisionSnapshot,
  WorkflowSchedule,
  WorkflowStopPolicy,
  WORLD_H,
  WORLD_W,
} from './diagram.model';
import { IconsComponent } from './icons.component';
import { OpenAIAuthComponent } from './openai-auth.component';
import { ProvidersAuthComponent } from './providers-auth.component';
import { CanvasMenuComponent, type CanvasMenu } from './canvas-menu.component';
import { McpManagerComponent } from './mcp-manager.component';
import { MemoryConnectionsComponent } from './memory-connections.component';
import { CustomTypeBuilderComponent } from './custom-type-builder.component';
import { RunnerPanelComponent } from './runner-panel.component';
import { WorkflowOpsPanelComponent } from './workflow-ops-panel.component';
import { ChannelsPanelComponent } from './channels-panel.component';
import { PackGalleryComponent } from './pack-gallery.component';
import { extractFragment, instantiateFragment } from '../../shared/fragments';
import type { WorkflowFragment } from '../../shared/fragments';
import { CanvasViewportStore } from './canvas-viewport.store';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';
import { DEFAULT_MODEL } from '../../shared/defaults';
import { RunExecutionStore } from './run-execution.store';
import { SessionStore } from './session.store';
import { runtimeApi } from './runtime-client';
import { WorldviewPanelComponent } from './worldview-panel.component';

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
    McpManagerComponent,
    MemoryConnectionsComponent,
    CustomTypeBuilderComponent,
    RunnerPanelComponent,
    WorkflowOpsPanelComponent,
    ChannelsPanelComponent,
    PackGalleryComponent,
    WorldviewPanelComponent,
  ],
  templateUrl: './app.component.html',
})
export class AppComponent {
  readonly i18n = inject(I18nService);
  readonly t = (text: string) => this.i18n.t(text);
  private readonly destroyRef = inject(DestroyRef);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly viewport = inject(CanvasViewportStore);
  private readonly runStore = inject(RunExecutionStore);
  private readonly sessionStore = inject(SessionStore);
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private readonly openaiAuth = viewChild.required(OpenAIAuthComponent);
  readonly worldviewOpen = signal(false);
  readonly providersAuthOpen = signal(false);
  readonly providersAuthInitial = signal<string | undefined>(undefined);
  readonly connectedProvidersCount = computed(
    () => this.providers().filter((item) => item.configured).length
  );
  readonly channelsOpen = signal(false);
  readonly packsOpen = signal(false);
  readonly mcpManagerOpen = signal(false);
  readonly mcpManagerInitialName = signal<string | undefined>(undefined);
  readonly mcpBusy = signal(false);
  readonly mcpError = signal('');
  readonly memoryConnections = this.runStore.memoryConnections;
  readonly memoryConnectionsOpen = signal(false);
  readonly memoryConnectionsInitialId = signal<string | undefined>(undefined);
  readonly memoryConnectionsInitialBackend = signal<ExternalMemoryBackend | undefined>(undefined);
  readonly memoryConnectionsBusy = signal(false);
  readonly memoryConnectionsError = signal('');
  readonly customMemoryTypes = this.runStore.customMemoryTypes;
  readonly customCompactionTypes = this.runStore.customCompactionTypes;
  readonly customBuilderOpen = signal(false);
  readonly customBuilderMode = signal<'memory' | 'compaction'>('memory');
  readonly customBuilderEditMemory = signal<CustomMemoryTypeSpec | null>(null);
  readonly customBuilderEditCompaction = signal<CustomCompactionTypeSpec | null>(null);
  readonly customBuilderBusy = signal(false);
  readonly customBuilderError = signal('');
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
  readonly defaultModel = computed(() => this.health()?.defaultModel ?? DEFAULT_MODEL);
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
  readonly saveBusy = this.runStore.saveBusy;
  readonly runnerOpen = this.runStore.runnerOpen;
  readonly runState = this.runStore.runState;
  readonly runTab = this.runStore.runTab;
  readonly showSkipped = this.runStore.showSkipped;
  readonly activeStep = this.runStore.activeStep;
  readonly running = this.runStore.running;

  readonly activeSession = this.sessionStore.activeSession;
  readonly revisions = signal<WorkflowRevisionSnapshot[]>([]);
  readonly revisionsLoading = signal(false);
  readonly restoreBusy = signal(false);
  readonly publishedEndpoints = signal<PublishedEndpoint[]>([]);
  readonly schedules = signal<WorkflowSchedule[]>([]);
  readonly agentReadiness = computed<AgentReadinessReport | null>(() => {
    const locale = this.i18n.locale();
    this.i18n.revision();
    if (!this.health() || !this.nodes().length) return null;
    const lib = this.library();
    return localizeReadinessReport(
      evaluateAgentReadiness(
        this.diagram(),
        {
          providers: this.providers(),
          mcpServers: this.mcpServers(),
          memoryConnections: this.memoryConnections(),
          savedWorkflowIds: lib.map((item) => item.workflow.id),
          extraGraphs: collectTransitiveGraphs(
            this.diagram(),
            (id) => lib.find((item) => item.workflow.id === id)?.workflow
          ),
        },
        locale
      ),
      locale
    );
  });
  readonly hasAgentDependencies = computed(() => {
    const report = this.agentReadiness();
    if (!report) return false;
    return (
      report.requirements.providers.length > 0 ||
      report.requirements.mcpServers.length > 0 ||
      report.requirements.memoryConnections.length > 0 ||
      report.requirements.subworkflowIds.length > 0 ||
      report.missing.length > 0
    );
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
      : []
  );
  readonly selectedNodes = computed(() =>
    this.nodes().filter((node) => this.selectedNodeIds().includes(node.id))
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
  readonly shapes = computed(() => {
    const locale = this.i18n.locale();
    this.i18n.revision();
    return NODE_TYPES.map((s) => localizeNodeDefinition(s, locale));
  });
  private readonly templateCatalog: readonly {
    id: TemplateKind;
    tag: string;
    title: string;
    subtitle: string;
    art?: 'flow-art' | 'branch-art' | 'mindmap-art';
  }[] = [
    {
      id: 'archetype_companion',
      tag: '4 узла · Личность + Hindsight',
      title: 'Архетип: Личность / Компаньон',
      subtitle: 'Canon (SOUL.md) + State & Ledger + Experiential Memory без лишней Wiki',
    },
    {
      id: 'archetype_code_worker',
      tag: '7 узлов · Цикл Plan→Edit→Verify',
      title: 'Архетип: Инженерный воркер',
      subtitle: 'Canon + State & Ledger + Living Wiki в цикле правок',
    },
    {
      id: 'archetype_hybrid_mentor',
      tag: '6 узлов · Гибрид потоков',
      title: 'Архетип: Гибрид Ментор (Личность + Код)',
      subtitle: 'Разведение потоков: профиль человека → Hindsight, код и ADR → Living Wiki',
    },
    {
      id: 'archetype_researcher',
      tag: '6 узлов · RAG → Синтез → Wiki',
      title: 'Архетип: Исследователь знаний',
      subtitle: 'Поиск по корпусу Reference RAG с компиляцией проверенных выводов в Living Wiki',
    },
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
  readonly templates = computed(() =>
    this.templateCatalog.map((item) => ({
      ...item,
      tag: this.t(item.tag),
      title: this.t(item.title),
      subtitle: this.t(item.subtitle),
    }))
  );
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
  readonly isMemoryNode = isMemoryNode;
  readonly isCompactionNode = isCompactionNode;
  readonly isAttachmentNode = isAttachmentNode;
  readonly requiresMemoryConnection = requiresMemoryConnection;
  readonly resolveMemoryConnectionId = resolveMemoryConnectionId;
  readonly maxMemoryPushTokens = MAX_MEMORY_PUSH_TOKENS;
  readonly warnMemoryPushTokens = WARN_MEMORY_PUSH_TOKENS;
  private readonly rawMemorySlotsCatalog: { id: MemorySlot; label: string }[] = [
    { id: 'onCycleBoot', label: 'onCycleBoot · Кэшируемая шапка (1 раз на старте)' },
    { id: 'onBeforeStep', label: 'onBeforeStep [Push] · Авто-впрыск перед шагом' },
    { id: 'stepTools', label: 'stepTools [Pull] · Инструменты поиска только этому узлу' },
    { id: 'onAfterStep', label: 'onAfterStep · Быстрая запись после шага' },
    { id: 'onCycleComplete', label: 'onCycleComplete · Консолидация на выходе из цикла' },
  ];
  readonly memorySlotsCatalog = computed(() =>
    this.rawMemorySlotsCatalog.map((slot) => ({ id: slot.id, label: this.t(slot.label) }))
  );
  readonly builtInShapes = computed(() =>
    this.shapes().filter((s) => s.type !== 'memory_custom' && s.type !== 'compaction_custom')
  );
  readonly flowShapeTotal = computed(
    () => this.builtInShapes().filter((s) => !isAttachmentNode(s.type)).length
  );
  readonly memoryShapeTotal = computed(() => this.builtInShapes().filter((s) => isMemoryNode(s.type)).length);
  readonly compactionShapeTotal = computed(
    () => this.builtInShapes().filter((s) => isCompactionNode(s.type)).length
  );
  readonly linkOutput = signal<CanvasLink['output']>('default');
  readonly colors = computed(() => {
    const locale = this.i18n.locale();
    this.i18n.revision();
    return localizeColors(locale);
  });
  readonly worldW = WORLD_W;
  readonly worldH = WORLD_H;

  readonly selectedNode = computed(() =>
    this.selection()?.type === 'node' ? this.nodes().find((n) => n.id === this.selection()!.id) : undefined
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
    () => this.selectedProviderModels().filter((model) => model.available).length
  );
  readonly hasSelectedCatalogModel = computed(() => {
    const node = this.selectedNode();
    return (
      node?.type === 'agent' && this.selectedProviderModels().some((model) => model.id === node.config.model)
    );
  });
  readonly selectedLink = computed(() =>
    this.selection()?.type === 'link' ? this.links().find((l) => l.id === this.selection()!.id) : undefined
  );
  readonly selectedMemoryLinkSource = computed(() => {
    const link = this.selectedLink();
    if (!link || link.targetPort !== 'memory') return undefined;
    return this.nodes().find((n) => n.id === link.from);
  });
  readonly selectedMemoryLinkSlots = computed<MemorySlot[]>(() => {
    const link = this.selectedLink();
    if (!link || link.targetPort !== 'memory') return [];
    const src = this.selectedMemoryLinkSource();
    return link.memorySlots ?? (src && isMemoryNode(src.type) ? defaultMemorySlots(src.type) : []);
  });
  readonly selectedAgentMemoryLinks = computed(() => {
    const node = this.selectedNode();
    if (node?.type !== 'agent') return [];
    return this.links()
      .filter((l) => l.to === node.id && l.targetPort === 'memory')
      .map((link) => ({
        link,
        source: this.nodes().find((item) => item.id === link.from),
      }))
      .filter((item): item is { link: CanvasLink; source: CanvasNode } => Boolean(item.source));
  });
  readonly selectedAgentPushBudget = computed(() =>
    this.selectedAgentMemoryLinks().reduce((sum, item) => {
      const slots =
        item.link.memorySlots ?? (isMemoryNode(item.source.type) ? defaultMemorySlots(item.source.type) : []);
      return slots.includes('onBeforeStep') ? sum + (item.source.config.memoryPushTokens ?? 0) : sum;
    }, 0)
  );
  readonly selectedAgentCompactionLink = computed(() => {
    const node = this.selectedNode();
    if (node?.type !== 'agent') return undefined;
    const link = this.links().find((l) => l.to === node.id && l.targetPort === 'compaction');
    if (!link) return undefined;
    const source = this.nodes().find((n) => n.id === link.from);
    return source ? { link, source } : undefined;
  });
  readonly selectedCompactionLinkSource = computed(() => {
    const link = this.selectedLink();
    if (!link || link.targetPort !== 'compaction') return undefined;
    return this.nodes().find((n) => n.id === link.from);
  });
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
    this.shapes().filter((s) =>
      `${s.name} ${s.description}`.toLowerCase().includes(this.search().toLowerCase())
    )
  );
  readonly flowShapes = computed(() =>
    this.filteredShapes().filter(
      (s) => s.type !== 'memory_custom' && s.type !== 'compaction_custom' && !isAttachmentNode(s.type)
    )
  );
  readonly memoryShapes = computed(() =>
    this.filteredShapes().filter((s) => s.type !== 'memory_custom' && isMemoryNode(s.type))
  );
  readonly compactionShapes = computed(() =>
    this.filteredShapes().filter((s) => s.type !== 'compaction_custom' && isCompactionNode(s.type))
  );
  readonly filteredCustomMemoryTypes = computed(() =>
    this.customMemoryTypes().filter((item) =>
      `${item.name} ${item.description} ${item.backend}`.toLowerCase().includes(this.search().toLowerCase())
    )
  );
  readonly filteredCustomCompactionTypes = computed(() =>
    this.customCompactionTypes().filter((item) =>
      `${item.name} ${item.description} ${item.strategy}`.toLowerCase().includes(this.search().toLowerCase())
    )
  );
  readonly filteredNodes = computed(() =>
    this.nodes().filter((n) => n.label.toLowerCase().includes(this.search().toLowerCase()))
  );
  readonly hint = computed(() =>
    this.t(
      this.tool() === 'create'
        ? 'Нажмите на холст, чтобы добавить фигуру'
        : this.tool() === 'link'
          ? this.linkFrom()
            ? 'Выберите второй элемент · Esc — отмена'
            : 'Выберите первый элемент для связи'
          : this.tool() === 'hand'
            ? 'Перетаскивайте холст для навигации'
            : 'Двойной клик — новый узел · ПКМ — действия · Пробел — перемещение'
    )
  );
  readonly linkPaths = computed(() =>
    this.links().flatMap((link) => {
      const from = this.nodes().find((n) => n.id === link.from);
      const to = this.nodes().find((n) => n.id === link.to);
      return from && to
        ? [{ ...link, ...edge(from, to, link.style, link.output, Boolean(link.loop), link.targetPort) }]
        : [];
    })
  );

  constructor() {
    afterNextRender(() => {
      const { runId, error } = this.docStore.hydrate();
      if (runId) this.runStore.runId.set(runId);
      if (error) this.notify(error);
      void this.i18n.ready.then(() => {
        if (
          this.i18n.locale() === 'en' &&
          !this.nodes().length &&
          this.diagram().title === 'Новый граф мышления'
        ) {
          this.docStore.diagram.update((d) => ({ ...d, title: 'New Thinking Graph' }));
        }
      });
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
          this.notify(this.t('Автосохранение недоступно. Скачайте JSON, чтобы сохранить диаграмму.'));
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

  async toggleLocale(): Promise<void> {
    await this.i18n.toggleLocale();
    const next = this.i18n.locale();
    const currentTitle = this.diagram().title;
    if (next === 'en' && currentTitle === 'Новый граф мышления') {
      this.docStore.diagram.update((d) => ({ ...d, title: 'New Thinking Graph' }));
    } else if (next === 'ru' && currentTitle === 'New Thinking Graph') {
      this.docStore.diagram.update((d) => ({ ...d, title: 'Новый граф мышления' }));
    }
    if (this.health()) {
      void this.runStore.refreshTools();
      void this.runStore.refreshRuntime();
    }
  }

  setTool(tool: Tool): void {
    this.closeCanvasMenu(false);
    this.tool.set(tool);
    this.linkFrom.set(null);
    this.editing.set(null);
  }

  addShape(kind: NodeType): void {
    if (this.nodes().length >= 200) {
      this.notify(this.t('В графе уже 200 узлов.'));
      return;
    }
    this.shape.set(kind);
    const targetAgent = this.selectedNode()?.type === 'agent' ? this.selectedNode() : undefined;
    if (targetAgent && isAttachmentNode(kind)) {
      const pos = this.viewport.freePosition(targetAgent.x - 10, targetAgent.y - 160, this.nodes());
      const node = makeNode(kind, pos.x, pos.y, undefined, this.i18n.locale());
      this.placeNodeOnCanvas(node, targetAgent.id);
      this.setTool('select');
      this.sidebarOpen.set(false);
      return;
    }
    const { w, h } = this.size();
    const v = this.view();
    const offset = (this.nodes().length % 5) * 24;
    const position = this.viewport.freePosition(
      (w / 2 - v.x) / v.zoom - NODE_W / 2 + offset,
      (h / 2 - v.y) / v.zoom - NODE_H / 2 + offset,
      this.nodes()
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
      this.worldPoint(rect.left + this.size().w / 2, rect.top + this.size().h / 2)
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
            { id: 'add', label: this.t('Добавить узел…'), icon: 'plus', shortcut: this.t('Двойной клик') },
            {
              id: 'undo',
              label: this.t('Отменить'),
              icon: 'undo',
              shortcut: 'Ctrl Z',
              disabled: !this.canUndo(),
            },
            {
              id: 'redo',
              label: this.t('Повторить'),
              icon: 'redo',
              shortcut: 'Ctrl Shift Z',
              disabled: !this.canRedo(),
            },
            {
              id: 'layout',
              label: this.t('Выровнять граф'),
              icon: 'flow',
              disabled: this.nodes().length < 2,
            },
            { id: 'fit', label: this.t('Показать весь граф'), icon: 'flow', shortcut: 'F' },
          ]
        : type === 'node'
          ? group
            ? [
                { id: 'save-fragment', label: this.t('Сохранить как приём…'), icon: 'layers' },
                { id: 'copy', label: this.t('Скопировать фрагмент'), icon: 'copy', shortcut: 'Ctrl C' },
                { id: 'duplicate', label: this.t('Дублировать фрагмент'), icon: 'copy', shortcut: 'Ctrl D' },
                {
                  id: 'delete',
                  label: `${this.t('Удалить узлы')} (${this.selectedNodes().length})`,
                  icon: 'trash',
                  shortcut: 'Del',
                  danger: true,
                },
              ]
            : [
                { id: 'configure', label: this.t('Настроить узел'), icon: 'settings', shortcut: 'Enter' },
                { id: 'rename', label: this.t('Переименовать'), icon: 'note', shortcut: 'F2' },
                ...(node && isBranchNode(node.type)
                  ? [
                      { id: 'next-true', label: this.t('Добавить в ветку «Да»…'), icon: 'plus' },
                      { id: 'next-false', label: this.t('Добавить в ветку «Нет»…'), icon: 'plus' },
                    ]
                  : node && isMemoryNode(node.type)
                    ? [{ id: 'next', label: this.t('Подключить к AI-узлу…'), icon: 'plus' }]
                    : node && isCompactionNode(node.type)
                      ? [{ id: 'next', label: this.t('Подключить сжатие к AI-узлу…'), icon: 'plus' }]
                      : node?.type !== 'output'
                        ? [{ id: 'next', label: this.t('Добавить следующий шаг…'), icon: 'plus' }]
                        : []),
                { id: 'duplicate', label: this.t('Дублировать'), icon: 'copy', shortcut: 'Ctrl D' },
                { id: 'copy', label: this.t('Скопировать'), icon: 'copy', shortcut: 'Ctrl C' },
                { id: 'save-fragment', label: this.t('Сохранить как приём…'), icon: 'layers' },
                ...(this.canBypass()
                  ? [
                      {
                        id: 'bypass',
                        label: this.t('Удалить и соединить соседей'),
                        icon: 'link',
                        danger: true,
                      },
                    ]
                  : []),
                { id: 'delete', label: this.t('Удалить узел'), icon: 'trash', shortcut: 'Del', danger: true },
              ]
          : this.selectedLink()?.targetPort === 'memory'
            ? [
                { id: 'configure', label: this.t('Настроить слоты памяти'), icon: 'settings' },
                {
                  id: 'delete',
                  label: this.t('Удалить связь'),
                  icon: 'trash',
                  shortcut: 'Del',
                  danger: true,
                },
              ]
            : [
                { id: 'insert', label: this.t('Вставить шаг в связь…'), icon: 'plus' },
                { id: 'configure', label: this.t('Настроить связь'), icon: 'settings' },
                {
                  id: 'delete',
                  label: this.t('Удалить связь'),
                  icon: 'trash',
                  shortcut: 'Del',
                  danger: true,
                },
              ];
    this.showCanvasMenu({
      x: event.clientX,
      y: event.clientY,
      point: this.worldPoint(event.clientX, event.clientY),
      title:
        type === 'canvas'
          ? this.t('Холст')
          : type === 'link'
            ? this.t('Связь шагов')
            : group
              ? `${this.t('Выбрано узлов:')} ${this.selectedNodes().length}`
              : node?.label || this.t('Узел'),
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
          action === 'next-false' ? 'false' : isBranchNode(node.type) ? 'true' : 'default'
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
    linkId?: string
  ): void {
    const sourceNode = source ? this.nodes().find((item) => item.id === source) : undefined;
    const memorySource = Boolean(sourceNode && isMemoryNode(sourceNode.type));
    const compSource = Boolean(sourceNode && isCompactionNode(sourceNode.type));
    const choices =
      memorySource || compSource
        ? (['agent'] as NodeType[])
        : this.shapes()
            .filter(
              (item) =>
                item.type !== 'memory_custom' &&
                item.type !== 'compaction_custom' &&
                (!source || (!isAttachmentNode(item.type) && item.inputs.length > 0)) &&
                (!linkId || (item.outputs.length === 1 && item.outputs[0].id === 'default'))
            )
            .map((item) => item.type);
    this.showCanvasMenu({
      x,
      y,
      point,
      source,
      output,
      linkId,
      title: this.t(
        linkId
          ? 'Вставить шаг в связь'
          : memorySource
            ? 'Подключить память к AI-узлу'
            : compSource
              ? 'Подключить сжатие к AI-узлу'
              : source
                ? output === 'true'
                  ? 'Следующий шаг · Да'
                  : output === 'false'
                    ? 'Следующий шаг · Нет'
                    : 'Следующий шаг'
                : 'Добавить узел'
      ),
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
      branch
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
      link.id
    );
  }

  createFromMenu(type: NodeType): void {
    const menu = this.canvasMenu();
    if (!menu?.choices?.includes(type)) return;
    if (this.nodes().length >= 200 || this.links().length + (menu.source ? 1 : 0) > 600) {
      this.notify(this.t('Достигнут лимит: 200 узлов и 600 связей.'));
      return;
    }
    if (menu.source && !this.nodes().some((node) => node.id === menu.source)) return;
    const locale = this.i18n.locale();
    const position = this.viewport.freePosition(
      menu.point.x - NODE_W / 2,
      menu.point.y - NODE_H / 2,
      this.nodes()
    );
    const node = makeNode(type, position.x, position.y, undefined, locale);
    let nodes = [...this.nodes(), node];
    let links = this.links();
    let autoStateAdded = false;
    if (menu.linkId) {
      const link = links.find((item) => item.id === menu.linkId);
      if (!link) return;
      links = [
        ...links.map((item) =>
          item.id === link.id ? { ...item, to: node.id, targetPort: defaultInputPort(node.type) } : item
        ),
        makeLink(node.id, link.to, 'default', link.targetPort, locale),
      ];
    } else if (menu.source) {
      const sourceNode = nodes.find((item) => item.id === menu.source);
      if (sourceNode && isMemoryNode(sourceNode.type) && type === 'agent') {
        links = [
          ...links,
          makeMemoryLink(sourceNode.id, node.id, sourceNode.type, undefined, sourceNode.config.memoryBackend),
        ];
        if (sourceNode.type === 'memory_experiential') {
          const guarded = this.ensureRawLedgerForExperiential(nodes, links, node.id);
          nodes = guarded.nodes;
          links = guarded.links;
          autoStateAdded = guarded.autoAdded;
        }
      } else if (sourceNode && isCompactionNode(sourceNode.type) && type === 'agent') {
        links = [...links, makeCompactionLink(sourceNode.id, node.id, sourceNode.label, locale)];
      } else {
        links = [...links, makeLink(menu.source, node.id, menu.output, defaultInputPort(node.type), locale)];
      }
    }
    this.docStore.commit({ ...this.diagram(), nodes, links });
    this.closeCanvasMenu(false);
    this.resetSelection();
    this.selectNode(node.id);
    this.viewport.revealNode(node);
    this.focusCanvas();
    if (autoStateAdded) {
      this.notify(this.t('Автоматически подключён State & Ledger (сырой журнал) для страховки Hindsight.'));
    }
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
          this.selectedNode()
            ? `input[aria-label="${this.t('Название узла')}"]`
            : `input[aria-label="${this.t('Подпись связи')}"]`
        )
        ?.focus()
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
      const selected = this.nodes()
        .filter(
          (node) =>
            node.x < rect.x + rect.w &&
            node.x + NODE_W > rect.x &&
            node.y < rect.y + rect.h &&
            node.y + NODE_H > rect.y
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
        event.clientY - rect.top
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
    const title = this.textValue(event).trim() || this.t('Новая диаграмма');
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
          : n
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

  private ensureRawLedgerForExperiential(
    nodes: CanvasNode[],
    links: CanvasLink[],
    agentId: string
  ): { nodes: CanvasNode[]; links: CanvasLink[]; autoAdded: boolean } {
    const hasLedger = links.some((l) => {
      if (l.targetPort !== 'memory') return false;
      const targetNode = nodes.find((n) => n.id === l.to);
      if (!targetNode || targetNode.type !== 'agent') return false;
      const src = nodes.find((n) => n.id === l.from);
      if (!src || src.type !== 'memory_state' || src.config.memoryRawLedger === 'off') return false;
      const slots = l.memorySlots ?? defaultMemorySlots('memory_state');
      return slots.includes('onAfterStep');
    });
    if (hasLedger) return { nodes, links, autoAdded: false };
    const target = nodes.find((n) => n.id === agentId);
    if (!target) return { nodes, links, autoAdded: false };
    let stateNode = nodes.find((n) => n.type === 'memory_state' && n.config.memoryRawLedger !== 'off');
    const nextNodes = [...nodes];
    if (!stateNode) {
      const pos = this.viewport.freePosition(target.x - 280, target.y - 160, nodes);
      stateNode = makeNode('memory_state', pos.x, pos.y, undefined, this.i18n.locale());
      nextNodes.push(stateNode);
    }
    const existingLink = links.find(
      (l) => l.from === stateNode.id && l.to === agentId && l.targetPort === 'memory'
    );
    const nextLinks = existingLink
      ? links.map((l) =>
          l.id === existingLink.id
            ? (() => {
                const merged = [
                  ...new Set([
                    ...(l.memorySlots ?? defaultMemorySlots('memory_state')),
                    'onAfterStep' as MemorySlot,
                  ]),
                ];
                return { ...l, memorySlots: merged, label: formatMemorySlotsLabel(merged) };
              })()
            : l
        )
      : [...links, makeMemoryLink(stateNode.id, agentId, 'memory_state')];
    return { nodes: nextNodes, links: nextLinks, autoAdded: true };
  }

  private pickLink(id: string): void {
    const from = this.linkFrom();
    if (!from || from === id) {
      if (from === id) this.linkFrom.set(null);
      else this.connectFrom(id);
      return;
    }
    const target = this.nodes().find((node) => node.id === id);
    const source = this.nodes().find((node) => node.id === from);
    if (!target || !source) return;
    const locale = this.i18n.locale();
    if (target.type === 'input') {
      this.notify(this.t('У задачи нет входящих связей.'));
      return;
    }
    if (isAttachmentNode(target.type)) {
      this.notify(this.t('У модулей памяти и сжатия нет входящих связей.'));
      return;
    }
    if (this.links().length >= 600) {
      this.notify(this.t('В графе уже 600 связей.'));
      return;
    }
    if (isMemoryNode(source.type)) {
      if (target.type !== 'agent') {
        this.notify(this.t('Модуль памяти подключается только к входу «Память» AI-узла.'));
        return;
      }
      if (this.links().some((l) => l.from === from && l.to === id && l.targetPort === 'memory')) {
        this.notify(this.t('Этот модуль памяти уже подключён к AI-узлу.'));
        return;
      }
      const memLink = makeMemoryLink(from, id, source.type, undefined, source.config.memoryBackend);
      const memIssue = connectionIssue(this.diagram(), memLink, locale);
      if (memIssue) {
        this.notify(memIssue);
        return;
      }
      let nextNodes = this.nodes();
      let nextLinks = [...this.links(), memLink];
      let autoAdded = false;
      if (source.type === 'memory_experiential') {
        const guarded = this.ensureRawLedgerForExperiential(nextNodes, nextLinks, id);
        nextNodes = guarded.nodes;
        nextLinks = guarded.links;
        autoAdded = guarded.autoAdded;
      }
      this.docStore.commit({ ...this.diagram(), nodes: nextNodes, links: nextLinks });
      this.selection.set({ type: 'link', id: memLink.id });
      this.linkFrom.set(null);
      if (autoAdded) {
        this.notify(this.t('Автоматически подключён State & Ledger (сырой журнал) для страховки Hindsight.'));
      }
      return;
    }
    if (isCompactionNode(source.type)) {
      if (target.type !== 'agent') {
        this.notify(this.t('Модуль сжатия подключается только к входу «Сжатие» AI-узла.'));
        return;
      }
      const compLink = makeCompactionLink(from, id, source.label, locale);
      const compIssue = connectionIssue(this.diagram(), compLink, locale);
      if (compIssue) {
        this.notify(compIssue);
        return;
      }
      this.docStore.commit({ ...this.diagram(), links: [...this.links(), compLink] });
      this.selection.set({ type: 'link', id: compLink.id });
      this.linkFrom.set(null);
      return;
    }
    if (this.links().some((l) => l.from === from && l.to === id && l.output === this.linkOutput())) {
      this.notify(this.t('Эти элементы уже связаны'));
      return;
    }
    const link = makeLink(from, id, this.linkOutput(), defaultInputPort(target.type), locale);
    const issue = connectionIssue(this.diagram(), link, locale);
    let finalLink = link;
    if (issue) {
      const loopCandidate: CanvasLink = {
        ...link,
        loop: true,
        dashed: true,
        label: link.label ? `${link.label} · ${this.t('повтор')}` : this.t('Повтор'),
      };
      if (isBranchNode(source.type) && !connectionIssue(this.diagram(), loopCandidate, locale)) {
        finalLink = loopCandidate;
        this.notify(this.t('Создана обратная связь цикла (с ограничением итераций).'));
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
      this.insertFragment(extractFragment(this.diagram(), this.selectedNodeIds(), this.t('Копия фрагмента')));
      return;
    }
    const node = this.selectedNode();
    if (!node) return;
    if (this.nodes().length >= 200) {
      this.notify(this.t('В графе уже 200 узлов.'));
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
    const incoming = this.links().filter((link) => link.to === node.id && link.targetPort !== 'memory');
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
        link.from === incoming[0].from && link.to === outgoing[0].to && link.output === incoming[0].output
    );
  }

  removeSelected(bypass = false): void {
    const selection = this.selection();
    if (!selection) return;
    const ids = new Set(this.selectedNodeIds());
    if (bypass && !this.canBypass()) return;
    const incoming = bypass
      ? this.links().find((link) => link.to === selection.id && link.targetPort !== 'memory')
      : undefined;
    const outgoing = bypass ? this.links().find((link) => link.from === selection.id) : undefined;
    let links = this.links().filter((link) =>
      selection.type === 'link' ? link.id !== selection.id : !ids.has(link.from) && !ids.has(link.to)
    );
    const removedLinks = this.links().length - links.length;
    if (incoming && outgoing) {
      links = this.links().flatMap((link) =>
        link.id === incoming.id
          ? [{ ...incoming, to: outgoing.to, targetPort: outgoing.targetPort }]
          : link.from === selection.id || link.to === selection.id
            ? []
            : [link]
      );
    }
    this.docStore.commit({
      ...this.diagram(),
      nodes: selection.type === 'node' ? this.nodes().filter((n) => !ids.has(n.id)) : this.nodes(),
      links,
    });
    this.resetSelection();
    this.notify(
      this.t(
        selection.type === 'link'
          ? 'Связь удалена'
          : bypass
            ? 'Узел удалён, соседние шаги соединены'
            : `${ids.size > 1 ? `${this.t('Удалено узлов:')} ${ids.size}` : this.t('Узел удалён')}${removedLinks ? ` · ${this.t('связей удалено:')} ${removedLinks}` : ''}`
      )
    );
    this.docStore.markDeletionSnapshot();
  }

  undoDeletion(): void {
    if (this.docStore.canUndoDeletion()) {
      this.undo();
      this.notify(this.t('Удаление отменено'));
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
    this.notify(this.t('Узлы выровнены по структуре графа.'));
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
      this.notify(this.t('Граф собран по описанию. Проверьте узлы и при необходимости доработайте.'));
    } catch (error) {
      this.describeError.set(
        error instanceof Error ? error.message : this.t('Не удалось собрать граф по описанию.')
      );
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
    else if (action && action !== 'saved') void this.loadDiagram(action);
    this.pendingAction.set(null);
  }

  private async loadDiagram(action: 'new' | TemplateKind): Promise<void> {
    const locale = this.i18n.locale();
    const graph =
      action === 'new'
        ? emptyDiagram(locale)
        : (await import('../../shared/templates')).templateDiagram(action, locale);
    if (this.size().w < 600 && (action === 'starter' || action === 'research')) {
      graph.nodes = graph.nodes.map((node, index) => ({ ...node, x: 100, y: 80 + index * 180 }));
    }
    this.docStore.commit(graph);
    this.resetSelection();
    this.revisions.set([]);
    this.sidebarOpen.set(false);
    this.fit();
    this.notify(
      this.t(action === 'new' ? 'Новый граф создан' : 'Структура добавлена. Настройте узлы под свою задачу.')
    );
  }

  async importFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      if (file.size > 5_000_000) throw new Error(this.t('Файл слишком большой. Максимум — 5 МБ.'));
      const raw: unknown = JSON.parse(await file.text());
      if (raw && typeof raw === 'object' && (raw as { kind?: unknown }).kind === 'weltsicht.harness-bundle') {
        const { parseHarnessBundle } = await import('../../shared/pi-export');
        const bundle = parseHarnessBundle(raw);
        this.docStore.commit(bundle.workflow);
        this.resetSelection();
        if (this.revision() > 0) void this.loadRevisions(bundle.workflow.id);
        else this.revisions.set([]);
        this.fit();
        if (bundle.session && this.activeSession()) {
          await this.sessionStore.updateActiveSession({
            toolPolicy: bundle.session.toolPolicy,
            toolRules: bundle.session.toolRules,
            compactionStrategy: bundle.session.compactionStrategy,
          });
        }
        this.notify(this.t('Пакет харнеса импортирован.'));
      } else {
        const diagram = parseDiagram(raw);
        this.docStore.commit(diagram);
        this.resetSelection();
        if (this.revision() > 0) void this.loadRevisions(diagram.id);
        else this.revisions.set([]);
        this.fit();
        this.notify(this.t('Граф импортирован. Предыдущий черновик можно вернуть через отмену.'));
      }
    } catch (error) {
      this.notify(
        error instanceof SyntaxError
          ? this.t('Файл содержит некорректный JSON.')
          : error instanceof Error
            ? error.message
            : this.t('Не удалось открыть файл.')
      );
    } finally {
      input.value = '';
    }
  }

  async exportFile(format: 'json' | 'svg' | 'ts' | 'bundle'): Promise<void> {
    const slug =
      this.diagram()
        .title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
        .trim() || 'diagram';
    let content: string;
    let mime: string;
    let filename: string;
    let message: string;
    if (format === 'ts' || format === 'bundle') {
      const { buildHarnessBundle, generatePiExtensionTs } = await import('../../shared/pi-export');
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
        message = this.t('TypeScript-расширение pi.dev готово к скачиванию');
      } else {
        content = JSON.stringify(bundle, null, 2);
        mime = 'application/json';
        filename = `${slug}.harness.json`;
        message = this.t('Пакет харнеса готов к скачиванию');
      }
    } else {
      content = format === 'json' ? JSON.stringify(this.diagram(), null, 2) : diagramSvg(this.diagram());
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
    this.exportOpen.set(false);
    this.notify(message);
  }

  definition(type: NodeType) {
    const locale = this.i18n.locale();
    this.i18n.revision();
    return nodeDefinition(type, locale);
  }

  openFragmentForm(): void {
    if (!this.selectedNodes().length) return;
    this.fragmentFormOpen.set(true);
    this.inspectorOpen.set(true);
    this.sidebarOpen.set(false);
    setTimeout(() =>
      document.querySelector<HTMLInputElement>(`[aria-label="${this.t('Название приёма')}"]`)?.focus()
    );
  }

  copySelection(): void {
    if (!this.selectedNodes().length) return;
    this.finishConfigEdit();
    this.docStore.clipboard = extractFragment(this.diagram(), this.selectedNodeIds(), this.t('Фрагмент'));
    this.notify(
      `${this.t('Скопировано узлов:')} ${this.selectedNodes().length}. ${this.t('Ctrl V — вставить на холст.')}`
    );
  }

  async saveFragment(): Promise<void> {
    if (this.fragmentBusy() || !this.selectedNodes().length) return;
    this.fragmentBusy.set(true);
    const ids = [...this.selectedNodeIds()];
    const title =
      this.fragmentName().trim() ||
      (ids.length === 1
        ? this.selectedNodes()[0].label
        : `${this.t('Приём из')} ${ids.length} ${this.t('шагов')}`);
    try {
      await this.runStore.saveFragment(ids, title);
      this.fragmentName.set('');
      this.tab.set('patterns');
      this.notify(this.t('Приём сохранён в библиотеке.'));
    } catch (error) {
      this.notify(error instanceof Error ? error.message : this.t('Не удалось сохранить приём.'));
    } finally {
      this.fragmentBusy.set(false);
    }
  }

  async deleteFragment(id: string): Promise<void> {
    try {
      await this.runStore.deleteFragment(id);
      this.notify(this.t('Приём удалён из библиотеки. Узлы на холсте сохранены.'));
    } catch (error) {
      this.notify(error instanceof Error ? error.message : this.t('Не удалось удалить приём.'));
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
      this.notify(this.t('Укажите имя файла (например, rules.md) и текст документа.'));
      return;
    }
    this.knowledgeBusy.set(true);
    try {
      await this.runStore.saveKnowledgeDoc(name, content);
      this.knowledgeName.set('');
      this.knowledgeContent.set('');
      this.knowledgeFormOpen.set(false);
      this.notify(`${this.t('Документ')} «${name}» ${this.t('сохранён в базе знаний.')}`);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : this.t('Не удалось сохранить документ.'));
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
      this.notify(`${this.t('Документ')} «${file.name}» ${this.t('добавлен в базу знаний.')}`);
    } catch (error) {
      this.notify(
        error instanceof Error ? error.message : this.t('Не удалось загрузить файл в базу знаний.')
      );
    } finally {
      input.value = '';
    }
  }

  async deleteKnowledge(name: string): Promise<void> {
    try {
      await this.runStore.deleteKnowledgeDoc(name);
      this.notify(`${this.t('Документ')} «${name}» ${this.t('удалён из базы знаний.')}`);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : this.t('Не удалось удалить документ.'));
    }
  }

  insertFragment(fragment: WorkflowFragment): void {
    if (
      this.nodes().length + fragment.nodes.length > 200 ||
      this.links().length + fragment.links.length > 600
    ) {
      this.notify(this.t('Недостаточно места: максимум 200 узлов и 600 связей.'));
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
    this.notify(this.t('Приём добавлен. Подключите его свободные входы и выходы.'));
  }

  linkPortNames(link: CanvasLink): string {
    const source = this.nodes().find((node) => node.id === link.from);
    const target = this.nodes().find((node) => node.id === link.to);
    return `${source ? (this.definition(source.type).outputs.find((port) => port.id === link.output)?.name ?? this.t('Неизвестный выход')) : this.t('Нет узла')} → ${target ? (this.definition(target.type).inputs.find((port) => port.id === link.targetPort)?.name ?? this.t('Неизвестный вход')) : this.t('Нет узла')}`;
  }

  showNodeResult(id: string): void {
    const step = this.runState()
      ?.steps.filter((item) => item.nodeId === id)
      .at(-1);
    if (!step) {
      this.notify(this.t('В выбранном запуске ещё нет результата этого шага.'));
      return;
    }
    this.activeStep.set(step.id);
    this.showSkipped.set(step.status === 'skipped');
    this.runnerOpen.set(true);
    this.runTab.set('trace');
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
    if (node.type === 'context') return this.t(node.config.text ? 'Контекст настроен' : 'Добавьте контекст');
    if (node.type === 'condition')
      return node.config.value
        ? `${this.t(node.config.operator === 'contains' ? 'Содержит' : 'Равно')}: ${node.config.value}`
        : this.t('Настройте условие');
    if (node.type === 'wait') return `${node.config.seconds} ${this.t('сек. · с восстановлением')}`;
    if (node.type === 'compact') {
      const strategy = node.config.compactionStrategy ?? 'default';
      if (strategy === 'prune_tools') return this.t('Свернуть инструменты');
      if (strategy === 'structured_memory') return this.t('Структурированная память');
      if (strategy === 'workflow') return this.t('Граф-компрессор');
      return this.t('Стандартное сжатие');
    }
    if (node.type === 'memory_canon') {
      return node.config.memoryBackend === 'markdown_file'
        ? `${this.t('MD-файл')} · ${node.config.memorySourcePath || 'SOUL.md'}`
        : this.t('Markdown · без подключения');
    }
    if (node.type === 'memory_state') {
      return node.config.memoryBackend === 'postgres'
        ? `PostgreSQL · ${resolveMemoryConnectionId(node)}`
        : `SQLite · ${node.config.memoryRawLedger === 'off' ? this.t('стейт') : 'raw_events'}`;
    }
    if (node.type === 'memory_wiki') {
      return `Markdown-Wiki · ${node.config.memorySourcePath || 'wiki/'}`;
    }
    if (node.type === 'memory_rag') {
      return !requiresMemoryConnection(node.config.memoryBackend)
        ? this.t('BM25 · без подключения')
        : `${node.config.memoryBackend} · ${resolveMemoryConnectionId(node)}`;
    }
    if (node.type === 'memory_experiential') {
      return !requiresMemoryConnection(node.config.memoryBackend)
        ? this.t('SQLite опыт · без подключения')
        : `${node.config.memoryBackend} · ${resolveMemoryConnectionId(node)}`;
    }
    if (node.type === 'memory_custom') {
      return requiresMemoryConnection(node.config.memoryBackend)
        ? `${node.config.memoryBackend} · ${resolveMemoryConnectionId(node)}`
        : `${node.config.memoryBackend} · ${this.t('свой')}`;
    }
    if (isCompactionNode(node.type)) {
      const strat = node.config.compactionStrategy ?? 'default';
      const flushTag = node.config.compactionFlushToMemory === 'off' ? '' : ' · flush';
      return `${strat} · ${node.config.compactionReserveTokens}/${node.config.compactionKeepRecentTokens}${flushTag}`;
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
      (prevProvider === this.defaultModel().provider && currentModel === this.defaultModel().model) ||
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
                  : field === 'memoryPushTokens'
                    ? Math.max(0, Math.min(MAX_MEMORY_PUSH_TOKENS, Math.round(this.numberValue(event)) || 0))
                    : field === 'compactionReserveTokens'
                      ? Math.max(1000, Math.min(200000, Math.round(this.numberValue(event)) || 16384))
                      : field === 'compactionKeepRecentTokens'
                        ? Math.max(500, Math.min(100000, Math.round(this.numberValue(event)) || 20000))
                        : field === 'compactionBackgroundTokens'
                          ? Math.max(0, Math.min(200000, Math.round(this.numberValue(event)) || 0))
                          : this.textValue(event),
        },
      });
  }

  toggleMemorySlot(slot: MemorySlot, enabled: boolean): void {
    const link = this.selectedLink();
    if (!link || link.targetPort !== 'memory') return;
    const current = new Set(this.selectedMemoryLinkSlots());
    if (enabled) current.add(slot);
    else current.delete(slot);
    const ordered = MEMORY_SLOTS.filter((item) => current.has(item));
    this.updateLink({
      memorySlots: ordered,
      label: formatMemorySlotsLabel(ordered),
    });
  }

  isMemoryConnectionReady(connectionId: string, backend: ExternalMemoryBackend): boolean {
    return this.memoryConnections().some(
      (item) => item.id === connectionId && item.configured && item.backend === backend
    );
  }

  openMemoryConnections(initialId?: string, initialBackend?: ExternalMemoryBackend): void {
    this.memoryConnectionsError.set('');
    this.memoryConnectionsInitialId.set(initialId);
    this.memoryConnectionsInitialBackend.set(initialBackend);
    this.memoryConnectionsOpen.set(true);
  }

  closeMemoryConnections(): void {
    this.memoryConnectionsOpen.set(false);
    this.memoryConnectionsInitialId.set(undefined);
    this.memoryConnectionsInitialBackend.set(undefined);
  }

  async saveMemoryConnection(event: {
    id: string;
    backend: ExternalMemoryBackend;
    url: string;
    namespace?: string;
    secret?: string;
  }): Promise<void> {
    this.memoryConnectionsBusy.set(true);
    this.memoryConnectionsError.set('');
    try {
      const { id, ...payload } = event;
      await this.runStore.saveMemoryConnection(id, payload);
      this.notify(`${this.t('Подключение памяти')} «${id}» (${event.backend}) ${this.t('сохранено.')}`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : this.t('Не удалось сохранить подключение памяти.');
      this.memoryConnectionsError.set(message);
      this.notify(message);
    } finally {
      this.memoryConnectionsBusy.set(false);
    }
  }

  openCustomBuilder(
    mode: 'memory' | 'compaction',
    editItem?: CustomMemoryTypeSpec | CustomCompactionTypeSpec
  ): void {
    this.customBuilderError.set('');
    this.customBuilderMode.set(mode);
    this.customBuilderEditMemory.set(mode === 'memory' ? ((editItem as CustomMemoryTypeSpec) ?? null) : null);
    this.customBuilderEditCompaction.set(
      mode === 'compaction' ? ((editItem as CustomCompactionTypeSpec) ?? null) : null
    );
    this.customBuilderOpen.set(true);
  }

  closeCustomBuilder(): void {
    this.customBuilderOpen.set(false);
    this.customBuilderError.set('');
    this.customBuilderEditMemory.set(null);
    this.customBuilderEditCompaction.set(null);
  }

  async saveCustomMemory(event: { spec: CustomMemoryTypeSpec; placeOnCanvas: boolean }): Promise<void> {
    this.customBuilderBusy.set(true);
    this.customBuilderError.set('');
    try {
      const saved = await this.runStore.saveCustomMemoryType(event.spec);
      this.closeCustomBuilder();
      if (event.placeOnCanvas) {
        this.addCustomMemory(saved);
      } else {
        this.notify(`${this.t('Тип памяти')} «${saved.name}» ${this.t('сохранён в палитру.')}`);
      }
    } catch (error) {
      this.customBuilderError.set(
        error instanceof Error ? error.message : this.t('Не удалось сохранить пользовательский тип памяти.')
      );
    } finally {
      this.customBuilderBusy.set(false);
    }
  }

  async saveCustomCompaction(event: {
    spec: CustomCompactionTypeSpec;
    placeOnCanvas: boolean;
  }): Promise<void> {
    this.customBuilderBusy.set(true);
    this.customBuilderError.set('');
    try {
      const saved = await this.runStore.saveCustomCompactionType(event.spec);
      this.closeCustomBuilder();
      if (event.placeOnCanvas) {
        this.addCustomCompaction(saved);
      } else {
        this.notify(`${this.t('Тип сжатия')} «${saved.name}» ${this.t('сохранён в палитру.')}`);
      }
    } catch (error) {
      this.customBuilderError.set(
        error instanceof Error ? error.message : this.t('Не удалось сохранить пользовательский тип сжатия.')
      );
    } finally {
      this.customBuilderBusy.set(false);
    }
  }

  async deleteCustomMemory(id: string, event: Event): Promise<void> {
    event.stopPropagation();
    await this.runStore.deleteCustomMemoryType(id).catch(() => undefined);
  }

  async deleteCustomCompaction(id: string, event: Event): Promise<void> {
    event.stopPropagation();
    await this.runStore.deleteCustomCompactionType(id).catch(() => undefined);
  }

  addCustomMemory(spec: CustomMemoryTypeSpec): void {
    const targetAgent = this.selectedNode()?.type === 'agent' ? this.selectedNode() : undefined;
    const pos = targetAgent
      ? this.viewport.freePosition(targetAgent.x - 10, targetAgent.y - 160, this.nodes())
      : this.centerFreePosition();
    const node = instantiateCustomMemoryNode(spec, pos.x, pos.y);
    this.placeNodeOnCanvas(node, targetAgent?.id, spec.defaultSlots);
    this.setTool('select');
    this.sidebarOpen.set(false);
  }

  addCustomCompaction(spec: CustomCompactionTypeSpec): void {
    const targetAgent = this.selectedNode()?.type === 'agent' ? this.selectedNode() : undefined;
    const pos = targetAgent
      ? this.viewport.freePosition(targetAgent.x + 120, targetAgent.y - 160, this.nodes())
      : this.centerFreePosition();
    const node = instantiateCustomCompactionNode(spec, pos.x, pos.y);
    this.placeNodeOnCanvas(node, targetAgent?.id);
    this.setTool('select');
    this.sidebarOpen.set(false);
  }

  attachBuiltInCompactionToSelected(
    kind: 'compaction_sliding' | 'compaction_structured' | 'compaction_llm'
  ): void {
    const targetAgent = this.selectedNode();
    if (!targetAgent || targetAgent.type !== 'agent') return;
    const pos = this.viewport.freePosition(targetAgent.x + 120, targetAgent.y - 160, this.nodes());
    this.placeNodeOnCanvas(makeNode(kind, pos.x, pos.y, undefined, this.i18n.locale()), targetAgent.id);
  }

  private centerFreePosition(): { x: number; y: number } {
    const { w, h } = this.size();
    const v = this.view();
    const offset = (this.nodes().length % 5) * 24;
    return this.viewport.freePosition(
      (w / 2 - v.x) / v.zoom - NODE_W / 2 + offset,
      (h / 2 - v.y) / v.zoom - NODE_H / 2 + offset,
      this.nodes()
    );
  }

  private placeNodeOnCanvas(node: CanvasNode, attachAgentId?: string, defaultSlots?: MemorySlot[]): void {
    const locale = this.i18n.locale();
    if (this.nodes().length >= 200) {
      this.notify(this.t('В графе уже 200 узлов.'));
      return;
    }
    const p = this.viewport.clamp(node.x, node.y);
    const placed: CanvasNode = { ...node, x: p.x, y: p.y };
    const nextNodes = [...this.nodes(), placed];
    let nextLinks = this.links();
    if (attachAgentId) {
      if (isMemoryNode(placed.type)) {
        nextLinks = [
          ...nextLinks,
          makeMemoryLink(placed.id, attachAgentId, placed.type, defaultSlots, placed.config.memoryBackend),
        ];
      } else if (isCompactionNode(placed.type)) {
        const existingComp = nextLinks.some((l) => l.to === attachAgentId && l.targetPort === 'compaction');
        if (existingComp) {
          this.notify(
            this.t('К AI-узлу уже подключён модуль сжатия (удалите старую связь, чтобы заменить).')
          );
        } else {
          nextLinks = [...nextLinks, makeCompactionLink(placed.id, attachAgentId, placed.label, locale)];
        }
      }
    }
    this.docStore.commit({ ...this.diagram(), nodes: nextNodes, links: nextLinks });
    this.selection.set({ type: 'node', id: placed.id });
    this.viewport.revealNode(placed);
  }

  async deleteMemoryConnection(id: string): Promise<void> {
    this.memoryConnectionsBusy.set(true);
    this.memoryConnectionsError.set('');
    try {
      await this.runStore.deleteMemoryConnection(id);
      this.notify(`${this.t('Подключение памяти')} «${id}» ${this.t('удалено.')}`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : this.t('Не удалось удалить подключение памяти.');
      this.memoryConnectionsError.set(message);
      this.notify(message);
    } finally {
      this.memoryConnectionsBusy.set(false);
    }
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

  formatTime(value: number): string {
    return new Date(value).toLocaleTimeString(this.i18n.dateLocale(), { hour: '2-digit', minute: '2-digit' });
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
      }
      return saved;
    } catch (error) {
      this.notify(error instanceof Error ? error.message : this.t('Не удалось сохранить граф.'));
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
      }
      this.notify(
        this.t(
          current ? 'Граф удалён из библиотеки. Черновик на холсте сохранён.' : 'Граф удалён из библиотеки.'
        )
      );
    } catch (error) {
      this.notify(error instanceof Error ? error.message : this.t('Не удалось удалить граф.'));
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
    this.sidebarOpen.set(false);
    this.fit();
    void this.loadRevisions(saved.workflow.id);
    if (this.runTab() === 'eval') void this.runStore.refreshEvals();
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

  async restoreRevision(targetRev: number): Promise<void> {
    const id = this.diagram().id;
    this.restoreBusy.set(true);
    try {
      const saved = await runtimeApi.restoreWorkflowRevision(id, targetRev, this.revision());
      this.docStore.openSaved(saved);
      this.runStore.library.update((all) => [saved, ...all.filter((item) => item.workflow.id !== id)]);
      void this.runStore.refreshTools();
      this.resetSelection();
      await this.loadRevisions(id);
      this.notify(
        `${this.t('Граф восстановлен из версии')} v${targetRev} (${this.t('новая версия')} v${saved.revision}).`
      );
    } catch (error) {
      this.notify(error instanceof Error ? error.message : this.t('Не удалось восстановить версию графа.'));
    } finally {
      this.restoreBusy.set(false);
    }
  }

  isSubworkflowSaved(workflowId: string): boolean {
    return this.library().some((item) => item.workflow.id === workflowId);
  }

  async loadPublished(): Promise<void> {
    try {
      this.publishedEndpoints.set(await runtimeApi.published());
    } catch {
      // Ignore transient load error when runtime is offline.
    }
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

  checkedValue(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  async loadSchedules(): Promise<void> {
    try {
      this.schedules.set(await runtimeApi.schedules());
    } catch {
      // Ignore transient schedule fetch error when offline.
    }
  }

  refreshRunsList(): void {
    void this.runStore.refreshRuns();
  }

  openRunner(): void {
    this.runnerOpen.set(true);
    void this.runStore.refreshRuns();
    setTimeout(() => {
      document.querySelector<HTMLTextAreaElement>('.run-input')?.focus();
    });
  }

  onLaunchValidationFailed(): void {
    this.showValidation.set(true);
    this.notify(this.t('Проверьте граф: есть неподключённые или ненастроенные узлы.'));
  }

  async reloadMcp(): Promise<void> {
    this.mcpBusy.set(true);
    this.mcpError.set('');
    try {
      const status = await this.runStore.reloadMcp();
      const connected = status.filter((item) => item.connected).length;
      this.notify(
        status.length
          ? `${this.t('MCP обновлён: подключено серверов')} ${connected} ${this.t('из')} ${status.length}.`
          : this.t('Конфигурация MCP (.mcp.json) не содержит серверов.')
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : this.t('Не удалось обновить MCP.');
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
          ? `MCP «${event.name}» ${this.t('подключён')} (${this.t('инструментов:')} ${saved.toolCount}).`
          : `MCP «${event.name}» ${this.t('сохранён')}${saved?.error ? `: ${saved.error}` : ''}.`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : this.t('Не удалось сохранить MCP-сервер.');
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
      this.notify(`MCP «${name}» ${this.t('удалён.')}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : this.t('Не удалось удалить MCP-сервер.');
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
    } else if (issue.kind === 'memory_connection') {
      const req = this.agentReadiness()?.requirements.memoryConnections.find(
        (item) => item.id === issue.targetId
      );
      this.openMemoryConnections(issue.targetId, req?.backend);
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
          '.describe-dialog textarea, .describe-dialog button:not([disabled])'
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
        this.selection()?.id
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
      this.notify(this.t('В графе уже 200 узлов.'));
      return;
    }
    const p = this.viewport.clamp(x, y);
    const node = makeNode(kind, p.x, p.y, undefined, this.i18n.locale());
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
