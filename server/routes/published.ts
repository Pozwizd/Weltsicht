import type { ConditionOperator } from '../../shared/workflow.js';
import { ApiError } from '../errors.js';
import { optionalFields, optionalNumber, optionalString, requiredString } from '../http-fields.js';
import { streamPublishedSse } from '../http-sse.js';
import type { RouteContext } from '../http-support.js';

export async function handlePublishedRoutes({
  request,
  response,
  runtime,
  parts,
  url,
  body,
  drain,
  send,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'published') return false;
  const authorization =
    typeof request.headers.authorization === 'string' ? request.headers.authorization : undefined;
  if (url.pathname === '/api/published' && request.method === 'GET') {
    return send(200, await runtime.listPublished());
  }
  if (url.pathname === '/api/published/openapi.json' && request.method === 'GET') {
    const origin = `http://${request.headers.host ?? '127.0.0.1:3001'}`;
    return send(200, await runtime.publishedOpenApiSpec(origin));
  }
  const catalog = url.pathname === '/api/published/mcp';
  if (request.method === 'POST' && (catalog || (parts[3] === 'mcp' && parts.length === 4))) {
    const payload = await body();
    const slug = catalog ? null : decodeURIComponent(parts[2]);
    const result = await runtime.handlePublishedMcp(slug, payload, authorization);
    if (result.kind === 'accepted') {
      response.writeHead(202).end();
      return true;
    }
    return send(200, result.body);
  }
  if (parts.length === 3 && request.method === 'PUT') {
    const data = await body();
    const workflowId = requiredString(data, 'workflowId', 'Укажите идентификатор графа (workflowId).');
    const pinnedRevision =
      data['pinnedRevision'] == null ? null : (optionalNumber(data, 'pinnedRevision') ?? -1);
    const triggerOperator = optionalString(data, 'triggerOperator') as ConditionOperator | undefined;
    return send(
      200,
      await runtime.publishWorkflow({
        slug: decodeURIComponent(parts[2]),
        workflowId,
        pinnedRevision,
        ...optionalFields(data, 'boolean', 'requireAuth', 'rotateToken', 'enabled'),
        ...(triggerOperator !== undefined ? { triggerOperator } : {}),
        ...optionalFields(data, 'string', 'triggerValue', 'inputTemplate'),
      }),
    );
  }
  if (parts.length === 3 && request.method === 'DELETE') {
    await drain();
    await runtime.unpublishWorkflow(decodeURIComponent(parts[2]));
    return send(200, { ok: true });
  }
  if (parts[3] === 'runs' && parts.length === 5 && request.method === 'GET') {
    return send(
      200,
      await runtime.getPublishedRun(
        decodeURIComponent(parts[2]),
        decodeURIComponent(parts[4]),
        authorization,
      ),
    );
  }
  if (parts.length !== 4 || request.method !== 'POST') return false;
  if (parts[3] === 'stream') {
    const data = await body();
    const input = requiredString(data, 'input', 'Укажите входной текст (input).');
    const requestId = optionalString(data, 'requestId', 'Некорректный requestId.');
    const stream = await runtime.streamPublished(decodeURIComponent(parts[2]), {
      input,
      ...(requestId !== undefined ? { requestId } : {}),
      authorization,
    });
    streamPublishedSse(response, stream);
    return true;
  }
  if (parts[3] === 'run') {
    const data = await body();
    const input = optionalString(data, 'input');
    if (input === undefined && data['payload'] === undefined) {
      throw new ApiError(400, 'Укажите входной текст (input) или payload.');
    }
    const requestId = optionalString(data, 'requestId', 'Некорректный requestId.');
    const res = await runtime.invokePublished(decodeURIComponent(parts[2]), {
      ...(input !== undefined ? { input } : {}),
      ...(data['payload'] !== undefined ? { payload: data['payload'] } : {}),
      ...(requestId !== undefined ? { requestId } : {}),
      async: data['async'] === true,
      authorization,
    });
    return send(res.statusCode, res.body);
  }
  return false;
}
