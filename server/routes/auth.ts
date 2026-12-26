import { isValidProviderId } from '../../shared/workflow.js';
import { ApiError } from '../errors.js';
import { requiredString } from '../http-fields.js';
import type { RouteContext } from '../http-support.js';

export async function handleAuthRoutes({
  request,
  runtime,
  parts,
  body,
  optionalBody,
  send,
}: RouteContext): Promise<boolean> {
  if (parts[1] !== 'auth' || parts.length < 3 || parts.length > 4) return false;
  const providerId = decodeURIComponent(parts[2]);
  if (!isValidProviderId(providerId)) throw new ApiError(404, 'Неизвестный провайдер.');
  const auth = runtime.providerAuth;
  if (parts.length === 3 && request.method === 'GET') return send(200, await auth.status(providerId));
  if (parts.length !== 4 || request.method !== 'POST') return false;
  if (parts[3] === 'login') {
    await optionalBody();
    return send(202, auth.begin(providerId));
  }
  if (parts[3] === 'answer') {
    const data = await body();
    const message = 'Некорректный ответ авторизации.';
    auth.answer(
      providerId,
      requiredString(data, 'id', message),
      requiredString(data, 'promptId', message),
      requiredString(data, 'value', message),
    );
    return send(200, { ok: true });
  }
  if (parts[3] === 'cancel') {
    const id = requiredString(await body(), 'id', 'Не указан вход для отмены.');
    return send(200, await auth.cancel(providerId, id));
  }
  if (parts[3] === 'logout') {
    await optionalBody();
    return send(200, await auth.logout(providerId));
  }
  if (parts[3] === 'api-key') {
    const apiKey = requiredString(await body(), 'apiKey', 'Укажите API-ключ.');
    return send(200, await auth.setApiKey(providerId, apiKey));
  }
  return false;
}
