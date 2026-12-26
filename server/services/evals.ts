import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import type { Models } from '@earendil-works/pi-ai/models';
import { AssistantEntry, type Extension } from '@earendil-works/pi-durable';
import { getDefaultModel } from '../../shared/defaults.js';
import { MODEL_ID_CHARS, RUN_INPUT_CHARS } from '../../shared/limits.js';
import {
  EVAL_ASSERTION_TYPES,
  evaluateCondition,
  extractJsonCandidate,
  isValidProviderId,
  parseDiagram,
  validateJsonOutput,
  validateWorkflow,
  type Diagram,
  type EvalAssertionType,
  type EvalBatchResult,
  type EvalCase,
  type EvalCaseResult,
  type EvalModelOverride,
  type ProviderSummary,
  type WorkflowEvalSuite,
} from '../../shared/workflow.js';
import { EvalSuiteDoc, RunDoc, WorkflowDoc, WorkflowHistoryDoc } from '../docs.js';
import { ApiError } from '../errors.js';
import { currentLocale, tr } from '../locale.js';
import type { RunAccess } from './runs.js';

type EvalDependencies = RunAccess & {
  models: Models;
  injectedModels: boolean;
  providers: () => Promise<ProviderSummary[]>;
  codemodeExtension: Extension;
  toolSearchExtension: Extension;
};

function parseEvalCase(raw: unknown, index: number): EvalCase {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new ApiError(400, 'Некорректный тестовый случай.');
  const item = raw as Record<string, unknown>;
  const input = typeof item['input'] === 'string' ? item['input'] : '';
  if (!input.trim() || input.length > RUN_INPUT_CHARS)
    throw new ApiError(400, `Кейс ${index + 1}: укажите входной текст до 20 000 символов.`);
  const assertion = item['assertion'];
  if (typeof assertion !== 'string' || !EVAL_ASSERTION_TYPES.includes(assertion as EvalAssertionType))
    throw new ApiError(400, `Кейс ${index + 1}: неизвестный тип проверки.`);
  const expected = typeof item['expected'] === 'string' ? item['expected'] : '';
  if (expected.length > 8000)
    throw new ApiError(400, `Кейс ${index + 1}: ожидаемое значение превышает 8000 символов.`);
  if (assertion !== 'not_empty' && !expected.trim())
    throw new ApiError(400, `Кейс ${index + 1}: укажите ожидаемое значение или критерий проверки.`);
  if (assertion === 'regex') {
    if (expected.trim().length > 500) {
      throw new ApiError(400, `Кейс ${index + 1}: регулярное выражение не должно превышать 500 символов.`);
    }
    try {
      new RegExp(expected.trim(), 'i');
    } catch {
      throw new ApiError(400, `Кейс ${index + 1}: некорректное регулярное выражение.`);
    }
  }
  if (assertion === 'json_schema') {
    try {
      const parsed: unknown = JSON.parse(expected);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    } catch {
      throw new ApiError(400, `Кейс ${index + 1}: JSON Schema должна быть корректным JSON-объектом.`);
    }
  }
  let maxTokens: number | undefined;
  if (item['maxTokens'] !== undefined && item['maxTokens'] !== null && item['maxTokens'] !== 0) {
    const val = item['maxTokens'];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > 10_000_000) {
      throw new ApiError(400, `Кейс ${index + 1}: лимит токенов должен быть от 1 до 10 000 000.`);
    }
    maxTokens = val;
  }
  let maxDurationMs: number | undefined;
  if (item['maxDurationMs'] !== undefined && item['maxDurationMs'] !== null && item['maxDurationMs'] !== 0) {
    const val = item['maxDurationMs'];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > 3_600_000) {
      throw new ApiError(400, `Кейс ${index + 1}: лимит длительности должен быть от 1 до 3 600 000 мс.`);
    }
    maxDurationMs = val;
  }
  let judgeProvider: string | undefined;
  if (typeof item['judgeProvider'] === 'string' && item['judgeProvider'].trim()) {
    if (!isValidProviderId(item['judgeProvider'].trim())) {
      throw new ApiError(400, `Кейс ${index + 1}: некорректный провайдер LLM-судьи.`);
    }
    judgeProvider = item['judgeProvider'].trim();
  }
  let judgeModel: string | undefined;
  if (typeof item['judgeModel'] === 'string' && item['judgeModel'].trim()) {
    if (item['judgeModel'].trim().length > MODEL_ID_CHARS) {
      throw new ApiError(400, `Кейс ${index + 1}: имя модели LLM-судьи превышает 150 символов.`);
    }
    judgeModel = item['judgeModel'].trim();
  }
  const label =
    typeof item['label'] === 'string' && item['label'].trim()
      ? item['label'].trim().slice(0, 120)
      : `Кейс ${index + 1}`;
  const id =
    typeof item['id'] === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(item['id'])
      ? item['id']
      : crypto.randomUUID();
  return {
    id,
    label,
    input,
    assertion: assertion as EvalAssertionType,
    expected,
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(maxDurationMs !== undefined ? { maxDurationMs } : {}),
    ...(judgeProvider ? { judgeProvider } : {}),
    ...(judgeModel ? { judgeModel } : {}),
  };
}

