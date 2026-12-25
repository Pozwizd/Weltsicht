import { defaultInputPort, nodeDefinition, parseDiagram, tr } from './workflow';
import type { CanvasNode, CanvasLink, Diagram } from './workflow';
import { TITLE_CHARS } from './limits';

export type FragmentPort = { nodeId: string; portId: string; name: string };
export type WorkflowFragment = {
  version: 1;
  id: string;
  title: string;
  createdAt: number;
  nodes: CanvasNode[];
  links: CanvasLink[];
  inputs: FragmentPort[];
  outputs: FragmentPort[];
};

export function extractFragment(graph: Diagram, nodeIds: string[], title: string): WorkflowFragment {
  if (!title.trim() || title.length > TITLE_CHARS)
    throw new Error(tr('Название приёма должно содержать от 1 до 120 символов.'));
  const ids = new Set(nodeIds);
  if (
    !ids.size ||
    ids.size !== nodeIds.length ||
    nodeIds.some((id) => !graph.nodes.some((node) => node.id === id))
  )
    throw new Error(tr('Выберите существующие узлы без повторений.'));
  const selected = graph.nodes.filter((node) => ids.has(node.id));
  const x = Math.min(...selected.map((node) => node.x));
  const y = Math.min(...selected.map((node) => node.y));
  const nodes = selected.map((node) => ({
    ...(JSON.parse(JSON.stringify(node)) as CanvasNode),
    x: node.x - x,
    y: node.y - y,
  }));
  const links = graph.links
    .filter((link) => ids.has(link.from) && ids.has(link.to))
    .map((link) => JSON.parse(JSON.stringify(link)) as CanvasLink);
  return {
    version: 1,
    id: crypto.randomUUID(),
    title: title.trim(),
    createdAt: Date.now(),
    nodes,
    links,
    inputs: nodes.flatMap((node) =>
      nodeDefinition(node.type)
        .inputs.filter(
          (port) =>
            !links.some((link) => link.to === node.id && link.targetPort === port.id) ||
            graph.links.some(
              (link) => link.to === node.id && link.targetPort === port.id && !ids.has(link.from),
            ),
        )
        .map((port) => ({ nodeId: node.id, portId: port.id, name: node.label + ' · ' + port.name })),
    ),
    outputs: nodes.flatMap((node) =>
      nodeDefinition(node.type)
        .outputs.filter(
          (port) =>
            !links.some((link) => link.from === node.id && link.output === port.id) ||
            graph.links.some((link) => link.from === node.id && link.output === port.id && !ids.has(link.to)),
        )
        .map((port) => ({ nodeId: node.id, portId: port.id, name: node.label + ' · ' + port.name })),
    ),
  };
}

export function instantiateFragment(
  fragment: WorkflowFragment,
  x: number,
  y: number,
): { nodes: CanvasNode[]; links: CanvasLink[] } {
  const checked = parseDiagram({
    version: 3,
    id: fragment.id,
    title: fragment.title,
    nodes: fragment.nodes,
    links: fragment.links,
  });
  const ids = new Map(checked.nodes.map((node) => [node.id, crypto.randomUUID()]));
  return {
    nodes: checked.nodes.map((node) => ({ ...node, id: ids.get(node.id)!, x: node.x + x, y: node.y + y })),
    links: checked.links.map((link) => ({
      ...link,
      id: crypto.randomUUID(),
      from: ids.get(link.from)!,
      to: ids.get(link.to)!,
      targetPort:
        link.targetPort || defaultInputPort(checked.nodes.find((node) => node.id === link.to)!.type),
    })),
  };
}
