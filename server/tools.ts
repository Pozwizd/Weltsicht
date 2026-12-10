import dns from 'node:dns';
import type { LookupAddress } from 'node:dns';
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { resolve, sep } from 'node:path';
import { defineTool } from '@earendil-works/pi-durable';
import type { ToolRegistration } from '@earendil-works/pi-durable';
import { obj, str } from '@earendil-works/pi-schema';
import type { KnowledgeDocSummary } from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { tr } from './locale.js';

const MAX_KNOWLEDGE_FILES = 100;
const MAX_KNOWLEDGE_BYTES = 500_000;
const MAX_FETCH_BYTES = 65_536;
const SAFE_KNOWLEDGE_NAME = /^[a-zA-Z0-9а-яА-ЯёЁ_.-]{1,80}\.(md|txt|json|csv)$/;

export type LookupFn = (hostname: string) => Promise<LookupAddress[]>;

const defaultLookup: LookupFn = (hostname) => dns.promises.lookup(hostname, { all: true, verbatim: true });

export interface KnowledgeStore {
  list(): Promise<KnowledgeDocSummary[]>;
  read(name: string): Promise<string>;
  save(name: string, content: string): Promise<KnowledgeDocSummary>;
  remove(name: string): Promise<void>;
}

function assertValidKnowledgeName(rawName: string): string {
  const name = rawName.trim();
  if (
    !name ||
    name.startsWith('.') ||
    name.includes('..') ||
    name.includes('/') ||
    name.includes('\\') ||
    !SAFE_KNOWLEDGE_NAME.test(name)
  ) {
    throw new ApiError(
      400,
      'Допустимы только имена файлов .md, .txt, .json или .csv без путей и скрытых префиксов.',
    );
  }
  return name;
}

async function resolveSafePath(baseDir: string, name?: string): Promise<string> {
  const root = resolve(baseDir);
  const rootStat = await lstat(root).catch(() => null);
  if (rootStat) {
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      throw new ApiError(400, 'Каталог базы знаний недоступен.');
    }
  }
  if (name === undefined) return root;
  const target = resolve(root, name);
  if (!target.startsWith(`${root}${sep}`)) {
    throw new ApiError(400, 'Недопустимый путь к документу базы знаний.');
  }
  const targetStat = await lstat(target).catch(() => null);
  if (targetStat && (targetStat.isSymbolicLink() || !targetStat.isFile())) {
    throw new ApiError(400, 'Символические ссылки и каталоги в базе знаний запрещены.');
  }
  return target;
}

export function createKnowledgeStore(baseDir: string): KnowledgeStore {
  const list = async (): Promise<KnowledgeDocSummary[]> => {
    const root = await resolveSafePath(baseDir);
    const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const docs: KnowledgeDocSummary[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !SAFE_KNOWLEDGE_NAME.test(entry.name) || entry.name.startsWith('.')) continue;
      const target = await resolveSafePath(root, entry.name).catch(() => null);
      if (!target) continue;
      const info = await lstat(target).catch(() => null);
      if (!info || info.isSymbolicLink() || !info.isFile()) continue;
      docs.push({ name: entry.name, size: info.size, updatedAt: Math.round(info.mtimeMs) });
    }
    return docs.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
  };

  const read = async (rawName: string): Promise<string> => {
    const name = assertValidKnowledgeName(rawName);
    const target = await resolveSafePath(baseDir, name);
    const info = await lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new ApiError(404, `Документ «${name}» не найден.`);
      throw error;
    });
    if (info.isSymbolicLink() || !info.isFile()) throw new ApiError(400, `Документ «${name}» недоступен.`);
    if (info.size > MAX_KNOWLEDGE_BYTES) throw new ApiError(413, `Документ «${name}» превышает 500 КБ.`);
    return readFile(target, 'utf8');
  };

  const save = async (rawName: string, content: string): Promise<KnowledgeDocSummary> => {
    const name = assertValidKnowledgeName(rawName);
    if (typeof content !== 'string' || !content.trim()) {
      throw new ApiError(400, 'Содержимое документа не должно быть пустым.');
    }
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > MAX_KNOWLEDGE_BYTES) {
      throw new ApiError(413, 'Размер документа превышает лимит 500 КБ.');
    }
    const root = await resolveSafePath(baseDir);
    await mkdir(root, { recursive: true });
    const target = await resolveSafePath(root, name);
    const existing = await lstat(target).catch(() => null);
    if (!existing && (await list()).length >= MAX_KNOWLEDGE_FILES) {
      throw new ApiError(400, `Достигнут лимит базы знаний: ${MAX_KNOWLEDGE_FILES} файлов.`);
    }
    await writeFile(target, content, 'utf8');
    const info = await lstat(target);
    return { name, size: info.size, updatedAt: Math.round(info.mtimeMs) };
  };

  const remove = async (rawName: string): Promise<void> => {
    const name = assertValidKnowledgeName(rawName);
    const target = await resolveSafePath(baseDir, name);
    await rm(target, { force: false }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new ApiError(404, `Документ «${name}» не найден.`);
      throw error;
    });
  };

  return { list, read, save, remove };
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function parseIpv6Groups(raw: string): number[] | null {
  let addr = raw.toLowerCase();
  const zoneIndex = addr.indexOf('%');
  if (zoneIndex !== -1) addr = addr.slice(0, zoneIndex);
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const v4 = addr
      .slice(lastColon + 1)
      .split('.')
      .map((p) => Number(p));
    if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) return null;
  const full = [...left, ...Array.from({ length: Math.max(0, missing) }, () => '0'), ...right];
  if (full.length !== 8) return null;
  const groups = full.map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN));
  return groups.some((g) => !Number.isInteger(g)) ? null : groups;
}

