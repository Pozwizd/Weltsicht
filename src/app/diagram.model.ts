import { COLORS, NODE_H, NODE_TYPES, NODE_W } from '../../shared/workflow';
import type { CanvasLink, CanvasNode, Diagram } from '../../shared/workflow';
export {
  COLORS,
  EXTERNAL_MEMORY_BACKENDS,
  MEMORY_BACKENDS,
  MAX_MEMORY_PUSH_TOKENS,
  MEMORY_SLOTS,
  NODE_H,
  NODE_TYPES,
  NODE_W,
  STORAGE_KEY,
  WARN_MEMORY_PUSH_TOKENS,
  WORLD_H,
  WORLD_W,
  collectTransitiveGraphs,
  connectionIssue,
  DEFAULT_LOCALE,
  defaultInputPort,
  defaultMemorySlots,
  diffWorkflows,
  emptyDiagram,
  evaluateAgentReadiness,
  formatMemorySlotsLabel,
  getActiveLocale,
  instantiateCustomCompactionNode,
  instantiateCustomMemoryNode,
  isAttachmentNode,
  isAttachmentPort,
  isBranchNode,
  isCompactionNode,
  isEnCatalogLoaded,
  isMemoryNode,
  layoutDiagram,
  LOCALE_STORAGE_KEY,
  localizeColors,
  localizeNodeDefinition,
  localizeReadinessReport,
  localizeValidationIssues,
  makeCompactionLink,
  makeLink,
  makeMemoryLink,
  makeNode,
  nodeDefinition,
  normalizeStopPolicy,
  parseDiagram,
  parseLocale,
  registerEnCatalog,
  requiresMemoryConnection,
  resolveMemoryConnectionId,
  setActiveLocale,
  subworkflowToolName,
  tr,
  validateWorkflow,
} from '../../shared/workflow';
export type * from '../../shared/workflow';
export * from '../../shared/session';
export * from '../../shared/tool-policy';
export type * from '../../shared/pi-export';

export function edge(
  from: CanvasNode,
  to: CanvasNode,
  style: CanvasLink['style'],
  output: CanvasLink['output'] = 'default',
  loop = false,
  targetPort?: string,
) {
  const start = {
    x: from.x + NODE_W,
    y: from.y + (output === 'true' ? 34 : output === 'false' ? 74 : NODE_H / 2),
  };
  const end =
    targetPort === 'compaction'
      ? { x: to.x + NODE_W * 0.72, y: to.y }
      : { x: to.x, y: to.y + (targetPort === 'memory' ? 24 : NODE_H / 2) };
  if (loop) {
    const drop = Math.max(88, Math.abs(start.x - end.x) * 0.16);
    const archY = Math.max(from.y + NODE_H, to.y + NODE_H) + drop;
    return {
      d: `M ${start.x} ${start.y} C ${start.x + 70} ${archY}, ${end.x - 70} ${archY}, ${end.x} ${end.y}`,
      x: (start.x + end.x) / 2,
      y: (start.y + end.y) / 8 + archY * 0.75,
    };
  }
  const bend = Math.max(64, Math.abs(end.x - start.x) / 2);
  return {
    d:
      style === 'straight'
        ? `M ${start.x} ${start.y} L ${end.x} ${end.y}`
        : `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`,
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2,
  };
}
const escapeXml = (value: string) =>
  value.replace(
    /[<>&"']/g,
    (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]!,
  );
export function diagramSvg(graph: Diagram): string {
  const minX = graph.nodes.length ? Math.min(...graph.nodes.map((n) => n.x)) : 0;
  const minY = graph.nodes.length ? Math.min(...graph.nodes.map((n) => n.y)) : 0;
  const maxX = graph.nodes.length ? Math.max(...graph.nodes.map((n) => n.x + NODE_W)) : 600;
  const maxY = graph.nodes.length ? Math.max(...graph.nodes.map((n) => n.y + NODE_H)) : 400;
  const paths = graph.links
    .map((link) => {
      const p = edge(
        graph.nodes.find((n) => n.id === link.from)!,
        graph.nodes.find((n) => n.id === link.to)!,
        link.style,
        link.output,
        Boolean(link.loop),
        link.targetPort,
      );
      const stroke = link.loop
        ? '#e7c381'
        : link.targetPort === 'memory'
          ? '#7ec9b0'
          : link.targetPort === 'compaction'
            ? '#c29ef3'
            : '#82917e';
      return `<path d="${p.d}" fill="none" stroke="${stroke}" stroke-width="2" ${link.dashed ? 'stroke-dasharray="7 5"' : ''} marker-end="url(#arrow)"/>${link.label ? `<text x="${p.x}" y="${p.y - 8}" text-anchor="middle" fill="#c3d1b8" font-size="12">${escapeXml(link.label)}</text>` : ''}`;
    })
    .join('');
  const nodes = graph.nodes
    .map((node) => {
      const color = COLORS.find((c) => c.id === node.color)!;
      const type = NODE_TYPES.find((item) => item.type === node.type)!;
      const label = node.label.length > 24 ? node.label.slice(0, 23) + '…' : node.label;
      return `<g transform="translate(${node.x} ${node.y})"><title>${escapeXml(node.label)}</title><rect width="${NODE_W}" height="${NODE_H}" rx="12" fill="${color.fill}" stroke="${color.hex}" stroke-opacity=".6"/><text x="16" y="27" fill="${color.hex}" font-size="10">${escapeXml(type.name.toUpperCase())}</text><text x="16" y="57" fill="#e6ede3" font-size="14">${escapeXml(label)}</text><text x="16" y="82" fill="#a1b397" font-size="10">${escapeXml(node.type === 'agent' ? node.config.model : type.description)}</text></g>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${maxX - minX + 160}" height="${maxY - minY + 160}" viewBox="${minX - 80} ${minY - 80} ${maxX - minX + 160} ${maxY - minY + 160}" font-family="Segoe UI,Arial,sans-serif"><title>${escapeXml(graph.title)}</title><rect x="${minX - 80}" y="${minY - 80}" width="100%" height="100%" fill="#141b17"/><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 1 L 9 5 L 0 9" fill="none" stroke="#82917e" stroke-width="1.5"/></marker></defs>${paths}${nodes}</svg>`;
}
