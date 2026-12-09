import { NODE_H, NODE_W, WORLD_H, WORLD_W } from './workflow';
import type { CanvasNode, Diagram } from './workflow';

export function layoutDiagram(graph: Diagram): Diagram {
  const next = structuredClone(graph);
  if (!next.nodes.length) return next;

  const flowLinks = next.links.filter(
    (link) => link.targetPort !== 'memory' && link.targetPort !== 'compaction',
  );
  const layers = new Map<string, number>(next.nodes.map((node) => [node.id, 0]));
  for (let pass = 0; pass < next.nodes.length; pass++) {
    let changed = false;
    for (const link of flowLinks) {
      if (link.loop) continue;
      const fromLayer = layers.get(link.from);
      const toLayer = layers.get(link.to);
      if (fromLayer !== undefined && toLayer !== undefined && toLayer < fromLayer + 1) {
        layers.set(link.to, Math.min(next.nodes.length, fromLayer + 1));
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const node of next.nodes) {
    if (!node.type.startsWith('memory_') && !node.type.startsWith('compaction_')) continue;
    const targetLayers = next.links
      .filter(
        (link) => link.from === node.id && (link.targetPort === 'memory' || link.targetPort === 'compaction'),
      )
      .map((link) => layers.get(link.to))
      .filter((val): val is number => val !== undefined);
    if (targetLayers.length) {
      layers.set(node.id, Math.max(0, Math.min(...targetLayers) - 1));
    }
  }

  const maxLayer = Math.max(0, ...layers.values());
  const buckets: CanvasNode[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const node of next.nodes) {
    buckets[layers.get(node.id) ?? 0].push(node);
  }

  const orderIndex = new Map<string, number>();
  buckets[0].sort((a, b) => a.y - b.y || a.x - b.x);
  buckets[0].forEach((node, index) => orderIndex.set(node.id, index));

  for (let l = 1; l <= maxLayer; l++) {
    const scores = new Map<string, number>();
    buckets[l].forEach((node, fallback) => {
      const incoming = flowLinks.filter(
        (link) => !link.loop && link.to === node.id && orderIndex.has(link.from),
      );
      if (!incoming.length) {
        scores.set(node.id, 1000 + fallback);
        return;
      }
      const total = incoming.reduce((sum, link) => {
        const parent = orderIndex.get(link.from) ?? 0;
        const bias = link.output === 'true' ? -0.35 : link.output === 'false' ? 0.35 : 0;
        return sum + parent + bias;
      }, 0);
      scores.set(node.id, total / incoming.length);
    });
    buckets[l].sort((a, b) => {
      const diff = (scores.get(a.id) ?? 0) - (scores.get(b.id) ?? 0);
      return Math.abs(diff) > 0.001 ? diff : a.y - b.y;
    });
    buckets[l].forEach((node, index) => orderIndex.set(node.id, index));
  }

  const startX = 80;
  const maxStepX = maxLayer > 0 ? Math.floor((WORLD_W - NODE_W - startX) / maxLayer) : 320;
  const stepX = Math.max(NODE_W + 40, Math.min(320, maxStepX));
  const stepY = 160;
  const centerY = 260;

  for (let l = 0; l <= maxLayer; l++) {
    const bucket = buckets[l];
    const totalH = (bucket.length - 1) * stepY;
    const topY = Math.max(64, Math.round((centerY - totalH / 2) / 8) * 8);
    const x = Math.max(0, Math.min(WORLD_W - NODE_W, Math.round((startX + l * stepX) / 8) * 8));
    bucket.forEach((node, index) => {
      const y = Math.max(0, Math.min(WORLD_H - NODE_H, Math.round((topY + index * stepY) / 8) * 8));
      node.x = x;
      node.y = y;
    });
  }

  return next;
}
