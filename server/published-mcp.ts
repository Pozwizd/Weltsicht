import type { PublishedRunResponse } from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { tr } from './locale.js';

export type PublishedMcpDescriptor = {
  slug: string;
  title: string;
  pinnedRevision: number | null;
  requireAuth: boolean;
};

export type PublishedMcpResult = { kind: 'accepted' } | { kind: 'json'; body: Record<string, unknown> };

export type PublishedMcpDeps = {
  authorizeSingle: (slug: string, authorization?: string) => Promise<PublishedMcpDescriptor>;
  listAccessible: (authorization?: string) => Promise<PublishedMcpDescriptor[]>;
  invoke: (
    slug: string,
    args: { input?: string; payload?: unknown; authorization?: string },
  ) => Promise<{ statusCode: 200 | 202; body: PublishedRunResponse }>;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function rpcResult(id: string | number | null, result: unknown): PublishedMcpResult {
  return {
    kind: 'json',
    body: { jsonrpc: '2.0', id, result },
  };
}

function rpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): PublishedMcpResult {
  return {
    kind: 'json',
    body: {
      jsonrpc: '2.0',
      id,
      error: {
        code,
        message: tr(message),
        ...(data !== undefined ? { data } : {}),
      },
    },
  };
}

function toMcpTool(ep: PublishedMcpDescriptor) {
  const versionLabel = ep.pinnedRevision ? `v${ep.pinnedRevision}` : tr('актуальная версия');
  return {
    name: ep.slug,
    description: tr(`Запустить опубликованный граф Weltsicht «${ep.title || ep.slug}» (${versionLabel}).`),
    inputSchema: {
      type: 'object',
      properties: {
        input: {
          type: 'string',
          description: tr('Входная задача или запрос для графа-агента.'),
        },
        payload: {
          description: tr('Опциональный JSON-объект события webhook.'),
        },
      },
      required: ['input'],
    },
  };
}

export async function handlePublishedMcpRequest(
  input: { slug: string | null; payload: unknown; authorization?: string },
  deps: PublishedMcpDeps,
): Promise<PublishedMcpResult> {
  const authorizedSingle =
    input.slug !== null ? await deps.authorizeSingle(input.slug, input.authorization) : null;

  if (!isPlainObject(input.payload)) {
    return rpcError(null, -32600, 'Ожидался корректный JSON-RPC 2.0 запрос.');
  }

  const rawId = input.payload['id'];
  const id = typeof rawId === 'string' || typeof rawId === 'number' || rawId === null ? rawId : undefined;
  const method = input.payload['method'];

  if (input.payload['jsonrpc'] !== '2.0' || typeof method !== 'string' || !method.trim()) {
    return rpcError(id ?? null, -32600, 'Ожидался JSON-RPC 2.0 запрос с полем method.');
  }

  if (id === undefined) {
    return { kind: 'accepted' };
  }

  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: {
        name: authorizedSingle ? `weltsicht-${authorizedSingle.slug}` : 'weltsicht-published',
        version: '0.9.0',
      },
    });
  }

  if (method === 'ping') {
    return rpcResult(id, {});
  }

  if (method === 'tools/list') {
    const endpoints = authorizedSingle ? [authorizedSingle] : await deps.listAccessible(input.authorization);
    return rpcResult(id, {
      tools: endpoints.map(toMcpTool),
    });
  }

  if (method === 'tools/call') {
    const params = input.payload['params'];
    if (!isPlainObject(params) || typeof params['name'] !== 'string' || !params['name'].trim()) {
      return rpcError(id, -32602, 'Укажите имя инструмента в params.name.');
    }
    const toolName = params['name'].trim().toLowerCase();
    if (authorizedSingle && toolName !== authorizedSingle.slug) {
      return rpcError(
        id,
        -32602,
        `Инструмент «${toolName}» не найден на этом MCP endpoint (доступен «${authorizedSingle.slug}»).`,
      );
    }
    const rawArgs = params['arguments'] ?? {};
    if (!isPlainObject(rawArgs)) {
      return rpcError(id, -32602, 'Параметр arguments должен быть JSON-объектом.');
    }
    const hasInput = typeof rawArgs['input'] === 'string';
    const hasPayload = rawArgs['payload'] !== undefined;
    if (!hasInput && !hasPayload) {
      return rpcError(id, -32602, 'Укажите строковый параметр arguments.input или arguments.payload.');
    }

    try {
      const invoked = await deps.invoke(toolName, {
        ...(hasInput ? { input: rawArgs['input'] as string } : {}),
        ...(hasPayload ? { payload: rawArgs['payload'] } : {}),
        authorization: input.authorization,
      });
      const body = invoked.body;
      if (body.skipped) {
        return rpcResult(id, {
          content: [
            { type: 'text', text: body.skipReason || tr('Событие отфильтровано webhook-триггером.') },
          ],
          isError: false,
        });
      }
      if (body.status === 'completed') {
        return rpcResult(id, {
          content: [{ type: 'text', text: body.output || tr('(пустой результат)') }],
          isError: false,
        });
      }
      return rpcResult(id, {
        content: [
          {
            type: 'text',
            text: body.error || tr(`Опубликованный граф завершился со статусом ${body.status}.`),
          },
        ],
        isError: true,
      });
    } catch (error) {
      if (error instanceof ApiError && (error.status === 400 || error.status === 422)) {
        return rpcResult(id, {
          content: [{ type: 'text', text: error.message }],
          isError: true,
        });
      }
      throw error;
    }
  }

  return rpcError(id, -32601, `Метод MCP не поддерживается: ${method}`);
}
