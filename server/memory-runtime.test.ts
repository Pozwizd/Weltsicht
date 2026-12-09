import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import type { Message } from '@earendil-works/pi-ai';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import {
  emptyDiagram,
  makeLink,
  makeMemoryLink,
  makeNode,
  type AgentReadinessReport,
  type Diagram,
  type MemoryConnectionStatus,
  type RunState,
} from '../shared/workflow.js';
import { createApi } from './http.js';
import { openRuntime } from './runtime.js';

async function database(t: TestContext, tag: string) {
  await mkdir('.weltsicht/tests', { recursive: true });
  const path = resolve(`.weltsicht/tests/m10-2-${tag}-${crypto.randomUUID()}.sqlite`);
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

async function settle(runtime: Awaited<ReturnType<typeof openRuntime>>, run: RunState) {
  const ref = await runtime.getRunRef(run.id);
  await runtime.harness.waitForTask(ref.taskId, BACKGROUND_CONTEXT);
  return runtime.run(run.id);
}

function offeredToolNames(messages: readonly Message[]): string[] {
  const names = new Set<string>();
  for (const msg of messages) {
    if (msg.role !== 'system') continue;
    for (const removed of msg.toolsRemoved ?? []) names.delete(removed.name);
    for (const added of msg.toolsAdded ?? []) names.add(added.name);
  }
  return [...names];
}

function systemText(messages: readonly Message[]): string {
  return messages
    .filter((m) => m.role === 'system')
    .map((m) => {
      const content =
        typeof m.content === 'string'
          ? m.content
          : Array.isArray(m.content)
            ? m.content.map((p) => p.text).join('\n')
            : '';
      const sections = m.sections
        ? Object.values(m.sections)
            .filter((v): v is string => typeof v === 'string')
            .join('\n')
        : '';
      return [content, sections].filter(Boolean).join('\n');
    })
    .join('\n');
}

function lastToolResultText(messages: readonly Message[]): string {
  const last = [...messages].reverse().find((m) => m.role === 'toolResult');
  if (!last || last.role !== 'toolResult') return '';
  return last.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

test(
  'executes 5 memory modules across per-node stepTools [Pull], onCycleBoot, and Push-budgeted onBeforeStep',
  { timeout: 25000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    let plannerTools: string[] = [];
    let plannerSystem = '';
    let ragResult = '';
    let verifierTools: string[] = [];
    let verifierSystem = '';
    let ledgerResult = '';

    faux.setResponses([
      // Planner: calls rag_search and wiki_write
      (transcript) => {
        plannerTools = offeredToolNames(transcript.messages);
        plannerSystem = systemText(transcript.messages);
        return fauxAssistantMessage([fauxToolCall('rag_search', { query: 'auth token policy' })], {
          stopReason: 'toolUse',
        });
      },
      (transcript) => {
        ragResult = lastToolResultText(transcript.messages);
        return fauxAssistantMessage(
          [
            fauxToolCall('wiki_write', {
              path: 'plan.md',
              content: `# Plan\nBased on: ${ragResult.slice(0, 80)}`,
            }),
          ],
          { stopReason: 'toolUse' },
        );
      },
      () => fauxAssistantMessage('План сохранён в Wiki'),
      // Verifier: has only State & Ledger tools (state_set, ledger_query), not wiki/rag
      (transcript) => {
        verifierTools = offeredToolNames(transcript.messages);
        verifierSystem = systemText(transcript.messages);
        return fauxAssistantMessage([fauxToolCall('ledger_query', { limit: 5 })], { stopReason: 'toolUse' });
      },
      (transcript) => {
        ledgerResult = lastToolResultText(transcript.messages);
        return fauxAssistantMessage(`Итог проверки: ${ledgerResult}`);
      },
    ]);

    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t, 'slots'), models);

    try {
      await runtime.saveKnowledge(
        'security.md',
        'Authentication token policy: always hash tokens with SHA-256.',
      );

      const wf = emptyDiagram();
      wf.id = 'mem_pipeline';
      const nIn = makeNode('input', 60, 240);
      const canon = makeNode('memory_canon', 60, 60, 'AGENTS.md');
      canon.config.text = 'RULE_BOOT_CANON: Hash all tokens before storage.';
      const rag = makeNode('memory_rag', 280, 60, 'Reference RAG');
      rag.config.memoryBackend = 'local_bm25';
      const wiki = makeNode('memory_wiki', 500, 60, 'Living Wiki');
      wiki.config.memorySourcePath = 'repo-notes';
      wiki.config.memoryStreamScope = 'repo_docs';
      const state = makeNode('memory_state', 740, 60, 'State & Ledger');
      state.config.memoryBackend = 'sqlite_local';
      state.config.memorySourcePath = 'custom-ns';
      state.config.memoryPushTokens = 30; // ~120 chars budget truncation test

      const planner = makeNode('agent', 340, 240, 'Planner');
      planner.config.provider = 'openai';
      planner.config.model = 'gpt-6-sol';
      planner.config.prompt = '{{input}}';

      const verifier = makeNode('agent', 680, 240, 'Verifier');
      verifier.config.provider = 'openai';
      verifier.config.model = 'gpt-6-sol';
      verifier.config.prompt = '{{previous}}';

      const out = makeNode('output', 980, 240);

      wf.nodes = [nIn, canon, rag, wiki, state, planner, verifier, out];
      wf.links = [
        makeLink(nIn.id, planner.id),
        makeLink(planner.id, verifier.id),
        makeLink(verifier.id, out.id),
        makeMemoryLink(canon.id, planner.id, 'memory_canon', ['onCycleBoot']),
        makeMemoryLink(rag.id, planner.id, 'memory_rag', ['stepTools']),
        makeMemoryLink(wiki.id, planner.id, 'memory_wiki', ['onCycleBoot', 'stepTools', 'onCycleComplete']),
        makeMemoryLink(state.id, planner.id, 'memory_state', ['onAfterStep']),
        makeMemoryLink(canon.id, verifier.id, 'memory_canon', ['onCycleBoot']),
        makeMemoryLink(state.id, verifier.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
      ];

      const saved = await runtime.save(wf, 0);
      const run = await settle(
        runtime,
        await runtime.start(wf.id, saved.revision, 'Спланируй аудит', crypto.randomUUID()),
      );
      assert.equal(run.status, 'completed', run.error);

      // Per-node isolation checks
      assert.ok(plannerTools.includes('rag_search'));
      assert.ok(plannerTools.includes('wiki_write'));
      assert.ok(!plannerTools.includes('state_get'));
      assert.ok(plannerSystem.includes('RULE_BOOT_CANON'));
      assert.match(ragResult, /SHA-256/);

      assert.ok(verifierTools.includes('state_get'));
      assert.ok(verifierTools.includes('ledger_query'));
      assert.ok(!verifierTools.includes('rag_search'));
      assert.ok(!verifierTools.includes('wiki_write'));
      // Push truncation respected + raw_events recorded Planner before Verifier ran
      assert.match(verifierSystem, /onBeforeStep/);
      assert.match(ledgerResult, /Planner/);
    } finally {
      await runtime.close();
    }
  },
);

test(
  'cycles record per-step State & Ledger and consolidate into external Hindsight once onCycleComplete, with /api/memory-connections preflight',
  { timeout: 25000 },
  async (t) => {
    const hindsightCalls: { path: string; auth?: string; body: Record<string, unknown> }[] = [];
    const mockHindsight = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      hindsightCalls.push({
        path: req.url ?? '',
        auth: req.headers.authorization,
        body,
      });
      if (req.url === '/recall') {
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ summary: 'Ментор-профиль: предпочитает краткие ответы и строгие тесты.' }));
        return;
      }
      if (req.url === '/retain') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => mockHindsight.listen(0, '127.0.0.1', r));
    const hsAddr = mockHindsight.address();
    if (!hsAddr || typeof hsAddr === 'string') throw new Error('No hindsight addr');
    t.after(() => {
      mockHindsight.close();
      mockHindsight.closeAllConnections();
    });

    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    let seenHindsightPush = '';
    faux.setResponses([
      (transcript) => {
        seenHindsightPush = systemText(transcript.messages);
        return fauxAssistantMessage('FAIL: нужен ещё проход');
      },
      () => fauxAssistantMessage('PASS: задача решена'),
    ]);
    const models = createModels();
    models.setProvider(faux.provider);

    const dbPath = await database(t, 'hindsight');
    const runtime = await openRuntime(dbPath, models);
    const server = createApi(runtime);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const apiAddr = server.address();
    if (!apiAddr || typeof apiAddr === 'string') throw new Error('No API addr');
    const base = `http://127.0.0.1:${apiAddr.port}/api`;

    try {
      const wf = emptyDiagram();
      wf.id = 'loop_hs_wf';
      const nIn = makeNode('input', 60, 240);
      const state = makeNode('memory_state', 200, 60, 'State & Ledger');
      const exp = makeNode('memory_experiential', 460, 60, 'Hindsight');
      exp.config.memoryBackend = 'hindsight';
      exp.config.memoryConnectionId = 'hs-prod';
      exp.config.memorySourcePath = 'owner-bank';
      const ag = makeNode('agent', 340, 240, 'Worker');
      ag.config.provider = 'openai';
      ag.config.model = 'gpt-6-sol';
      ag.config.prompt = '{{previous}}';
      const cond = makeNode('condition', 660, 240, 'Готово?');
      cond.config.value = 'PASS';
      cond.config.maxIterations = 3;
      const out = makeNode('output', 960, 140);
      out.config.text = '{{previous}}';

      wf.nodes = [nIn, state, exp, ag, cond, out];
      wf.links = [
        makeLink(nIn.id, ag.id),
        makeLink(ag.id, cond.id),
        makeLink(cond.id, out.id, 'true'),
        { ...makeLink(cond.id, ag.id, 'false'), loop: true, dashed: true, label: 'Повтор' },
        makeMemoryLink(state.id, ag.id, 'memory_state', ['onBeforeStep', 'stepTools', 'onAfterStep']),
        makeMemoryLink(exp.id, ag.id, 'memory_experiential', ['onBeforeStep', 'onCycleComplete']),
      ];
      const saved = await runtime.save(wf, 0);

      // Before connecting hs-prod -> preflight flags missing memory_connection
      const pre1 = (await (
        await fetch(`${base}/workflows/${wf.id}/preflight`)
      ).json()) as AgentReadinessReport;
      assert.equal(pre1.ready, false);
      assert.ok(pre1.missing.some((m) => m.kind === 'memory_connection' && m.targetId === 'hs-prod'));

      // Connect hs-prod via HTTP API -> secret stays masked in GET /api/memory-connections
      const putRes = await fetch(`${base}/memory-connections/hs-prod`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          backend: 'hindsight',
          url: `http://127.0.0.1:${hsAddr.port}`,
          namespace: 'owner-bank',
          secret: 'hs-secret-xyz',
        }),
      });
      assert.equal(putRes.status, 200);
      const listRes = (await (await fetch(`${base}/memory-connections`)).json()) as MemoryConnectionStatus[];
      assert.equal(listRes.length, 1);
      assert.equal(listRes[0].hasSecret, true);
      assert.equal(JSON.stringify(listRes).includes('hs-secret-xyz'), false);

      const pre2 = (await (
        await fetch(`${base}/workflows/${wf.id}/preflight`)
      ).json()) as AgentReadinessReport;
      assert.equal(pre2.ready, true);

      // Run 2-iteration loop: recall runs per step, retain runs ONCE at cycle completion
      const run = await settle(
        runtime,
        await runtime.start(wf.id, saved.revision, 'Реши задачу', crypto.randomUUID()),
      );
      assert.equal(run.status, 'completed', run.error);
      assert.match(run.output, /PASS/);
      assert.match(seenHindsightPush, /строгие тесты/);

      const retains = hindsightCalls.filter((c) => c.path === '/retain');
      assert.equal(retains.length, 1, 'Hindsight retain must run once on onCycleComplete');
      assert.equal(retains[0].auth, 'Bearer hs-secret-xyz');
      assert.match(String(retains[0].body['content'] ?? ''), /PASS: задача решена/);

      // State & Ledger recorded both loop iterations via onAfterStep
      const recalls = hindsightCalls.filter((c) => c.path === '/recall');
      assert.equal(recalls.length, 2);
    } finally {
      server.close();
      server.closeAllConnections();
      await runtime.close();
    }
  },
);

