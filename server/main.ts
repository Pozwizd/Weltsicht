import { mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { resolve, dirname } from 'node:path';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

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
const server = createApi(runtime);
const port = Number(process.env['WELTSICHT_PORT'] ?? 3001);
server.listen(port, '127.0.0.1', () =>
  console.log(`Weltsicht · Pi Durable 1.4.0 · http://127.0.0.1:${port}`),
);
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
