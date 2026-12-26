import { requiredString } from '../http-fields.js';
import type { RouteContext } from '../http-support.js';

export async function handleKnowledgeRoutes({
  request,
  runtime,
  parts,
  url,
  body,
  drain,
  send,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'knowledge') return false;
  if (url.pathname === '/api/knowledge') {
    if (request.method === 'GET') return send(200, await runtime.listKnowledge());
    if (request.method === 'POST') {
      const data = await body();
      const message = 'Укажите имя файла и текстовое содержимое документа.';
      const name = requiredString(data, 'name', message);
      const content = requiredString(data, 'content', message);
      return send(201, await runtime.saveKnowledge(name, content));
    }
  }
  if (parts.length === 3 && request.method === 'DELETE') {
    await drain();
    await runtime.deleteKnowledge(decodeURIComponent(parts[2]));
    return send(200, { ok: true });
  }
  return false;
}