export function isBlockedIp(raw: string): boolean {
  const clean = raw
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
    .trim();
  const family = net.isIP(clean);
  if (family === 4) return isBlockedIpv4(clean);
  if (family === 6) {
    const groups = parseIpv6Groups(clean);
    if (!groups) return true;
    const allZero = groups.every((g) => g === 0);
    const loopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    if (allZero || loopback) return true;
    const mappedV4 =
      groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff
        ? `${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`
        : null;
    if (mappedV4) return isBlockedIpv4(mappedV4);
    const first = groups[0];
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

export async function validatePublicHttpsUrl(rawUrl: string, lookup: LookupFn = defaultLookup): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('Некорректный URL.');
  }
  if (url.protocol !== 'https:') {
    throw new Error('Разрешены только публичные HTTPS-адреса.');
  }
  if (url.username || url.password) {
    throw new Error('URL не должен содержать учётные данные.');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.home.arpa')
  ) {
    throw new Error('Обращение к локальным хостам запрещено.');
  }
  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) throw new Error('Обращение к внутренним IP-диапазонам запрещено.');
    return url;
  }
  const records = await lookup(hostname);
  if (!records.length || records.some((record) => isBlockedIp(record.address))) {
    throw new Error('Адрес разрешается в локальную или недоступную сеть.');
  }
  return url;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return (await response.text()).slice(0, maxBytes);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) chunks.push(value.subarray(0, remaining));
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return truncated ? `${text}\n\n${tr('[обрезано до 64 КБ]')}` : text;
}

export function createBuiltinTools(
  knowledge: KnowledgeStore,
  options?: { fetchImpl?: typeof fetch; lookupImpl?: LookupFn },
): ToolRegistration[] {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const lookupImpl = options?.lookupImpl ?? defaultLookup;

  const knowledgeList = defineTool({
    name: 'knowledge_list',
    description: 'Показывает список файлов, доступных в локальной базе знаний проекта Weltsicht.',
    parameters: obj({}),
    replay: 'safe',
    execute: async () => {
      const docs = await knowledge.list();
      if (!docs.length) {
        return { output: [{ type: 'text', text: tr('База знаний пока пуста.') }] };
      }
      const unit = tr('байт');
      const lines = docs.map((doc) => `- ${doc.name} (${doc.size} ${unit})`);
      return { output: [{ type: 'text', text: lines.join('\n') }] };
    },
  });

  const knowledgeRead = defineTool({
    name: 'knowledge_read',
    description: 'Читает содержимое указанного документа из локальной базы знаний по точному имени файла.',
    parameters: obj({
      name: str({ description: 'Имя файла из базы знаний (например, policy.md).' }),
    }),
    replay: 'safe',
    outputLimits: { maxBytes: 32_000, maxLines: 800, retain: 'head' },
    execute: async (args) => {
      try {
        const text = await knowledge.read(args.name);
        return { output: [{ type: 'text', text }] };
      } catch (error) {
        return {
          isError: true,
          output: [
            { type: 'text', text: tr(error instanceof Error ? error.message : 'Ошибка чтения файла.') },
          ],
        };
      }
    },
  });

  const webFetch = defineTool({
    name: 'web_fetch',
    description: 'Загружает текстовое содержимое или JSON по публичной HTTPS-ссылке.',
    parameters: obj({
      url: str({ description: 'Публичный HTTPS URL для чтения.' }),
    }),
    replay: 'safe',
    outputLimits: { maxBytes: 32_000, maxLines: 800, retain: 'head' },
    execute: async (args) => {
      try {
        const url = await validatePublicHttpsUrl(args.url, lookupImpl);
        const res = await fetchImpl(url.toString(), {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
          headers: { accept: 'text/plain, text/markdown, application/json, text/html;q=0.8' },
        });
        if (!res.ok) {
          return {
            isError: true,
            output: [{ type: 'text', text: tr(`Ошибка загрузки: HTTP ${res.status} ${res.statusText}`) }],
          };
        }
        const text = await readBoundedText(res, MAX_FETCH_BYTES);
        return { output: [{ type: 'text', text }] };
      } catch (error) {
        return {
          isError: true,
          output: [
            {
              type: 'text',
              text: tr(error instanceof Error ? error.message : 'Не удалось загрузить страницу.'),
            },
          ],
        };
      }
    },
  });

  return [knowledgeList, knowledgeRead, webFetch];
}
