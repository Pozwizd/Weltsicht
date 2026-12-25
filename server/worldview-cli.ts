/** `weltsicht worldview …`: inspect, validate, compile and run a saved `.weltsicht.json`. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Models } from '@earendil-works/pi-ai/models';
import { compileSystemPrompt, type MemoryDiagnostic, type PhaseRun } from '../shared/worldview-runtime.js';
import { resolveCompactionPlan, type Worldview, type WorldviewMode } from '../shared/worldview.js';
import { createPiCompletion, loadWorldviewFromFile, readWorldviewFile } from './worldview-loader.js';

export const WORLDVIEW_ACTIONS = ['inspect', 'validate', 'compile', 'check-memory', 'chat', 'agent'] as const;
type Action = (typeof WORLDVIEW_ACTIONS)[number];

type CliIo = {
  models?: Models;
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  cwd: string;
};
export type GraphRunner = (argv: string[], io: CliIo) => Promise<number>;

const USAGE = `Usage: npm run cli -- worldview <${WORLDVIEW_ACTIONS.join('|')}> <file.weltsicht.json> [options]
  --mode <chat|agent>     compile: which runtime bundle to print (default chat)
  -i, --input <text>      chat/agent: one message or task (chat without it is interactive, /exit ends)
  --provider <id>         Model provider (default: the file's model hint)
  --model <id>            Model id (use together with --provider)
  --context-window <n>    Override the context window used for the % compaction threshold
  --memory-file <path>    Local memory SQLite (default .weltsicht/worldview-memory.sqlite)
  --db <path>             Database whose .auth holds connected providers (default .weltsicht/runtime.sqlite)
  --approve-all           agent: let cognitive graph nodes use their tools
  --lang <ru|en>          Message language
  --json                  Structured output
`;

const FLAGS = [
  '--mode',
  '--input',
  '-i',
  '--provider',
  '--model',
  '--context-window',
  '--memory-file',
  '--db',
  '--lang',
];

export async function runWorldviewCli(argv: string[], io: CliIo, runGraph: GraphRunner): Promise<number> {
  const values = new Map<string, string>();
  const positionals: string[] = [];
  let json = false;
  let approveAll = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--json') json = true;
    else if (token === '--approve-all') approveAll = true;
    else if (token === '-h' || token === '--help') {
      io.stdout(USAGE);
      return 0;
    } else if (FLAGS.includes(token)) {
      const value = argv[++i];
      if (value === undefined) {
        io.stderr(`Flag ${token} requires a value.\n`);
        return 2;
      }
      values.set(token === '-i' ? '--input' : token, value);
    } else if (token.startsWith('-')) {
      io.stderr(`Unknown flag "${token}".\n${USAGE}`);
      return 2;
    } else positionals.push(token);
  }
  const action = positionals[0] as Action;
  const target = positionals[1];
  if (!WORLDVIEW_ACTIONS.includes(action) || !target || positionals.length > 2) {
    io.stderr(USAGE);
    return 2;
  }
  const file = resolve(io.cwd, target);
  const print = (value: unknown) => io.stdout(`${JSON.stringify(value, null, 2)}\n`);
  const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

  let loaded: Awaited<ReturnType<typeof readWorldviewFile>>;
  try {
    loaded = await readWorldviewFile(file);
  } catch (error) {
    io.stderr(`${messageOf(error)}\n`);
    return 2;
  }
  const { worldview, issues, secrets } = loaded;
  const lang = values.get('--lang') ?? worldview.metadata.locale;
  const say = (ru: string, en: string) => (lang.startsWith('en') ? en : ru);
  const errors = issues.filter((issue) => issue.level === 'error');
  if (secrets)
    io.stderr(
      `${say(`Предупреждение: в файле найдено секретов: ${secrets}. Они не используются.`, `Warning: ${secrets} secret value(s) found in the file. They are not used.`)}\n`,
    );

  if (action === 'validate') {
    if (json) print({ valid: !errors.length, issues });
    else {
      for (const issue of issues) io.stderr(`[${issue.level}] ${issue.path}: ${issue.message}\n`);
      if (!errors.length) io.stdout(`OK: ${worldview.metadata.name}\n`);
    }
    return errors.length ? 2 : 0;
  }
  if (action === 'inspect') {
    print({
      name: worldview.metadata.name,
      version: worldview.metadata.version,
      locale: worldview.metadata.locale,
      openingMessage: worldview.identity.openingMessage,
      memory: worldview.memory.modules.map((module) => `${module.label} (${module.type}, ${module.backend})`),
      compaction: `${worldview.compaction.triggerPercent}% ${worldview.compaction.strategy}`,
      phases: worldview.lifecycle.phases.filter((phase) => phase.enabled).map((phase) => phase.type),
      graphNodes: worldview.cognitiveGraph?.nodes.length ?? 0,
    });
    return 0;
  }
  if (errors.length) {
    for (const issue of errors) io.stderr(`${issue.path}: ${issue.message}\n`);
    return 2;
  }

  const contextFlag = values.get('--context-window');
  const contextWindow = contextFlag === undefined ? undefined : Number(contextFlag);
  if (contextWindow !== undefined && !(contextWindow >= 1000)) {
    io.stderr('--context-window must be a number of at least 1000\n');
    return 2;
  }

  if (action === 'compile') {
    const mode = (values.get('--mode') ?? 'chat') as WorldviewMode;
    if (mode !== 'chat' && mode !== 'agent') {
      io.stderr('--mode must be chat or agent\n');
      return 2;
    }
    const plan = resolveCompactionPlan(worldview.compaction, contextWindow ?? 128_000);
    const compiled = {
      mode,
      systemPrompt: compileSystemPrompt(worldview, mode),
      openingMessage: worldview.identity.openingMessage.trim(),
      compaction: plan,
      phases: worldview.lifecycle.phases.filter((phase) => phase.enabled),
      memory: worldview.memory,
      ...(worldview.targets[mode].model ? { model: worldview.targets[mode].model } : {}),
      ...(mode === 'agent'
        ? { policy: worldview.targets.agent, cognitiveGraph: worldview.cognitiveGraph ?? null }
        : {}),
    };
    if (json) print(compiled);
    else
      io.stdout(
        `${compiled.systemPrompt}\n\n--- openingMessage ---\n${compiled.openingMessage}\n--- compaction: ${plan.triggerPercent}% = ${plan.triggerTokens} / ${plan.contextWindowTokens} tokens ---\n`,
      );
    return 0;
  }

  const memoryFile = resolve(io.cwd, values.get('--memory-file') ?? '.weltsicht/worldview-memory.sqlite');
  const mode: WorldviewMode = action === 'agent' ? 'agent' : 'chat';
  const bundle = await loadWorldviewFromFile(file, { mode, memoryFile });
  const report = (diagnostics: MemoryDiagnostic[]) => {
    for (const item of diagnostics)
      if (!item.ok) io.stderr(`memory ${item.moduleId} ${item.op}: ${item.error}\n`);
  };
  const reportPhases = (phases: PhaseRun[]) => {
    for (const phase of phases) {
      report(phase.diagnostics);
      if (!phase.ok) io.stderr(`phase ${phase.type}: ${phase.error}\n`);
      else if (!json && phase.type === 'proactive') io.stdout(`${phase.output}\n`);
    }
  };
  let tempDir: string | undefined;
  try {
    if (action === 'check-memory') {
      const modules = await bundle.memory.check();
      const ok = modules.every((item) => item.ok);
      if (json) print({ ok, modules });
      else
        for (const item of modules)
          io.stdout(
            `${item.ok ? 'OK ' : 'ERR'} ${item.moduleId} (${item.backend}) ${item.latencyMs} ms${item.error ? `: ${item.error}` : ''}\n`,
          );
      return ok ? 0 : 1;
    }

    const input = values.get('--input');
    if (action === 'agent' && !input) {
      io.stderr(
        `${say('Для режима agent укажите задачу через --input.', 'Agent mode needs a task in --input.')}\n`,
      );
      return 2;
    }
    const provider = values.get('--provider');
    const model = values.get('--model');
    if (Boolean(provider) !== Boolean(model)) {
      io.stderr('--provider and --model go together\n');
      return 2;
    }
    const override = provider && model ? { provider, model } : undefined;
    const database = resolve(
      io.cwd,
      values.get('--db') ?? process.env['WELTSICHT_DATABASE'] ?? '.weltsicht/runtime.sqlite',
    );
    const hint = override ?? worldview.targets[mode].model;
    const llm = await createPiCompletion({
      database,
      ...(io.models ? { models: io.models } : {}),
      ...(hint ? { model: hint } : {}),
    });

    let dialogueExecutor: ((task: string, system: string) => Promise<string>) | undefined;
    const graph = worldview.cognitiveGraph;
    if (action === 'agent' && graph) {
      tempDir = await mkdtemp(join(tmpdir(), 'weltsicht-worldview-'));
      const path = join(tempDir, 'graph.json');
      dialogueExecutor = async (task, system) => {
        const prepared = {
          ...graph,
          nodes: graph.nodes.map((node) =>
            node.type === 'agent'
              ? {
                  ...node,
                  config: {
                    ...node.config,
                    ...(override ?? {}),
                    instructions: `${system}\n\n---\n\n${node.config.instructions}`,
                    maxTurns: node.config.maxTurns || worldview.targets.agent.maxTurns,
                    // A file from elsewhere never grants itself tools: the person running it does.
                    tools: approveAll ? node.config.tools : [],
                  },
                }
              : node,
          ),
        };
        await writeFile(path, JSON.stringify(prepared), 'utf8');
        let out = '';
        let err = '';
        await runGraph(
          [
            'run',
            path,
            '--input',
            task,
            '--json',
            '--db',
            `${database}.worldview-run`,
            '--lang',
            worldview.metadata.locale,
            ...(approveAll ? ['--approve-all'] : []),
          ],
          { ...io, models: llm.models, stdout: (chunk) => (out += chunk), stderr: (chunk) => (err += chunk) },
        );
        let result: { status?: string; output?: string; error?: string };
        try {
          result = JSON.parse(out) as typeof result;
        } catch {
          throw new Error(err.trim() || 'The cognitive graph did not run.');
        }
        if (result.status !== 'completed') throw new Error(result.error || `Graph status: ${result.status}`);
        return result.output ?? '';
      };
    }

    const session = bundle.createChatSession({
      complete: llm.complete,
      contextWindowTokens: contextWindow ?? llm.contextWindowTokens,
      ...(dialogueExecutor ? { dialogueExecutor } : {}),
    });
    const opening = await session.start();
    report(opening.diagnostics);
    const turns: unknown[] = [];
    const send = async (text: string) => {
      const turn = await session.send(text);
      report(turn.diagnostics);
      if (turn.compaction && !turn.compaction.ok) io.stderr(`compaction: ${turn.compaction.error}\n`);
      turns.push(turn);
      if (!json) io.stdout(`${turn.reply}\n`);
      reportPhases(turn.phases);
    };

    if (input !== undefined) await send(input);
    else {
      if (opening.openingMessage && !json) io.stdout(`${opening.openingMessage}\n`);
      const lines = createInterface({ input: process.stdin, terminal: false });
      for await (const line of lines) {
        if (line.trim() === '/exit') break;
        if (!line.trim()) continue;
        try {
          await send(line);
        } catch (error) {
          io.stderr(`${messageOf(error)}\n`);
        }
      }
      lines.close();
    }
    const end = await session.end();
    report(end.diagnostics);
    reportPhases(end.phases);
    if (json) print({ mode, openingMessage: opening.openingMessage, turns, sessionEnd: end });
    return 0;
  } catch (error) {
    io.stderr(`${messageOf(error)}\n`);
    return 1;
  } finally {
    bundle.close();
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  }
}
