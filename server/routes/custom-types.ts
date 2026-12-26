import type { RouteContext } from '../http-support.js';

export async function handleCustomTypesRoutes({
  request,
  runtime,
  parts,
  send,
  url,
  body,
  drain,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'custom-types') return false;
  if (url.pathname === '/api/custom-types' && request.method === 'GET') {
    return send(200, await runtime.customTypes());
  }
  if (url.pathname === '/api/custom-types/memory' && request.method === 'POST') {
    const data = await body();
    return send(201, await runtime.saveCustomMemoryType(data));
  }
  if (parts[2] === 'memory' && parts.length === 4) {
    const typeId = decodeURIComponent(parts[3]);
    if (request.method === 'PUT') {
      const data = await body();
      return send(200, await runtime.saveCustomMemoryType({ ...data, id: typeId }));
    }
    if (request.method === 'DELETE') {
      await drain();
      return send(200, await runtime.deleteCustomMemoryType(typeId));
    }
  }
  if (url.pathname === '/api/custom-types/compaction' && request.method === 'POST') {
    const data = await body();
    return send(201, await runtime.saveCustomCompactionType(data));
  }
  if (parts[2] === 'compaction' && parts.length === 4) {
    const typeId = decodeURIComponent(parts[3]);
    if (request.method === 'PUT') {
      const data = await body();
      return send(200, await runtime.saveCustomCompactionType({ ...data, id: typeId }));
    }
    if (request.method === 'DELETE') {
      await drain();
      return send(200, await runtime.deleteCustomCompactionType(typeId));
    }
  }
  return false;
}
