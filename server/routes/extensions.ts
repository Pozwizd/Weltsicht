import { requiredString } from '../http-fields.js';
import type { RouteContext } from '../http-support.js';

export async function handleExtensionsRoutes({
  request,
  runtime,
  parts,
  url,
  body,
  optionalBody,
  send,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'extensions') return false;
  if (request.method === 'GET' && url.pathname === '/api/extensions')
    return send(200, runtime.extensionsStatus());
  if (request.method === 'POST' && url.pathname === '/api/extensions/load') {
    const cwd = requiredString(await body(), 'cwd', 'Укажите путь к рабочему каталогу (cwd).');
    return send(200, await runtime.loadExtensions(cwd));
  }
  if (request.method === 'POST' && url.pathname === '/api/extensions/clear') {
    await optionalBody();
    return send(200, runtime.clearExtensions());
  }
  return false;
}
