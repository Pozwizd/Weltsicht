import { ApiError } from '../errors.js';
import { isRecord, requiredString } from '../http-fields.js';
import type { RouteContext } from '../http-support.js';

function readHeaders(value: unknown): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new ApiError(400, 'Поле headers должно быть объектом.');
  const headers: Record<string, string> = {};
  for (const key of Object.keys(value)) {
    headers[key] = requiredString(value, key, 'Значения headers должны быть строками.');
  }
  return headers;
}

export async function handleMcpRoutes({
  request,
  runtime,
  parts,
  url,
  body,
  optionalBody,
  drain,
  send,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'mcp') return false;
  if (request.method === 'GET' && url.pathname === '/api/mcp') return send(200, runtime.mcpStatus());
  if (request.method === 'POST' && url.pathname === '/api/mcp/reload') {
    await optionalBody();
    return send(200, await runtime.reloadMcp());
  }
  if (parts.length === 3 && request.method === 'PUT') {
    const data = await body();
    const serverUrl = requiredString(data, 'url', 'Укажите URL MCP-сервера.');
    const headers = readHeaders(data['headers']);
    return send(
      200,
      await runtime.saveMcpServer(decodeURIComponent(parts[2]), {
        url: serverUrl,
        ...(headers !== undefined ? { headers } : {}),
      }),
    );
  }
  if (parts.length === 3 && request.method === 'DELETE') {
    await drain();
    return send(200, await runtime.deleteMcpServer(decodeURIComponent(parts[2])));
  }
  return false;
}
