import { existsSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { resolve, dirname } from 'node:path';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';
import { PI_DURABLE_VERSION } from './pi-version.js';

try {
  for (const [key, value] of Object.entries(parseEnv(readFileSync('.env', 'utf8')))) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}
const database = resolve(process.env['WELTSICHT_DATABASE'] ?? '.weltsicht/runtime.sqlite');
await mkdir(dirname(database), { recursive: true });
const runtime = await openRuntime(database);
const configuredStatic = process.env['WELTSICHT_STATIC_DIR']?.trim();
const defaultStatic = resolve('dist/weltsicht/browser');
const staticDir =
  process.env['WELTSICHT_SERVE_STATIC'] === '0'
    ? undefined
    : configuredStatic
      ? resolve(configuredStatic)
      : existsSync(resolve(defaultStatic, 'index.html'))
        ? defaultStatic
        : undefined;
const server = createApi(runtime, staticDir ? { staticDir } : undefined);
const port = Number(process.env['WELTSICHT_PORT'] ?? 3001);
server.listen(port, '127.0.0.1', () => {
  // Long polling starts only in the server process, never in the CLI.
  runtime.channels.start();
  console.log(
    `Weltsicht · Pi Durable ${PI_DURABLE_VERSION} · http://127.0.0.1:${port}${staticDir ? ' (UI + API)' : ' (API)'}`,
  );
});
let closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  server.close();
  server.closeAllConnections();
  await runtime.close();
  process.exit(0);
};
process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());
