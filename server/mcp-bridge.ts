import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { unsafe } from '@earendil-works/pi-schema';
import { defineExtension, defineTool } from '@earendil-works/pi-durable';
import type { Registry, ToolRegistration } from '@earendil-works/pi-durable';
import type { McpServerStatus } from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { tr } from './locale.js';
import { validatePublicHttpsUrl } from './tools.js';

const MCP_EXTENSION_NAME = 'weltsicht-mcp';
const MCP_EXTENSION_PREFIX = 'weltsicht-mcp:';
const SERVER_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,40}$/;

type RawServerConfig = {
  url: string;
  headers: Record<string, string>;
};

type McpToolDescriptor = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

async function validateMcpUrl(rawUrl: string): Promise<string> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('Некорректный URL MCP-сервера.');
  }
  if (url.username || url.password) {
    throw new Error('URL MCP-сервера не должен содержать учётные данные.');
  }
  if (url.protocol === 'http:') {
    if (!isLoopbackHost(url.hostname)) {
      throw new Error('HTTP для MCP разрешён только для локального адреса (127.0.0.1 или localhost).');
    }
    return url.toString();
  }
  if (url.protocol === 'https:') {
    if (!isLoopbackHost(url.hostname)) {
      await validatePublicHttpsUrl(url.toString());
    }
    return url.toString();
  }
  throw new Error('Поддерживаются только HTTPS или локальные HTTP MCP-серверы.');
}

async function parseMcpResponse(response: Response, expectedId?: number): Promise<Record<string, unknown>> {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (contentType.includes('text/event-stream')) {
    const raw = await response.text();
    let fallback: Record<string, unknown> | null = null;
    for (const block of raw.split(/\r?\n\r?\n/)) {
      const dataLines = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .filter((line) => line && line !== '[DONE]');
      if (!dataLines.length) continue;
      const parsed: unknown = JSON.parse(dataLines.join('\n'));
      if (isPlainObject(parsed)) {
        fallback = parsed;
        if (expectedId !== undefined && parsed['id'] === expectedId) return parsed;
      }
    }
    if (fallback) return fallback;
    throw new Error('Пустой SSE-ответ MCP-сервера.');
  }
  const parsed: unknown = await response.json();
  if (!isPlainObject(parsed)) throw new Error('Некорректный JSON-RPC ответ MCP-сервера.');
  return parsed;
}

async function rpcCall(
  url: string,
  headers: Record<string, string>,
  sessionState: { id?: string },
  payload: Record<string, unknown>,
  timeoutMs: number,
  isNotification = false,
): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
      ...(sessionState.id ? { 'mcp-session-id': sessionState.id } : {}),
    },
    body: JSON.stringify(payload),
  });
  const nextSession = response.headers.get('mcp-session-id')?.trim();
  if (nextSession) sessionState.id = nextSession;

  if (isNotification && (response.status === 202 || response.status === 204)) {
    await response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`MCP HTTP ${response.status} ${response.statusText}`.trim());
  }
  const textLen = response.headers.get('content-length');
  if (isNotification && textLen === '0') {
    await response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  const expectedId = typeof payload['id'] === 'number' ? payload['id'] : undefined;
  const rpc = await parseMcpResponse(response, expectedId);
  if (rpc['error']) {
    const errObj = isPlainObject(rpc['error']) ? rpc['error'] : null;
    const message =
      typeof errObj?.['message'] === 'string' ? errObj['message'] : JSON.stringify(rpc['error']);
    throw new Error(message);
  }
  return rpc['result'];
}

function renderMcpContent(result: unknown): { text: string; isError: boolean } {
  if (!isPlainObject(result)) {
    return { text: String(result ?? ''), isError: false };
  }
  const isError = result['isError'] === true;
  const content = Array.isArray(result['content']) ? result['content'] : [];
  if (!content.length) {
    return { text: JSON.stringify(result), isError };
  }
  const parts = content.map((item) => {
    if (isPlainObject(item) && item['type'] === 'text' && typeof item['text'] === 'string') {
      return item['text'];
    }
    return JSON.stringify(item);
  });
  return { text: parts.join('\n'), isError };
}

