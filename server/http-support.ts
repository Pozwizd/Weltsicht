import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from './errors.js';
import { isRecord } from './http-fields.js';
import type { openRuntime } from './runtime.js';

export type Runtime = Awaited<ReturnType<typeof openRuntime>>;
export type RouteContext = {
  runtime: Runtime;
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  parts: string[];
  body: () => Promise<Record<string, unknown>>;
  optionalBody: () => Promise<Record<string, unknown>>;
  drain: () => Promise<string>;
  send: (status: number, value: unknown) => true;
};

export async function readBody(request: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 5_000_000) throw new ApiError(413, 'Файл превышает 5 МБ.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

export async function readJsonBody(
  request: IncomingMessage,
  allowEmpty = false,
): Promise<Record<string, unknown>> {
  if (!request.headers['content-type']?.includes('application/json'))
    throw new ApiError(415, 'Ожидался application/json.');
  let raw = await readBody(request);
  if (allowEmpty) {
    raw = raw.trim();
    if (!raw) return {};
  }
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data)) throw new Error();
    return data;
  } catch {
    throw new ApiError(400, 'Некорректный JSON.');
  }
}

export function send(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(value));
}
