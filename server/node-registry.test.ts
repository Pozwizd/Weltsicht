import assert from 'node:assert/strict';
import test from 'node:test';
import { EN_EXACT, EN_PATTERNS } from '../shared/i18n-en.js';
import {
  NODE_DEFINITIONS,
  defaultConfig,
  emptyDiagram,
  makeNode,
  nodeDefinition,
  nodeSummary,
  parseDiagram,
  registerEnCatalog,
  validateWorkflow,
  type NodeConfigFor,
} from '../shared/workflow.js';

registerEnCatalog(EN_EXACT, EN_PATTERNS);

test('node definitions drive creation, validation and canvas summaries for the same config', () => {
  const original = nodeDefinition('approval');
  const index = NODE_DEFINITIONS.indexOf(original);
  try {
    NODE_DEFINITIONS[index] = {
      ...original,
      defaults: (locale) => ({ text: locale, seconds: 17 }),
      validate: (config, add) => add(`seconds: ${config.seconds}`),
      summary: (config, locale) => `${locale}: ${config.text} / ${config.seconds}`,
    };
    const node = makeNode('approval', 0, 0, undefined, 'en');
    assert.deepEqual(node.config, { ...defaultConfig('en'), text: 'en', seconds: 17 });
    assert.equal(nodeSummary(node, 'ru'), 'ru: en / 17');
    const issues = validateWorkflow({ ...emptyDiagram(), nodes: [node] });
    assert.ok(issues.some((issue) => issue.nodeId === node.id && issue.message === 'seconds: 17'));
  } finally {
    NODE_DEFINITIONS[index] = original;
  }
});

test('makeNode preserves flat v3 configs, while missing fields in saved configs still use wire defaults', () => {
  const nodes = NODE_DEFINITIONS.map(({ type }) => makeNode(type, 0, 0));
  const graph = { ...emptyDiagram(), nodes };
  assert.deepEqual(parseDiagram(JSON.parse(JSON.stringify(graph))), graph);
  const approval = makeNode('approval', 0, 0, undefined, 'en');
  assert.equal(approval.config.seconds, 0);
  assert.equal(approval.config.text, 'Review the output and decide whether to continue.\n\n{{previous}}');
  const parsed = parseDiagram({ ...graph, nodes: [{ ...approval, config: {} }] });
  assert.deepEqual(parsed.nodes[0].config, defaultConfig());
  assert.notEqual(nodes[0].config.tools, nodes[1].config.tools);
});

test('nodeSummary localizes labels and keeps model, memory and compaction details', () => {
  for (const { type } of NODE_DEFINITIONS) {
    assert.doesNotMatch(
      nodeSummary(makeNode(type, 0, 0, undefined, 'en'), 'en'),
      /\p{Script=Cyrillic}/u,
      type,
    );
  }
  const agent = makeNode('agent', 0, 0);
  agent.config.toolExecutionMode = 'codemode';
  assert.equal(nodeSummary(agent), `${agent.config.provider} / ${agent.config.model} · Code Mode`);
  assert.equal(nodeSummary(makeNode('wait', 0, 0), 'en'), '5 sec · resumable');
  const output = makeNode('output', 0, 0);
  assert.equal(nodeSummary(output, 'en'), nodeDefinition('output', 'en').description);
  const rag = makeNode('memory_rag', 0, 0);
  rag.config.memoryBackend = 'qdrant';
  assert.equal(nodeSummary(rag), 'qdrant · qdrant-default');
  const llm = makeNode('compaction_llm', 0, 0);
  assert.equal(nodeSummary(llm), 'custom_prompt · 16384/20000 · flush');
  llm.config.compactionFlushToMemory = 'off';
  assert.equal(nodeSummary(llm), 'custom_prompt · 16384/20000');
});

test('validateWorkflow applies only the relevant node config checks and localizes their errors', () => {
  const condition = makeNode('condition', 0, 0);
  const invalid: NodeConfigFor<'condition'> = {
    source: 'previous',
    operator: 'regex',
    value: '[',
    maxIterations: 3,
  };
  assert.equal(nodeDefinition('condition').summary?.(invalid, 'ru'), 'Равно: [');
  Object.assign(condition.config, invalid);
  const memory = makeNode('memory_wiki', 0, 0);
  memory.config.memorySourcePath = '../private';
  const compact = makeNode('compact', 0, 0);
  const policy = makeNode('compaction_custom', 0, 0);
  const nodes = [condition, memory, compact, policy];
  for (const node of nodes) node.config.compactionWorkflowId = 'bad id';
  const graph = { ...emptyDiagram(), nodes };
  const issues = validateWorkflow(graph, 'ru');
  assert.ok(
    issues.some(
      (issue) =>
        issue.nodeId === condition.id && issue.message === 'Некорректное регулярное выражение в условии.',
    ),
  );
  assert.ok(
    issues.some(
      (issue) => issue.nodeId === memory.id && issue.message === 'Некорректный путь источника памяти.',
    ),
  );
  assert.deepEqual(
    validateWorkflow(graph, 'en')
      .filter((issue) => issue.message === 'Invalid compressor workflow ID.')
      .map((issue) => issue.nodeId),
    [compact.id, policy.id],
  );
});

test('numeric field metadata keeps integer-only limits distinct from fractional delays', () => {
  const wait = makeNode('wait', 0, 0);
  wait.config.seconds = 1.5;
  const approval = makeNode('approval', 0, 0);
  approval.config.maxIterations = 1.5;
  const state = makeNode('memory_state', 0, 0);
  state.config.memoryPushTokens = 1.5;
  const graph = { ...emptyDiagram(), nodes: [wait, approval, state] };
  const issues = validateWorkflow(graph, 'ru');
  assert.ok(!issues.some((issue) => issue.message === 'Некорректная длительность.'));
  assert.ok(
    issues.some(
      (issue) =>
        issue.nodeId === approval.id && issue.message === 'Лимит итераций цикла должен быть от 1 до 50.',
    ),
  );
  assert.ok(
    issues.some(
      (issue) =>
        issue.nodeId === state.id && issue.message === 'Лимит Push-впрыска должен быть от 0 до 2500 токенов.',
    ),
  );
});
