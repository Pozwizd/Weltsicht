import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import type { AuthOperationOptions, Credential, CredentialStore } from '@earendil-works/pi-ai';

type StoredAuth = { version: 1; deviceId: string; credentials: Record<string, Credential> };
const run = promisify(execFile);
let windowsSid: Promise<string> | undefined;

// Protect the containing directory before writing tokens; atomic replacements inherit its ACL on Windows.
async function protectDirectory(path: string) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') {
    // Resolve System32 explicitly: Git Bash puts GNU coreutils whoami earlier in PATH, and it rejects /user.
    const system32 = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
    if (!windowsSid) {
      const lookup = run(join(system32, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], {
        windowsHide: true,
      }).then(({ stdout }) => {
        const sid = stdout.match(/S-1-\d+(?:-\d+)+/)?.[0];
        if (!sid) throw new Error('Не удалось определить владельца хранилища авторизации.');
        return sid;
      });
      // Do not cache a failed lookup: the next open retries instead of failing until restart.
      lookup.catch(() => {
        if (windowsSid === lookup) windowsSid = undefined;
      });
      windowsSid = lookup;
    }
    await run(
      join(system32, 'icacls.exe'),
      [path, '/inheritance:r', '/grant:r', `*${await windowsSid}:(OI)(CI)F`],
      { windowsHide: true },
    );
  } else {
    const { chmod } = await import('node:fs/promises');
    await chmod(path, 0o700);
  }
}

export class FileCredentialStore implements CredentialStore {
  private readonly file: string;
  private readonly lockFile: string;
  private constructor(readonly directory: string) {
    this.file = join(directory, 'auth.json');
    this.lockFile = join(directory, 'auth.lock');
  }

  static async open(directory: string): Promise<FileCredentialStore> {
    const path = resolve(directory);
    await protectDirectory(path);
    const store = new FileCredentialStore(path);
    await store.withLock(async () => {
      const existing = await store.load();
      if (!existing) await store.write({ version: 1, deviceId: crypto.randomUUID(), credentials: {} });
    });
    return store;
  }

  private async load(): Promise<StoredAuth | undefined> {
    let content: string;
    try {
      content = await readFile(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    try {
      const state = JSON.parse(content) as StoredAuth;
      if (
        state.version !== 1 ||
        !/^[0-9a-f-]{36}$/i.test(state.deviceId) ||
        !state.credentials ||
        typeof state.credentials !== 'object'
      )
        throw new Error();
      return state;
    } catch {
      throw new Error('Повреждено локальное хранилище авторизации.');
    }
  }

  private async write(state: StoredAuth) {
    const temporary = join(this.directory, `auth-${crypto.randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(state));
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(temporary, this.file);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  private async withLock<T>(operation: () => Promise<T>, options?: AuthOperationOptions): Promise<T> {
    const owner = JSON.stringify({ pid: process.pid, id: crypto.randomUUID() });
    const deadline = Date.now() + 60000;
    while (true) {
      options?.signal?.throwIfAborted();
      let handle;
      try {
        handle = await open(this.lockFile, 'wx', 0o600);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'EEXIST' && !(process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES'))) {
          throw error;
        }
        try {
          const previous = await readFile(this.lockFile, 'utf8');
          let stale = false;
          try {
            const { pid } = JSON.parse(previous) as { pid: number };
            if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error();
            try {
              process.kill(pid, 0);
            } catch (failure) {
              stale = (failure as NodeJS.ErrnoException).code === 'ESRCH';
            }
          } catch {
            stale = (await stat(this.lockFile)).mtimeMs < Date.now() - 60000;
          }
          if (stale && (await readFile(this.lockFile, 'utf8')) === previous)
            await rm(this.lockFile, { force: true });
        } catch (failure) {
          const failCode = (failure as NodeJS.ErrnoException).code;
          if (
            failCode !== 'ENOENT' &&
            !(process.platform === 'win32' && (failCode === 'EPERM' || failCode === 'EACCES'))
          ) {
            throw failure;
          }
        }
        if (Date.now() >= deadline) throw new Error('Хранилище авторизации занято другим процессом.');
        await delay(30, undefined, { signal: options?.signal });
        continue;
      }
      try {
        await handle.writeFile(owner);
        await handle.close();
        return await operation();
      } finally {
        await handle.close().catch(() => undefined);
        if ((await readFile(this.lockFile, 'utf8').catch(() => '')) === owner)
          await rm(this.lockFile, { force: true });
      }
    }
  }

  async deviceId(): Promise<string> {
    return (await this.load())!.deviceId;
  }
  async read(providerId: string, options?: AuthOperationOptions) {
    options?.signal?.throwIfAborted();
    return (await this.load())?.credentials[providerId];
  }
  async list(options?: AuthOperationOptions) {
    options?.signal?.throwIfAborted();
    return Object.entries((await this.load())?.credentials ?? {}).map(([providerId, credential]) => ({
      providerId,
      type: credential.type,
    }));
  }
  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions,
  ) {
    return this.withLock(async () => {
      const state = (await this.load())!;
      const next = await fn(state.credentials[providerId]);
      options?.signal?.throwIfAborted();
      if (next !== undefined) {
        state.credentials[providerId] = next;
        await this.write(state);
      }
      return state.credentials[providerId];
    }, options);
  }
  async delete(providerId: string, options?: AuthOperationOptions) {
    await this.withLock(async () => {
      const state = (await this.load())!;
      delete state.credentials[providerId];
      await this.write(state);
    }, options);
  }
}
