import { inject, Injectable, signal } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { CanvasViewportStore } from './canvas-viewport.store';
import {
  CanvasLink,
  CanvasNode,
  defaultInputPort,
  defaultMemorySlots,
  formatMemorySlotsLabel,
  isAttachmentNode,
  isBranchNode,
  isCompactionNode,
  isMemoryNode,
  connectionIssue,
  makeCompactionLink,
  makeLink,
  makeMemoryLink,
  makeNode,
  MemorySlot,
  NODE_H,
  NODE_W,
  NodeType,
} from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';

@Injectable()
export class CanvasConnectionsStore {
  private readonly i18n = inject(I18nService);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly viewport = inject(CanvasViewportStore);
  private readonly ui = inject(EditorUiStore);
  private readonly editor = inject(CanvasEditorStore);
  private readonly t = (text: string) => this.i18n.t(text);
  readonly linkOutput = signal<CanvasLink['output']>('default');
  createFromMenu(type: NodeType): void {
    const menu = this.editor.canvasMenu();
    if (!menu?.choices?.includes(type)) return;
    if (this.docStore.nodes().length >= 200 || this.docStore.links().length + (menu.source ? 1 : 0) > 600) {
      this.ui.notify(this.t('Достигнут лимит: 200 узлов и 600 связей.'));
      return;
    }
    if (menu.source && !this.docStore.nodes().some((node) => node.id === menu.source)) return;
    const locale = this.i18n.locale();
    const position = this.viewport.freePosition(
      menu.point.x - NODE_W / 2,
      menu.point.y - NODE_H / 2,
      this.docStore.nodes(),
    );
    const node = makeNode(type, position.x, position.y, undefined, locale);
    let nodes = [...this.docStore.nodes(), node];
    let links = this.docStore.links();
    let autoStateAdded = false;
    if (menu.linkId) {
      const link = links.find((item) => item.id === menu.linkId);
      if (!link) return;
      links = [
        ...links.map((item) =>
          item.id === link.id ? { ...item, to: node.id, targetPort: defaultInputPort(node.type) } : item,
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
    this.docStore.commit({ ...this.docStore.diagram(), nodes, links });
    this.editor.resetSelection();
    this.editor.selectNode(node.id);
    this.viewport.revealNode(node);
    this.editor.focusCanvas();
    if (autoStateAdded) {
      this.ui.notify(
        this.t('Автоматически подключён State & Ledger (сырой журнал) для страховки Hindsight.'),
      );
    }
  }

  connectFrom(id: string, event?: Event, output: CanvasLink['output'] = 'default'): void {
    event?.stopPropagation();
    const node = this.docStore.nodes().find((item) => item.id === id);
    if (!node || node.type === 'output') return;
    this.editor.tool.set('link');
    this.editor.linkFrom.set(id);
    this.linkOutput.set(isBranchNode(node.type) ? (output === 'default' ? 'true' : output) : 'default');
    this.editor.selection.set({ type: 'node', id });
  }

  private ensureRawLedgerForExperiential(
    nodes: CanvasNode[],
    links: CanvasLink[],
    agentId: string,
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
      (l) => l.from === stateNode.id && l.to === agentId && l.targetPort === 'memory',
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
            : l,
        )
      : [...links, makeMemoryLink(stateNode.id, agentId, 'memory_state')];
    return { nodes: nextNodes, links: nextLinks, autoAdded: true };
  }

  pickLink(id: string): void {
    const from = this.editor.linkFrom();
    if (!from || from === id) {
      if (from === id) this.editor.linkFrom.set(null);
      else this.connectFrom(id);
      return;
    }
    const target = this.docStore.nodes().find((node) => node.id === id);
    const source = this.docStore.nodes().find((node) => node.id === from);
    if (!target || !source) return;
    const locale = this.i18n.locale();
    if (target.type === 'input') {
      this.ui.notify(this.t('У задачи нет входящих связей.'));
      return;
    }
    if (isAttachmentNode(target.type)) {
      this.ui.notify(this.t('У модулей памяти и сжатия нет входящих связей.'));
      return;
    }
    if (this.docStore.links().length >= 600) {
      this.ui.notify(this.t('В графе уже 600 связей.'));
      return;
    }
    if (isMemoryNode(source.type)) {
      if (target.type !== 'agent') {
        this.ui.notify(this.t('Модуль памяти подключается только к входу «Память» AI-узла.'));
        return;
      }
      if (this.docStore.links().some((l) => l.from === from && l.to === id && l.targetPort === 'memory')) {
        this.ui.notify(this.t('Этот модуль памяти уже подключён к AI-узлу.'));
        return;
      }
      const memLink = makeMemoryLink(from, id, source.type, undefined, source.config.memoryBackend);
      const memIssue = connectionIssue(this.docStore.diagram(), memLink, locale);
      if (memIssue) {
        this.ui.notify(memIssue);
        return;
      }
      let nextNodes = this.docStore.nodes();
      let nextLinks = [...this.docStore.links(), memLink];
      let autoAdded = false;
      if (source.type === 'memory_experiential') {
        const guarded = this.ensureRawLedgerForExperiential(nextNodes, nextLinks, id);
        nextNodes = guarded.nodes;
        nextLinks = guarded.links;
        autoAdded = guarded.autoAdded;
      }
      this.docStore.commit({ ...this.docStore.diagram(), nodes: nextNodes, links: nextLinks });
      this.editor.selection.set({ type: 'link', id: memLink.id });
      this.editor.linkFrom.set(null);
      if (autoAdded) {
        this.ui.notify(
          this.t('Автоматически подключён State & Ledger (сырой журнал) для страховки Hindsight.'),
        );
      }
      return;
    }
    if (isCompactionNode(source.type)) {
      if (target.type !== 'agent') {
        this.ui.notify(this.t('Модуль сжатия подключается только к входу «Сжатие» AI-узла.'));
        return;
      }
      const compLink = makeCompactionLink(from, id, source.label, locale);
      const compIssue = connectionIssue(this.docStore.diagram(), compLink, locale);
      if (compIssue) {
        this.ui.notify(compIssue);
        return;
      }
      this.docStore.commit({ ...this.docStore.diagram(), links: [...this.docStore.links(), compLink] });
      this.editor.selection.set({ type: 'link', id: compLink.id });
      this.editor.linkFrom.set(null);
      return;
    }
    if (this.docStore.links().some((l) => l.from === from && l.to === id && l.output === this.linkOutput())) {
      this.ui.notify(this.t('Эти элементы уже связаны'));
      return;
    }
    const link = makeLink(from, id, this.linkOutput(), defaultInputPort(target.type), locale);
    const issue = connectionIssue(this.docStore.diagram(), link, locale);
    let finalLink = link;
    if (issue) {
      const loopCandidate: CanvasLink = {
        ...link,
        loop: true,
        dashed: true,
        label: link.label ? `${link.label} · ${this.t('повтор')}` : this.t('Повтор'),
      };
      if (isBranchNode(source.type) && !connectionIssue(this.docStore.diagram(), loopCandidate, locale)) {
        finalLink = loopCandidate;
        this.ui.notify(this.t('Создана обратная связь цикла (с ограничением итераций).'));
      } else {
        this.ui.notify(issue);
        return;
      }
    }
    this.docStore.commit({ ...this.docStore.diagram(), links: [...this.docStore.links(), finalLink] });
    this.editor.selection.set({ type: 'link', id: finalLink.id });
    this.editor.linkFrom.set(null);
  }
}
