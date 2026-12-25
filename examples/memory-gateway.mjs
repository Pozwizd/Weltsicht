#!/usr/bin/env node
/**
 * Reference memory gateway for contract v1 (docs/architecture/memory-gateway.md).
 *
 *   node examples/memory-gateway.mjs [--port 8787] [--token secret]
 *
 * In-memory only. Accepts both bankId/namespace and content/fact.
 */
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

export function createMemoryGateway(options = {}) {
  const token = options.token;
  const facts = new Map();
  const events = [];
  const requests = [];
  let failing = Boolean(options.failing);

  const scopeOf = (body) => String(body.bankId ?? body.namespace ?? body.collection ?? 'default');
  const textOf = (body) => String(body.content ?? body.fact ?? '');

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method === 'GET' && url.pathname === '/health') return send(200, { ok: true, version: 1 });
    if (token && request.headers.authorization !== `Bearer ${token}`)
      return send(401, { error: 'unauthorized' });
    if (failing) return send(503, { error: 'memory unavailable' });
    if (request.method !== 'POST') return send(405, { error: 'method not allowed' });
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch {
        return send(400, { error: 'invalid json' });
      }
      requests.push({ path: url.pathname, body, auth: request.headers.authorization ?? '' });
      const scope = scopeOf(body);
      if (url.pathname === '/retain') {
        const list = facts.get(scope) ?? [];
        list.push(textOf(body));
        facts.set(scope, list);
        return send(200, { ok: true });
      }
      if (url.pathname === '/recall' || url.pathname === '/search') {
        const query = String(body.query ?? '').toLowerCase();
        const list = facts.get(scope) ?? [];
        const hits = list.filter(
          (item) =>
            !query ||
            query === 'healthcheck' ||
            item.toLowerCase().includes(query) ||
            query.split(/\s+/).some((term) => term.length > 2 && item.toLowerCase().includes(term)),
        );
        const chosen = hits.length ? hits : list;
        if (url.pathname === '/search')
          return send(200, { results: chosen.slice(0, Number(body.limit) || 5) });
        return send(200, { memories: chosen });
      }
      if (url.pathname === '/events') {
        events.push({ scope, ...body });
        return send(200, { ok: true });
      }
      return send(404, { error: 'unknown endpoint' });
    });
  });

  return {
    server,
    requests,
    events,
    facts,
    setFailing(value) {
      failing = value;
    },
    listen(port = 0) {
      return new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => {
          const address = server.address();
          resolve(`http://127.0.0.1:${address.port}`);
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const value = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
  };
  const gateway = createMemoryGateway({
    token: value('--token', process.env.WELTSICHT_MEMORY_GATEWAY_TOKEN),
  });
  const url = await gateway.listen(Number(value('--port', process.env.PORT ?? 8787)));
  console.log(`Weltsicht memory gateway v1 · ${url}`);
}
