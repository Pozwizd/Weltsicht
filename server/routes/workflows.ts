import { isValidProviderId, parseDiagram } from '../../shared/workflow.js';
import { ApiError } from '../errors.js';
import { isRecord, optionalNumber, optionalString, requiredInteger, requiredString } from '../http-fields.js';
import type { RouteContext } from '../http-support.js';

function readModelOverride(value: unknown) {
  if (value === undefined || value === null) return undefined;
  const message = 'Некорректное поле modelOverride.';
  if (!isRecord(value)) throw new ApiError(400, message);
  return {
    provider: requiredString(value, 'provider', message),
    model: requiredString(value, 'model', message),
  };
}

export async function handleWorkflowsRoutes({
  request,
  runtime,
  parts,
  url,
  body,
  optionalBody,
  drain,
  send,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'workflows') return false;
  if (request.method === 'GET' && url.pathname === '/api/workflows') return send(200, await runtime.list());
  if (request.method === 'POST' && url.pathname === '/api/workflows/draft') {
    const data = await body();
    const prompt = requiredString(data, 'prompt', 'Опишите задачу текстом.');
    const provider = optionalString(data, 'provider', 'Неизвестный провайдер.');
    if (provider !== undefined && !isValidProviderId(provider))
      throw new ApiError(400, 'Неизвестный провайдер.');
    const model = optionalString(data, 'model', 'Некорректная модель.')?.trim();
    return send(
      200,
      await runtime.generateDraft({
        prompt,
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
      }),
    );
  }
  const workflowId = parts[2];
  if (parts.length === 3 && request.method === 'DELETE') {
    await drain();
    await runtime.deleteWorkflow(workflowId);
    return send(200, { ok: true });
  }
  if (parts.length === 3 && request.method === 'PUT') {
    const data = await body();
    let workflow;
    try {
      workflow = parseDiagram(data['workflow']);
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный граф.');
    }
    const message = 'Некорректная версия или идентификатор графа.';
    const revision = requiredInteger(data, 'revision', message);
    if (workflow.id !== workflowId || revision < 0) throw new ApiError(400, message);
    return send(200, await runtime.save(workflow, revision));
  }
  if (parts[3] === 'revisions' && parts.length === 4 && request.method === 'GET') {
    return send(200, await runtime.listRevisions(workflowId));
  }
  if (parts[3] === 'preflight' && parts.length === 4 && request.method === 'GET') {
    return send(200, await runtime.preflightWorkflow(workflowId));
  }
  if (parts[3] === 'revisions' && parts[5] === 'restore' && parts.length === 6 && request.method === 'POST') {
    const targetRevision = Number(parts[4]);
    if (!Number.isSafeInteger(targetRevision) || targetRevision <= 0)
      throw new ApiError(400, 'Некорректный номер версии графа.');
    const data = await optionalBody();
    const expectedRevision = optionalNumber(data, 'expectedRevision');
    return send(
      200,
      await runtime.restoreRevision(
        workflowId,
        targetRevision,
        Number.isSafeInteger(expectedRevision) ? expectedRevision : undefined,
      ),
    );
  }
  if (parts[3] === 'evals' && parts.length === 4) {
    if (request.method === 'GET') return send(200, await runtime.getEvals(workflowId));
    if (request.method === 'PUT') {
      const data = await body();
      if (!Array.isArray(data['cases'])) throw new ApiError(400, 'Ожидался массив cases.');
      return send(200, await runtime.saveEvals(workflowId, data['cases']));
    }
  }
  if (parts[3] === 'evals' && parts[4] === 'run' && parts.length === 5 && request.method === 'POST') {
    const data = await body();
    const message = 'Укажите сохранённую версию графа.';
    const revision = requiredInteger(data, 'revision', message);
    if (revision < 1) throw new ApiError(400, message);
    const modelOverride = readModelOverride(data['modelOverride']);
    return send(
      200,
      await runtime.runEvals(workflowId, revision, modelOverride ? { modelOverride } : undefined),
    );
  }
  return false;
}
