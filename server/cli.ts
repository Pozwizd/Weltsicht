import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { Models } from '@earendil-works/pi-ai/models';
import { buildHarnessBundle, generatePiExtensionTs, parseHarnessBundle } from '../shared/pi-export.js';
import type { HarnessBundle } from '../shared/pi-export.js';
import {
  defaultConfig,
  parseDiagram,
  validateWorkflow,
  type Diagram,
  type TemplateKind,
  type ValidationIssue,
} from '../shared/workflow.js';
import { templateDiagram } from '../shared/templates.js';
import { openRuntime } from './runtime.js';

export type CliCommand = 'run' | 'validate' | 'export' | 'help';

export type ParsedCliArgs = {
  command: CliCommand;
  target?: string;
  input?: string;
  inputFile?: string;
  cwd?: string;
  db?: string;
  session?: string;
  approveAll: boolean;
  noExtensions: boolean;
  json: boolean;
  out?: string;
};

export type RunCliOptions = {
  models?: Models;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  cwd?: string;
};

const TEMPLATE_KINDS = new Set<TemplateKind>([
  'research',
  'decision',
  'starter',
  'perspectives',
  'compaction',
  'verify_fix',
]);

const USAGE = `Weltsicht Headless CLI

Использование:
  npm run cli -- run <target> --input "<текст>" [опции]
  npm run cli -- validate <target> [--json]
  npm run cli -- export <target> [--out <file.pi-extension.ts>]

Где <target>:
  <path>               Путь к .harness.json (пакет харнеса) или JSON графа v2/v3
  template:<kind>      Встроенный шаблон: starter | research | decision | perspectives | compaction | verify_fix

Опции:
  -i, --input <text>       Входная задача (или --input-file <path>)
      --input-file <path>  Прочитать входную задачу из файла
      --cwd <dir>          Рабочий каталог (по умолчанию текущий каталог)
      --db <path>          Путь к SQLite (по умолчанию WELTSICHT_DATABASE или .weltsicht/cli-runtime.sqlite)
      --session <id>       Продолжить существующую durable-сессию
      --approve-all        Установить toolPolicy='auto' (явные deny-правила сохраняются)
      --no-extensions      Не загружать локальные расширения из <cwd>/.weltsicht/extensions
      --out <file>         Записать результат экспорта в файл
      --json               Вывести структурированный JSON в stdout
  -h, --help               Показать справку
`;

function loadDotEnvSafe(): void {
  try {
    for (const [key, value] of Object.entries(parseEnv(readFileSync('.env', 'utf8')))) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const args = [...argv];
  if (!args.length || args.includes('-h') || args.includes('--help')) {
    return { command: 'help', approveAll: false, noExtensions: false, json: false };
  }

  const rawCommand = args.shift()!;
  if (rawCommand !== 'run' && rawCommand !== 'validate' && rawCommand !== 'export') {
    throw new Error(`Неизвестная команда "${rawCommand}". Ожидается: run, validate или export.`);
  }

  const parsed: ParsedCliArgs = {
    command: rawCommand,
    approveAll: false,
    noExtensions: false,
    json: false,
  };

  const valueFlags = new Set(['--input', '-i', '--input-file', '--cwd', '--db', '--session', '--out']);
  const positionals: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (token === '--approve-all') {
      parsed.approveAll = true;
      continue;
    }
    if (token === '--no-extensions') {
      parsed.noExtensions = true;
      continue;
    }
    if (token === '--json') {
      parsed.json = true;
      continue;
    }

    let flag = token;
    let inlineValue: string | undefined;
    const eq = token.indexOf('=');
    if (token.startsWith('--') && eq > 2) {
      flag = token.slice(0, eq);
      inlineValue = token.slice(eq + 1);
    }

    if (valueFlags.has(flag)) {
      const value = inlineValue ?? args[++i];
      if (value === undefined) {
        throw new Error(`Флаг ${flag} требует значение.`);
      }
      if (flag === '--input' || flag === '-i') parsed.input = value;
      else if (flag === '--input-file') parsed.inputFile = value;
      else if (flag === '--cwd') parsed.cwd = value;
      else if (flag === '--db') parsed.db = value;
      else if (flag === '--session') parsed.session = value;
      else if (flag === '--out') parsed.out = value;
      continue;
    }

    if (token.startsWith('-')) {
      throw new Error(`Неизвестный флаг "${token}".`);
    }
    positionals.push(token);
  }

  if (positionals.length > 1) {
    throw new Error(`Лишний позиционный аргумент: "${positionals[1]}".`);
  }
  parsed.target = positionals[0];
  return parsed;
}

