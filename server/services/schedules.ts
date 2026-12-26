import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import { RUN_INPUT_CHARS } from '../../shared/limits.js';
import {
  CONDITION_OPERATORS,
  evaluateCondition,
  isWithinScheduleWindow,
  parseDiagram,
  validateWorkflow,
  type ConditionOperator,
  type RunState,
  type WorkflowSchedule,
} from '../../shared/workflow.js';
import { RunDoc, ScheduleDoc, WorkflowDoc, WorkspaceDoc } from '../docs.js';
import { ApiError } from '../errors.js';
import type { RunAccess } from './runs.js';

type ScheduleInput = {
  id?: string;
  workflowId: string;
  input: string;
  intervalMinutes: number;
  enabled?: boolean;
  activeDays?: number[];
  windowStartHour?: number;
  windowEndHour?: number;
  maxRuns?: number;
  stopOnConsecutiveFailures?: number;
  stopOutputOperator?: ConditionOperator;
  stopWhenOutputMatches?: string;
};

function parseScheduleOptions(input: ScheduleInput) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(input.workflowId)) {
    throw new ApiError(400, 'Некорректный идентификатор графа.');
  }
  if (input.id !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(input.id)) {
    throw new ApiError(400, 'Некорректный идентификатор расписания.');
  }
  if (typeof input.input !== 'string' || !input.input.trim() || input.input.length > RUN_INPUT_CHARS) {
    throw new ApiError(400, 'Укажите входной текст до 20 000 символов.');
  }
  if (
    !Number.isSafeInteger(input.intervalMinutes) ||
    input.intervalMinutes < 1 ||
    input.intervalMinutes > 10080
  ) {
    throw new ApiError(400, 'Интервал должен быть от 1 до 10080 минут.');
  }
  let activeDays: number[] | undefined;
  if (input.activeDays !== undefined) {
    if (
      !Array.isArray(input.activeDays) ||
      input.activeDays.some((d) => typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 6)
    ) {
      throw new ApiError(400, 'Дни недели должны быть числами от 0 до 6.');
    }
    const unique = [...new Set(input.activeDays)].sort((a, b) => a - b);
    if (unique.length > 0 && unique.length < 7) activeDays = unique;
  }
  const checkHour = (h: unknown, label: string): number | undefined => {
    if (h === undefined || h === null || h === '') return undefined;
    if (typeof h !== 'number' || !Number.isInteger(h) || h < 0 || h > 23) {
      throw new ApiError(400, `${label} должен быть целым числом от 0 до 23.`);
    }
    return h;
  };
  const windowStartHour = checkHour(input.windowStartHour, 'Начальный час окна');
  const windowEndHour = checkHour(input.windowEndHour, 'Конечный час окна');
  if ((windowStartHour === undefined) !== (windowEndHour === undefined)) {
    throw new ApiError(400, 'Укажите оба часа активного окна (начало и конец).');
  }
  let maxRuns: number | undefined;
  if (input.maxRuns !== undefined && input.maxRuns !== null && input.maxRuns !== 0) {
    if (!Number.isSafeInteger(input.maxRuns) || input.maxRuns < 1 || input.maxRuns > 10000) {
      throw new ApiError(400, 'Максимум запусков расписания должен быть от 1 до 10000.');
    }
    maxRuns = input.maxRuns;
  }
  let stopOnConsecutiveFailures: number | undefined;
  if (
    input.stopOnConsecutiveFailures !== undefined &&
    input.stopOnConsecutiveFailures !== null &&
    input.stopOnConsecutiveFailures !== 0
  ) {
    if (
      !Number.isSafeInteger(input.stopOnConsecutiveFailures) ||
      input.stopOnConsecutiveFailures < 1 ||
      input.stopOnConsecutiveFailures > 20
    ) {
      throw new ApiError(400, 'Лимит ошибок подряд должен быть от 1 до 20.');
    }
    stopOnConsecutiveFailures = input.stopOnConsecutiveFailures;
  }
  let stopWhenOutputMatches: string | undefined;
  let stopOutputOperator: ConditionOperator | undefined;
  if (input.stopWhenOutputMatches !== undefined && input.stopWhenOutputMatches.trim()) {
    if (input.stopWhenOutputMatches.length > 500) {
      throw new ApiError(400, 'Условие авто-остановки расписания не должно превышать 500 символов.');
    }
    const op = input.stopOutputOperator ?? 'contains';
    if (!CONDITION_OPERATORS.includes(op)) {
      throw new ApiError(400, 'Некорректный оператор авто-остановки расписания.');
    }
    if (op === 'regex') {
      try {
        new RegExp(input.stopWhenOutputMatches.trim(), 'i');
      } catch {
        throw new ApiError(400, 'Некорректное регулярное выражение авто-остановки расписания.');
      }
    }
    stopWhenOutputMatches = input.stopWhenOutputMatches.trim();
    stopOutputOperator = op;
  }
  return {
    activeDays,
    windowStartHour,
    windowEndHour,
    maxRuns,
    stopOnConsecutiveFailures,
    stopOutputOperator,
    stopWhenOutputMatches,
  };
}

