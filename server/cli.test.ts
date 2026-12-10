import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { buildHarnessBundle } from '../shared/pi-export.js';
import type { SessionState } from '../shared/session.js';
import { emptyDiagram, makeLink, makeNode } from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import { FileCredentialStore } from './credentials.js';
import { runCli } from './cli.js';
import { openRuntime } from './runtime.js';

const execFileAsync = promisify(execFile);

async function tempEnv(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const root = resolve(`.weltsicht/tests/cli-${crypto.randomUUID()}`);
  const cwd = resolve(root, 'workspace');
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  });
  return { root, cwd, database: resolve(root, 'runtime.sqlite') };
}

async function createTestModels(database: string, faux: ReturnType<typeof fauxProvider>) {
  const store = await FileCredentialStore.open(`${database}.auth`);
  const models = createModels({ credentials: store });
  models.setProvider(faux.provider);
  return models;
}

function makeCapture() {
  let out = '';
  let err = '';
  return {
    stdout: (chunk: string) => {
      out += chunk;
    },
    stderr: (chunk: string) => {
      err += chunk;
    },
    getOut: () => out,
    getErr: () => err,
  };
}

test(
  'CLI validate and export commands validate bundles/graphs and emit standalone pi.dev TS without leaking cwd',
  { timeout: 15000 },
  async (t) => {
    const { root, cwd } = await tempEnv(t);
    const workflow = templateDiagram('perspectives');
    const compactionWorkflow = templateDiagram('compaction');
    const bundle = buildHarnessBundle({ workflow, compactionWorkflow });

    const validPath = resolve(root, 'valid.harness.json');
    await writeFile(validPath, JSON.stringify(bundle, null, 2), 'utf8');

    const invalidGraph = emptyDiagram();
    invalidGraph.nodes = [makeNode('input', 0, 0)];
    const invalidPath = resolve(root, 'invalid.json');
    await writeFile(invalidPath, JSON.stringify(invalidGraph, null, 2), 'utf8');

    const cap1 = makeCapture();
    const code1 = await runCli(['validate', validPath, '--json'], {
      cwd,
      stdout: cap1.stdout,
      stderr: cap1.stderr,
    });
    assert.equal(code1, 0, cap1.getErr());
    const parsed1 = JSON.parse(cap1.getOut()) as { valid: boolean; workflowId: string; issues: unknown[] };
    assert.equal(parsed1.valid, true);
    assert.equal(parsed1.workflowId, workflow.id);
    assert.deepEqual(parsed1.issues, []);

    const cap2 = makeCapture();
    const code2 = await runCli(['validate', invalidPath, '--json'], {
      cwd,
      stdout: cap2.stdout,
      stderr: cap2.stderr,
    });
    assert.equal(code2, 2);
    const parsed2 = JSON.parse(cap2.getOut()) as { valid: boolean; issues: { message: string }[] };
    assert.equal(parsed2.valid, false);
    assert.ok(parsed2.issues.length > 0);

    const outTsPath = resolve(root, 'exported.pi-extension.ts');
    const cap3 = makeCapture();
    const code3 = await runCli(['export', validPath, '--out', outTsPath], {
      cwd,
      stdout: cap3.stdout,
      stderr: cap3.stderr,
    });
    assert.equal(code3, 0, cap3.getErr());
    const tsContent = await readFile(outTsPath, 'utf8');
    assert.ok(tsContent.includes('defineExtension'));
    assert.ok(tsContent.includes('WELTSICHT_HARNESS'));
    assert.ok(!tsContent.includes(cwd));
    assert.ok(!tsContent.includes('sk-'));
  },
);

