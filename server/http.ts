import { createServer } from 'node:http';
import { parseLocale } from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { serveStatic } from './http-static.js';
import { readBody, readJsonBody, send, type Runtime, type RouteContext } from './http-support.js';
import { handleHubRoutes } from './hub-http.js';
import { runWithLocale, tr } from './locale.js';
import { handleWorldviewsRoutes } from './routes/worldviews.js';
import { handleKnowledgeRoutes } from './routes/knowledge.js';
import { handleExtensionsRoutes } from './routes/extensions.js';
import { handleCustomTypesRoutes } from './routes/custom-types.js';
import { handleMemoryConnectionsRoutes } from './routes/memory-connections.js';
import { handleMcpRoutes } from './routes/mcp.js';
import { handleProvidersRoutes } from './routes/providers.js';
import { handleAuthRoutes } from './routes/auth.js';
import { handleFragmentsRoutes } from './routes/fragments.js';
import { handleSchedulesRoutes } from './routes/schedules.js';
import { handleRunsRoutes } from './routes/runs.js';
import { handleWorkflowsRoutes } from './routes/workflows.js';
import { handlePublishedRoutes } from './routes/published.js';
import { handleSessionsRoutes } from './routes/sessions.js';

const apiRoutes = [
  handleWorldviewsRoutes,
  handleKnowledgeRoutes,
  handleExtensionsRoutes,
  handleCustomTypesRoutes,
  handleMemoryConnectionsRoutes,
  handleMcpRoutes,
  handleProvidersRoutes,
  handleAuthRoutes,
  handleFragmentsRoutes,
  handleSchedulesRoutes,
  handleRunsRoutes,
  handleWorkflowsRoutes,
  handlePublishedRoutes,
  handleSessionsRoutes,
];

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
        const context: RouteContext = {
          request,
          response,
          url,
          parts,
          runtime,
          body: () => readJsonBody(request),
          optionalBody: () => readJsonBody(request, true),
          drain: () => readBody(request),
          send: (status, value) => {
            send(response, status, value);
            return true;
          },
        };
        if (await handleHubRoutes({ ...context, channels: runtime.channels, packs: runtime.packs })) return;
        if (parts[0] !== 'api') {
          if (options?.staticDir) {
            await serveStatic(request, response, options.staticDir, url.pathname);
            return;
          }
          throw new ApiError(404, 'API-маршрут не найден.');
        }
        if (request.method === 'GET' && url.pathname === '/api/health')
          return send(response, 200, await runtime.health());
        if (request.method === 'GET' && url.pathname === '/api/tools')
          return send(response, 200, runtime.tools());
        for (const handleRoutes of apiRoutes) {
          if (await handleRoutes(context)) return;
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
