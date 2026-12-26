import type { CompactionStrategy, SessionJson } from '../../shared/session.js';
import { ApiError } from '../errors.js';
import {
  isRecord,
  optionalFields,
  optionalString,
  requiredId,
  requiredInteger,
  requiredNumber,
  requiredRunInput,
  requiredString,
} from '../http-fields.js';
import { streamSse } from '../http-sse.js';
import type { RouteContext } from '../http-support.js';

function readTurn(data: Record<string, unknown>) {
  const input = requiredRunInput(data, 'Укажите входной текст хода сессии до 20 000 символов.');
  const requestId =
    data['requestId'] === undefined ? undefined : requiredId(data, 'requestId', 'Некорректный requestId.');
  const revision =
    data['revision'] === undefined
      ? undefined
      : requiredInteger(data, 'revision', 'Некорректная версия графа.');
  return {
    input,
    ...optionalFields(data, 'string', 'workflowId'),
    ...(revision !== undefined ? { revision } : {}),
    ...(requestId !== undefined ? { requestId } : {}),
  };
}

async function handleSessionPost({
  runtime,
  parts,
  body,
  optionalBody,
  send,
}: RouteContext): Promise<boolean> {
  const { sessions } = runtime;
  const sessionId = parts[2];
  const action = parts[3];
  if (action === 'turns') {
    return send(201, await runtime.startSessionTurn(sessionId, readTurn(await body())));
  }
  if (action === 'steer' || action === 'messages') {
    const data = await body();
    const content = requiredString(data, 'content', 'Укажите текст сообщения.');
    const mode =
      data['mode'] !== undefined
        ? (data['mode'] as 'steer' | 'followUp' | 'reject')
        : action === 'steer'
          ? 'steer'
          : 'followUp';
    const requestId = optionalString(data, 'requestId');
    return send(
      202,
      await sessions.submitMessage(sessionId, { content, mode, ...(requestId ? { requestId } : {}) }),
    );
  }
  if (action === 'continue') {
    await optionalBody();
    return send(202, await sessions.continueRun(sessionId));
  }
  if (action === 'abort') {
    await optionalBody();
    return send(200, await sessions.abort(sessionId));
  }
  if (action === 'reset') {
    const handoff = optionalString(await optionalBody(), 'handoff');
    await runtime.endWorldviewSession(sessionId).catch(() => undefined);
    return send(200, await sessions.reset(sessionId, handoff));
  }
  if (action === 'fork') {
    const data = await body();
    const at = requiredNumber(data, 'at', 'Укажите номер записи (at) для форка.');
    const compactionStrategy = optionalString(data, 'compactionStrategy') as CompactionStrategy | undefined;
    return send(
      201,
      await sessions.fork(sessionId, {
        at,
        ...optionalFields(data, 'string', 'title', 'workflowId'),
        ...(compactionStrategy !== undefined ? { compactionStrategy } : {}),
        ...optionalFields(data, 'string', 'compactionWorkflowId'),
      }),
    );
  }
  if (action === 'compact') {
    const data = await optionalBody();
    const strategy = optionalString(data, 'strategy') as CompactionStrategy | undefined;
    return send(
      200,
      await sessions.compact(sessionId, {
        ...optionalFields(data, 'string', 'instructions'),
        ...(strategy !== undefined ? { strategy } : {}),
        ...optionalFields(data, 'string', 'compactionWorkflowId'),
      }),
    );
  }
  if (action === 'tool-decision') {
    const data = await body();
    const message = 'Укажите approvalId и decision.';
    const args = data['args'];
    return send(
      200,
      await sessions.decideTool(sessionId, {
        approvalId: requiredString(data, 'approvalId', message),
        decision: requiredString(data, 'decision', message) as 'allow' | 'allow_session' | 'deny',
        ...(isRecord(args) ? { args: args as Record<string, SessionJson> } : {}),
        ...optionalFields(data, 'string', 'reason'),
      }),
    );
  }
  return false;
}

export async function handleSessionsRoutes(context: RouteContext): Promise<boolean> {
  const { request, response, runtime, parts, url, body, drain, send } = context;
  if (parts[1] !== 'sessions') return false;
  const { sessions } = runtime;
  if (url.pathname === '/api/sessions') {
    if (request.method === 'GET') return send(200, await sessions.list());
    if (request.method === 'POST') return send(201, await sessions.create(await body()));
  }
  const sessionId = parts[2];
  if (parts.length === 3) {
    if (request.method === 'GET') return send(200, await sessions.get(sessionId));
    if (request.method === 'PATCH') return send(200, await sessions.update(sessionId, await body()));
    if (request.method === 'DELETE') {
      await drain();
      await sessions.remove(sessionId);
      return send(200, { ok: true });
    }
  }
  if (parts.length === 5 && request.method === 'POST') {
    if (parts[3] === 'worldview' && parts[4] === 'end') {
      await drain();
      return send(200, await runtime.endWorldviewSession(sessionId));
    }
    if (parts[3] === 'context' && parts[4] === 'edit') {
      const data = await body();
      const message = 'Укажите target EntryId и action (omit | replace).';
      return send(
        200,
        await sessions.editContext(sessionId, {
          target: requiredNumber(data, 'target', message),
          action: requiredString(data, 'action', message) as 'omit' | 'replace',
          ...optionalFields(data, 'string', 'text'),
        }),
      );
    }
  }
  if (parts.length !== 4) return false;
  if (request.method === 'POST') return handleSessionPost(context);
  if (request.method !== 'GET') return false;
  if (parts[3] === 'worldview') return send(200, await runtime.worldviewSessionState(sessionId));
  if (parts[3] === 'context') return send(200, await sessions.context(sessionId));
  if (parts[3] === 'export-ts') return send(200, await runtime.exportSessionExtension(sessionId));
  if (parts[3] === 'compare') {
    const other = url.searchParams.get('other')?.trim() ?? '';
    if (!other) throw new ApiError(400, 'Укажите идентификатор второй ветки (other).');
    return send(200, await sessions.compare(sessionId, other));
  }
  if (parts[3] === 'events') {
    streamSse(response, await sessions.watch(sessionId));
    return true;
  }
  return false;
}