function parseServerConfigFile(rawText: string): Record<string, RawServerConfig> {
  const parsed: unknown = JSON.parse(rawText);
  if (!isPlainObject(parsed)) throw new Error('Конфигурация MCP должна быть JSON-объектом.');
  const rawServers = parsed['servers'];
  if (rawServers === undefined) return {};
  if (!isPlainObject(rawServers)) throw new Error('Поле servers в конфигурации MCP должно быть объектом.');
  const out: Record<string, RawServerConfig> = {};
  for (const [name, entry] of Object.entries(rawServers)) {
    if (!SERVER_NAME_PATTERN.test(name)) {
      throw new Error(`Недопустимое имя MCP-сервера: ${name}`);
    }
    if (!isPlainObject(entry) || typeof entry['url'] !== 'string') {
      throw new Error(`Некорректное описание MCP-сервера «${name}».`);
    }
    const headers: Record<string, string> = {};
    if (entry['headers'] !== undefined) {
      if (!isPlainObject(entry['headers'])) {
        throw new Error(`Некорректные headers для MCP-сервера «${name}».`);
      }
      for (const [key, val] of Object.entries(entry['headers'])) {
        if (typeof val === 'string') headers[key] = val;
      }
    }
    out[name] = { url: entry['url'], headers };
  }
  return out;
}

