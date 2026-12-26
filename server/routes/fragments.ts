import { parseDiagram } from '../../shared/workflow.js';
import { ApiError } from '../errors.js';
import { requiredString } from '../http-fields.js';
import type { RouteContext } from '../http-support.js';

export async function handleFragmentsRoutes({
  request,
  runtime,
  parts,
  url,
  body,
  drain,
  send,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'fragments') return false;
  if (url.pathname === '/api/fragments') {
    if (request.method === 'GET') return send(200, await runtime.fragments());
    if (request.method === 'POST') {
      const data = await body();
      const message = 'Укажите название и выбранные узлы.';
      const title = requiredString(data, 'title', message);
      const nodeIds = data['nodeIds'];
      if (
        !Array.isArray(nodeIds) ||
        !nodeIds.length ||
        nodeIds.length > 200 ||
        !nodeIds.every((id) => typeof id === 'string')
      )
        throw new ApiError(400, message);
      let graph;
      try {
        graph = parseDiagram(data['graph']);
      } catch {
        throw new ApiError(400, 'Некорректный граф приёма.');
      }
      return send(201, await runtime.saveFragment(graph, nodeIds, title));
    }
  }
  if (parts.length === 3 && request.method === 'DELETE') {
    await drain();
    await runtime.deleteFragment(parts[2]);
    return send(200, { ok: true });
  }
  return false;
}
