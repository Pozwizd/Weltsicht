import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFragment, instantiateFragment } from '../shared/fragments.js';
import { layoutDiagram } from '../shared/layout.js';
import {
  connectionIssue,
  emptyDiagram,
  evaluateAgentReadiness,
  extractAgentRequirements,
  makeLink,
  makeMemoryLink,
  makeNode,
  parseDiagram,
  validateWorkflow,
  type TemplateKind,
} from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';

function minimalAgentGraph() {
  const wf = emptyDiagram();
  const nIn = makeNode('input', 80, 240);
  const nAg = makeNode('agent', 380, 240, 'Агент');
  const nOut = makeNode('output', 680, 240);
  wf.nodes = [nIn, nAg, nOut];
  wf.links = [makeLink(nIn.id, nAg.id), makeLink(nAg.id, nOut.id)];
  return { wf, nIn, nAg, nOut };
}

test('memory port rules enforce memory_* -> agent:memory with multiple incoming connections', () => {
  const { wf, nIn, nAg, nOut } = minimalAgentGraph();
  const canon = makeNode('memory_canon', 80, 60);
  const state = makeNode('memory_state', 340, 60);
  wf.nodes.push(canon, state);

  // Allowed: multiple memory modules connected to agent:memory
  const linkCanon = makeMemoryLink(canon.id, nAg.id, 'memory_canon');
  const linkState = makeMemoryLink(state.id, nAg.id, 'memory_state');
  assert.equal(connectionIssue(wf, linkCanon), null);
  wf.links.push(linkCanon);
  assert.equal(connectionIssue(wf, linkState), null);
  wf.links.push(linkState);
  assert.deepEqual(validateWorkflow(wf), []);

  // Rejected: memory -> non-agent node
  assert.match(connectionIssue(wf, makeLink(canon.id, nOut.id, 'default', 'input')) ?? '', /Память/);

  // Rejected: flow node -> memory port
  assert.match(
    connectionIssue(wf, makeLink(nIn.id, nAg.id, 'default', 'memory')) ?? '',
    /только модули памяти/,
  );

  // Rejected: loop flag on memory link
  assert.match(
    connectionIssue(wf, { ...linkCanon, id: crypto.randomUUID(), loop: true }) ?? '',
    /Обратная связь цикла/,
  );
});

test('enforces all 4 hard memory validation rules', () => {
  // Rule 1: Single extractor — Wiki and Experiential both auto-writing same 'dialogue' scope
  {
    const { wf, nAg } = minimalAgentGraph();
    const state = makeNode('memory_state', 160, 60);
    const wiki = makeNode('memory_wiki', 380, 60);
    wiki.config.memoryStreamScope = 'dialogue';
    const exp = makeNode('memory_experiential', 600, 60);
    exp.config.memoryStreamScope = 'dialogue';
    wf.nodes.push(state, wiki, exp);
    wf.links.push(
      makeMemoryLink(state.id, nAg.id, 'memory_state', ['onAfterStep']),
      makeMemoryLink(wiki.id, nAg.id, 'memory_wiki', ['onCycleComplete']),
      makeMemoryLink(exp.id, nAg.id, 'memory_experiential', ['onCycleComplete']),
    );
    const issues = validateWorkflow(wf);
    assert.ok(issues.some((i) => i.nodeId === nAg.id && /Правило одного экстрактора/.test(i.message)));

    // Fix by separating Wiki to Pull-only (stepTools) or repo_docs scope
    wiki.config.memoryStreamScope = 'repo_docs';
    assert.deepEqual(validateWorkflow(wf), []);
  }

  // Rule 2: Raw ledger required when Experiential Memory is attached
  {
    const { wf, nAg } = minimalAgentGraph();
    const exp = makeNode('memory_experiential', 380, 60);
    wf.nodes.push(exp);
    wf.links.push(makeMemoryLink(exp.id, nAg.id, 'memory_experiential', ['onCycleComplete']));
    const issues = validateWorkflow(wf);
    assert.ok(issues.some((i) => i.nodeId === exp.id && /Правило сырого следа/.test(i.message)));

    // Fix by adding State & Ledger with onAfterStep
    const state = makeNode('memory_state', 160, 60);
    state.config.memoryRawLedger = 'on';
    wf.nodes.push(state);
    wf.links.push(makeMemoryLink(state.id, nAg.id, 'memory_state', ['onAfterStep']));
    assert.deepEqual(validateWorkflow(wf), []);
  }

  // Rule 3: Step cost — onAfterStep on Experiential inside cyclic loop is blocked
  {
    const wf = emptyDiagram();
    const nIn = makeNode('input', 80, 240);
    const nAg = makeNode('agent', 360, 240, 'Debug Agent');
    const cond = makeNode('condition', 660, 240);
    cond.config.value = 'OK';
    const nOut = makeNode('output', 960, 140);
    const state = makeNode('memory_state', 160, 60);
    const exp = makeNode('memory_experiential', 380, 60);
    wf.nodes = [nIn, nAg, cond, nOut, state, exp];
    wf.links = [
      makeLink(nIn.id, nAg.id),
      makeLink(nAg.id, cond.id),
      makeLink(cond.id, nOut.id, 'true'),
      { ...makeLink(cond.id, nAg.id, 'false'), loop: true, dashed: true, label: 'Повтор' },
      makeMemoryLink(state.id, nAg.id, 'memory_state', ['onAfterStep']),
      makeMemoryLink(exp.id, nAg.id, 'memory_experiential', ['onAfterStep']),
    ];
    const issues = validateWorkflow(wf);
    assert.ok(issues.some((i) => i.nodeId === nAg.id && /Правило цены шага/.test(i.message)));

    // Fix by switching Experiential link to onCycleComplete
    wf.links[5] = makeMemoryLink(exp.id, nAg.id, 'memory_experiential', ['onCycleComplete']);
    assert.deepEqual(validateWorkflow(wf), []);
  }

  // Rule 4: Push budget <= 2500 tokens on onBeforeStep
  {
    const { wf, nAg } = minimalAgentGraph();
    const state = makeNode('memory_state', 180, 60);
    state.config.memoryPushTokens = 1400;
    const exp = makeNode('memory_experiential', 420, 60);
    exp.config.memoryPushTokens = 1400;
    wf.nodes.push(state, exp);
    wf.links.push(
      makeMemoryLink(state.id, nAg.id, 'memory_state', ['onBeforeStep', 'onAfterStep']),
      makeMemoryLink(exp.id, nAg.id, 'memory_experiential', ['onBeforeStep', 'onCycleComplete']),
    );
    const issues = validateWorkflow(wf);
    assert.ok(issues.some((i) => i.nodeId === nAg.id && /Правило Push-бюджета/.test(i.message)));

    // Fix by reducing tokens or removing onBeforeStep
    exp.config.memoryPushTokens = 900;
    assert.deepEqual(validateWorkflow(wf), []);
  }
});

