import { ApiError } from '../errors.js';
import {
  optionalString,
  requiredId,
  requiredInteger,
  requiredRunInput,
  requiredString,
} from '../http-fields.js';
import { streamSse } from '../http-sse.js';
import type { RouteContext } from '../http-support.js';

export async function handleRunsRoutes({
  request,
  response,
  runtime,
  parts,
  body,
  optionalBody,
  send,
}: RouteContext): Promise<boolean> {
  if (parts[1] === 'workflows' && parts[3] === 'runs' && parts.length === 4) {
    if (request.method === 'GET') return send(200, await runtime.runs(parts[2]));
    if (request.method === 'POST') {
      const data = await body();
      const message = 'Укажите задачу, версию графа и уникальный requestId.';
      const input = requiredRunInput(data, message);
      const requestId = requiredId(data, 'requestId', message);
      const revision = requiredInteger(data, 'revision', message);
      return send(201, await runtime.start(parts[2], revision, input, requestId));
    }
  }
  if (parts[1] !== 'runs') return false;
  const runId = parts[2];
  if (parts.length === 3 && request.method === 'GET') return send(200, await runtime.run(runId));
  if (parts.length !== 4) return false;
  if (parts[3] === 'replay' && request.method === 'POST') {
    const data = await body();
    const message = 'Укажите шаг, версию и requestId повтора.';
    const nodeId = requiredId(data, 'nodeId', message);
    const requestId = requiredId(data, 'requestId', message);
    const revision = requiredInteger(data, 'revision', message);
    const parent = await runtime.run(runId);
    return send(
      201,
      await runtime.start(parent.workflowId, revision, parent.input, requestId, {
        runId: parent.id,
        nodeId,
      }),
    );
  }
  if (parts[3] === 'answer' && request.method === 'POST') {
    const data = await body();
    const message = 'Укажите запрос, решение и комментарий.';
    const requestId = requiredString(data, 'requestId', message);
    if (!['true', 'false'].includes(String(data['answer']))) throw new ApiError(400, message);
    const note = requiredString(data, 'note', message);
    const output = optionalString(data, 'output', message);
    await runtime.answer(runId, requestId, data['answer'] as 'true' | 'false', note, output);
    return send(200, await runtime.run(runId));
  }
  if (parts[3] === 'stop' && request.method === 'POST') {
    await optionalBody();
    await runtime.stop(runId);
    return send(200, { ok: true });
  }
  if (parts[3] === 'events' && request.method === 'GET') {
    streamSse(response, await runtime.watch(runId));
    return true;
  }
  return false;
}
