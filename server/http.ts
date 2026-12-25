import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { once } from 'node:events';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import type { CompactionStrategy, SessionJson } from '../shared/session.js';
import { isValidProviderId, parseDiagram, parseLocale, type ConditionOperator } from '../shared/workflow.js';
import { handleHubRoutes } from './hub-http.js';
import { runWithLocale, tr } from './locale.js';
import { ApiError, openRuntime } from './runtime.js';
import { RUN_INPUT_CHARS } from '../shared/limits.js';

type Runtime = Awaited<ReturnType<typeof openRuntime>>;
async function readBody(request: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 5_000_000) throw new ApiError(413, 'Файл превышает 5 МБ.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}
async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers['content-type']?.includes('application/json'))
    throw new ApiError(415, 'Ожидался application/json.');
  const raw = await readBody(request);
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data as Record<string, unknown>;
  } catch {
    throw new ApiError(400, 'Некорректный JSON.');
  }
}
async function optionalBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers['content-type']?.includes('application/json'))
    throw new ApiError(415, 'Ожидался application/json.');
  const raw = (await readBody(request)).trim();
  if (!raw) return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data as Record<string, unknown>;
  } catch {
    throw new ApiError(400, 'Некорректный JSON.');
  }
}
async function emptyPostBody(request: IncomingMessage): Promise<void> {
  await optionalBody(request);
}
function send(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(value));
}
function streamSse<T>(
  response: ServerResponse,
  watch: {
    readonly value: T;
    start(
      listener: (
        call:
          | { readonly kind: 'value'; readonly value: T; readonly retired?: boolean }
          | { readonly kind: 'failed'; readonly error: unknown },
      ) => Promise<void>,
    ): void;
    stop(): Promise<unknown>;
    readonly closed: Promise<unknown>;
  },
) {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  response.write(`data: ${JSON.stringify(watch.value)}\n\n`);
  const heartbeat = setInterval(() => response.write(': keepalive\n\n'), 15000);
  response.on('close', () => {
    clearInterval(heartbeat);
    void watch.stop();
  });
  watch.start(async (call) => {
    if (call.kind !== 'value' || call.retired) return;
    if (!response.destroyed && !response.write(`data: ${JSON.stringify(call.value)}\n\n`))
      await Promise.race([once(response, 'drain'), once(response, 'close')]);
  });
  void watch.closed.then(() => {
    clearInterval(heartbeat);
    response.end();
  });
}
const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};
async function resolveRegularFile(root: string, candidate: string): Promise<string | null> {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return null;
    const real = await realpath(candidate);
    return real.startsWith(root + sep) ? real : null;
  } catch {
    return null;
  }
}
async function serveStatic(
  request: IncomingMessage,
  response: ServerResponse,
  staticRoot: string,
  pathname: string,
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw new ApiError(405, 'Метод не поддерживается.');
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new ApiError(400, 'Некорректный путь.');
  }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').some((seg) => seg === '..')) {
    throw new ApiError(403, 'Доступ к пути запрещён.');
  }
  const root = await realpath(staticRoot).catch(() => {
    throw new ApiError(404, 'Каталог статических файлов не найден.');
  });
  const rel = decoded.replace(/^\/+/, '') || 'index.html';
  const candidate = resolve(root, rel);
  if (candidate !== root && !candidate.startsWith(root + sep)) {
    throw new ApiError(403, 'Доступ к пути запрещён.');
  }
  let filePath = await resolveRegularFile(root, candidate);
  if (!filePath) {
    if (extname(rel)) throw new ApiError(404, 'Файл не найден.');
    filePath = await resolveRegularFile(root, join(root, 'index.html'));
    if (!filePath) throw new ApiError(404, 'Файл не найден.');
  }
  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const relPosix = filePath.slice(root.length + 1).replace(/\\/g, '/');
  const cacheControl =
    ext === '.html'
      ? 'no-store'
      : /(?:^|\/)(?:main|chunk|styles)-[A-Za-z0-9_-]{6,}\.(?:js|css)$/.test(relPosix)
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600';
  const data = await readFile(filePath);
  response.writeHead(200, {
    'content-type': contentType,
    'content-length': String(data.byteLength),
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
  });
  if (request.method === 'HEAD') response.end();
  else response.end(data);
}
export function createApi(runtime: Runtime, options?: { staticDir?: string }) {
  return createServer(async (request, response) => {
    const headerLocale = request.headers['x-weltsicht-locale'];
    const rawLocale =
      (Array.isArray(headerLocale) ? headerLocale[0] : headerLocale) ?? request.headers['accept-language'];
    const reqLocale = parseLocale(rawLocale);
    return runWithLocale(reqLocale, async () => {
      try {
        const host = new URL(`http://${request.headers.host ?? ''}`).hostname;
        if (!['localhost', '127.0.0.1', '[::1]'].includes(host))
          throw new ApiError(403, 'API доступен только через локальный адрес.');
        if (
          request.headers.origin &&
          ![
            'http://127.0.0.1:4200',
            'http://localhost:4200',
            process.env['WELTSICHT_FRONTEND_ORIGIN'] ?? 'http://127.0.0.1:4200',
            `http://${request.headers.host}`,
          ].includes(request.headers.origin)
        )
          throw new ApiError(403, 'Недопустимый источник запроса.');
        const url = new URL(request.url ?? '/', 'http://localhost');
        const parts = url.pathname.split('/').filter(Boolean);
        if (
          await handleHubRoutes({
            request,
            response,
            url,
            parts,
            channels: runtime.channels,
            packs: runtime.packs,
            body: () => body(request),
            drain: () => readBody(request),
            send: (status, value) => send(response, status, value),
          })
        )
          return;
        if (parts[0] !== 'api') {
          if (options?.staticDir) {
            await serveStatic(request, response, options.staticDir, url.pathname);
            return;
          }
          throw new ApiError(404, 'API-маршрут не найден.');
        }
        if (parts[1] === 'worldviews') {
          const store = runtime.worldviews;
          const id = parts[2] ? decodeURIComponent(parts[2]) : '';
          if (parts.length === 2 && request.method === 'GET')
            return send(response, 200, { items: store.list(), templates: store.templates() });
          if (parts.length === 2 && request.method === 'POST')
            return send(response, 201, store.create(await body(request)));
          if (parts.length === 3 && request.method === 'POST' && id === 'import-preview')
            return send(response, 200, store.preview((await body(request))['content']));
          if (parts.length === 3 && request.method === 'POST' && id === 'import') {
            const data = await body(request);
            return send(response, 201, store.import(data['content'], data['strategy']));
          }
          if (parts.length === 3 && request.method === 'GET') return send(response, 200, store.get(id));
          if (parts.length === 3 && request.method === 'PUT')
            return send(response, 200, store.update(id, (await body(request))['worldview']));
          if (parts.length === 3 && request.method === 'DELETE') {
            await readBody(request);
            return send(response, 200, store.remove(id));
          }
          if (parts.length === 4 && parts[3] === 'export' && request.method === 'GET')
            return send(response, 200, store.exportFile(id));
          if (parts.length === 4 && request.method === 'POST') {
            const data = await optionalBody(request);
            const worldview = store.resolveDraft(id, data['worldview']);
            if (parts[3] === 'compile')
              return send(response, 200, store.compile(worldview, data['mode'], data['contextWindowTokens']));
            if (parts[3] === 'check-memory') return send(response, 200, await store.checkMemory(worldview));
            if (parts[3] === 'simulate') return send(response, 200, store.simulate(worldview, data));
          }
          throw new ApiError(404, 'API-маршрут не найден.');
        }
        if (request.method === 'GET' && url.pathname === '/api/health')
          return send(response, 200, await runtime.health());
        if (request.method === 'GET' && url.pathname === '/api/providers')
          return send(response, 200, await runtime.providers());
        if (
          parts[1] === 'providers' &&
          parts[3] === 'models' &&
          parts.length === 4 &&
          request.method === 'GET'
        )
          return send(response, 200, await runtime.providerModels(decodeURIComponent(parts[2])));
        if (parts[1] === 'auth' && parts.length >= 3 && parts.length <= 4) {
          const providerId = decodeURIComponent(parts[2]);
          if (!isValidProviderId(providerId)) throw new ApiError(404, 'Неизвестный провайдер.');
          if (parts.length === 3 && request.method === 'GET')
            return send(response, 200, await runtime.providerAuth.status(providerId));
          if (parts.length === 4 && request.method === 'POST') {
            if (parts[3] === 'login') {
              await emptyPostBody(request);
              return send(response, 202, runtime.providerAuth.begin(providerId));
            }
            if (parts[3] === 'answer') {
              const data = await body(request);
              if (
                typeof data['id'] !== 'string' ||
                typeof data['promptId'] !== 'string' ||
                typeof data['value'] !== 'string'
              )
                throw new ApiError(400, 'Некорректный ответ авторизации.');
              runtime.providerAuth.answer(providerId, data['id'], data['promptId'], data['value']);
              return send(response, 200, { ok: true });
            }
            if (parts[3] === 'cancel') {
              const data = await body(request);
              if (typeof data['id'] !== 'string') throw new ApiError(400, 'Не указан вход для отмены.');
              return send(response, 200, await runtime.providerAuth.cancel(providerId, data['id']));
            }
            if (parts[3] === 'logout') {
              await emptyPostBody(request);
              return send(response, 200, await runtime.providerAuth.logout(providerId));
            }
            if (parts[3] === 'api-key') {
              const data = await body(request);
              if (typeof data['apiKey'] !== 'string') throw new ApiError(400, 'Укажите API-ключ.');
              return send(response, 200, await runtime.providerAuth.setApiKey(providerId, data['apiKey']));
            }
          }
        }
        if (request.method === 'GET' && url.pathname === '/api/tools')
          return send(response, 200, runtime.tools());
        if (request.method === 'GET' && url.pathname === '/api/mcp')
          return send(response, 200, runtime.mcpStatus());
        if (request.method === 'POST' && url.pathname === '/api/mcp/reload') {
          await emptyPostBody(request);
          return send(response, 200, await runtime.reloadMcp());
        }
        if (parts[1] === 'mcp' && parts.length === 3 && request.method === 'PUT') {
          const data = await body(request);
          if (typeof data['url'] !== 'string') {
            throw new ApiError(400, 'Укажите URL MCP-сервера.');
          }
          let headers: Record<string, string> | undefined;
          if (data['headers'] !== undefined) {
            if (!data['headers'] || typeof data['headers'] !== 'object' || Array.isArray(data['headers'])) {
              throw new ApiError(400, 'Поле headers должно быть объектом.');
            }
            headers = {};
            for (const [k, v] of Object.entries(data['headers'] as Record<string, unknown>)) {
              if (typeof v !== 'string') throw new ApiError(400, 'Значения headers должны быть строками.');
              headers[k] = v;
            }
          }
          return send(
            response,
            200,
            await runtime.saveMcpServer(decodeURIComponent(parts[2]), {
              url: data['url'],
              ...(headers !== undefined ? { headers } : {}),
            }),
          );
        }
        if (parts[1] === 'mcp' && parts.length === 3 && request.method === 'DELETE') {
          await readBody(request);
          return send(response, 200, await runtime.deleteMcpServer(decodeURIComponent(parts[2])));
        }
        if (url.pathname === '/api/memory-connections' && request.method === 'GET') {
          return send(response, 200, runtime.memoryConnections());
        }
        if (parts[1] === 'memory-connections' && parts.length === 3) {
          const connId = decodeURIComponent(parts[2]);
          if (request.method === 'PUT') {
            const data = await body(request);
            if (typeof data['backend'] !== 'string' || typeof data['url'] !== 'string') {
              throw new ApiError(400, 'Укажите backend и url подключения памяти.');
            }
            return send(
              response,
              200,
              await runtime.saveMemoryConnection(connId, {
                backend: data['backend'],
                url: data['url'],
                ...(typeof data['namespace'] === 'string' ? { namespace: data['namespace'] } : {}),
                ...(typeof data['secret'] === 'string' ? { secret: data['secret'] } : {}),
              }),
            );
          }
          if (request.method === 'DELETE') {
            await readBody(request);
            return send(response, 200, await runtime.deleteMemoryConnection(connId));
          }
        }
        if (url.pathname === '/api/custom-types' && request.method === 'GET') {
          return send(response, 200, await runtime.customTypes());
        }
        if (url.pathname === '/api/custom-types/memory' && request.method === 'POST') {
          const data = await body(request);
          return send(response, 201, await runtime.saveCustomMemoryType(data));
        }
        if (parts[1] === 'custom-types' && parts[2] === 'memory' && parts.length === 4) {
          const typeId = decodeURIComponent(parts[3]);
          if (request.method === 'PUT') {
            const data = await body(request);
            return send(response, 200, await runtime.saveCustomMemoryType({ ...data, id: typeId }));
          }
          if (request.method === 'DELETE') {
            await readBody(request);
            return send(response, 200, await runtime.deleteCustomMemoryType(typeId));
          }
        }
        if (url.pathname === '/api/custom-types/compaction' && request.method === 'POST') {
          const data = await body(request);
          return send(response, 201, await runtime.saveCustomCompactionType(data));
        }
        if (parts[1] === 'custom-types' && parts[2] === 'compaction' && parts.length === 4) {
          const typeId = decodeURIComponent(parts[3]);
          if (request.method === 'PUT') {
            const data = await body(request);
            return send(response, 200, await runtime.saveCustomCompactionType({ ...data, id: typeId }));
          }
          if (request.method === 'DELETE') {
            await readBody(request);
            return send(response, 200, await runtime.deleteCustomCompactionType(typeId));
          }
        }
        if (request.method === 'GET' && url.pathname === '/api/extensions')
          return send(response, 200, runtime.extensionsStatus());
        if (request.method === 'POST' && url.pathname === '/api/extensions/load') {
          const data = await body(request);
          if (typeof data['cwd'] !== 'string')
            throw new ApiError(400, 'Укажите путь к рабочему каталогу (cwd).');
          return send(response, 200, await runtime.loadExtensions(data['cwd']));
        }
        if (request.method === 'POST' && url.pathname === '/api/extensions/clear') {
          await emptyPostBody(request);
          return send(response, 200, runtime.clearExtensions());
        }
        if (url.pathname === '/api/knowledge') {
          if (request.method === 'GET') return send(response, 200, await runtime.listKnowledge());
          if (request.method === 'POST') {
            const data = await body(request);
            if (typeof data['name'] !== 'string' || typeof data['content'] !== 'string')
              throw new ApiError(400, 'Укажите имя файла и текстовое содержимое документа.');
            return send(response, 201, await runtime.saveKnowledge(data['name'], data['content']));
          }
        }
        if (parts[1] === 'knowledge' && parts.length === 3 && request.method === 'DELETE') {
          await readBody(request);
          await runtime.deleteKnowledge(decodeURIComponent(parts[2]));
          return send(response, 200, { ok: true });
        }
        if (request.method === 'GET' && url.pathname === '/api/workflows')
          return send(response, 200, await runtime.list());
        if (url.pathname === '/api/fragments') {
          if (request.method === 'GET') return send(response, 200, await runtime.fragments());
          if (request.method === 'POST') {
            const data = await body(request);
            if (
              typeof data['title'] !== 'string' ||
              !Array.isArray(data['nodeIds']) ||
              !data['nodeIds'].length ||
              data['nodeIds'].length > 200 ||
              !data['nodeIds'].every((id) => typeof id === 'string')
            )
              throw new ApiError(400, 'Укажите название и выбранные узлы.');
            let graph;
            try {
              graph = parseDiagram(data['graph']);
            } catch {
              throw new ApiError(400, 'Некорректный граф приёма.');
            }
            return send(
              response,
              201,
              await runtime.saveFragment(graph, data['nodeIds'] as string[], data['title']),
            );
          }
        }
        if (parts[1] === 'fragments' && parts.length === 3 && request.method === 'DELETE') {
          await readBody(request);
          await runtime.deleteFragment(parts[2]);
          return send(response, 200, { ok: true });
        }
        if (request.method === 'POST' && url.pathname === '/api/workflows/draft') {
          const data = await body(request);
          if (typeof data['prompt'] !== 'string') throw new ApiError(400, 'Опишите задачу текстом.');
          if (
            data['provider'] !== undefined &&
            (typeof data['provider'] !== 'string' || !isValidProviderId(data['provider']))
          )
            throw new ApiError(400, 'Неизвестный провайдер.');
          if (data['model'] !== undefined && typeof data['model'] !== 'string')
            throw new ApiError(400, 'Некорректная модель.');
          const provider = data['provider'];
          const model = data['model']?.trim() || undefined;
          return send(
            response,
            200,
            await runtime.generateDraft({
              prompt: data['prompt'],
              ...(provider ? { provider } : {}),
              ...(model ? { model } : {}),
            }),
          );
        }
        if (parts[1] === 'workflows' && parts.length === 3 && request.method === 'DELETE') {
          await readBody(request);
          await runtime.deleteWorkflow(parts[2]);
          return send(response, 200, { ok: true });
        }
        if (parts[1] === 'workflows' && parts.length === 3 && request.method === 'PUT') {
          const data = await body(request);
          let workflow;
          try {
            workflow = parseDiagram(data['workflow']);
          } catch (error) {
            throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный граф.');
          }
          if (
            workflow.id !== parts[2] ||
            !Number.isSafeInteger(data['revision']) ||
            Number(data['revision']) < 0
          )
            throw new ApiError(400, 'Некорректная версия или идентификатор графа.');
          return send(response, 200, await runtime.save(workflow, Number(data['revision'])));
        }
        if (
          parts[1] === 'workflows' &&
          parts[3] === 'revisions' &&
          parts.length === 4 &&
          request.method === 'GET'
        ) {
          return send(response, 200, await runtime.listRevisions(parts[2]));
        }
        if (
          parts[1] === 'workflows' &&
          parts[3] === 'preflight' &&
          parts.length === 4 &&
          request.method === 'GET'
        ) {
          return send(response, 200, await runtime.preflightWorkflow(parts[2]));
        }
        if (
          parts[1] === 'workflows' &&
          parts[3] === 'revisions' &&
          parts[5] === 'restore' &&
          parts.length === 6 &&
          request.method === 'POST'
        ) {
          const targetRevision = Number(parts[4]);
          if (!Number.isSafeInteger(targetRevision) || targetRevision <= 0)
            throw new ApiError(400, 'Некорректный номер версии графа.');
          const data = await optionalBody(request);
          const expectedRevision =
            typeof data['expectedRevision'] === 'number' && Number.isSafeInteger(data['expectedRevision'])
              ? Number(data['expectedRevision'])
              : undefined;
          return send(
            response,
            200,
            await runtime.restoreRevision(parts[2], targetRevision, expectedRevision),
          );
        }
        if (parts[1] === 'workflows' && parts[3] === 'evals' && parts.length === 4) {
          if (request.method === 'GET') return send(response, 200, await runtime.getEvals(parts[2]));
          if (request.method === 'PUT') {
            const data = await body(request);
            if (!Array.isArray(data['cases'])) throw new ApiError(400, 'Ожидался массив cases.');
            return send(response, 200, await runtime.saveEvals(parts[2], data['cases']));
          }
        }
        if (
          parts[1] === 'workflows' &&
          parts[3] === 'evals' &&
          parts[4] === 'run' &&
          parts.length === 5 &&
          request.method === 'POST'
        ) {
          const data = await body(request);
          if (!Number.isSafeInteger(data['revision']) || Number(data['revision']) < 1)
            throw new ApiError(400, 'Укажите сохранённую версию графа.');
          let modelOverride: { provider: string; model: string } | undefined;
          if (data['modelOverride'] !== undefined && data['modelOverride'] !== null) {
            const mo = data['modelOverride'];
            if (
              !mo ||
              typeof mo !== 'object' ||
              Array.isArray(mo) ||
              typeof (mo as Record<string, unknown>)['provider'] !== 'string' ||
              typeof (mo as Record<string, unknown>)['model'] !== 'string'
            ) {
              throw new ApiError(400, 'Некорректное поле modelOverride.');
            }
            modelOverride = {
              provider: (mo as Record<string, unknown>)['provider'] as string,
              model: (mo as Record<string, unknown>)['model'] as string,
            };
          }
          return send(
            response,
            200,
            await runtime.runEvals(
              parts[2],
              Number(data['revision']),
              modelOverride ? { modelOverride } : undefined,
            ),
          );
        }
        if (parts[1] === 'workflows' && parts[3] === 'runs' && parts.length === 4) {
          if (request.method === 'GET') return send(response, 200, await runtime.runs(parts[2]));
          if (request.method === 'POST') {
            const data = await body(request);
            if (
              typeof data['input'] !== 'string' ||
              !data['input'].trim() ||
              data['input'].length > RUN_INPUT_CHARS ||
              typeof data['requestId'] !== 'string' ||
              !/^[a-zA-Z0-9_-]{1,100}$/.test(data['requestId']) ||
              !Number.isSafeInteger(data['revision'])
            )
              throw new ApiError(400, 'Укажите задачу, версию графа и уникальный requestId.');
            return send(
              response,
              201,
              await runtime.start(parts[2], Number(data['revision']), data['input'], data['requestId']),
            );
          }
        }
        if (parts[1] === 'runs' && parts.length === 3 && request.method === 'GET')
          return send(response, 200, await runtime.run(parts[2]));
        if (parts[1] === 'runs' && parts[3] === 'replay' && parts.length === 4 && request.method === 'POST') {
          const data = await body(request);
          if (
            typeof data['nodeId'] !== 'string' ||
            !/^[a-zA-Z0-9_-]{1,100}$/.test(data['nodeId']) ||
            typeof data['requestId'] !== 'string' ||
            !/^[a-zA-Z0-9_-]{1,100}$/.test(data['requestId']) ||
            !Number.isSafeInteger(data['revision'])
          )
            throw new ApiError(400, 'Укажите шаг, версию и requestId повтора.');
          const parent = await runtime.run(parts[2]);
          return send(
            response,
            201,
            await runtime.start(
              parent.workflowId,
              Number(data['revision']),
              parent.input,
              data['requestId'],
              {
                runId: parent.id,
                nodeId: data['nodeId'],
              },
            ),
          );
        }
        if (parts[1] === 'runs' && parts[3] === 'answer' && parts.length === 4 && request.method === 'POST') {
          const data = await body(request);
          if (
            typeof data['requestId'] !== 'string' ||
            !['true', 'false'].includes(String(data['answer'])) ||
            typeof data['note'] !== 'string' ||
            (data['output'] !== undefined && typeof data['output'] !== 'string')
          )
            throw new ApiError(400, 'Укажите запрос, решение и комментарий.');
          await runtime.answer(
            parts[2],
            data['requestId'],
            data['answer'] as 'true' | 'false',
            data['note'],
            data['output'] as string | undefined,
          );
          return send(response, 200, await runtime.run(parts[2]));
        }
        if (parts[1] === 'runs' && parts[3] === 'stop' && parts.length === 4 && request.method === 'POST') {
          await emptyPostBody(request);
          await runtime.stop(parts[2]);
          return send(response, 200, { ok: true });
        }
        if (parts[1] === 'runs' && parts[3] === 'events' && parts.length === 4 && request.method === 'GET') {
          streamSse(response, await runtime.watch(parts[2]));
          return;
        }
        if (url.pathname === '/api/sessions') {
          if (request.method === 'GET') return send(response, 200, await runtime.sessions.list());
          if (request.method === 'POST')
            return send(response, 201, await runtime.sessions.create(await body(request)));
        }
        if (
          parts[1] === 'sessions' &&
          parts.length === 4 &&
          parts[3] === 'worldview' &&
          request.method === 'GET'
        ) {
          return send(response, 200, await runtime.worldviewSessionState(parts[2]));
        }
        if (
          parts[1] === 'sessions' &&
          parts.length === 5 &&
          parts[3] === 'worldview' &&
          parts[4] === 'end' &&
          request.method === 'POST'
        ) {
          await readBody(request);
          return send(response, 200, await runtime.endWorldviewSession(parts[2]));
        }
        if (parts[1] === 'sessions' && parts.length === 3) {
          if (request.method === 'GET') return send(response, 200, await runtime.sessions.get(parts[2]));
          if (request.method === 'PATCH')
            return send(response, 200, await runtime.sessions.update(parts[2], await body(request)));
          if (request.method === 'DELETE') {
            await readBody(request);
            await runtime.sessions.remove(parts[2]);
            return send(response, 200, { ok: true });
          }
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'turns' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          const data = await body(request);
          if (
            typeof data['input'] !== 'string' ||
            !data['input'].trim() ||
            data['input'].length > RUN_INPUT_CHARS
          )
            throw new ApiError(400, 'Укажите входной текст хода сессии до 20 000 символов.');
          if (
            data['requestId'] !== undefined &&
            (typeof data['requestId'] !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(data['requestId']))
          )
            throw new ApiError(400, 'Некорректный requestId.');
          if (data['revision'] !== undefined && !Number.isSafeInteger(data['revision']))
            throw new ApiError(400, 'Некорректная версия графа.');
          return send(
            response,
            201,
            await runtime.startSessionTurn(parts[2], {
              input: data['input'],
              ...(typeof data['workflowId'] === 'string' ? { workflowId: data['workflowId'] } : {}),
              ...(typeof data['revision'] === 'number' ? { revision: data['revision'] } : {}),
              ...(typeof data['requestId'] === 'string' ? { requestId: data['requestId'] } : {}),
            }),
          );
        }
        if (
          parts[1] === 'sessions' &&
          (parts[3] === 'steer' || parts[3] === 'messages') &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          const data = await body(request);
          if (typeof data['content'] !== 'string') throw new ApiError(400, 'Укажите текст сообщения.');
          const mode =
            data['mode'] !== undefined
              ? (data['mode'] as 'steer' | 'followUp' | 'reject')
              : parts[3] === 'steer'
                ? 'steer'
                : 'followUp';
          const requestId = typeof data['requestId'] === 'string' ? data['requestId'] : undefined;
          return send(
            response,
            202,
            await runtime.sessions.submitMessage(parts[2], {
              content: data['content'],
              mode,
              ...(requestId ? { requestId } : {}),
            }),
          );
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'continue' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          await emptyPostBody(request);
          return send(response, 202, await runtime.sessions.continueRun(parts[2]));
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'abort' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          await emptyPostBody(request);
          return send(response, 200, await runtime.sessions.abort(parts[2]));
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'reset' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          const data = await optionalBody(request);
          const handoff = typeof data['handoff'] === 'string' ? data['handoff'] : undefined;
          await runtime.endWorldviewSession(parts[2]).catch(() => undefined);
          const resetSession = await runtime.sessions.reset(parts[2], handoff);
          return send(response, 200, resetSession);
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'fork' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          const data = await body(request);
          if (typeof data['at'] !== 'number') throw new ApiError(400, 'Укажите номер записи (at) для форка.');
          return send(
            response,
            201,
            await runtime.sessions.fork(parts[2], {
              at: data['at'],
              ...(typeof data['title'] === 'string' ? { title: data['title'] } : {}),
              ...(typeof data['workflowId'] === 'string' ? { workflowId: data['workflowId'] } : {}),
              ...(typeof data['compactionStrategy'] === 'string'
                ? { compactionStrategy: data['compactionStrategy'] as CompactionStrategy }
                : {}),
              ...(typeof data['compactionWorkflowId'] === 'string'
                ? { compactionWorkflowId: data['compactionWorkflowId'] }
                : {}),
            }),
          );
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'compact' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          const data = await optionalBody(request);
          return send(
            response,
            200,
            await runtime.sessions.compact(parts[2], {
              ...(typeof data['instructions'] === 'string' ? { instructions: data['instructions'] } : {}),
              ...(typeof data['strategy'] === 'string'
                ? { strategy: data['strategy'] as CompactionStrategy }
                : {}),
              ...(typeof data['compactionWorkflowId'] === 'string'
                ? { compactionWorkflowId: data['compactionWorkflowId'] }
                : {}),
            }),
          );
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'context' &&
          parts.length === 4 &&
          request.method === 'GET'
        ) {
          return send(response, 200, await runtime.sessions.context(parts[2]));
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'context' &&
          parts[4] === 'edit' &&
          parts.length === 5 &&
          request.method === 'POST'
        ) {
          const data = await body(request);
          if (typeof data['target'] !== 'number' || typeof data['action'] !== 'string')
            throw new ApiError(400, 'Укажите target EntryId и action (omit | replace).');
          return send(
            response,
            200,
            await runtime.sessions.editContext(parts[2], {
              target: data['target'],
              action: data['action'] as 'omit' | 'replace',
              ...(typeof data['text'] === 'string' ? { text: data['text'] } : {}),
            }),
          );
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'tool-decision' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          const data = await body(request);
          if (typeof data['approvalId'] !== 'string' || typeof data['decision'] !== 'string')
            throw new ApiError(400, 'Укажите approvalId и decision.');
          const args =
            data['args'] && typeof data['args'] === 'object' && !Array.isArray(data['args'])
              ? (data['args'] as Record<string, SessionJson>)
              : undefined;
          return send(
            response,
            200,
            await runtime.sessions.decideTool(parts[2], {
              approvalId: data['approvalId'],
              decision: data['decision'] as 'allow' | 'allow_session' | 'deny',
              ...(args ? { args } : {}),
              ...(typeof data['reason'] === 'string' ? { reason: data['reason'] } : {}),
            }),
          );
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'export-ts' &&
          parts.length === 4 &&
          request.method === 'GET'
        ) {
          return send(response, 200, await runtime.exportSessionExtension(parts[2]));
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'compare' &&
          parts.length === 4 &&
          request.method === 'GET'
        ) {
          const other = url.searchParams.get('other')?.trim() ?? '';
          if (!other) throw new ApiError(400, 'Укажите идентификатор второй ветки (other).');
          return send(response, 200, await runtime.sessions.compare(parts[2], other));
        }
        if (
          parts[1] === 'sessions' &&
          parts[3] === 'events' &&
          parts.length === 4 &&
          request.method === 'GET'
        ) {
          streamSse(response, await runtime.sessions.watch(parts[2]));
          return;
        }
        if (url.pathname === '/api/published' && request.method === 'GET') {
          return send(response, 200, await runtime.listPublished());
        }
        if (url.pathname === '/api/published/openapi.json' && request.method === 'GET') {
          const origin = `http://${request.headers.host ?? '127.0.0.1:3001'}`;
          return send(response, 200, await runtime.publishedOpenApiSpec(origin));
        }
        if (url.pathname === '/api/published/mcp' && request.method === 'POST') {
          const payload = await body(request);
          const auth =
            typeof request.headers.authorization === 'string' ? request.headers.authorization : undefined;
          const result = await runtime.handlePublishedMcp(null, payload, auth);
          if (result.kind === 'accepted') {
            response.writeHead(202).end();
            return;
          }
          return send(response, 200, result.body);
        }
        if (parts[1] === 'published' && parts.length === 3 && request.method === 'PUT') {
          const data = await body(request);
          if (typeof data['workflowId'] !== 'string') {
            throw new ApiError(400, 'Укажите идентификатор графа (workflowId).');
          }
          const pinnedRevision =
            data['pinnedRevision'] === undefined || data['pinnedRevision'] === null
              ? null
              : typeof data['pinnedRevision'] === 'number'
                ? data['pinnedRevision']
                : -1;
          return send(
            response,
            200,
            await runtime.publishWorkflow({
              slug: decodeURIComponent(parts[2]),
              workflowId: data['workflowId'],
              pinnedRevision,
              ...(typeof data['requireAuth'] === 'boolean' ? { requireAuth: data['requireAuth'] } : {}),
              ...(typeof data['rotateToken'] === 'boolean' ? { rotateToken: data['rotateToken'] } : {}),
              ...(typeof data['enabled'] === 'boolean' ? { enabled: data['enabled'] } : {}),
              ...(typeof data['triggerOperator'] === 'string'
                ? { triggerOperator: data['triggerOperator'] as ConditionOperator }
                : {}),
              ...(typeof data['triggerValue'] === 'string' ? { triggerValue: data['triggerValue'] } : {}),
              ...(typeof data['inputTemplate'] === 'string' ? { inputTemplate: data['inputTemplate'] } : {}),
            }),
          );
        }
        if (parts[1] === 'published' && parts.length === 3 && request.method === 'DELETE') {
          await readBody(request);
          await runtime.unpublishWorkflow(decodeURIComponent(parts[2]));
          return send(response, 200, { ok: true });
        }
        if (
          parts[1] === 'published' &&
          parts[3] === 'runs' &&
          parts.length === 5 &&
          request.method === 'GET'
        ) {
          const auth =
            typeof request.headers.authorization === 'string' ? request.headers.authorization : undefined;
          return send(
            response,
            200,
            await runtime.getPublishedRun(decodeURIComponent(parts[2]), decodeURIComponent(parts[4]), auth),
          );
        }
        if (
          parts[1] === 'published' &&
          parts[3] === 'stream' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          const data = await body(request);
          if (typeof data['input'] !== 'string') {
            throw new ApiError(400, 'Укажите входной текст (input).');
          }
          if (data['requestId'] !== undefined && typeof data['requestId'] !== 'string') {
            throw new ApiError(400, 'Некорректный requestId.');
          }
          const stream = await runtime.streamPublished(decodeURIComponent(parts[2]), {
            input: data['input'],
            ...(typeof data['requestId'] === 'string' ? { requestId: data['requestId'] } : {}),
            authorization:
              typeof request.headers.authorization === 'string' ? request.headers.authorization : undefined,
          });
          response.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-transform',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          const isTerminal = (status: string) =>
            status === 'completed' || status === 'failed' || status === 'aborted';
          response.write(`data: ${JSON.stringify(stream.initial)}\n\n`);
          if (isTerminal(stream.initial.status)) {
            void stream.watch.stop();
            response.end();
            return;
          }
          let closed = false;
          const finish = () => {
            if (closed) return;
            closed = true;
            clearInterval(heartbeat);
            void stream.watch.stop();
            if (!response.destroyed) response.end();
          };
          const heartbeat = setInterval(() => {
            if (!response.destroyed) response.write(': keepalive\n\n');
          }, 15000);
          response.on('close', finish);
          stream.watch.start(async (call) => {
            if (call.kind !== 'value' || call.retired || closed || response.destroyed) return;
            const payload = stream.format(call.value);
            if (!response.write(`data: ${JSON.stringify(payload)}\n\n`)) {
              await Promise.race([once(response, 'drain'), once(response, 'close')]);
            }
            if (isTerminal(payload.status)) finish();
          });
          void stream.watch.closed.then(finish);
          return;
        }
        if (
          parts[1] === 'published' &&
          parts[3] === 'mcp' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          const payload = await body(request);
          const auth =
            typeof request.headers.authorization === 'string' ? request.headers.authorization : undefined;
          const result = await runtime.handlePublishedMcp(decodeURIComponent(parts[2]), payload, auth);
          if (result.kind === 'accepted') {
            response.writeHead(202).end();
            return;
          }
          return send(response, 200, result.body);
        }
        if (
          parts[1] === 'published' &&
          parts[3] === 'run' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          const data = await body(request);
          if (typeof data['input'] !== 'string' && data['payload'] === undefined) {
            throw new ApiError(400, 'Укажите входной текст (input) или payload.');
          }
          if (data['requestId'] !== undefined && typeof data['requestId'] !== 'string') {
            throw new ApiError(400, 'Некорректный requestId.');
          }
          const res = await runtime.invokePublished(decodeURIComponent(parts[2]), {
            ...(typeof data['input'] === 'string' ? { input: data['input'] } : {}),
            ...(data['payload'] !== undefined ? { payload: data['payload'] } : {}),
            ...(typeof data['requestId'] === 'string' ? { requestId: data['requestId'] } : {}),
            async: data['async'] === true,
            authorization:
              typeof request.headers.authorization === 'string' ? request.headers.authorization : undefined,
          });
          return send(response, res.statusCode, res.body);
        }
        if (url.pathname === '/api/schedules') {
          if (request.method === 'GET') {
            const wfId = url.searchParams.get('workflowId')?.trim() || undefined;
            return send(response, 200, await runtime.listSchedules(wfId));
          }
          if (request.method === 'POST') {
            const data = await body(request);
            if (typeof data['workflowId'] !== 'string' || typeof data['input'] !== 'string') {
              throw new ApiError(400, 'Укажите workflowId и входную задачу (input).');
            }
            if (typeof data['intervalMinutes'] !== 'number') {
              throw new ApiError(400, 'Укажите числовой интервал (intervalMinutes).');
            }
            return send(
              response,
              201,
              await runtime.saveSchedule({
                workflowId: data['workflowId'],
                input: data['input'],
                intervalMinutes: data['intervalMinutes'],
                ...(typeof data['enabled'] === 'boolean' ? { enabled: data['enabled'] } : {}),
                ...(Array.isArray(data['activeDays']) ? { activeDays: data['activeDays'] as number[] } : {}),
                ...(typeof data['windowStartHour'] === 'number'
                  ? { windowStartHour: data['windowStartHour'] }
                  : {}),
                ...(typeof data['windowEndHour'] === 'number'
                  ? { windowEndHour: data['windowEndHour'] }
                  : {}),
                ...(typeof data['maxRuns'] === 'number' ? { maxRuns: data['maxRuns'] } : {}),
                ...(typeof data['stopOnConsecutiveFailures'] === 'number'
                  ? { stopOnConsecutiveFailures: data['stopOnConsecutiveFailures'] }
                  : {}),
                ...(typeof data['stopOutputOperator'] === 'string'
                  ? { stopOutputOperator: data['stopOutputOperator'] as ConditionOperator }
                  : {}),
                ...(typeof data['stopWhenOutputMatches'] === 'string'
                  ? { stopWhenOutputMatches: data['stopWhenOutputMatches'] }
                  : {}),
              }),
            );
          }
        }
        if (parts[1] === 'schedules' && parts.length === 3) {
          const scheduleId = decodeURIComponent(parts[2]);
          if (request.method === 'PUT') {
            const data = await body(request);
            if (typeof data['workflowId'] !== 'string' || typeof data['input'] !== 'string') {
              throw new ApiError(400, 'Укажите workflowId и входную задачу (input).');
            }
            if (typeof data['intervalMinutes'] !== 'number') {
              throw new ApiError(400, 'Укажите числовой интервал (intervalMinutes).');
            }
            return send(
              response,
              200,
              await runtime.saveSchedule({
                id: scheduleId,
                workflowId: data['workflowId'],
                input: data['input'],
                intervalMinutes: data['intervalMinutes'],
                ...(typeof data['enabled'] === 'boolean' ? { enabled: data['enabled'] } : {}),
                ...(Array.isArray(data['activeDays']) ? { activeDays: data['activeDays'] as number[] } : {}),
                ...(typeof data['windowStartHour'] === 'number'
                  ? { windowStartHour: data['windowStartHour'] }
                  : {}),
                ...(typeof data['windowEndHour'] === 'number'
                  ? { windowEndHour: data['windowEndHour'] }
                  : {}),
                ...(typeof data['maxRuns'] === 'number' ? { maxRuns: data['maxRuns'] } : {}),
                ...(typeof data['stopOnConsecutiveFailures'] === 'number'
                  ? { stopOnConsecutiveFailures: data['stopOnConsecutiveFailures'] }
                  : {}),
                ...(typeof data['stopOutputOperator'] === 'string'
                  ? { stopOutputOperator: data['stopOutputOperator'] as ConditionOperator }
                  : {}),
                ...(typeof data['stopWhenOutputMatches'] === 'string'
                  ? { stopWhenOutputMatches: data['stopWhenOutputMatches'] }
                  : {}),
              }),
            );
          }
          if (request.method === 'DELETE') {
            await readBody(request);
            await runtime.deleteSchedule(scheduleId);
            return send(response, 200, { ok: true });
          }
        }
        if (
          parts[1] === 'schedules' &&
          parts[3] === 'run' &&
          parts.length === 4 &&
          request.method === 'POST'
        ) {
          await emptyPostBody(request);
          return send(response, 200, await runtime.triggerSchedule(decodeURIComponent(parts[2])));
        }
        throw new ApiError(404, 'API-маршрут не найден.');
      } catch (error) {
        if (response.headersSent) {
          response.end();
          return;
        }
        send(response, error instanceof ApiError ? error.status : 500, {
          error: tr(error instanceof ApiError ? error.message : 'Ошибка сервера исполнения.', reqLocale),
        });
        if (!(error instanceof ApiError))
          console.error(error instanceof Error ? error.message : 'Runtime error');
      }
    });
  });
}