function createEvalJudge(
  { harness, models, providers, injectedModels, codemodeExtension, toolSearchExtension }: EvalDependencies,
  graph: Diagram,
  options?: { modelOverride?: EvalModelOverride },
) {
  const resolveJudgeModel = async (evalCase: EvalCase): Promise<{ provider: string; modelId: string }> => {
    const firstAgent = graph.nodes.find((node) => node.type === 'agent');
    const provider =
      evalCase.judgeProvider ||
      options?.modelOverride?.provider ||
      firstAgent?.config.provider ||
      models.getModels()[0]?.provider ||
      'openai';
    const modelId =
      evalCase.judgeModel ||
      (options?.modelOverride?.model ? options.modelOverride.model.trim() : '') ||
      firstAgent?.config.model ||
      models.getModels(provider)[0]?.id ||
      getDefaultModel().model;
    if (!injectedModels) {
      const provList = await providers();
      if (!provList.find((item) => item.id === provider)?.configured) {
        throw new ApiError(422, `Подключите провайдера ${provider} для оценки LLM-судьи.`);
      }
    }
    return { provider, modelId };
  };

  const runJudge = async (
    evalCase: EvalCase,
    candidateOutput: string,
  ): Promise<{ pass: boolean; reason: string }> => {
    const judgeLocale = currentLocale();
    const model = await resolveJudgeModel(evalCase);
    const conv = await harness.createConversation({ ownership: { kind: 'ownerless' } }, context);
    await conv.configure(
      {
        model,
        instructions:
          judgeLocale === 'en'
            ? 'You are a strict quality judge for an AI agent response. Return ONLY valid JSON with no commentary or markdown fences: {"pass": true|false, "reason": "short explanation"}'
            : 'Ты строгий судья качества ответа AI-агента. Верни ТОЛЬКО JSON без комментариев и markdown-блоков в формате: {"pass": true|false, "reason": "краткое объяснение"}',
        tools: [],
        extensions: { remove: [codemodeExtension, toolSearchExtension] },
      },
      context,
    );
    const submission = await conv.submit(
      {
        type: 'input',
        content:
          judgeLocale === 'en'
            ? `Input task:\n${evalCase.input}\n\nEvaluation criteria / rubric:\n${evalCase.expected}\n\nCandidate output:\n${candidateOutput}`
            : `Входная задача:\n${evalCase.input}\n\nКритерий / рубрика оценки:\n${evalCase.expected}\n\nОтвет кандидата:\n${candidateOutput}`,
      },
      context,
    );
    const settled = await submission.wait(context);
    if (settled.status !== 'done' || settled.type !== 'input' || settled.answer === undefined) {
      return { pass: false, reason: tr('LLM-судья не смог оценить ответ.', judgeLocale) };
    }
    const page = await conv.entries({ order: 'descending' }, 5, undefined, context);
    const entry = page.items.find((item) => item.id === settled.answer);
    const assistant = entry && AssistantEntry.is(entry) ? entry.model?.[0] : undefined;
    const rawText =
      assistant?.role === 'assistant'
        ? assistant.content
            .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
            .map((part) => part.text)
            .join('\n')
        : '';
    if (!rawText.trim()) return { pass: false, reason: tr('LLM-судья вернул пустой ответ.', judgeLocale) };
    const candidate = extractJsonCandidate(rawText);
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      const s = candidate.indexOf('{');
      const e = candidate.lastIndexOf('}');
      if (s >= 0 && e > s) {
        try {
          parsed = JSON.parse(candidate.slice(s, e + 1));
        } catch {
          return { pass: false, reason: tr('LLM-судья вернул некорректный JSON.', judgeLocale) };
        }
      } else {
        return { pass: false, reason: tr('LLM-судья вернул некорректный JSON.', judgeLocale) };
      }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        pass: false,
        reason: tr('LLM-судья должен вернуть JSON-объект {"pass":boolean,"reason":string}.', judgeLocale),
      };
    }
    const rec = parsed as Record<string, unknown>;
    return {
      pass: rec['pass'] === true,
      reason: typeof rec['reason'] === 'string' ? rec['reason'].slice(0, 500) : '',
    };
  };
  return runJudge;
}

