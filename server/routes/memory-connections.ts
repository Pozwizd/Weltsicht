import { optionalFields, requiredString } from '../http-fields.js';
import type { RouteContext } from '../http-support.js';

export async function handleMemoryConnectionsRoutes({
  request,
  runtime,
  parts,
  url,
  body,
  drain,
  send,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'memory-connections') return false;
  if (url.pathname === '/api/memory-connections' && request.method === 'GET')
    return send(200, runtime.memoryConnections());
  if (parts.length !== 3) return false;
  const connId = decodeURIComponent(parts[2]);
  if (request.method === 'PUT') {
    const data = await body();
    const message = 'Укажите backend и url подключения памяти.';
    return send(
      200,
      await runtime.saveMemoryConnection(connId, {
        backend: requiredString(data, 'backend', message),
        url: requiredString(data, 'url', message),
        ...optionalFields(data, 'string', 'namespace', 'secret'),
      }),
    );
  }
  if (request.method === 'DELETE') {
    await drain();
    return send(200, await runtime.deleteMemoryConnection(connId));
  }
  return false;
}