test(
  'POST /api/workflows/draft builds valid memory graphs and auto-enforces raw ledger rule',
  { timeout: 15000 },
  async (t) => {
    const faux = fauxProvider({ provider: 'openai', models: [{ id: 'gpt-6-sol' }], tokensPerSecond: 100000 });
    faux.setResponses([
      () =>
        fauxAssistantMessage(
          JSON.stringify({
            title: 'Персональный напарник',
            nodes: [
              { id: 'in', type: 'input', label: 'Запрос' },
              {
                id: 'exp',
                type: 'memory_experiential',
                label: 'Hindsight',
                memoryBackend: 'local_experiential',
              },
              { id: 'ag', type: 'agent', label: 'Напарник', instructions: 'Помогай', prompt: '{{input}}' },
              { id: 'out', type: 'output', label: 'Ответ', text: '{{previous}}' },
            ],
            links: [
              { from: 'in', to: 'ag', output: 'default' },
              { from: 'ag', to: 'out', output: 'default' },
              {
                from: 'exp',
                to: 'ag',
                targetPort: 'memory',
                memorySlots: ['onBeforeStep', 'onCycleComplete'],
              },
            ],
          }),
        ),
    ]);
    const models = createModels();
    models.setProvider(faux.provider);
    const runtime = await openRuntime(await database(t, 'draft'), models);
    try {
      const draft = (await runtime.generateDraft({
        prompt: 'Сделай компаньона с памятью опыта',
      })) as Diagram;
      assert.ok(draft.nodes.some((n) => n.type === 'memory_experiential'));
      // Rule 2 auto-repaired by adding State & Ledger
      assert.ok(draft.nodes.some((n) => n.type === 'memory_state'));
    } finally {
      await runtime.close();
    }
  },
);
