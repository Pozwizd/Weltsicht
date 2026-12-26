import type { RouteContext } from '../http-support.js';

export async function handleProvidersRoutes({
  request,
  runtime,
  parts,
  send,
  url,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'providers') return false;
  if (request.method === 'GET' && url.pathname === '/api/providers')
    return send(200, await runtime.providers());
  if (parts[3] === 'models' && parts.length === 4 && request.method === 'GET')
    return send(200, await runtime.providerModels(decodeURIComponent(parts[2])));
  return false;
}
