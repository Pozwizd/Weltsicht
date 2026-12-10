import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import ts from 'typescript';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import { EN_EXACT, EN_PATTERNS } from '../shared/i18n-en.js';
import { templateDiagram } from '../shared/templates.js';
import {
  evaluateAgentReadiness,
  getActiveLocale,
  isEnCatalogLoaded,
  localizeColors,
  localizeNodeDefinition,
  makeLink,
  makeMemoryLink,
  makeNode,
  NODE_DEFINITIONS,
  parseLocale,
  registerEnCatalog,
  setActiveLocale,
  tr,
  validateWorkflow,
  type TemplateKind,
  type ToolCatalogItem,
} from '../shared/workflow.js';
import { runCli } from './cli.js';
import { createApi } from './http.js';
import { runWithLocale } from './locale.js';
import { openRuntime } from './runtime.js';
import {
  buildCompactionSummary,
  evaluateGenerationGuard,
  formatCompressorInput,
  YIELD_REPAIR_PREFIX,
  YIELD_REPAIR_PREFIX_EN,
} from './sessions.js';

const CYRILLIC_RE = /[\u0400-\u04FF]/;

async function tempDbPath(t: TestContext) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/${crypto.randomUUID()}.sqlite`);
  t.after(async () => {
    for (const suffix of [
      '',
      '-wal',
      '-shm',
      '.auth',
      '.knowledge',
      '.mcp.json',
      '.memory-connections.json',
      '.wiki',
    ]) {
      await rm(path + suffix, { recursive: true, force: true }).catch(() => undefined);
    }
  });
  return path;
}

registerEnCatalog(EN_EXACT, EN_PATTERNS);

test('i18n: parseLocale resolves locale inputs safely', () => {
  assert.equal(parseLocale(undefined), 'ru');
  assert.equal(parseLocale(null), 'ru');
  assert.equal(parseLocale(''), 'ru');
  assert.equal(parseLocale('ru-RU,ru;q=0.9'), 'ru');
  assert.equal(parseLocale('en'), 'en');
  assert.equal(parseLocale('en-US,en;q=0.9,ru;q=0.8'), 'en');
  assert.equal(parseLocale('EN_GB'), 'en');
  assert.equal(parseLocale('fr-FR'), 'ru');
  assert.equal(isEnCatalogLoaded(), true);
  assert.equal(getActiveLocale(), 'ru');
});

test('i18n: all 20 node definitions and colors localize to English with zero Cyrillic', () => {
  assert.equal(NODE_DEFINITIONS.length, 20);
  for (const def of NODE_DEFINITIONS) {
    const en = localizeNodeDefinition(def, 'en');
    assert.ok(!CYRILLIC_RE.test(en.name), `Node ${def.type} name has Cyrillic: ${en.name}`);
    assert.ok(!CYRILLIC_RE.test(en.description), `Node ${def.type} desc has Cyrillic: ${en.description}`);
    assert.ok(!CYRILLIC_RE.test(en.hint), `Node ${def.type} hint has Cyrillic: ${en.hint}`);
    for (const port of en.inputs) {
      assert.ok(!CYRILLIC_RE.test(port.name), `Node ${def.type} input ${port.id} has Cyrillic: ${port.name}`);
    }
    for (const port of en.outputs) {
      assert.ok(
        !CYRILLIC_RE.test(port.name),
        `Node ${def.type} output ${port.id} has Cyrillic: ${port.name}`,
      );
    }
    for (const field of en.fields) {
      assert.ok(!CYRILLIC_RE.test(field.name), `Node ${def.type} field name has Cyrillic: ${field.name}`);
      assert.ok(!CYRILLIC_RE.test(field.label), `Node ${def.type} field label has Cyrillic: ${field.label}`);
      for (const opt of field.options ?? []) {
        assert.ok(!CYRILLIC_RE.test(opt.label), `Node ${def.type} option has Cyrillic: ${opt.label}`);
      }
    }
  }

  for (const color of localizeColors('en')) {
    assert.ok(!CYRILLIC_RE.test(color.name), `Color ${color.id} has Cyrillic: ${color.name}`);
  }
});

test('i18n: makeNode defaults and all 13 templates localize cleanly in EN and pass validateWorkflow', () => {
  for (const def of NODE_DEFINITIONS) {
    const node = makeNode(def.type, 100, 100, undefined, 'en');
    assert.ok(!CYRILLIC_RE.test(node.label), `makeNode(${def.type}) label has Cyrillic: ${node.label}`);
    assert.ok(
      !CYRILLIC_RE.test(node.config.instructions),
      `makeNode(${def.type}) instructions has Cyrillic: ${node.config.instructions}`,
    );
    assert.ok(
      !CYRILLIC_RE.test(node.config.text),
      `makeNode(${def.type}) text has Cyrillic: ${node.config.text}`,
    );
  }

  const kinds: TemplateKind[] = [
    'starter',
    'research',
    'perspectives',
    'compaction',
    'verify_fix',
    'webhook_triage',
    'scheduled_monitor',
    'codemode_research',
    'archetype_companion',
    'archetype_code_worker',
    'archetype_hybrid_mentor',
    'archetype_researcher',
    'decision',
  ];

  for (const kind of kinds) {
    const wf = templateDiagram(kind, 'en');
    const issues = validateWorkflow(wf, 'en');
    assert.equal(issues.length, 0, `Template ${kind} failed EN validation: ${JSON.stringify(issues)}`);
    assert.ok(!CYRILLIC_RE.test(wf.title), `Template ${kind} title has Cyrillic: ${wf.title}`);
    for (const node of wf.nodes) {
      assert.ok(!CYRILLIC_RE.test(node.label), `${kind}/${node.type} label has Cyrillic: ${node.label}`);
      assert.ok(
        !CYRILLIC_RE.test(node.config.instructions),
        `${kind}/${node.type} instructions has Cyrillic`,
      );
      assert.ok(!CYRILLIC_RE.test(node.config.prompt), `${kind}/${node.type} prompt has Cyrillic`);
      assert.ok(!CYRILLIC_RE.test(node.config.text), `${kind}/${node.type} text has Cyrillic`);
      assert.ok(!CYRILLIC_RE.test(node.config.value), `${kind}/${node.type} value has Cyrillic`);
      assert.ok(
        !CYRILLIC_RE.test(node.config.yieldCheckValue),
        `${kind}/${node.type} yieldCheckValue has Cyrillic`,
      );
    }
    for (const link of wf.links) {
      assert.ok(!CYRILLIC_RE.test(link.label), `${kind} link label has Cyrillic: ${link.label}`);
    }
  }
});

test('i18n: validation issues, readiness report, and error patterns translate cleanly to EN', () => {
  const broken = templateDiagram('starter', 'en');
  broken.nodes = broken.nodes.slice(1); // drop input node
  const issues = validateWorkflow(broken, 'en');
  assert.ok(issues.length > 0);
  for (const issue of issues) {
    assert.ok(!CYRILLIC_RE.test(issue.message), `Validation issue has Cyrillic: ${issue.message}`);
  }

  const wf = templateDiagram('archetype_companion', 'en');
  const readiness = evaluateAgentReadiness(
    wf,
    {
      providers: [{ id: 'openai', name: 'OpenAI', configured: false }],
      mcpServers: [],
      memoryConnections: [],
    },
    'en',
  );
  assert.equal(readiness.ready, false);
  for (const item of readiness.missing) {
    assert.ok(!CYRILLIC_RE.test(item.label), `Readiness label has Cyrillic: ${item.label}`);
    assert.ok(!CYRILLIC_RE.test(item.message), `Readiness message has Cyrillic: ${item.message}`);
  }

  setActiveLocale('en');
  assert.equal(tr('Неизвестный тип узла.'), 'Unknown node type.');
  setActiveLocale('ru');
  assert.equal(tr('Неизвестный тип узла.'), 'Неизвестный тип узла.');
});

test(
  'i18n HTTP: X-Weltsicht-Locale translates tool catalog, errors, and preflight without breaking RU default',
  { timeout: 15000 },
  async (t) => {
    const runtime = await openRuntime(await tempDbPath(t));
    const server = createApi(runtime);
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const port = (server.address() as { port: number }).port;
    t.after(async () => {
      server.close();
      await once(server, 'close').catch(() => undefined);
      await runtime.close();
    });

    const base = `http://127.0.0.1:${port}`;

    const toolsEnRes = await fetch(`${base}/api/tools`, {
      headers: { 'x-weltsicht-locale': 'en' },
    });
    assert.equal(toolsEnRes.status, 200);
    const toolsEn = (await toolsEnRes.json()) as ToolCatalogItem[];
    assert.ok(toolsEn.length > 0);
    for (const tool of toolsEn) {
      assert.ok(
        !CYRILLIC_RE.test(tool.description),
        `Tool ${tool.name} desc has Cyrillic: ${tool.description}`,
      );
    }

    const toolsRuRes = await fetch(`${base}/api/tools`);
    const toolsRu = (await toolsRuRes.json()) as ToolCatalogItem[];
    assert.ok(toolsRu.some((item) => CYRILLIC_RE.test(item.description)));

    const err404En = await fetch(`${base}/api/workflows/does-not-exist/preflight`, {
      headers: { 'x-weltsicht-locale': 'en' },
    });
    assert.equal(err404En.status, 404);
    const body404En = (await err404En.json()) as { error: string };
    assert.equal(body404En.error, 'Workflow not found.');

    const draftBadEn = await fetch(`${base}/api/workflows/draft`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-weltsicht-locale': 'en' },
      body: JSON.stringify({ prompt: '   ' }),
    });
    assert.equal(draftBadEn.status, 400);
    const draftBadBody = (await draftBadEn.json()) as { error: string };
    assert.ok(!CYRILLIC_RE.test(draftBadBody.error), `Draft error has Cyrillic: ${draftBadBody.error}`);

    const wf = templateDiagram('starter', 'en');
    await fetch(`${base}/api/workflows/${wf.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-weltsicht-locale': 'en' },
      body: JSON.stringify({ workflow: wf, expectedRevision: 0 }),
    });
    const missingPreflight = await fetch(`${base}/api/workflows/unknown-wf-id/preflight`, {
      headers: { 'x-weltsicht-locale': 'en' },
    });
    assert.equal(missingPreflight.status, 404);
    const preflightErr = (await missingPreflight.json()) as { error: string };
    assert.ok(!CYRILLIC_RE.test(preflightErr.error));
  },
);

test(
  'i18n runtime: durable AI node receives English instructions, context wrapper, JSON contract, and Memory headers',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    const transcripts: string[] = [];
    faux.setResponses([
      (transcript) => {
        transcripts.push(JSON.stringify(transcript));
        return fauxAssistantMessage('{"answer":"verified"}');
      },
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await tempDbPath(t), models);
    try {
      const graph = templateDiagram('starter', 'en');
      const inputNode = graph.nodes[0];
      const ctxNode = graph.nodes[1];
      const outNode = graph.nodes[2];
      const agent = makeNode('agent', 600, 240, 'Analyst', 'en');
      agent.config.instructions = 'Analyze carefully and answer in JSON.';
      agent.config.prompt = 'Question: {{input}}';
      agent.config.responseFormat = 'json';
      agent.config.outputSchema =
        '{"type":"object","required":["answer"],"properties":{"answer":{"type":"string"}}}';
      const canon = makeNode('memory_canon', 300, 80, 'Canon', 'en');
      const state = makeNode('memory_state', 520, 80, 'State', 'en');
      graph.nodes = [inputNode, ctxNode, agent, canon, state, outNode];
      graph.links = [
        makeLink(inputNode.id, ctxNode.id, 'default', 'input', 'en'),
        makeLink(ctxNode.id, agent.id, 'default', 'input', 'en'),
        makeLink(agent.id, outNode.id, 'default', 'input', 'en'),
        makeMemoryLink(canon.id, agent.id, 'memory_canon', ['onCycleBoot']),
        makeMemoryLink(state.id, agent.id, 'memory_state', ['onBeforeStep', 'onAfterStep']),
      ];
      assert.deepEqual(validateWorkflow(graph, 'en'), []);

      const finalRun = await runWithLocale('en', async () => {
        await runtime.save(graph, 0);
        const started = await runtime.start(graph.id, 1, 'Check localization', crypto.randomUUID());
        const ref = await runtime.getRunRef(started.id);
        await runtime.harness.waitForTask(ref.taskId, BACKGROUND_CONTEXT);
        return runtime.run(started.id);
      });

      assert.equal(finalRun.status, 'completed');
      assert.equal(transcripts.length, 1);
      assert.ok(!CYRILLIC_RE.test(transcripts[0]), `Transcript leaked Cyrillic: ${transcripts[0]}`);
      assert.match(transcripts[0], /# Memory Initialization \(onCycleBoot\)/);
      assert.match(transcripts[0], /Task context:/);
      assert.match(transcripts[0], /STRICTLY as valid JSON/);
      assert.equal(getActiveLocale(), 'ru');
    } finally {
      await runtime.close();
    }
  },
);

test('i18n sessions: structured compaction and onYield self-repair localize cleanly in EN', () => {
  const summary = buildCompactionSummary(
    'structured_memory',
    [
      {
        role: 'user',
        content: [{ type: 'text', text: 'Ship bilingual UI' }],
        timestamp: 1,
      },
      {
        role: 'toolResult',
        toolCallId: 'c1',
        toolName: 'bash',
        content: [{ type: 'text', text: 'boom' }],
        isError: true,
        timestamp: 2,
      },
    ],
    'Keep error details',
    'en',
  );
  assert.ok(!CYRILLIC_RE.test(summary), `Compaction summary has Cyrillic: ${summary}`);
  assert.match(summary, /## Goals & Constraints/);
  assert.match(summary, /## Key Outcomes/);
  assert.match(summary, /## Additional Instructions/);

  const focusedInput = formatCompressorInput([], 'focus', 'en');
  assert.ok(!CYRILLIC_RE.test(focusedInput));
  assert.match(focusedInput, /\[Compaction Focus\]: focus/);

  const emptySlice = formatCompressorInput([], undefined, 'en');
  assert.ok(!CYRILLIC_RE.test(emptySlice));
  assert.match(emptySlice, /\[Empty history slice\]/);

  const guardMsg = evaluateGenerationGuard(
    'not json',
    {
      active: true,
      responseFormat: 'json',
      outputSchema: '',
      yieldCheckOperator: 'contains',
      yieldCheckValue: '',
      maxRepairs: 1,
      locale: 'en',
    },
    'en',
  );
  assert.ok(guardMsg);
  assert.ok(!CYRILLIC_RE.test(guardMsg), `Guard prompt has Cyrillic: ${guardMsg}`);
  assert.equal(YIELD_REPAIR_PREFIX, '[Проверка ответа Weltsicht]');
  assert.equal(YIELD_REPAIR_PREFIX_EN, '[Weltsicht Output Check]');
});

test('i18n CLI: --help --lang en and validate --lang en emit English without mutating default locale', async () => {
  let helpOut = '';
  const helpCode = await runCli(['--help', '--lang', 'en'], {
    stdout: (chunk) => {
      helpOut += chunk;
    },
    stderr: (chunk) => {
      helpOut += chunk;
    },
  });
  assert.equal(helpCode, 0);
  assert.match(helpOut, /Usage:/);
  assert.ok(!CYRILLIC_RE.test(helpOut), `CLI help leaked Cyrillic: ${helpOut}`);

  let valOut = '';
  const valCode = await runCli(['validate', 'template:research', '--lang', 'en'], {
    stdout: (chunk) => {
      valOut += chunk;
    },
    stderr: (chunk) => {
      valOut += chunk;
    },
  });
  assert.equal(valCode, 0);
  assert.match(valOut, /OK: Research → Critique → Synthesis \(5 nodes\)/);
  assert.ok(!CYRILLIC_RE.test(valOut), `CLI validate leaked Cyrillic: ${valOut}`);
  assert.equal(getActiveLocale(), 'ru');
});

test('i18n UI: all src/app Cyrillic strings translate cleanly to English without leftover raw template Cyrillic', async () => {
  const uiDir = resolve('src/app');
  const files = (await readdir(uiDir)).filter((f) => f.endsWith('.ts') || f.endsWith('.html'));
  const collected = new Set<string>();

  const extractExprLiterals = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      if (CYRILLIC_RE.test(node.text)) collected.add(node.text);
    } else {
      ts.forEachChild(node, extractExprLiterals);
    }
  };

  const collectFromTemplateText = (txt: string, fileLabel: string): void => {
    const startRe = /\bt\(/g;
    let m: RegExpExecArray | null;
    while ((m = startRe.exec(txt)) !== null) {
      let idx = m.index + 2;
      let depth = 1;
      let quote: string | null = null;
      const argsStart = idx;
      while (idx < txt.length && depth > 0) {
        const ch = txt[idx];
        if (quote) {
          if (ch === '\\') idx++;
          else if (ch === quote) quote = null;
        } else {
          if (ch === "'" || ch === '"' || ch === '`') quote = ch;
          else if (ch === '(') depth++;
          else if (ch === ')') depth--;
        }
        idx++;
      }
      const exprText = txt.slice(argsStart, idx - 1);
      const sf = ts.createSourceFile(`${fileLabel}.expr.ts`, `t(${exprText})`, ts.ScriptTarget.Latest, false);
      const stmt = sf.statements[0];
      if (stmt && ts.isExpressionStatement(stmt) && ts.isCallExpression(stmt.expression)) {
        for (const arg of stmt.expression.arguments) {
          extractExprLiterals(arg);
        }
      }
    }
  };

  const rawTemplateFailures: string[] = [];
  for (const file of files) {
    const content = await readFile(join(uiDir, file), 'utf8');
    if (file.endsWith('.html')) {
      collectFromTemplateText(content, file);
      const withoutT = content.replace(/t\([^)]*\)/g, '');
      const lines = withoutT.split(/\r?\n/);
      // Check lines outside multi-line t(...) expressions too
      let depth = 0;
      for (const [idx, line] of content.split(/\r?\n/).entries()) {
        if (CYRILLIC_RE.test(line) && !/\bt\(/.test(line) && depth === 0) {
          const prevLines = content
            .split(/\r?\n/)
            .slice(Math.max(0, idx - 4), idx + 1)
            .join('\n');
          if (!/\bt\([\s\S]*$/.test(prevLines)) {
            rawTemplateFailures.push(`${file}:${idx + 1}: ${line.trim()}`);
          }
        }
        depth += (line.match(/\{\{/g)?.length ?? 0) - (line.match(/\}\}/g)?.length ?? 0);
      }
      void lines;
    } else {
      const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node) && CYRILLIC_RE.test(node.text)) {
          if (/\bt\(/.test(node.text) && node.text.includes('<')) {
            collectFromTemplateText(node.text, file);
          } else {
            collected.add(node.text);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
  }

  assert.equal(rawTemplateFailures.length, 0, `Unwrapped HTML Cyrillic:\n${rawTemplateFailures.join('\n')}`);
  assert.ok(collected.size > 900, `Expected >900 collected UI strings, got ${collected.size}`);

  const untranslated: string[] = [];
  for (const raw of collected) {
    const en = tr(raw, 'en');
    if (CYRILLIC_RE.test(en)) untranslated.push(raw);
  }
  assert.equal(untranslated.length, 0, `Missing EN translations for UI strings:\n${untranslated.join('\n')}`);
});
