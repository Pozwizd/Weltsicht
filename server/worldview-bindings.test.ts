import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyDiagram, makeMemoryLink, makeNode } from '../shared/workflow.js';
import { worldviewFromDiagram } from '../shared/worldview.js';
import { resolveMemoryConnectionRef, worldviewMemoryBindings } from '../shared/worldview-bindings.js';

test('graph → worldview → bindings keeps module type, slots and token budget', () => {
  const graph = emptyDiagram();
  const agent = makeNode('agent', 400, 100, 'Агент');
  const canon = makeNode('memory_canon', 0, 0, 'Канон');
  canon.config.text = 'Правила';
  const state = makeNode('memory_state', 0, 100, 'Журнал');
  state.config.memoryPushTokens = 750;
  const wiki = makeNode('memory_wiki', 0, 200, 'Вики');
  const rag = makeNode('memory_rag', 0, 300, 'RAG');
  rag.config.memoryBackend = 'qdrant';
  rag.config.memoryConnectionId = 'Docs-Qdrant';
  const experiential = makeNode('memory_experiential', 0, 400, 'Опыт');
  graph.nodes = [agent, canon, state, wiki, rag, experiential];
  graph.links = [
    makeMemoryLink(canon.id, agent.id, 'memory_canon', ['onCycleBoot']),
    makeMemoryLink(state.id, agent.id, 'memory_state', ['onBeforeStep', 'onAfterStep']),
    makeMemoryLink(wiki.id, agent.id, 'memory_wiki', ['onCycleBoot', 'stepTools']),
    makeMemoryLink(rag.id, agent.id, 'memory_rag', ['stepTools']),
    makeMemoryLink(experiential.id, agent.id, 'memory_experiential', ['onBeforeStep', 'onAfterStep']),
  ];

  const worldview = worldviewFromDiagram(graph);
  const bindings = worldviewMemoryBindings(worldview, [{ id: 'Docs-Qdrant' }]);
  assert.equal(bindings.length, 5);
  const expected = [
    ['memory_canon', ['onCycleBoot']],
    ['memory_state', ['onBeforeStep', 'onAfterStep']],
    ['memory_wiki', ['onCycleBoot', 'stepTools']],
    ['memory_rag', ['stepTools']],
    ['memory_experiential', ['onBeforeStep', 'onAfterStep']],
  ] as const;
  bindings.forEach((binding, index) => {
    assert.equal(binding.node.type, expected[index][0]);
    assert.deepEqual(binding.slots, expected[index][1]);
    const source = graph.nodes.find((node) => node.label === binding.node.label)!;
    assert.equal(binding.node.config.memoryPushTokens, source.config.memoryPushTokens);
  });
  assert.equal(bindings[0].node.config.text, 'Правила');
  // The RAG module names WELTSICHT_MEMORY_DOCS_QDRANT_URL; the exact-case ID match is preferred only for exact IDs,
  // so the normalized lookup finds the first connection whose normalized ID matches.
  assert.equal(bindings[3].node.config.memoryConnectionId, 'Docs-Qdrant');
  assert.equal(bindings[3].node.config.memoryBackend, 'qdrant');
});

test('memory connections resolve by ID or by WELTSICHT_MEMORY_* env variable name', () => {
  const connections = [{ id: 'hindsight-main' }, { id: 'team_notes' }];
  assert.equal(resolveMemoryConnectionRef(connections, 'hindsight-main')?.id, 'hindsight-main');
  assert.equal(
    resolveMemoryConnectionRef(connections, 'WELTSICHT_MEMORY_HINDSIGHT_MAIN_URL')?.id,
    'hindsight-main',
  );
  assert.equal(
    resolveMemoryConnectionRef(connections, 'WELTSICHT_MEMORY_HINDSIGHT_MAIN_KEY')?.id,
    'hindsight-main',
  );
  assert.equal(resolveMemoryConnectionRef(connections, 'WELTSICHT_MEMORY_TEAM_NOTES_URL')?.id, 'team_notes');
  assert.equal(resolveMemoryConnectionRef(connections, 'missing'), undefined);
  assert.equal(resolveMemoryConnectionRef(connections, ''), undefined);
});
