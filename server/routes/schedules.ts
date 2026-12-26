import type { ConditionOperator } from '../../shared/workflow.js';
import { optionalFields, optionalString, requiredNumber, requiredString } from '../http-fields.js';
import type { RouteContext } from '../http-support.js';

function readSchedule(data: Record<string, unknown>) {
  const message = 'Укажите workflowId и входную задачу (input).';
  const stopOutputOperator = optionalString(data, 'stopOutputOperator') as ConditionOperator | undefined;
  return {
    workflowId: requiredString(data, 'workflowId', message),
    input: requiredString(data, 'input', message),
    intervalMinutes: requiredNumber(data, 'intervalMinutes', 'Укажите числовой интервал (intervalMinutes).'),
    ...optionalFields(data, 'boolean', 'enabled'),
    ...(Array.isArray(data['activeDays']) ? { activeDays: data['activeDays'] as number[] } : {}),
    ...optionalFields(
      data,
      'number',
      'windowStartHour',
      'windowEndHour',
      'maxRuns',
      'stopOnConsecutiveFailures',
    ),
    ...(stopOutputOperator !== undefined ? { stopOutputOperator } : {}),
    ...optionalFields(data, 'string', 'stopWhenOutputMatches'),
  };
}

export async function handleSchedulesRoutes({
  request,
  runtime,
  parts,
  url,
  body,
  optionalBody,
  drain,
  send,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'schedules') return false;
  if (url.pathname === '/api/schedules') {
    if (request.method === 'GET') {
      const wfId = url.searchParams.get('workflowId')?.trim() || undefined;
      return send(200, await runtime.listSchedules(wfId));
    }
    if (request.method === 'POST') return send(201, await runtime.saveSchedule(readSchedule(await body())));
  }
  if (parts.length === 3) {
    const id = decodeURIComponent(parts[2]);
    if (request.method === 'PUT')
      return send(200, await runtime.saveSchedule({ id, ...readSchedule(await body()) }));
    if (request.method === 'DELETE') {
      await drain();
      await runtime.deleteSchedule(id);
      return send(200, { ok: true });
    }
  }
  if (parts[3] === 'run' && parts.length === 4 && request.method === 'POST') {
    await optionalBody();
    return send(200, await runtime.triggerSchedule(decodeURIComponent(parts[2])));
  }
  return false;
}
