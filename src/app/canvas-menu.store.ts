import { inject, Injectable } from '@angular/core';
import { CanvasEditorStore } from './canvas-editor.store';
import { type CanvasMenu } from './canvas-menu.component';
import { CanvasViewportStore } from './canvas-viewport.store';
import {
  CanvasLink,
  isAttachmentNode,
  isBranchNode,
  isCompactionNode,
  isMemoryNode,
  NODE_H,
  NODE_W,
  NodeType,
} from './diagram.model';
import { EditorUiStore } from './editor-ui.store';
import { GraphDocumentStore } from './graph-document.store';
import { I18nService } from './i18n.service';

@Injectable()
export class CanvasMenuStore {
  private readonly i18n = inject(I18nService);
  private readonly docStore = inject(GraphDocumentStore);
  private readonly viewport = inject(CanvasViewportStore);
  private readonly ui = inject(EditorUiStore);
  private readonly editor = inject(CanvasEditorStore);
  private readonly t = (text: string) => this.i18n.t(text);
  private menuFocus: HTMLElement | null = null;
  openContext(event: MouseEvent, type: 'canvas' | 'node' | 'link', id?: string): void {
    if (type === 'node' && id && !this.editor.selectedNodeIds().includes(id)) this.editor.selectNode(id);
    else if (type === 'link' && id) this.editor.selectLink(event, id);
    else if (type === 'canvas') this.editor.resetSelection();
    const node = this.editor.selectedNode();
    const group = this.editor.selectedNodes().length > 1;
    const actions: CanvasMenu['actions'] =
      type === 'canvas'
        ? [
            { id: 'add', label: this.t('Добавить узел…'), icon: 'plus', shortcut: this.t('Двойной клик') },
            {
              id: 'undo',
              label: this.t('Отменить'),
              icon: 'undo',
              shortcut: 'Ctrl Z',
              disabled: !this.docStore.canUndo(),
            },
            {
              id: 'redo',
              label: this.t('Повторить'),
              icon: 'redo',
              shortcut: 'Ctrl Shift Z',
              disabled: !this.docStore.canRedo(),
            },
            {
              id: 'layout',
              label: this.t('Выровнять граф'),
              icon: 'flow',
              disabled: this.docStore.nodes().length < 2,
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
                  label: `${this.t('Удалить узлы')} (${this.editor.selectedNodes().length})`,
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
                ...(this.editor.canBypass()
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
          : this.editor.selectedLink()?.targetPort === 'memory'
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
      point: this.viewport.worldPoint(this.editor.canvasBounds(), event.clientX, event.clientY),
      title:
        type === 'canvas'
          ? this.t('Холст')
          : type === 'link'
            ? this.t('Связь шагов')
            : group
              ? `${this.t('Выбрано узлов:')} ${this.editor.selectedNodes().length}`
              : node?.label || this.t('Узел'),
      actions,
    });
  }

  closeCanvasMenu(restoreFocus = true): void {
    if (!this.editor.canvasMenu()) return;
    this.editor.canvasMenu.set(null);
    if (restoreFocus) {
      if (this.menuFocus?.isConnected && this.menuFocus !== document.body) this.menuFocus.focus();
      else this.editor.focusCanvas();
    }
  }

  private showCanvasMenu(menu: CanvasMenu): void {
    if (!this.editor.canvasMenu()) this.menuFocus = document.activeElement as HTMLElement | null;
    this.ui.exportOpen.set(false);
    this.editor.canvasMenu.set(menu);
  }

  openPicker(
    x: number,
    y: number,
    point: { x: number; y: number },
    source?: string,
    output: CanvasLink['output'] = 'default',
    linkId?: string,
  ): void {
    const sourceNode = source ? this.docStore.nodes().find((item) => item.id === source) : undefined;
    const memorySource = Boolean(sourceNode && isMemoryNode(sourceNode.type));
    const compSource = Boolean(sourceNode && isCompactionNode(sourceNode.type));
    const choices =
      memorySource || compSource
        ? (['agent'] as NodeType[])
        : this.editor
            .shapes()
            .filter(
              (item) =>
                item.type !== 'memory_custom' &&
                item.type !== 'compaction_custom' &&
                (!source || (!isAttachmentNode(item.type) && item.inputs.length > 0)) &&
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
                : 'Добавить узел',
      ),
      actions: [],
      choices,
    });
  }

  addNext(id: string, event?: MouseEvent, output: CanvasLink['output'] = 'default'): void {
    event?.stopPropagation();
    const node = this.docStore.nodes().find((item) => item.id === id);
    if (!node || node.type === 'output') return;
    this.editor.selectNode(id);
    const branch = isBranchNode(node.type) ? (output === 'false' ? 'false' : 'true') : 'default';
    const point = {
      x: node.x + NODE_W + 100 + NODE_W / 2,
      y: node.y + NODE_H / 2 + (branch === 'true' ? -100 : branch === 'false' ? 100 : 0),
    };
    const rect = this.editor.canvasBounds();
    const v = this.viewport.view();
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
    const link = this.editor.selectedLink();
    const path = this.editor.linkPaths().find((item) => item.id === link?.id);
    if (!link || !path) return;
    const menu = this.editor.canvasMenu();
    const rect = this.editor.canvasBounds();
    const v = this.viewport.view();
    this.openPicker(
      event?.clientX ?? menu?.x ?? rect.left + path.x * v.zoom + v.x,
      event?.clientY ?? menu?.y ?? rect.top + path.y * v.zoom + v.y,
      { x: path.x, y: path.y },
      link.from,
      link.output,
      link.id,
    );
  }
}
