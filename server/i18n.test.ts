import assert from 'node:assert/strict';
import test from 'node:test';
import { EN_EXACT, EN_PATTERNS } from '../shared/i18n-en.js';
import { templateDiagram } from '../shared/templates.js';
import {
  evaluateAgentReadiness,
  getActiveLocale,
  isEnCatalogLoaded,
  localizeColors,
  localizeNodeDefinition,
  makeNode,
  NODE_DEFINITIONS,
  parseLocale,
  registerEnCatalog,
  setActiveLocale,
  tr,
  validateWorkflow,
  type TemplateKind,
} from '../shared/workflow.js';

const CYRILLIC_RE = /[\u0400-\u04FF]/;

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
