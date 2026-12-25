import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parsePack, sanitizeSecrets, type PackPreview, type WeltsichtPack } from '../shared/pack.js';
import { templateDiagram } from '../shared/templates.js';
import { validateWorkflow } from '../shared/workflow.js';
import { createApi } from './http.js';
import { builtinPacks } from './packs-builtin.js';
import { openRuntime } from './runtime.js';

async function database(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of ['', '-wal', '-shm', '.auth', '.knowledge', '.hub', '.hub-wal', '.hub-shm', '.wiki'])
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
  });
  return path;
}

const SECRETS = [
  'sk-proj-abcdefghijklmnop1234567890',
  '123456789:AAAAbbbbCCCCddddEEEEffffGGGGhhhh',
  'ghp_abcdefghijklmnopqrstuvwxyz123456',
  'abcdef0123456789abcdef',
  'hunter2hunter2',
];

test('sanitizeSecrets redacts credentials and leaves ordinary text and placeholders alone', () => {
  const dirty = {
    text: `key ${SECRETS[0]} bot ${SECRETS[1]} gh ${SECRETS[2]}`,
    header: `Authorization: Bearer ${SECRETS[3]}`,
    url: `postgres://admin:${SECRETS[4]}@db.local/x`,
    apiKey: 'anything',
    nested: [{ headers: { a: 'b' }, secret: 'x', keep: 'reserveTokens: 16384, token: {{previous}}' }],
  };
  const { value, redactions } = sanitizeSecrets(dirty);
  const json = JSON.stringify(value);
  for (const secret of SECRETS) assert.equal(json.includes(secret), false, secret);
  assert.equal('apiKey' in value, false);
  assert.equal(value.nested[0].keep, 'reserveTokens: 16384, token: {{previous}}');
  assert.equal(value.url, 'postgres://admin:[REDACTED]@db.local/x');
  assert.ok(redactions >= 7);
});

test('built-in packs are valid in both languages and their graphs pass validation', () => {
  for (const locale of ['ru', 'en'] as const) {
    const packs = builtinPacks(locale);
    assert.equal(packs.length, 3);
    for (const pack of packs) {
      assert.ok(pack.workflows.length >= 2);
      assert.ok(pack.fragments.length >= 1);
      for (const graph of pack.workflows) assert.deepEqual(validateWorkflow(graph), [], graph.title);
      if (locale === 'en') assert.doesNotMatch(JSON.stringify(pack.metadata), /[\u0400-\u04FF]/);
    }
  }
});

test('pack schema validation rejects foreign, future and malformed packs', () => {
  const pack = builtinPacks('en')[0];
  assert.throws(() => parsePack({ ...pack, kind: 'other' }));
  assert.throws(() => parsePack({ ...pack, schemaVersion: 2 }));
  assert.throws(() => parsePack({ ...pack, metadata: { ...pack.metadata, name: '' } }));
  assert.throws(() => parsePack({ ...pack, workflows: [{ nodes: 1 }] }));
  assert.throws(() => parsePack({ ...pack, workflows: [pack.workflows[0], pack.workflows[0]] }));
});