test(
  'CLI run executes HarnessBundle headless with Verify-Fix loop, compaction workflow, toolRules, workspace extensions, and resumes session',
  { timeout: 25000 },
  async (t) => {
    const { root, cwd, database } = await tempEnv(t);

    const extDir = resolve(cwd, '.weltsicht', 'extensions');
    await mkdir(extDir, { recursive: true });
    await writeFile(
      resolve(extDir, 'cli-ext.mjs'),
      [
        "import { defineExtension, defineTool } from '@earendil-works/pi-durable';",
        "import { obj, str } from '@earendil-works/pi-schema';",
        '',
        'const echoExtTool = defineTool({',
        "  name: 'cli_ext_ping',",
        "  label: 'CLI Ext Ping',",
        "  description: 'Тестовый инструмент расширения CLI.',",
        '  parameters: obj({ tag: str() }),',
        '  async execute(args) {',
        '    return { output: [{ type: "text", text: `pong:${args.tag}` }] };',
        '  },',
        '});',
        '',
        'export default defineExtension({',
        "  name: 'cli-ext',",
        '  tools: [echoExtTool],',
        '});',
      ].join('\n'),
      'utf8',
    );

    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      // Turn 1 iteration 1: call workspace extension tool, then produce FAIL
      () => fauxAssistantMessage([fauxToolCall('cli_ext_ping', { tag: 'v1' })], { stopReason: 'toolUse' }),
      () => fauxAssistantMessage('FAIL: требуется доработка'),
      // Turn 1 iteration 2: produce PASS
      () => fauxAssistantMessage('PASS: задача выполнена'),
      // Turn 2 (resumed session): produce PASS directly
      () => fauxAssistantMessage('PASS: второй ход завершён'),
    ]);
    const models = await createTestModels(database, faux);

    const graph = emptyDiagram();
    graph.title = 'CLI Loop Bundle';
    const inputNode = makeNode('input', 80, 240);
    const workerNode = makeNode('agent', 360, 240, 'Исполнитель');
    workerNode.config.sessionMode = 'shared';
    workerNode.config.tools = ['cli_ext_ping'];
    workerNode.config.instructions = 'Выполни задачу, при необходимости вызови cli_ext_ping.';
    workerNode.config.prompt = 'Задача: {{input}}\nВход: {{previous}}';
    const condNode = makeNode('condition', 640, 240, 'Проверка');
    condNode.config.source = 'previous';
    condNode.config.operator = 'contains';
    condNode.config.value = 'PASS';
    condNode.config.maxIterations = 3;
    const outputNode = makeNode('output', 920, 140, 'Готово');
    outputNode.config.text = '{{previous}}';
    graph.nodes = [inputNode, workerNode, condNode, outputNode];
    graph.links = [
      makeLink(inputNode.id, workerNode.id),
      makeLink(workerNode.id, condNode.id),
      makeLink(condNode.id, outputNode.id, 'true'),
      { ...makeLink(condNode.id, workerNode.id, 'false'), loop: true, dashed: true, label: 'Повтор' },
    ];

    const compactionWorkflow = templateDiagram('compaction');
    const mockSession: SessionState = {
      id: 'template-session',
      conversationId: 1,
      title: 'CLI Харнес',
      workflowId: graph.id,
      cwd,
      provider: 'openai',
      model: 'gpt-6-sol',
      thinkingLevel: 'off',
      instructions: 'CLI сессия',
      tools: ['cli_ext_ping'],
      toolPolicy: 'confirm',
      toolRules: [{ id: 'deny-rm', tool: 'bash', pattern: 'rm -rf', effect: 'deny' }],
      compactionStrategy: 'workflow',
      compactionWorkflowId: compactionWorkflow.id,
      runIds: [],
      pendingTool: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const bundle = buildHarnessBundle({ workflow: graph, session: mockSession, compactionWorkflow });
    const bundlePath = resolve(root, 'cli-loop.harness.json');
    await writeFile(bundlePath, JSON.stringify(bundle, null, 2), 'utf8');

    const cap1 = makeCapture();
    const code1 = await runCli(
      ['run', bundlePath, '--input', 'Реализовать фичу', '--cwd', cwd, '--db', database, '--json'],
      { models, cwd, stdout: cap1.stdout, stderr: cap1.stderr },
    );
    assert.equal(code1, 0, cap1.getErr());
    const res1 = JSON.parse(cap1.getOut()) as {
      status: string;
      sessionId?: string;
      output: string;
      steps: { nodeId: string; iteration?: number }[];
    };
    assert.equal(res1.status, 'completed');
    assert.ok(res1.sessionId);
    assert.match(res1.output, /PASS: задача выполнена/);
    assert.deepEqual(
      res1.steps.filter((s) => s.nodeId === workerNode.id).map((s) => s.iteration),
      [1, 2],
    );

    const cap2 = makeCapture();
    const code2 = await runCli(
      [
        'run',
        bundlePath,
        '--input',
        'Второй ход',
        '--cwd',
        cwd,
        '--db',
        database,
        '--session',
        res1.sessionId!,
        '--json',
      ],
      { models, cwd, stdout: cap2.stdout, stderr: cap2.stderr },
    );
    assert.equal(code2, 0, cap2.getErr());
    const res2 = JSON.parse(cap2.getOut()) as { status: string; sessionId?: string; output: string };
    assert.equal(res2.status, 'completed');
    assert.equal(res2.sessionId, res1.sessionId);
    assert.match(res2.output, /PASS: второй ход завершён/);
  },
);