test('local .md / sqlite memory modules require zero connections while external backends check preflight', () => {
  const { wf, nAg } = minimalAgentGraph();
  const canon = makeNode('memory_canon', 80, 60);
  const state = makeNode('memory_state', 280, 60);
  const wiki = makeNode('memory_wiki', 480, 60);
  const rag = makeNode('memory_rag', 680, 60);
  wf.nodes.push(canon, state, wiki, rag);
  wf.links.push(
    makeMemoryLink(canon.id, nAg.id, 'memory_canon'),
    makeMemoryLink(state.id, nAg.id, 'memory_state'),
    makeMemoryLink(wiki.id, nAg.id, 'memory_wiki'),
    makeMemoryLink(rag.id, nAg.id, 'memory_rag'),
  );

  const localReqs = extractAgentRequirements(wf);
  assert.deepEqual(localReqs.memoryConnections, []);
  const localReport = evaluateAgentReadiness(wf, {
    providers: [{ id: 'openai', name: 'OpenAI', configured: true }],
    mcpServers: [],
    memoryConnections: [],
  });
  assert.equal(localReport.ready, true);

  // Switch RAG to qdrant and State to postgres -> preflight detects both
  rag.config.memoryBackend = 'qdrant';
  rag.config.memoryConnectionId = 'qdrant-docs';
  state.config.memoryBackend = 'postgres';
  state.config.memoryConnectionId = 'pg-prod';
  const extReqs = extractAgentRequirements(wf);
  assert.equal(extReqs.memoryConnections.length, 2);

  const missingReport = evaluateAgentReadiness(wf, {
    providers: [{ id: 'openai', name: 'OpenAI', configured: true }],
    mcpServers: [],
    memoryConnections: [],
  });
  assert.equal(missingReport.ready, false);
  assert.ok(missingReport.missing.some((m) => m.kind === 'memory_connection' && m.targetId === 'pg-prod'));
  assert.ok(
    missingReport.missing.some((m) => m.kind === 'memory_connection' && m.targetId === 'qdrant-docs'),
  );

  const readyReport = evaluateAgentReadiness(wf, {
    providers: [{ id: 'openai', name: 'OpenAI', configured: true }],
    mcpServers: [],
    memoryConnections: [
      { id: 'pg-prod', backend: 'postgres', configured: true },
      { id: 'qdrant-docs', backend: 'qdrant', configured: true },
    ],
  });
  assert.equal(readyReport.ready, true);
});

test('all 13 built-in templates (including 4 archetypes) validate, round-trip cleanly, and survive layout/fragments', () => {
  const kinds: TemplateKind[] = [
    'verify_fix',
    'webhook_triage',
    'scheduled_monitor',
    'codemode_research',
    'archetype_companion',
    'archetype_code_worker',
    'archetype_hybrid_mentor',
    'archetype_researcher',
    'perspectives',
    'compaction',
    'research',
    'decision',
    'starter',
  ];
  for (const kind of kinds) {
    const wf = templateDiagram(kind);
    assert.deepEqual(validateWorkflow(wf), [], `Template ${kind} has validation issues`);
    const reparsed = parseDiagram(JSON.parse(JSON.stringify(wf)));
    assert.equal(
      JSON.stringify(reparsed),
      JSON.stringify(wf),
      `Template ${kind} did not round-trip identically via parseDiagram`,
    );
    const laidOut = layoutDiagram(wf);
    assert.deepEqual(validateWorkflow(laidOut), [], `Template ${kind} broke validation after layoutDiagram`);
  }

  const mentor = templateDiagram('archetype_hybrid_mentor');
  const agentNode = mentor.nodes.find((n) => n.type === 'agent')!;
  const canonNode = mentor.nodes.find((n) => n.type === 'memory_canon')!;
  const frag = extractFragment(mentor, [canonNode.id, agentNode.id], 'Ядро ментора');
  assert.equal(frag.links.length, 1);
  assert.deepEqual(frag.links[0].memorySlots, ['onCycleBoot']);
  const inst = instantiateFragment(frag, 120, 120);
  assert.equal(inst.links[0].targetPort, 'memory');
  assert.deepEqual(inst.links[0].memorySlots, ['onCycleBoot']);
});