test('export strips secrets; preview and import handle skip, rename and overwrite', async (t) => {
  const source = await openRuntime(await database(t));
  const target = await openRuntime(await database(t));
  t.after(async () => {
    await source.close();
    await target.close();
  });

  const memory = await source.saveCustomMemoryType({
    id: 'mem-1',
    name: 'Profile',
    color: 'rose',
    backend: 'local_experiential',
  });
  const graph = templateDiagram('archetype_companion');
  const agent = graph.nodes.find((node) => node.type === 'agent')!;
  agent.config.instructions = `Use ${SECRETS[0]} and Bearer ${SECRETS[3]}`;
  const canon = graph.nodes.find((node) => node.type === 'memory_canon')!;
  canon.config.customTypeId = memory.id;
  await source.save(graph, 0);
  const fragment = await source.saveFragment(graph, [agent.id], 'Companion voice');

  const exported = await source.packs.exportPack({
    metadata: { name: 'Mine', tags: ['a'] },
    workflowIds: [graph.id],
    fragmentIds: [fragment.id],
  });
  const raw = JSON.stringify(exported.pack);
  for (const secret of SECRETS) assert.equal(raw.includes(secret), false);
  assert.ok(exported.redactions >= 4);
  assert.deepEqual(
    exported.pack.customMemoryTypes.map((item) => item.id),
    ['mem-1'],
    'referenced custom types are included',
  );

  const states = (preview: PackPreview) => preview.items.map((item) => item.state);
  assert.deepEqual(states(await target.packs.preview(exported.pack)), ['new', 'new', 'new']);
  assert.equal((await target.list()).length, 0, 'preview writes nothing');
  const first = await target.packs.importPack(exported.pack, 'skip');
  assert.deepEqual(
    first.items.map((item) => item.action),
    ['created', 'created', 'created'],
  );
  assert.deepEqual(states(await target.packs.preview(exported.pack)), [
    'duplicate',
    'duplicate',
    'duplicate',
  ]);
  const again = await target.packs.importPack(exported.pack, 'rename');
  assert.deepEqual(
    again.items.map((item) => item.action),
    ['skipped', 'skipped', 'skipped'],
  );

  const changed = structuredClone(exported.pack) as WeltsichtPack;
  changed.workflows[0].title = 'Changed title';
  changed.customMemoryTypes[0].description = 'changed';
  changed.fragments[0].title = 'Changed voice';
  assert.deepEqual(states(await target.packs.preview(changed)), ['conflict', 'conflict', 'conflict']);

  await target.packs.importPack(changed, 'skip');
  assert.equal((await target.list())[0].workflow.title, graph.title);

  const renamed = await target.packs.importPack(changed, 'rename');
  assert.deepEqual(
    renamed.items.map((item) => item.action),
    ['renamed', 'renamed', 'renamed'],
  );
  const workflows = await target.list();
  assert.equal(workflows.length, 2);
  const copy = workflows.find((item) => item.workflow.id !== graph.id)!.workflow;
  const types = (await target.customTypes()).memoryTypes;
  assert.equal(types.length, 2);
  const newType = types.find((item) => item.id !== 'mem-1')!;
  assert.equal(
    copy.nodes.find((node) => node.type === 'memory_canon')!.config.customTypeId,
    newType.id,
    'references follow renamed types',
  );
  assert.equal((await target.fragments()).length, 2);

  const overwritten = await target.packs.importPack(changed, 'overwrite');
  assert.deepEqual(
    overwritten.items.map((item) => item.action),
    ['overwritten', 'overwritten', 'overwritten'],
  );
  const original = (await target.list()).find((item) => item.workflow.id === graph.id)!;
  assert.equal(original.workflow.title, 'Changed title');
  assert.equal(original.revision, 2);
  assert.equal((await target.fragments()).length, 2);
});

test('packs HTTP API: gallery, save, export of the current draft, preview, import and delete', async (t) => {
  const runtime = await openRuntime(await database(t));
  const server = createApi(runtime);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  const base = `http://127.0.0.1:${address.port}/api/packs`;
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await runtime.close();
  });
  const post = async (url: string, body: unknown) => {
    const response = await fetch(base + url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const list = async () =>
    (await (await fetch(base)).json()) as { metadata: { id: string }; source: string }[];

  assert.equal((await list()).length, 3);
  const draft = templateDiagram('starter');
  const exported = await post('/export', { metadata: { name: 'Draft' }, graph: draft });
  assert.equal(exported.status, 200);
  const pack = (exported.data as { pack: WeltsichtPack }).pack;
  assert.equal(pack.workflows[0].id, draft.id);

  assert.equal((await post('/preview', { pack: { kind: 'x' } })).status, 400);
  assert.equal((await post('/preview', { pack })).status, 200);
  assert.equal((await post('/import', { pack, conflict: 'bad' })).status, 400);
  assert.equal((await post('/import', { pack, conflict: 'skip', saveToLibrary: true })).status, 200);
  assert.equal((await list())[0].source, 'imported');
  assert.equal((await fetch(`${base}/${pack.metadata.id}`)).status, 200);
  assert.equal((await fetch(`${base}/${pack.metadata.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await list()).length, 3);
  assert.equal((await fetch(`${base}/builtin-personas`, { method: 'DELETE' })).status, 404);

  const builtin = (await (await fetch(`${base}/builtin-personas`)).json()) as WeltsichtPack;
  const imported = await post('/import', { pack: builtin, conflict: 'skip' });
  const actions = (imported.data as { items: { action: string }[] }).items.map((item) => item.action);
  assert.ok(actions.length >= 5 && actions.every((action) => action === 'created'), actions.join());
  const repeat = await post('/preview', { pack: builtin });
  assert.ok((repeat.data as PackPreview).items.every((item) => item.state === 'duplicate'));
});
