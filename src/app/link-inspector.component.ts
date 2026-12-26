import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import {
  CanvasLink,
  defaultMemorySlots,
  formatMemorySlotsLabel,
  isBranchNode,
  isMemoryNode,
  MEMORY_SLOTS,
  MemorySlot,
} from './diagram.model';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';
import { InspectorFocusDirective } from './inspector-focus.directive';

@Component({
  selector: 'app-link-inspector',
  standalone: true,
  imports: [InspectorFocusDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './link-inspector.component.html',
})
export class LinkInspectorComponent {
  private readonly i18n = inject(I18nService);
  private readonly docStore = inject(GraphDocumentStore);
  readonly editor = inject(CanvasEditorStore);
  readonly t = (text: string) => this.i18n.t(text);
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
  readonly selectedMemoryLinkSource = computed(() => {
    const link = this.editor.selectedLink();
    if (!link || link.targetPort !== 'memory') return undefined;
    return this.docStore.nodes().find((n) => n.id === link.from);
  });
  readonly selectedMemoryLinkSlots = computed<MemorySlot[]>(() => {
    const link = this.editor.selectedLink();
    if (!link || link.targetPort !== 'memory') return [];
    const src = this.selectedMemoryLinkSource();
    return link.memorySlots ?? (src && isMemoryNode(src.type) ? defaultMemorySlots(src.type) : []);
  });
  readonly selectedCompactionLinkSource = computed(() => {
    const link = this.editor.selectedLink();
    if (!link || link.targetPort !== 'compaction') return undefined;
    return this.docStore.nodes().find((n) => n.id === link.from);
  });
  updateLink(patch: Partial<Omit<CanvasLink, 'id' | 'from' | 'to'>>): void {
    const selected = this.editor.selectedLink();
    if (selected)
      this.docStore.commit({
        ...this.docStore.diagram(),
        links: this.docStore.links().map((l) => (l.id === selected.id ? { ...l, ...patch } : l)),
      });
  }

  linkPortNames(link: CanvasLink): string {
    const source = this.docStore.nodes().find((node) => node.id === link.from);
    const target = this.docStore.nodes().find((node) => node.id === link.to);
    return `${source ? (this.editor.definition(source.type).outputs.find((port) => port.id === link.output)?.name ?? this.t('Неизвестный выход')) : this.t('Нет узла')} → ${target ? (this.editor.definition(target.type).inputs.find((port) => port.id === link.targetPort)?.name ?? this.t('Неизвестный вход')) : this.t('Нет узла')}`;
  }

  toggleMemorySlot(slot: MemorySlot, enabled: boolean): void {
    const link = this.editor.selectedLink();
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

  changeOutput(value: string): void {
    this.updateLink({ output: value as CanvasLink['output'] });
  }

  sourceIsCondition(): boolean {
    const node = this.docStore.nodes().find((n) => n.id === this.editor.selectedLink()?.from);
    return !!node && isBranchNode(node.type);
  }
}
