import { computed, Injectable, signal } from '@angular/core';
import { NODE_H, NODE_W, WORLD_H, WORLD_W } from './diagram.model';
import type { CanvasNode } from './diagram.model';

@Injectable()
export class CanvasViewportStore {
  readonly size = signal({ w: 1, h: 1 });
  readonly view = signal({ x: 0, y: 0, zoom: 1 });
  readonly snap = signal(true);
  readonly zoomPercent = computed(() => Math.round(this.view().zoom * 100));
  readonly sceneTransform = computed(
    () => `translate(${this.view().x}px, ${this.view().y}px) scale(${this.view().zoom})`,
  );

  worldPoint(rect: DOMRect, clientX: number, clientY: number) {
    const v = this.view();
    return { x: (clientX - rect.left - v.x) / v.zoom, y: (clientY - rect.top - v.y) / v.zoom };
  }

  clamp(x: number, y: number) {
    const step = this.snap() ? 8 : 1;
    return {
      x: Math.max(0, Math.min(WORLD_W - NODE_W, Math.round((Number.isFinite(x) ? x : 0) / step) * step)),
      y: Math.max(0, Math.min(WORLD_H - NODE_H, Math.round((Number.isFinite(y) ? y : 0) / step) * step)),
    };
  }

  freePosition(x: number, y: number, nodes: CanvasNode[]) {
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
          !nodes.some((node) => Math.abs(node.x - p.x) < NODE_W + 24 && Math.abs(node.y - p.y) < NODE_H + 24)
        )
          return p;
      }
    }
    return this.clamp(x, y);
  }

  freeArea(width: number, height: number, nodes: CanvasNode[]) {
    const v = this.view();
    let point = this.clamp((this.size().w / 2 - v.x) / v.zoom, (this.size().h / 2 - v.y) / v.zoom);
    point.x = Math.min(point.x, WORLD_W - width);
    point.y = Math.min(point.y, WORLD_H - height);
    const free = (x: number, y: number) =>
      !nodes.some(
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
    return point;
  }

  revealNode(node: CanvasNode): void {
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

  centerOnNode(node: CanvasNode): void {
    const { w, h } = this.size();
    this.view.update((v) => ({
      ...v,
      x: w / 2 - (node.x + NODE_W / 2) * v.zoom,
      y: h / 2 - (node.y + NODE_H / 2) * v.zoom,
    }));
  }

  zoomBy(delta: number): void {
    this.zoomTo(this.view().zoom + delta);
  }

  resetZoom(): void {
    this.zoomTo(1);
  }

  zoomTo(zoom: number, cx = this.size().w / 2, cy = this.size().h / 2): void {
    const v = this.view();
    const next = Math.max(0.25, Math.min(2, zoom));
    this.view.set({ x: cx - ((cx - v.x) * next) / v.zoom, y: cy - ((cy - v.y) * next) / v.zoom, zoom: next });
  }

  panByWheel(deltaX: number, deltaY: number): void {
    this.view.update((v) => ({ ...v, x: v.x - deltaX, y: v.y - deltaY }));
  }

  fit(nodes: CanvasNode[]): void {
    if (!nodes.length) {
      this.view.set({ x: 0, y: 0, zoom: 1 });
      return;
    }
    const minX = Math.min(...nodes.map((n) => n.x));
    const minY = Math.min(...nodes.map((n) => n.y));
    const width = Math.max(...nodes.map((n) => n.x + NODE_W)) - minX;
    const height = Math.max(...nodes.map((n) => n.y + NODE_H)) - minY;
    const { w, h } = this.size();
    const zoom = Math.max(0.25, Math.min(1, (w - 96) / width, (h - 140) / height));
    this.view.set({
      x: (w - width * zoom) / 2 - minX * zoom,
      y: (h - height * zoom) / 2 - minY * zoom,
      zoom,
    });
  }
}
