import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram } from '../shared/layout.js';
import {
  collectLoopBodyNodes,
  connectionIssue,
  emptyDiagram,
  extractAgentRequirements,
  instantiateCustomCompactionNode,
  instantiateCustomMemoryNode,
  makeCompactionLink,
  makeLink,
  makeMemoryLink,
  makeNode,
  parseCustomCompactionType,
  parseCustomMemoryType,
  parseDiagram,
  validateWorkflow,
} from '../shared/workflow.js';

function baseAgentDiagram() {
  const wf = emptyDiagram();
  const nIn = makeNode('input', 80, 240);
  const nAg = makeNode('agent', 380, 240, 'Агент');
  const nOut = makeNode('output', 680, 240);
  wf.nodes = [nIn, nAg, nOut];
  wf.links = [makeLink(nIn.id, nAg.id), makeLink(nAg.id, nOut.id)];
  return { wf, nIn, nAg, nOut };
}

test('compaction port accepts a single compaction_* node and rejects duplicates or wrong ports', () => {
  const { wf, nAg, nOut } = baseAgentDiagram();
  const sliding = makeNode('compaction_sliding', 120, 60);
  const llm = makeNode('compaction_llm', 360, 60);
  wf.nodes.push(sliding, llm);

  // Wrong target node/port
  assert.match(
    connectionIssue(wf, makeLink(sliding.id, nOut.id)) ?? '',
    /Модуль сжатия подключается только к входу «Сжатие»/,
  );
  assert.match(
    connectionIssue(wf, makeLink(sliding.id, nAg.id)) ?? '',
    /Модуль сжатия подключается только к входу «Сжатие»/,
  );
  assert.match(
    connectionIssue(wf, { ...makeCompactionLink(sliding.id, nAg.id), targetPort: 'memory' }) ?? '',
    /К порту «Память» подключаются только модули памяти/,
  );
  assert.match(
    connectionIssue(wf, makeCompactionLink(nAg.id, nOut.id)) ?? '',
    /К порту «Сжатие» подключаются только модули сжатия/,
  );

  // Valid single compaction connection
  const link1 = makeCompactionLink(sliding.id, nAg.id);
  assert.equal(connectionIssue(wf, link1), null);
  wf.links.push(link1);

  // Rejects second compaction module on same AI-узел
  const link2 = makeCompactionLink(llm.id, nAg.id);
  assert.match(connectionIssue(wf, link2) ?? '', /только один модуль сжатия/);
});

test('custom memory and compaction type specs validate, instantiate, roundtrip and extract requirements', () => {
  const memSpec = parseCustomMemoryType({
    id: 'mem_zep_hook',
    name: 'Zep Webhook Memory',
    description: 'Внешняя память через webhook',
    color: 'blue',
    backend: 'http_webhook',
    connectionId: 'zep-prod',
    sourcePath: 'users/main',
    defaultSlots: ['onBeforeStep', 'stepTools', 'onCycleComplete'],
    pushTokens: 450,
    rawLedger: 'on',
    streamScope: 'user_profile',
    templateText: 'Помни предпочтения пользователя.',
  });
  assert.equal(memSpec.backend, 'http_webhook');

  const compSpec = parseCustomCompactionType({
    id: 'comp_strict',
    name: 'Жёсткое сжатие фактов',
    description: 'Сохраняет только ключевые факты и сбрасывает в память',
    color: 'rose',
    strategy: 'custom_prompt',
    reserveTokens: 12000,
    keepRecentTokens: 8000,
    backgroundTokens: 60000,
    flushToMemory: 'on',
    compactionWorkflowId: '',
    promptText: 'Оставь только проверенные факты и открытые задачи.',
  });
  assert.equal(compSpec.strategy, 'custom_prompt');
  assert.equal(compSpec.reserveTokens, 12000);

  assert.throws(() => parseCustomMemoryType({ name: '', backend: 'http_webhook' }), /название/i);
  assert.throws(
    () => parseCustomMemoryType({ name: 'Bad', backend: 'http_webhook', sourcePath: '../secret' }),
    /путь/i,
  );
  assert.throws(() => parseCustomCompactionType({ name: 'Bad', reserveTokens: 100 }), /reserveTokens/);

  const { wf, nAg } = baseAgentDiagram();
  const state = makeNode('memory_state', 80, 60);
  const customMem = instantiateCustomMemoryNode(memSpec, 260, 60);
  const customComp = instantiateCustomCompactionNode(compSpec, 460, 60);
  wf.nodes.push(state, customMem, customComp);
  wf.links.push(
    makeMemoryLink(state.id, nAg.id, 'memory_state', ['onBeforeStep', 'onAfterStep']),
    makeMemoryLink(customMem.id, nAg.id, 'memory_custom', memSpec.defaultSlots, memSpec.backend),
    makeCompactionLink(customComp.id, nAg.id, customComp.label),
  );

  const parsed = parseDiagram(JSON.parse(JSON.stringify(wf)));
  assert.equal(validateWorkflow(parsed).length, 0);
  const restoredMem = parsed.nodes.find((n) => n.id === customMem.id)!;
  const restoredComp = parsed.nodes.find((n) => n.id === customComp.id)!;
  assert.equal(restoredMem.config.customTypeId, 'mem_zep_hook');
  assert.equal(restoredMem.config.memoryBackend, 'http_webhook');
  assert.equal(restoredComp.config.customTypeId, 'comp_strict');
  assert.equal(restoredComp.config.compactionReserveTokens, 12000);
  assert.equal(restoredComp.config.compactionBackgroundTokens, 60000);

  const reqs = extractAgentRequirements(parsed);
  assert.equal(reqs.memoryConnections.length, 1);
  assert.equal(reqs.memoryConnections[0].id, 'zep-prod');
  assert.equal(reqs.memoryConnections[0].backend, 'http_webhook');

  // Loop body ignores attachment ports, and layoutDiagram places compaction node before target
  assert.equal(collectLoopBodyNodes(parsed).size, 0);
  const laid = layoutDiagram(parsed);
  const laidComp = laid.nodes.find((n) => n.id === customComp.id)!;
  const laidAgent = laid.nodes.find((n) => n.id === nAg.id)!;
  assert.ok(laidComp.x < laidAgent.x);
});