function createScheduleRunner({ harness, workspace, start: startRun, getRunRef }: RunAccess, tickMs: number) {
  const activeScheduleRuns = new Set<string>();
  let closed = false;
  const executeScheduleById = async (
    scheduleId: string,
    throwIfRunning: boolean,
  ): Promise<{ schedule: WorkflowSchedule; run: RunState } | null> => {
    if (closed) return null;
    if (activeScheduleRuns.has(scheduleId)) {
      if (throwIfRunning) throw new ApiError(409, 'Этот запланированный запуск уже выполняется.');
      return null;
    }
    const schedSnap = await harness.snapshot(ScheduleDoc, context);
    const rawSched = schedSnap?.schedules?.[scheduleId];
    if (!rawSched) throw new ApiError(404, 'Расписание не найдено.');
    const schedule = JSON.parse(JSON.stringify(rawSched)) as WorkflowSchedule;
    activeScheduleRuns.add(scheduleId);
    try {
      const indexed = (await workspace()).workflowIndex?.find((item) => item.id === schedule.workflowId);
      if (!indexed) throw new ApiError(404, 'Связанный граф не найден.');
      const launched = await startRun(
        schedule.workflowId,
        indexed.revision,
        schedule.input,
        `sched-${crypto.randomUUID()}`,
      );
      const ref = await getRunRef(launched.id);
      if (launched.status !== 'completed' && launched.status !== 'failed' && launched.status !== 'aborted') {
        await harness.waitForTask(ref.taskId, context);
      }
      const finalRun = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
      const runCopy = JSON.parse(JSON.stringify(finalRun)) as RunState;
      let updatedSchedule!: WorkflowSchedule;
      await harness.commit(async (tx) => {
        const doc = await tx.doc(ScheduleDoc);
        const current = doc.schedules?.[scheduleId];
        if (!current) {
          updatedSchedule = {
            ...schedule,
            lastRunAt: Date.now(),
            lastRunId: runCopy.id,
            lastStatus: runCopy.status,
            ...(runCopy.error ? { lastError: runCopy.error } : {}),
            runCount: schedule.runCount + 1,
          };
          return;
        }
        const now = Date.now();
        current.lastRunAt = now;
        current.lastRunId = runCopy.id;
        current.lastStatus = runCopy.status;
        if (runCopy.error) current.lastError = runCopy.error;
        else delete current.lastError;
        current.runCount += 1;
        current.consecutiveFailures =
          runCopy.status === 'completed' ? 0 : (current.consecutiveFailures ?? 0) + 1;
        if (
          current.stopWhenOutputMatches?.trim() &&
          runCopy.status === 'completed' &&
          evaluateCondition(
            current.stopOutputOperator ?? 'contains',
            runCopy.output,
            current.stopWhenOutputMatches,
          )
        ) {
          current.enabled = false;
          current.stoppedReason = 'goal_reached';
        } else if (current.maxRuns && current.runCount >= current.maxRuns) {
          current.enabled = false;
          current.stoppedReason = 'max_runs';
        } else if (
          current.stopOnConsecutiveFailures &&
          current.consecutiveFailures >= current.stopOnConsecutiveFailures
        ) {
          current.enabled = false;
          current.stoppedReason = 'consecutive_failures';
        }
        current.nextRunAt = now + current.intervalMinutes * 60_000;
        current.updatedAt = now;
        updatedSchedule = JSON.parse(JSON.stringify(current)) as WorkflowSchedule;
      }, context);
      return { schedule: updatedSchedule, run: runCopy };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Ошибка запуска по расписанию.';
      await harness
        .commit(async (tx) => {
          const doc = await tx.doc(ScheduleDoc);
          const current = doc.schedules?.[scheduleId];
          if (!current) return;
          const now = Date.now();
          current.lastRunAt = now;
          current.lastError = message;
          current.consecutiveFailures = (current.consecutiveFailures ?? 0) + 1;
          if (
            current.stopOnConsecutiveFailures &&
            current.consecutiveFailures >= current.stopOnConsecutiveFailures
          ) {
            current.enabled = false;
            current.stoppedReason = 'consecutive_failures';
          }
          current.nextRunAt = now + current.intervalMinutes * 60_000;
          current.updatedAt = now;
        }, context)
        .catch(() => undefined);
      if (throwIfRunning) throw error;
      return null;
    } finally {
      activeScheduleRuns.delete(scheduleId);
    }
  };
  const tickSchedules = async (now = Date.now()): Promise<number> => {
    if (closed) return 0;
    const schedSnap = await harness.snapshot(ScheduleDoc, context);
    const due = (Object.values(schedSnap?.schedules ?? {}) as WorkflowSchedule[]).filter(
      (item) =>
        item.enabled &&
        item.nextRunAt <= now &&
        isWithinScheduleWindow(item, now) &&
        !activeScheduleRuns.has(item.id),
    );
    let executed = 0;
    for (const item of due) {
      if (closed) break;
      const result = await executeScheduleById(item.id, false).catch(() => null);
      if (result) executed += 1;
    }
    return executed;
  };
  const scheduleTimer =
    tickMs > 0
      ? setInterval(() => {
          void tickSchedules().catch(() => undefined);
        }, tickMs)
      : undefined;
  scheduleTimer?.unref();
  return {
    executeScheduleById,
    tickSchedules,
    close: () => {
      closed = true;
      if (scheduleTimer) clearInterval(scheduleTimer);
    },
  };
}