test(
  'CLI rejects interactive approval without timeout and executes real subprocess via tsx',
  { timeout: 25000 },
  async (t) => {
    const { root, cwd, database } = await tempEnv(t);

    const approvalGraph = emptyDiagram();
    const inNode = makeNode('input', 80, 240);
    const appNode = makeNode('approval', 360, 240);
    appNode.config.seconds = 0;
    const yesOut = makeNode('output', 640, 140, 'Да');
    const noOut = makeNode('output', 640, 340, 'Нет');
    approvalGraph.nodes = [inNode, appNode, yesOut, noOut];
    approvalGraph.links = [
      makeLink(inNode.id, appNode.id),
      makeLink(appNode.id, yesOut.id, 'true'),
      makeLink(appNode.id, noOut.id, 'false'),
    ];
    const approvalPath = resolve(root, 'approval.json');
    await writeFile(approvalPath, JSON.stringify(approvalGraph, null, 2), 'utf8');

    const capErr = makeCapture();
    const codeErr = await runCli(
      ['run', approvalPath, '--input', 'test', '--db', database, '--no-extensions'],
      { cwd, stdout: capErr.stdout, stderr: capErr.stderr },
    );
    assert.equal(codeErr, 2);
    assert.match(capErr.getErr(), /без таймаута/);

    const { stdout } = await execFileAsync(
      process.execPath,
      [
        '--import',
        'tsx',
        'server/cli.ts',
        'run',
        'template:perspectives',
        '--input',
        'Тест CLI',
        '--db',
        database,
        '--cwd',
        cwd,
        '--json',
      ],
      { cwd: process.cwd(), windowsHide: true },
    );
    const parsed = JSON.parse(stdout) as { status: string; output: string };
    assert.equal(parsed.status, 'completed');
    assert.match(parsed.output, /Возможности/);
    assert.match(parsed.output, /Риски/);
  },
);

test(
  'shipped examples/verify-fix.harness.json and examples/extensions/project-info.mjs validate, export, and load cleanly',
  { timeout: 15000 },
  async (t) => {
    const { cwd, database } = await tempEnv(t);

    const capValidate = makeCapture();
    const codeValidate = await runCli(['validate', 'examples/verify-fix.harness.json', '--json'], {
      cwd: process.cwd(),
      stdout: capValidate.stdout,
      stderr: capValidate.stderr,
    });
    assert.equal(codeValidate, 0, capValidate.getErr());
    const validated = JSON.parse(capValidate.getOut()) as { valid: boolean; issues: unknown[] };
    assert.equal(validated.valid, true);
    assert.deepEqual(validated.issues, []);

    const capExport = makeCapture();
    const codeExport = await runCli(['export', 'examples/verify-fix.harness.json'], {
      cwd: process.cwd(),
      stdout: capExport.stdout,
      stderr: capExport.stderr,
    });
    assert.equal(codeExport, 0, capExport.getErr());
    assert.ok(capExport.getOut().includes('defineExtension'));
    assert.ok(capExport.getOut().includes('WELTSICHT_HARNESS'));

    const extTargetDir = resolve(cwd, '.weltsicht', 'extensions');
    await mkdir(extTargetDir, { recursive: true });
    const extSource = await readFile(resolve('examples/extensions/project-info.mjs'), 'utf8');
    await writeFile(resolve(extTargetDir, 'project-info.mjs'), extSource, 'utf8');

    const runtime = await openRuntime(database);
    try {
      const statuses = await runtime.loadExtensions(cwd);
      const entry = statuses.find((item) => item.name === 'example-project-info');
      assert.ok(entry);
      assert.equal(entry.loaded, true);
      assert.equal(entry.toolCount, 1);
      assert.deepEqual(entry.tools, ['project_summary']);
    } finally {
      await runtime.close();
    }
  },
);
