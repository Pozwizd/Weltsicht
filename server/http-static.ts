import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { ApiError } from './errors.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};
async function resolveRegularFile(root: string, candidate: string): Promise<string | null> {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return null;
    const real = await realpath(candidate);
    return real.startsWith(root + sep) ? real : null;
  } catch {
    return null;
  }
}
export async function serveStatic(
  request: IncomingMessage,
  response: ServerResponse,
  staticRoot: string,
  pathname: string,
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw new ApiError(405, 'Метод не поддерживается.');
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new ApiError(400, 'Некорректный путь.');
  }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').some((seg) => seg === '..')) {
    throw new ApiError(403, 'Доступ к пути запрещён.');
  }
  const root = await realpath(staticRoot).catch(() => {
    throw new ApiError(404, 'Каталог статических файлов не найден.');
  });
  const rel = decoded.replace(/^\/+/, '') || 'index.html';
  const candidate = resolve(root, rel);
  if (candidate !== root && !candidate.startsWith(root + sep)) {
    throw new ApiError(403, 'Доступ к пути запрещён.');
  }
  let filePath = await resolveRegularFile(root, candidate);
  if (!filePath) {
    if (extname(rel)) throw new ApiError(404, 'Файл не найден.');
    filePath = await resolveRegularFile(root, join(root, 'index.html'));
    if (!filePath) throw new ApiError(404, 'Файл не найден.');
  }
  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const relPosix = filePath.slice(root.length + 1).replace(/\\/g, '/');
  const cacheControl =
    ext === '.html'
      ? 'no-store'
      : /(?:^|\/)(?:main|chunk|styles)-[A-Za-z0-9_-]{6,}\.(?:js|css)$/.test(relPosix)
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600';
  const data = await readFile(filePath);
  response.writeHead(200, {
    'content-type': contentType,
    'content-length': String(data.byteLength),
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
  });
  if (request.method === 'HEAD') response.end();
  else response.end(data);
}