export function createScheduleService(deps: RunAccess, tickMs?: number) {
  const { harness, workspace } = deps;
  const { executeScheduleById, tickSchedules, close } = createScheduleRunner(deps, tickMs ?? 15_000);
  const api = {
    listSchedules: async (workflowId?: string): Promise<WorkflowSchedule[]> => {
      if (workflowId !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId)) {
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      }
      const index = (await workspace()).workflowIndex ?? [];
      const titles = new Map(index.map((item) => [item.id, item.title]));
      const schedSnap = await harness.snapshot(ScheduleDoc, context);
      const list = (Object.values(schedSnap?.schedules ?? {}) as WorkflowSchedule[])
        .map((item) => {
          const copy = JSON.parse(JSON.stringify(item)) as WorkflowSchedule;
          copy.title = titles.get(copy.workflowId) ?? copy.title;
          return copy;
        })
        .filter((item) => !workflowId || item.workflowId === workflowId)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      return list;
    },
    saveSchedule: async (input: ScheduleInput): Promise<WorkflowSchedule> => {
      const {
        activeDays,
        windowStartHour,
        windowEndHour,
        maxRuns,
        stopOnConsecutiveFailures,
        stopOutputOperator,
        stopWhenOutputMatches,
      } = parseScheduleOptions(input);
      const id = input.id ?? crypto.randomUUID();
      let saved!: WorkflowSchedule;
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        const indexed = (state.workflowIndex ?? []).find((item) => item.id === input.workflowId);
        if (!indexed) throw new ApiError(404, 'Сначала сохраните граф.');
        const currentDoc = await tx.doc(WorkflowDoc, input.workflowId, input.workflowId);
        const graph = parseDiagram(JSON.parse(JSON.stringify(currentDoc.workflow)));
        const issues = validateWorkflow(graph);
        if (issues.length) throw new ApiError(422, issues.map((item) => item.message).join('\n'));
        if (graph.nodes.some((node) => node.type === 'approval' && node.config.seconds === 0)) {
          throw new ApiError(422, 'Нельзя создать расписание для графа с узлом подтверждения без таймаута.');
        }
        const schedDoc = await tx.doc(ScheduleDoc);
        schedDoc.schedules ??= {};
        const existing = schedDoc.schedules[id];
        if (!existing && Object.keys(schedDoc.schedules).length >= 100) {
          throw new ApiError(422, 'Достигнут лимит 100 расписаний.');
        }
        if (existing && existing.workflowId !== input.workflowId) {
          throw new ApiError(409, 'Это расписание привязано к другому графу.');
        }
        const now = Date.now();
        const enabled = input.enabled ?? existing?.enabled ?? true;
        const resolvedDays = input.activeDays !== undefined ? activeDays : existing?.activeDays;
        const resolvedStart =
          input.windowStartHour !== undefined ? windowStartHour : existing?.windowStartHour;
        const resolvedEnd = input.windowEndHour !== undefined ? windowEndHour : existing?.windowEndHour;
        const resolvedMaxRuns = input.maxRuns !== undefined ? maxRuns : existing?.maxRuns;
        const resolvedConsec =
          input.stopOnConsecutiveFailures !== undefined
            ? stopOnConsecutiveFailures
            : existing?.stopOnConsecutiveFailures;
        const resolvedStopMatch =
          input.stopWhenOutputMatches !== undefined ? stopWhenOutputMatches : existing?.stopWhenOutputMatches;
        const resolvedStopOp =
          input.stopWhenOutputMatches !== undefined ? stopOutputOperator : existing?.stopOutputOperator;
        const resetStop = enabled && Boolean(existing?.stoppedReason);
        saved = {
          id,
          workflowId: input.workflowId,
          title: graph.title,
          input: input.input.trim(),
          intervalMinutes: input.intervalMinutes,
          enabled,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          nextRunAt: now + input.intervalMinutes * 60_000,
          ...(existing?.lastRunAt !== undefined ? { lastRunAt: existing.lastRunAt } : {}),
          ...(existing?.lastRunId !== undefined ? { lastRunId: existing.lastRunId } : {}),
          ...(existing?.lastStatus !== undefined ? { lastStatus: existing.lastStatus } : {}),
          ...(existing?.lastError !== undefined ? { lastError: existing.lastError } : {}),
          runCount: existing?.runCount ?? 0,
          ...(resolvedDays?.length ? { activeDays: resolvedDays } : {}),
          ...(resolvedStart !== undefined && resolvedEnd !== undefined
            ? { windowStartHour: resolvedStart, windowEndHour: resolvedEnd }
            : {}),
          ...(resolvedMaxRuns !== undefined ? { maxRuns: resolvedMaxRuns } : {}),
          ...(resolvedConsec !== undefined ? { stopOnConsecutiveFailures: resolvedConsec } : {}),
          ...(resetStop
            ? { consecutiveFailures: 0 }
            : existing?.consecutiveFailures !== undefined
              ? { consecutiveFailures: existing.consecutiveFailures }
              : {}),
          ...(resolvedStopMatch ? { stopWhenOutputMatches: resolvedStopMatch } : {}),
          ...(resolvedStopMatch && resolvedStopOp ? { stopOutputOperator: resolvedStopOp } : {}),
          ...(!resetStop && existing?.stoppedReason ? { stoppedReason: existing.stoppedReason } : {}),
        };
        schedDoc.schedules[id] = saved;
      }, context);
      return JSON.parse(JSON.stringify(saved)) as WorkflowSchedule;
    },
    deleteSchedule: async (id: string): Promise<void> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
        throw new ApiError(400, 'Некорректный идентификатор расписания.');
      }
      await harness.commit(async (tx) => {
        const schedDoc = await tx.doc(ScheduleDoc);
        if (!schedDoc.schedules?.[id]) throw new ApiError(404, 'Расписание не найдено.');
        delete schedDoc.schedules[id];
      }, context);
    },
    triggerSchedule: async (id: string): Promise<{ schedule: WorkflowSchedule; run: RunState }> => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
        throw new ApiError(400, 'Некорректный идентификатор расписания.');
      }
      const res = await executeScheduleById(id, true);
      if (!res) throw new ApiError(503, 'Сервер исполнения завершает работу.');
      return res;
    },
    tickSchedules,
  };
  return { api, close };
}