async function loadTarget(
  target: string,
  baseCwd: string,
): Promise<{ bundle?: HarnessBundle; workflow: Diagram; compactionWorkflow?: Diagram }> {
  if (target.startsWith('template:')) {
    const kind = target.slice('template:'.length) as TemplateKind;
    if (!TEMPLATE_KINDS.has(kind)) {
      throw new Error(`Неизвестный шаблон "${kind}". Доступны: ${[...TEMPLATE_KINDS].join(', ')}.`);
    }
    return { workflow: templateDiagram(kind) };
  }

  const filePath = resolve(baseCwd, target);
  let rawText: string;
  try {
    rawText = await readFile(filePath, 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Не удалось прочитать файл "${filePath}": ${message}`);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new Error(`Файл "${filePath}" содержит некорректный JSON.`);
  }

  if (
    parsedJson &&
    typeof parsedJson === 'object' &&
    !Array.isArray(parsedJson) &&
    (parsedJson as Record<string, unknown>)['kind'] === 'weltsicht.harness-bundle'
  ) {
    const bundle = parseHarnessBundle(parsedJson);
    return {
      bundle,
      workflow: bundle.workflow,
      ...(bundle.compactionWorkflow ? { compactionWorkflow: bundle.compactionWorkflow } : {}),
    };
  }

  const workflow = parseDiagram(parsedJson);
  return { workflow };
}

function validateLoadedTarget(workflow: Diagram, compactionWorkflow?: Diagram): ValidationIssue[] {
  const issues = validateWorkflow(workflow);
  if (compactionWorkflow) {
    for (const issue of validateWorkflow(compactionWorkflow)) {
      issues.push({
        nodeId: issue.nodeId,
        message: `[compactionWorkflow] ${issue.message}`,
      });
    }
  }
  return issues;
}

export async function runCli(argv: string[], options?: RunCliOptions): Promise<number> {
  const stdout = options?.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const stderr = options?.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const baseCwd = resolve(options?.cwd ?? process.cwd());

  loadDotEnvSafe();

  let parsed: ParsedCliArgs;
  try {
    parsed = parseCliArgs(argv);
  } catch (error) {
    stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }

  if (parsed.command === 'help') {
    stdout(USAGE);
    return 0;
  }

  if (!parsed.target) {
    stderr(`Укажите <target> для команды ${parsed.command}.\n`);
    return 2;
  }

  let loaded: { bundle?: HarnessBundle; workflow: Diagram; compactionWorkflow?: Diagram };
  try {
    loaded = await loadTarget(parsed.target, baseCwd);
  } catch (error) {
    stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }

  if (parsed.command === 'validate') {
    const issues = validateLoadedTarget(loaded.workflow, loaded.compactionWorkflow);
    const valid = issues.length === 0;
    if (parsed.json) {
      stdout(
        `${JSON.stringify(
          {
            valid,
            workflowId: loaded.workflow.id,
            title: loaded.workflow.title,
            issues,
          },
          null,
          2,
        )}\n`,
      );
    } else if (valid) {
      stdout(`OK: ${loaded.workflow.title} (${loaded.workflow.nodes.length} узлов)\n`);
    } else {
      for (const issue of issues) stderr(`${issue.nodeId ? `[${issue.nodeId}] ` : ''}${issue.message}\n`);
    }
    return valid ? 0 : 2;
  }

  if (parsed.command === 'export') {
    const issues = validateLoadedTarget(loaded.workflow, loaded.compactionWorkflow);
    if (issues.length) {
      for (const issue of issues) stderr(`${issue.nodeId ? `[${issue.nodeId}] ` : ''}${issue.message}\n`);
      return 2;
    }
    const bundle =
      loaded.bundle ??
      buildHarnessBundle({
        workflow: loaded.workflow,
        ...(loaded.compactionWorkflow ? { compactionWorkflow: loaded.compactionWorkflow } : {}),
      });
    const tsContent = generatePiExtensionTs(bundle);
    if (parsed.out) {
      const outPath = resolve(baseCwd, parsed.out);
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, tsContent, 'utf8');
      stdout(`Экспортировано расширение pi.dev: ${outPath}\n`);
    } else {
      stdout(tsContent);
    }
    return 0;
  }

  // Command: run
  const issues = validateLoadedTarget(loaded.workflow, loaded.compactionWorkflow);
  if (issues.length) {
    if (parsed.json) {
      stdout(`${JSON.stringify({ status: 'invalid', issues }, null, 2)}\n`);
    } else {
      for (const issue of issues) stderr(`${issue.nodeId ? `[${issue.nodeId}] ` : ''}${issue.message}\n`);
    }
    return 2;
  }

  let inputText = parsed.input ?? '';
  if (!inputText && parsed.inputFile) {
    try {
      inputText = await readFile(resolve(baseCwd, parsed.inputFile), 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      stderr(`Не удалось прочитать файл входа: ${message}\n`);
      return 2;
    }
  }
  if (!inputText.trim()) {
    stderr('Укажите входную задачу через --input "<текст>" или --input-file <path>.\n');
    return 2;
  }

  if (loaded.workflow.nodes.some((node) => node.type === 'approval' && node.config.seconds === 0)) {
    const message =
      'Граф содержит узел «Подтверждение» без таймаута — интерактивное подтверждение недоступно в headless-режиме.';
    if (parsed.json) stdout(`${JSON.stringify({ status: 'invalid', error: message }, null, 2)}\n`);
    else stderr(`${message}\n`);
    return 2;
  }

  const runCwd = resolve(baseCwd, parsed.cwd ?? '.');
  const database = resolve(
    baseCwd,
    parsed.db ?? process.env['WELTSICHT_DATABASE'] ?? '.weltsicht/cli-runtime.sqlite',
  );
  await mkdir(dirname(database), { recursive: true });

  const runtime = await openRuntime(database, options?.models);
  try {
    if (!parsed.noExtensions) {
      await runtime.loadExtensions(runCwd);
    }

    const existing = await runtime.list();
    const upsertWorkflow = async (graph: Diagram) => {
      const prev = existing.find((item) => item.workflow.id === graph.id);
      return runtime.save(graph, prev?.revision ?? 0);
    };

    const savedCompaction = loaded.compactionWorkflow
      ? await upsertWorkflow(loaded.compactionWorkflow)
      : undefined;
    const savedWorkflow = await upsertWorkflow(loaded.workflow);

    const needsSession =
      Boolean(parsed.session) ||
      Boolean(loaded.bundle?.session) ||
      loaded.workflow.nodes.some(
        (node) =>
          node.type === 'compact' || (node.type === 'agent' && node.config.sessionMode !== 'isolated'),
      );

    let sessionId: string | undefined;
    if (parsed.session) {
      const existingSession = await runtime.sessions.get(parsed.session);
      sessionId = existingSession.id;
    } else if (needsSession) {
      const bundleSession = loaded.bundle?.session;
      const firstAgent = loaded.workflow.nodes.find((node) => node.type === 'agent');
      const defaults = defaultConfig();
      const created = await runtime.sessions.create({
        title: bundleSession?.title ?? loaded.workflow.title,
        cwd: runCwd,
        workflowId: savedWorkflow.workflow.id,
        provider: bundleSession?.provider ?? firstAgent?.config.provider ?? defaults.provider,
        model: bundleSession?.model ?? firstAgent?.config.model ?? defaults.model,
        thinkingLevel:
          bundleSession?.thinkingLevel ?? firstAgent?.config.thinkingLevel ?? defaults.thinkingLevel,
        instructions: bundleSession?.instructions ?? firstAgent?.config.instructions ?? '',
        tools: bundleSession?.tools ?? firstAgent?.config.tools ?? [],
        toolPolicy: parsed.approveAll ? 'auto' : (bundleSession?.toolPolicy ?? 'confirm'),
        toolRules: bundleSession?.toolRules ?? [],
        compactionStrategy: bundleSession?.compactionStrategy ?? 'default',
        ...(savedCompaction ? { compactionWorkflowId: savedCompaction.workflow.id } : {}),
      });
      sessionId = created.id;
    }

    const launched = sessionId
      ? await runtime.startSessionTurn(sessionId, {
          input: inputText,
          workflowId: savedWorkflow.workflow.id,
          revision: savedWorkflow.revision,
          requestId: crypto.randomUUID(),
        })
      : await runtime.start(
          savedWorkflow.workflow.id,
          savedWorkflow.revision,
          inputText,
          crypto.randomUUID(),
        );

    const ref = await runtime.getRunRef(launched.id);
    let stopGuard = false;
    const toolGuard = sessionId
      ? (async () => {
          while (!stopGuard) {
            const current = await runtime.sessions.get(sessionId).catch(() => null);
            if (current?.pendingTool) {
              await runtime.sessions
                .decideTool(sessionId, {
                  approvalId: current.pendingTool.id,
                  decision: 'deny',
                  reason:
                    'Интерактивное подтверждение инструмента недоступно в headless-режиме (используйте --approve-all или правило allow).',
                })
                .catch(() => undefined);
            }
            await delay(50);
          }
        })()
      : Promise.resolve();

    try {
      await runtime.harness.waitForTask(ref.taskId, BACKGROUND_CONTEXT);
    } finally {
      stopGuard = true;
      await toolGuard;
    }

    const finalRun = await runtime.run(launched.id);
    if (parsed.json) {
      stdout(
        `${JSON.stringify(
          {
            status: finalRun.status,
            runId: finalRun.id,
            ...(sessionId ? { sessionId } : {}),
            output: finalRun.output,
            ...(finalRun.error ? { error: finalRun.error } : {}),
            ...(finalRun.usage ? { usage: finalRun.usage } : {}),
            steps: finalRun.steps.map(({ id, nodeId, label, type, status, iteration, output, error }) => ({
              id,
              nodeId,
              label,
              type,
              status,
              ...(iteration ? { iteration } : {}),
              output,
              ...(error ? { error } : {}),
            })),
          },
          null,
          2,
        )}\n`,
      );
    } else if (finalRun.status === 'completed') {
      stdout(`${finalRun.output}\n`);
    } else {
      stderr(`${finalRun.error || `Запуск завершился со статусом: ${finalRun.status}`}\n`);
    }

    return finalRun.status === 'completed' ? 0 : 1;
  } finally {
    await runtime.close();
  }
}

const isEntrypoint = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  const a = resolve(entry);
  const b = fileURLToPath(import.meta.url);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
})();

if (isEntrypoint) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
