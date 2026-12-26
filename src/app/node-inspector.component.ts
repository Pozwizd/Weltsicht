import { ChangeDetectionStrategy, Component, computed, effect, inject, output } from '@angular/core';
import { DEFAULT_MODEL } from '../../shared/defaults';
import { CanvasEditorStore } from './canvas-editor.store';
import {
  CanvasLink,
  CanvasNode,
  defaultMemorySlots,
  isCompactionNode,
  isMemoryNode,
  localizeColors,
  MAX_MEMORY_PUSH_TOKENS,
  NodeColor,
  NodeConfig,
  NodeType,
  requiresMemoryConnection,
  resolveMemoryConnectionId,
  subworkflowToolName,
  WARN_MEMORY_PUSH_TOKENS,
} from './diagram.model';
import { FragmentFormComponent } from './fragment-form.component';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';
import { InspectorFocusDirective } from './inspector-focus.directive';
import { MemoryDialogsStore } from './memory-dialogs.store';
import { RunExecutionStore } from './run-execution.store';
import { RuntimeConnectionsStore } from './runtime-connections.store';

@Component({
  selector: 'app-node-inspector',
  standalone: true,
  imports: [FragmentFormComponent, InspectorFocusDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './node-inspector.component.html',
})
export class NodeInspectorComponent {
  private readonly i18n = inject(I18nService);
  readonly docStore = inject(GraphDocumentStore);
  readonly runStore = inject(RunExecutionStore);
  readonly editor = inject(CanvasEditorStore);
  readonly memory = inject(MemoryDialogsStore);
  readonly connections = inject(RuntimeConnectionsStore);
  readonly t = (text: string) => this.i18n.t(text);
  readonly openAuth = output<void>();
  readonly defaultModel = computed(() => this.runStore.health()?.defaultModel ?? DEFAULT_MODEL);
  readonly nodeSelectableTools = computed(() => {
    const selfTool = subworkflowToolName(this.docStore.diagram().id);
    const selected = new Set(this.editor.selectedNode()?.config.tools ?? []);
    return this.runStore.availableTools().filter((tool) => tool.name !== selfTool || selected.has(tool.name));
  });
  readonly isMemoryNode = isMemoryNode;
  readonly isCompactionNode = isCompactionNode;
  readonly requiresMemoryConnection = requiresMemoryConnection;
  readonly resolveMemoryConnectionId = resolveMemoryConnectionId;
  readonly maxMemoryPushTokens = MAX_MEMORY_PUSH_TOKENS;
  readonly warnMemoryPushTokens = WARN_MEMORY_PUSH_TOKENS;
  readonly colors = computed(() => {
    const locale = this.i18n.locale();
    this.i18n.revision();
    return localizeColors(locale);
  });
  readonly providerOptions = computed(() => {
    const list = this.runStore.providers();
    const options = list.length
      ? list.map((item) => ({
          value: item.id,
          label: item.configured ? `${item.name} ✓` : item.name,
        }))
      : [
          { value: 'openai', label: 'OpenAI' },
          { value: 'anthropic', label: 'Anthropic' },
        ];
    const current = this.editor.selectedNode();
    if (
      current?.type === 'agent' &&
      current.config.provider &&
      !options.some((o) => o.value === current.config.provider)
    )
      return [...options, { value: current.config.provider, label: current.config.provider }];
    return options;
  });
  readonly selectedProviderInfo = computed(() => {
    const node = this.editor.selectedNode();
    return node?.type === 'agent'
      ? this.runStore.providers().find((p) => p.id === node.config.provider)
      : undefined;
  });
  readonly selectedProviderModels = computed(() => {
    const node = this.editor.selectedNode();
    return node?.type === 'agent' ? (this.runStore.modelsByProvider()[node.config.provider] ?? []) : [];
  });
  readonly availableModelCount = computed(
    () => this.selectedProviderModels().filter((model) => model.available).length
  );
  readonly hasSelectedCatalogModel = computed(() => {
    const node = this.editor.selectedNode();
    return (
      node?.type === 'agent' && this.selectedProviderModels().some((model) => model.id === node.config.model)
    );
  });
  readonly selectedAgentMemoryLinks = computed(() => {
    const node = this.editor.selectedNode();
    if (node?.type !== 'agent') return [];
    return this.docStore
      .links()
      .filter((l) => l.to === node.id && l.targetPort === 'memory')
      .map((link) => ({
        link,
        source: this.docStore.nodes().find((item) => item.id === link.from),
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
    const node = this.editor.selectedNode();
    if (node?.type !== 'agent') return undefined;
    const link = this.docStore.links().find((l) => l.to === node.id && l.targetPort === 'compaction');
    if (!link) return undefined;
    const source = this.docStore.nodes().find((n) => n.id === link.from);
    return source ? { link, source } : undefined;
  });
  constructor() {
    effect(() => {
      const node = this.editor.selectedNode();
      if (node?.type === 'agent' && node.config.provider)
        void this.runStore.loadProviderModels(node.config.provider);
    });
  }
  textValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
  numberValue(event: Event): number {
    return Number(this.textValue(event));
  }

  changeKind(event: Event): void {
    const node = this.editor.selectedNode();
    if (!node) return;
    this.docStore.changeNodeType(node.id, this.textValue(event) as NodeType);
  }

  setColor(color: NodeColor): void {
    this.editor.updateNode({ color });
  }

  toggleNodeTool(toolName: string): void {
    const node = this.editor.selectedNode();
    if (!node || node.type !== 'agent') return;
    const current = node.config.tools ?? [];
    const next = current.includes(toolName)
      ? current.filter((item) => item !== toolName)
      : [...current, toolName];
    this.editor.updateNode({ config: { ...node.config, tools: next } });
  }

  setProvider(event: Event): void {
    const node = this.editor.selectedNode();
    if (!node || node.type !== 'agent') return;
    const prevProvider = node.config.provider;
    const nextProvider = this.textValue(event);
    if (prevProvider === nextProvider) return;
    const currentModel = node.config.model;
    const prevCatalog = this.runStore.modelsByProvider()[prevProvider] ?? [];
    const shouldReplaceModel =
      !currentModel.trim() ||
      (prevProvider === this.defaultModel().provider && currentModel === this.defaultModel().model) ||
      prevCatalog.some((item) => item.id === currentModel);
    this.editor.updateNode({ config: { ...node.config, provider: nextProvider } });
    void this.runStore.loadProviderModels(nextProvider).then((models) => {
      if (!shouldReplaceModel || !models.length) return;
      const latest = this.docStore.nodes().find((n) => n.id === node.id);
      if (!latest || latest.config.provider !== nextProvider || latest.config.model !== currentModel) return;
      const preferred = models.find((model) => model.available) ?? models[0];
      if (preferred) this.editor.updateNode({ config: { ...latest.config, model: preferred.id } }, latest.id);
    });
  }

  selectCatalogModel(event: Event): void {
    const node = this.editor.selectedNode();
    const model = this.textValue(event);
    if (!node || !model) return;
    this.editor.updateNode({ config: { ...node.config, model } });
  }

  formatContextWindow(tokens: number): string {
    if (!tokens) return '';
    if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
    return `${Math.round(tokens / 1000)}k`;
  }

  setConfig(field: Exclude<keyof NodeConfig, 'tools'>, event: Event): void {
    const node = this.editor.selectedNode();
    if (node)
      this.editor.updateNode({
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

  editConfig(field: Exclude<keyof NodeConfig, 'tools'>, event: Event): void {
    const node = this.editor.selectedNode();
    if (!node) return;
    this.docStore.editConfig(node.id, field, this.textValue(event));
  }
}
