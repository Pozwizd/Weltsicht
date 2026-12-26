import type { RouteContext } from '../http-support.js';

export async function handleWorldviewsRoutes({
  request,
  runtime,
  parts,
  send,
  body,
  optionalBody,
  drain,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'worldviews') return false;
  const store = runtime.worldviews;
  const id = parts[2] ? decodeURIComponent(parts[2]) : '';
  if (parts.length === 2 && request.method === 'GET')
    return send(200, { items: store.list(), templates: store.templates() });
  if (parts.length === 2 && request.method === 'POST') return send(201, store.create(await body()));
  if (parts.length === 3 && request.method === 'POST' && id === 'import-preview')
    return send(200, store.preview((await body())['content']));
  if (parts.length === 3 && request.method === 'POST' && id === 'import') {
    const data = await body();
    return send(201, store.import(data['content'], data['strategy']));
  }
  if (parts.length === 3 && request.method === 'GET') return send(200, store.get(id));
  if (parts.length === 3 && request.method === 'PUT')
    return send(200, store.update(id, (await body())['worldview']));
  if (parts.length === 3 && request.method === 'DELETE') {
    await drain();
    return send(200, store.remove(id));
  }
  if (parts.length === 4 && parts[3] === 'export' && request.method === 'GET')
    return send(200, store.exportFile(id));
  if (parts.length === 4 && request.method === 'POST') {
    const data = await optionalBody();
    const worldview = store.resolveDraft(id, data['worldview']);
    if (parts[3] === 'compile')
      return send(200, store.compile(worldview, data['mode'], data['contextWindowTokens']));
    if (parts[3] === 'check-memory') return send(200, await store.checkMemory(worldview));
    if (parts[3] === 'simulate') return send(200, store.simulate(worldview, data));
  }
  return false;
}