export function createMcpBridge(configPath: string, registry: Registry) {
  let latestStatus: McpServerStatus[] = [];
  const installedExtensions = new Set<string>();

  const uninstallAll = () => {
    registry.uninstall({ name: MCP_EXTENSION_NAME });
    for (const extName of installedExtensions) {
      registry.uninstall({ name: extName });
    }
    installedExtensions.clear();
  };

  const connectServer = async (
    name: string,
    cfg: RawServerConfig,
    existingNames: Set<string>,
  ): Promise<{ status: McpServerStatus; tools: ToolRegistration[] }> => {
    let safeUrl = cfg.url;
    try {
      safeUrl = await validateMcpUrl(cfg.url);
      const sessionState: { id?: string } = {};
      await rpcCall(
        safeUrl,
        cfg.headers,
        sessionState,
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'weltsicht', version: '0.1.0' },
          },
        },
        10_000,
      );
      await rpcCall(
        safeUrl,
        cfg.headers,
        sessionState,
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        5_000,
        true,
      ).catch(() => undefined);

      const listResult = await rpcCall(
        safeUrl,
        cfg.headers,
        sessionState,
        { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
        10_000,
      );
      const rawTools =
        isPlainObject(listResult) && Array.isArray(listResult['tools']) ? listResult['tools'] : [];
      const registered: ToolRegistration[] = [];
      const toolNames: string[] = [];
      let rpcCounter = 10;

      for (const item of rawTools.slice(0, 150)) {
        if (!isPlainObject(item) || typeof item['name'] !== 'string' || !item['name'].trim()) continue;
        const remoteTool: McpToolDescriptor = {
          name: item['name'].trim(),
          description: typeof item['description'] === 'string' ? item['description'] : undefined,
          inputSchema: isPlainObject(item['inputSchema']) ? item['inputSchema'] : undefined,
        };
        const safeToolPart = remoteTool.name.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const fullName = `mcp__${name}__${safeToolPart}`.slice(0, 120);
        if (existingNames.has(fullName)) continue;
        existingNames.add(fullName);

        const schema = unsafe<Record<string, unknown>>(
          (remoteTool.inputSchema ?? { type: 'object', properties: {} }) as Record<string, unknown>,
        );

        const callServerTool = defineTool({
          name: fullName,
          description: (remoteTool.description || `MCP ${name}: ${remoteTool.name}`).slice(0, 500),
          parameters: schema,
          replay: 'unsafe',
          deferred: true,
          outputLimits: { maxBytes: 32_000, maxLines: 800, retain: 'head' },
          execute: async (args) => {
            try {
              const callId = ++rpcCounter;
              const result = await rpcCall(
                safeUrl,
                cfg.headers,
                sessionState,
                {
                  jsonrpc: '2.0',
                  id: callId,
                  method: 'tools/call',
                  params: { name: remoteTool.name, arguments: isPlainObject(args) ? args : {} },
                },
                20_000,
              );
              const rendered = renderMcpContent(result);
              return {
                isError: rendered.isError,
                output: [{ type: 'text', text: rendered.text }],
              };
            } catch (error) {
              return {
                isError: true,
                output: [
                  {
                    type: 'text',
                    text: error instanceof Error ? error.message : 'Ошибка вызова MCP-инструмента.',
                  },
                ],
              };
            }
          },
        });
        registered.push(callServerTool);
        toolNames.push(fullName);
      }

      return {
        status: {
          name,
          url: safeUrl,
          connected: true,
          toolCount: registered.length,
          tools: toolNames,
          hasHeaders: Object.keys(cfg.headers).length > 0,
        },
        tools: registered,
      };
    } catch (error) {
      return {
        status: {
          name,
          url: safeUrl,
          connected: false,
          toolCount: 0,
          tools: [],
          hasHeaders: Object.keys(cfg.headers).length > 0,
          error: error instanceof Error ? error.message : 'Не удалось подключиться к MCP-серверу.',
        },
        tools: [],
      };
    }
  };

  const reload = async (): Promise<McpServerStatus[]> => {
    let servers: Record<string, RawServerConfig> = {};
    try {
      const raw = await readFile(configPath, 'utf8');
      servers = parseServerConfigFile(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        uninstallAll();
        latestStatus = [];
        return latestStatus;
      }
      latestStatus = [
        {
          name: 'mcp.json',
          url: '',
          connected: false,
          toolCount: 0,
          tools: [],
          error: error instanceof Error ? error.message : 'Ошибка чтения конфигурации MCP.',
        },
      ];
      uninstallAll();
      return latestStatus;
    }

    const existingNames = new Set(
      registry
        .snapshot()
        .tools()
        .filter(
          (entry) =>
            entry.extension.name !== MCP_EXTENSION_NAME &&
            !entry.extension.name.startsWith(MCP_EXTENSION_PREFIX),
        )
        .map((entry) => entry.tool.name),
    );

    uninstallAll();
    const statuses: McpServerStatus[] = [];
    for (const [name, cfg] of Object.entries(servers)) {
      const connected = await connectServer(name, cfg, existingNames);
      statuses.push(connected.status);
      if (connected.tools.length > 0) {
        const extName = `${MCP_EXTENSION_PREFIX}${name}`;
        registry.install(
          defineExtension({
            name: extName,
            namespace: {
              name,
              description: tr(`MCP-сервер ${name} (${connected.tools.length} инстр.)`),
              instructions: tr(`Инструменты MCP-сервера «${name}» (${connected.status.url}).`),
            },
            tools: connected.tools,
          }),
        );
        installedExtensions.add(extName);
      }
    }
    latestStatus = statuses;
    return latestStatus;
  };

  const loadConfigOrEmpty = async (): Promise<Record<string, RawServerConfig>> => {
    try {
      const raw = await readFile(configPath, 'utf8');
      return parseServerConfigFile(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw new ApiError(400, error instanceof Error ? error.message : 'Некорректная конфигурация MCP.');
    }
  };

  const saveConfig = async (servers: Record<string, RawServerConfig>): Promise<void> => {
    await mkdir(dirname(configPath), { recursive: true });
    await writeFile(configPath, `${JSON.stringify({ servers }, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
  };

  const saveServer = async (
    rawName: string,
    input: { url: string; headers?: Record<string, string> },
  ): Promise<McpServerStatus[]> => {
    const name = rawName.trim();
    if (!SERVER_NAME_PATTERN.test(name)) {
      throw new ApiError(400, 'Недопустимое имя MCP-сервера (1–40 символов: латиница, цифры, _ или -).');
    }
    let safeUrl: string;
    try {
      safeUrl = await validateMcpUrl(input.url);
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный URL MCP-сервера.');
    }
    const existing = await loadConfigOrEmpty();
    let headers: Record<string, string>;
    if (input.headers !== undefined) {
      if (!isPlainObject(input.headers)) {
        throw new ApiError(400, 'Поле headers должно быть JSON-объектом.');
      }
      const entries = Object.entries(input.headers);
      if (entries.length > 20) {
        throw new ApiError(400, 'Допускается не более 20 заголовков авторизации.');
      }
      headers = {};
      for (const [k, v] of entries) {
        const key = k.trim();
        if (!key || key.length > 100 || /[\r\n]/.test(key)) {
          throw new ApiError(400, 'Некорректное имя HTTP-заголовка.');
        }
        if (typeof v !== 'string' || v.length > 4000 || /[\r\n]/.test(v)) {
          throw new ApiError(400, 'Некорректное значение HTTP-заголовка.');
        }
        headers[key] = v;
      }
    } else {
      headers = existing[name]?.headers ?? {};
    }
    if (!existing[name] && Object.keys(existing).length >= 30) {
      throw new ApiError(422, 'Достигнут лимит 30 MCP-серверов.');
    }
    existing[name] = { url: safeUrl, headers };
    await saveConfig(existing);
    return reload();
  };

  const removeServer = async (rawName: string): Promise<McpServerStatus[]> => {
    const name = rawName.trim();
    if (!SERVER_NAME_PATTERN.test(name)) {
      throw new ApiError(400, 'Недопустимое имя MCP-сервера.');
    }
    const existing = await loadConfigOrEmpty();
    if (!existing[name]) {
      throw new ApiError(404, 'MCP-сервер не найден.');
    }
    delete existing[name];
    await saveConfig(existing);
    return reload();
  };

  const formatStatus = (items: McpServerStatus[]): McpServerStatus[] =>
    items.map((item) => ({ ...item, ...(item.error ? { error: tr(item.error) } : {}) }));

  return {
    status: () => formatStatus(latestStatus),
    reload,
    saveServer,
    removeServer,
  };
}
