import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  EXTERNAL_MEMORY_BACKENDS,
  type ExternalMemoryBackend,
  type MemoryConnectionStatus,
} from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { type LookupFn, validatePublicHttpsUrl } from './tools.js';

export type StoredMemoryConnection = {
  id: string;
  backend: ExternalMemoryBackend;
  url: string;
  namespace: string;
  secret?: string;
};

const CONNECTION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export async function validateMemoryConnectionUrl(
  backend: ExternalMemoryBackend,
  rawUrl: string,
  lookup?: LookupFn,
): Promise<string> {
  const trimmed = rawUrl.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('Некорректный URL подключения памяти.');
  }
  if (isPostgresDsn(trimmed)) {
    throw new Error('Прямое подключение к PostgreSQL не поддерживается. Укажите адрес HTTP-шлюза.');
  }
  if (url.username || url.password) {
    throw new Error('HTTP(S) URL подключения памяти не должен содержать учётные данные.');
  }
  if (url.protocol === 'http:') {
    if (!isLoopbackHost(url.hostname)) {
      throw new Error('HTTP для подключения памяти разрешён только на 127.0.0.1 или localhost.');
    }
    return url.toString().replace(/\/$/, '');
  }
  if (url.protocol === 'https:') {
    if (!isLoopbackHost(url.hostname)) {
      await validatePublicHttpsUrl(url.toString(), lookup);
    }
    return url.toString().replace(/\/$/, '');
  }
  throw new Error('Поддерживаются только HTTPS или локальный HTTP (127.0.0.1/localhost) HTTP-шлюза памяти.');
}

/** Direct PostgreSQL DSNs were accepted by earlier versions but never worked: memory is reached over HTTP(S). */
export function isPostgresDsn(rawUrl: string): boolean {
  return /^postgres(?:ql)?:\/\//i.test(rawUrl.trim());
}

function parseConfigFile(rawText: string): Record<string, StoredMemoryConnection> {
  const parsed: unknown = JSON.parse(rawText);
  if (!isPlainObject(parsed)) throw new Error('Конфигурация подключений памяти должна быть JSON-объектом.');
  const rawMap = parsed['connections'];
  if (rawMap === undefined) return {};
  if (!isPlainObject(rawMap)) throw new Error('Поле connections должно быть объектом.');
  const result: Record<string, StoredMemoryConnection> = {};
  for (const [id, entry] of Object.entries(rawMap)) {
    if (!CONNECTION_ID_PATTERN.test(id)) throw new Error(`Недопустимый ID подключения памяти: ${id}`);
    if (!isPlainObject(entry) || typeof entry['url'] !== 'string') {
      throw new Error(`Некорректное описание подключения памяти «${id}».`);
    }
    const backend = entry['backend'];
    if (typeof backend !== 'string' || !(EXTERNAL_MEMORY_BACKENDS as readonly string[]).includes(backend)) {
      throw new Error(`Неизвестный backend памяти для «${id}».`);
    }
    const namespace = typeof entry['namespace'] === 'string' ? entry['namespace'].slice(0, 120) : '';
    const secret = typeof entry['secret'] === 'string' && entry['secret'] ? entry['secret'] : undefined;
    result[id] = {
      id,
      backend: backend as ExternalMemoryBackend,
      url: entry['url'],
      namespace,
      ...(secret ? { secret } : {}),
    };
  }
  return result;
}

export function createMemoryConnectionStore(configPath: string, options?: { lookupImpl?: LookupFn }) {
  let connections: Record<string, StoredMemoryConnection> = {};

  const toStatus = (item: StoredMemoryConnection): MemoryConnectionStatus => ({
    id: item.id,
    backend: item.backend,
    url: item.url,
    namespace: item.namespace,
    hasSecret: Boolean(item.secret),
    configured: Boolean(item.url) && !isPostgresDsn(item.url),
  });

  const writeConfigFile = async (next: Record<string, StoredMemoryConnection>): Promise<void> => {
    const dir = dirname(configPath);
    await mkdir(dir, { recursive: true });
    const tmp = `${configPath}.${crypto.randomUUID()}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ connections: next }, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    try {
      await rename(tmp, configPath);
      if (process.platform !== 'win32') await chmod(configPath, 0o600).catch(() => undefined);
    } finally {
      await rm(tmp, { force: true }).catch(() => undefined);
    }
  };

  const reload = async (): Promise<MemoryConnectionStatus[]> => {
    let rawText: string | null = null;
    try {
      rawText = await readFile(configPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        connections = {};
        return [];
      }
      throw error;
    }
    connections = parseConfigFile(rawText);
    return status();
  };

  const status = (): MemoryConnectionStatus[] =>
    Object.values(connections)
      .map(toStatus)
      .sort((a, b) => a.id.localeCompare(b.id));

  const getConfig = (id: string): StoredMemoryConnection | undefined => {
    const item = connections[id];
    return item ? { ...item } : undefined;
  };

  const save = async (
    rawId: string,
    input: { backend: unknown; url: string; namespace?: string; secret?: string },
  ): Promise<MemoryConnectionStatus[]> => {
    const id = rawId.trim();
    if (!CONNECTION_ID_PATTERN.test(id)) {
      throw new ApiError(400, 'ID подключения памяти: используйте 1–80 символов [a-zA-Z0-9_-].');
    }
    if (
      typeof input.backend !== 'string' ||
      !(EXTERNAL_MEMORY_BACKENDS as readonly string[]).includes(input.backend)
    ) {
      throw new ApiError(400, 'Укажите корректный внешний backend памяти.');
    }
    const backend = input.backend as ExternalMemoryBackend;
    if (typeof input.url !== 'string' || !input.url.trim() || input.url.length > 500) {
      throw new ApiError(400, 'Укажите URL или DSN подключения (до 500 символов).');
    }
    let safeUrl: string;
    try {
      safeUrl = await validateMemoryConnectionUrl(backend, input.url, options?.lookupImpl);
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный URL подключения.');
    }
    const existing = connections[id];
    if (!existing && Object.keys(connections).length >= 30) {
      throw new ApiError(422, 'Достигнут лимит 30 подключений памяти.');
    }
    const namespace =
      input.namespace !== undefined
        ? String(input.namespace).trim().slice(0, 120)
        : (existing?.namespace ?? '');
    const secret =
      input.secret !== undefined ? (input.secret.trim() ? input.secret.trim() : undefined) : existing?.secret;

    const next = {
      ...connections,
      [id]: {
        id,
        backend,
        url: safeUrl,
        namespace,
        ...(secret ? { secret } : {}),
      },
    };
    await writeConfigFile(next);
    connections = next;
    return status();
  };

  const remove = async (rawId: string): Promise<MemoryConnectionStatus[]> => {
    const id = rawId.trim();
    if (!CONNECTION_ID_PATTERN.test(id)) throw new ApiError(400, 'Некорректный ID подключения памяти.');
    if (!connections[id]) throw new ApiError(404, `Подключение памяти «${id}» не найдено.`);
    const next = { ...connections };
    delete next[id];
    await writeConfigFile(next);
    connections = next;
    return status();
  };

  return { reload, status, getConfig, save, remove };
}