export function createEvalService(deps: EvalDependencies) {
  const { harness, workspace, start: startRun, getRunRef } = deps;
  return {
    getEvals: async (workflowId: string): Promise<WorkflowEvalSuite> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId))
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      return (
        (await harness.snapshot(EvalSuiteDoc, workflowId, context)) ?? {
          workflowId,
          cases: [],
          batches: [],
        }
      );
    },
    saveEvals: async (workflowId: string, rawCases: unknown[]): Promise<WorkflowEvalSuite> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId))
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      if (rawCases.length > 20) throw new ApiError(400, 'Допускается до 20 тестовых случаев в наборе.');
      const cases = rawCases.map(parseEvalCase);
      await harness.commit(async (tx) => {
        const doc = await tx.doc(EvalSuiteDoc, workflowId, workflowId);
        doc.workflowId = workflowId;
        doc.cases = cases;
      }, context);
      return (await harness.snapshot(EvalSuiteDoc, workflowId, context))!;
    },
    runEvals: async (
      workflowId: string,
      revision: number,
      options?: { modelOverride?: EvalModelOverride },
    ): Promise<WorkflowEvalSuite> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId))
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      if (options?.modelOverride) {
        if (
          !isValidProviderId(options.modelOverride.provider) ||
          !options.modelOverride.model.trim() ||
          options.modelOverride.model.length > MODEL_ID_CHARS
        ) {
          throw new ApiError(400, 'Некорректное переопределение модели для прогона.');
        }
      }
      const indexed = (await workspace()).workflowIndex?.find((item) => item.id === workflowId);
      if (!indexed) throw new ApiError(404, 'Сначала сохраните граф.');
      const saved = await harness.snapshot(WorkflowDoc, workflowId, context);
      let rawGraph: unknown;
      if (saved && saved.revision === revision) {
        rawGraph = saved.workflow;
      } else {
        const history = await harness.snapshot(WorkflowHistoryDoc, workflowId, context);
        rawGraph = history?.revisions?.find((item) => item.revision === revision)?.workflow;
      }
      if (!rawGraph)
        throw new ApiError(409, 'Указанная версия графа не найдена. Сохраните текущий черновик.');
      const graph = parseDiagram(JSON.parse(JSON.stringify(rawGraph)));
      const issues = validateWorkflow(graph);
      if (issues.length) throw new ApiError(422, issues.map((item) => item.message).join('\n'));
      if (graph.nodes.some((node) => node.type === 'approval' && node.config.seconds === 0))
        throw new ApiError(
          422,
          'Пакетная проверка невозможна для графов с узлом подтверждения человеком без таймаута.',
        );
      const existing = (await harness.snapshot(EvalSuiteDoc, workflowId, context)) ?? {
        workflowId,
        cases: [],
        batches: [],
      };
      if (!existing.cases.length)
        throw new ApiError(400, 'Добавьте хотя бы один тестовый случай перед запуском проверки.');

      const runJudge = createEvalJudge(deps, graph, options);

      const normalizedOverride = options?.modelOverride
        ? { provider: options.modelOverride.provider, model: options.modelOverride.model.trim() }
        : undefined;
      const results: EvalCaseResult[] = [];
      for (const evalCase of existing.cases) {
        const launched = await startRun(
          workflowId,
          revision,
          evalCase.input,
          crypto.randomUUID(),
          undefined,
          undefined,
          {
            allowPinnedRevision: true,
            ...(normalizedOverride ? { modelOverride: normalizedOverride } : {}),
          },
        );
        const ref = await getRunRef(launched.id);
        await harness.waitForTask(ref.taskId, context);
        const finalRun = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
        const durationMs = Math.max(0, (finalRun.finishedAt || Date.now()) - finalRun.startedAt);
        const totalTokens = finalRun.usage?.totalTokens ?? 0;

        let passed = false;
        let reason = '';
        let judgeVerdict: string | undefined;
        if (finalRun.status !== 'completed') {
          passed = false;
          reason = tr(finalRun.error || `Запуск завершился со статусом ${finalRun.status}.`);
        } else if (evalCase.assertion === 'not_empty') {
          passed = finalRun.output.trim().length > 0;
          if (!passed) reason = tr('Получен пустой ответ.');
        } else if (evalCase.assertion === 'json_schema') {
          const check = validateJsonOutput(finalRun.output, evalCase.expected);
          passed = check.ok;
          if (!check.ok) reason = check.error;
        } else if (evalCase.assertion === 'llm_judge') {
          const judge = await runJudge(evalCase, finalRun.output);
          passed = judge.pass;
          judgeVerdict = judge.reason;
          if (!passed) reason = judge.reason || tr('Не прошёл оценку LLM-судьи.');
        } else {
          passed = evaluateCondition(evalCase.assertion, finalRun.output, evalCase.expected);
          if (!passed) reason = tr(`Ответ не удовлетворяет правилу «${evalCase.assertion}».`);
        }

        if (passed && evalCase.maxTokens && totalTokens > evalCase.maxTokens) {
          passed = false;
          reason = tr(`Превышен бюджет токенов кейса (${totalTokens} > ${evalCase.maxTokens}).`);
        } else if (passed && evalCase.maxDurationMs && durationMs > evalCase.maxDurationMs) {
          passed = false;
          reason = tr(`Превышен лимит времени кейса (${durationMs} мс > ${evalCase.maxDurationMs} мс).`);
        }

        results.push({
          caseId: evalCase.id,
          label: evalCase.label,
          runId: finalRun.id,
          passed,
          status: finalRun.status,
          output: finalRun.output.slice(0, 2000),
          expected: evalCase.expected,
          assertion: evalCase.assertion,
          durationMs,
          totalTokens,
          ...(finalRun.error ? { error: finalRun.error } : {}),
          ...(reason ? { reason } : {}),
          ...(judgeVerdict !== undefined ? { judgeVerdict } : {}),
        });
      }

      const batch: EvalBatchResult = {
        id: crypto.randomUUID(),
        revision,
        createdAt: Date.now(),
        passedCount: results.filter((item) => item.passed).length,
        totalCount: results.length,
        totalTokens: results.reduce((sum, item) => sum + item.totalTokens, 0),
        totalDurationMs: results.reduce((sum, item) => sum + item.durationMs, 0),
        ...(normalizedOverride ? { modelOverride: normalizedOverride } : {}),
        results,
      };
      await harness.commit(async (tx) => {
        const doc = await tx.doc(EvalSuiteDoc, workflowId, workflowId);
        doc.workflowId = workflowId;
        doc.batches = [batch, ...doc.batches].slice(0, 20);
      }, context);
      return (await harness.snapshot(EvalSuiteDoc, workflowId, context))!;
    },
  };
}
