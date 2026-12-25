import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { delimiter, join, resolve } from 'node:path';
import { FileCredentialStore } from './credentials.js';

async function tempDir(t: TestContext, tag: string) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/credentials-${tag}-${crypto.randomUUID()}`);
  await mkdir(path, { recursive: true });
  t.after(async () => {
    await rm(path, { recursive: true, force: true }).catch(() => undefined);
  });
  return path;
}

test(
  'FileCredentialStore opens on Windows even when PATH shadows whoami.exe with another program',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const shadow = await tempDir(t, 'shadow');
    const storeDir = join(await tempDir(t, 'store'), 'auth');
    const system32 = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
    // Git Bash puts GNU coreutils whoami first in PATH; hostname.exe stands in for it here.
    await copyFile(join(system32, 'hostname.exe'), join(shadow, 'whoami.exe'));
    const previousPath = process.env['PATH'];
    process.env['PATH'] = `${shadow}${delimiter}${previousPath ?? ''}`;
    try {
      const store = await FileCredentialStore.open(storeDir);
      assert.equal(store.directory, storeDir);
    } finally {
      if (previousPath === undefined) delete process.env['PATH'];
      else process.env['PATH'] = previousPath;
    }
  },
);

test(
  'FileCredentialStore retries the Windows owner lookup after a failed attempt',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const fakeRoot = await tempDir(t, 'fakeroot');
    const fakeSystem32 = join(fakeRoot, 'System32');
    await mkdir(fakeSystem32, { recursive: true });
    const realSystem32 = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
    await copyFile(join(realSystem32, 'hostname.exe'), join(fakeSystem32, 'whoami.exe'));
    const storeDir = join(await tempDir(t, 'retry'), 'auth');
    const previousRoot = process.env['SystemRoot'];
    process.env['SystemRoot'] = fakeRoot;
    try {
      await assert.rejects(FileCredentialStore.open(storeDir));
    } finally {
      if (previousRoot === undefined) delete process.env['SystemRoot'];
      else process.env['SystemRoot'] = previousRoot;
    }
    const store = await FileCredentialStore.open(storeDir);
    assert.equal(store.directory, storeDir);
  },
);
