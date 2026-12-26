import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import { RUN_INPUT_CHARS } from '../../shared/limits.js';
import {
  CONDITION_OPERATORS,
  evaluateCondition,
  parseDiagram,
  validateWorkflow,
  type ConditionOperator,
  type PublishedEndpoint,
  type PublishEndpointResult,
  type PublishedRunResponse,
  type RunState,
} from '../../shared/workflow.js';
import {
  PublishedApiDoc,
  RunDoc,
  WorkflowDoc,
  WorkflowHistoryDoc,
  WorkspaceDoc,
  type RunRef,
  type StoredPublishedEndpoint,
  type WorkspaceAccess,
} from '../docs.js';
import { ApiError } from '../errors.js';
import { handlePublishedMcpRequest, type PublishedMcpDescriptor } from '../published-mcp.js';
import { publishedOpenApiSpec } from './published-openapi.js';
import type { RunAccess } from './runs.js';

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
function hashBearerToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
function verifyBearerToken(token: string, expectedHash: string): boolean {
  if (!expectedHash) return false;
  const actual = createHash('sha256').update(token, 'utf8').digest();
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
function toPublicEndpoint(stored: StoredPublishedEndpoint, liveTitle?: string): PublishedEndpoint {
  return {
    slug: stored.slug,
    workflowId: stored.workflowId,
    title: liveTitle ?? stored.title,
    pinnedRevision: stored.pinnedRevision,
    requireAuth: stored.requireAuth,
    hasToken: Boolean(stored.tokenHash),
    enabled: stored.enabled,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    callCount: stored.callCount,
    ...(stored.lastCalledAt !== undefined ? { lastCalledAt: stored.lastCalledAt } : {}),
    ...(stored.triggerOperator !== undefined ? { triggerOperator: stored.triggerOperator } : {}),
    ...(stored.triggerValue !== undefined ? { triggerValue: stored.triggerValue } : {}),
    ...(stored.inputTemplate !== undefined ? { inputTemplate: stored.inputTemplate } : {}),
  };
}

const formatPublishedRun = (slug: string, rawRun: RunState): PublishedRunResponse => {
  const run = JSON.parse(JSON.stringify(rawRun)) as RunState;
  return {
    slug,
    runId: run.id,
    workflowId: run.workflowId,
    revision: run.revision,
    status: run.status,
    output: run.output,
    ...(run.error ? { error: run.error } : {}),
    ...(run.usage ? { usage: run.usage } : {}),
    ...(run.stopReason ? { stopReason: run.stopReason } : {}),
    steps: run.steps.map((step) => ({
      id: step.id,
      nodeId: step.nodeId,
      label: step.label,
      type: step.type,
      status: step.status,
      ...(step.iteration !== undefined ? { iteration: step.iteration } : {}),
      output: step.output,
      ...(step.error ? { error: step.error } : {}),
    })),
  };
};
const resolvePublishedWebhookInput = (
  ep: StoredPublishedEndpoint,
  raw: { input?: string; payload?: unknown },
): { resolvedInput: string; matched: boolean } => {
  const rawSource =
    raw.payload !== undefined
      ? typeof raw.payload === 'string'
        ? raw.payload
        : JSON.stringify(raw.payload)
      : (raw.input ?? '');
  if (ep.triggerValue?.trim()) {
    const matched = evaluateCondition(ep.triggerOperator ?? 'contains', rawSource, ep.triggerValue);
    if (!matched) return { resolvedInput: '', matched: false };
  }
  const baseInput = raw.input?.trim() ? raw.input : rawSource;
  const resolvedInput = ep.inputTemplate?.trim()
    ? ep.inputTemplate.replace(/\{\{\s*payload\s*\}\}/g, rawSource).replace(/\{\{\s*input\s*\}\}/g, baseInput)
    : baseInput;
  return { resolvedInput, matched: true };
};

function createEndpointManager({ harness, workspace }: WorkspaceAccess) {
  const listPublishedEndpoints = async (): Promise<PublishedEndpoint[]> => {
    const index = (await workspace()).workflowIndex ?? [];
    const titles = new Map(index.map((item) => [item.id, item.title]));
    const pubSnapshot = await harness.snapshot(PublishedApiDoc, context);
    const endpoints = Object.values(pubSnapshot?.endpoints ?? {});
    return endpoints
      .map((ep) => toPublicEndpoint(ep, titles.get(ep.workflowId)))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  };
  return {
    listPublished: listPublishedEndpoints,
    publishWorkflow: async (input: {
      slug: string;
      workflowId: string;
      pinnedRevision?: number | null;
      requireAuth?: boolean;
      rotateToken?: boolean;
      enabled?: boolean;
      triggerOperator?: ConditionOperator;
      triggerValue?: string;
      inputTemplate?: string;
    }): Promise<PublishEndpointResult> => {
      const slug = input.slug.trim().toLowerCase();
      if (!SLUG_RE.test(slug)) {
        throw new ApiError(
          400,
          'Некорректный адрес API (slug): используйте 2–64 латинских символа, цифры, дефис или подчёркивание.',
        );
      }
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(input.workflowId)) {
        throw new ApiError(400, 'Некорректный идентификатор графа.');
      }
      const pinnedRevision = input.pinnedRevision ?? null;
      if (pinnedRevision !== null && (!Number.isSafeInteger(pinnedRevision) || pinnedRevision <= 0)) {
        throw new ApiError(400, 'Некорректный номер закреплённой версии графа.');
      }
      let nextTriggerOp: ConditionOperator | undefined;
      let nextTriggerVal: string | undefined;
      if (input.triggerValue !== undefined) {
        if (input.triggerValue.length > 500) {
          throw new ApiError(400, 'Условие webhook-триггера не должно превышать 500 символов.');
        }
        if (input.triggerValue.trim()) {
          const op = input.triggerOperator ?? 'contains';
          if (!CONDITION_OPERATORS.includes(op)) {
            throw new ApiError(400, 'Некорректный оператор webhook-триггера.');
          }
          if (op === 'regex') {
            try {
              new RegExp(input.triggerValue.trim(), 'i');
            } catch {
              throw new ApiError(400, 'Некорректное регулярное выражение webhook-триггера.');
            }
          }
          nextTriggerOp = op;
          nextTriggerVal = input.triggerValue.trim();
        }
      }
      let nextInputTemplate: string | undefined;
      if (input.inputTemplate !== undefined) {
        if (input.inputTemplate.length > 4000) {
          throw new ApiError(400, 'Шаблон входа webhook не должен превышать 4000 символов.');
        }
        if (input.inputTemplate.trim()) nextInputTemplate = input.inputTemplate;
      }
      let stored!: StoredPublishedEndpoint;
      let plaintextToken: string | undefined;
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        const indexed = (state.workflowIndex ?? []).find((item) => item.id === input.workflowId);
        if (!indexed) throw new ApiError(404, 'Сначала сохраните граф.');
        const currentDoc = await tx.doc(WorkflowDoc, input.workflowId, input.workflowId);
        let targetRaw: unknown;
        if (pinnedRevision !== null && pinnedRevision !== currentDoc.revision) {
          const historyDoc = await tx.doc(WorkflowHistoryDoc, input.workflowId, input.workflowId);
          targetRaw = historyDoc.revisions?.find((item) => item.revision === pinnedRevision)?.workflow;
          if (!targetRaw) throw new ApiError(404, 'Указанная версия графа не найдена в истории.');
        } else {
          targetRaw = currentDoc.workflow;
        }
        const graph = parseDiagram(JSON.parse(JSON.stringify(targetRaw)));
        const issues = validateWorkflow(graph);
        if (issues.length) throw new ApiError(422, issues.map((item) => item.message).join('\n'));
        if (graph.nodes.some((node) => node.type === 'approval' && node.config.seconds === 0)) {
          throw new ApiError(
            422,
            'Нельзя опубликовать HTTP API для графа с узлом подтверждения без таймаута.',
          );
        }
        const pubDoc = await tx.doc(PublishedApiDoc);
        pubDoc.endpoints ??= {};
        const existing = pubDoc.endpoints[slug];
        if (existing && existing.workflowId !== input.workflowId) {
          throw new ApiError(409, 'Этот адрес API (slug) уже занят другим графом.');
        }
        const requireAuth = input.requireAuth ?? existing?.requireAuth ?? true;
        const enabled = input.enabled ?? existing?.enabled ?? true;
        let tokenHash = existing?.tokenHash;
        if (requireAuth) {
          if (!tokenHash || input.rotateToken) {
            plaintextToken = `wl_${randomBytes(24).toString('hex')}`;
            tokenHash = hashBearerToken(plaintextToken);
          }
        } else {
          tokenHash = undefined;
        }
        const resolvedTrigVal = input.triggerValue !== undefined ? nextTriggerVal : existing?.triggerValue;
        const resolvedTrigOp =
          input.triggerValue !== undefined
            ? nextTriggerOp
            : (input.triggerOperator ?? existing?.triggerOperator);
        const resolvedTemplate =
          input.inputTemplate !== undefined ? nextInputTemplate : existing?.inputTemplate;
        const now = Date.now();
        stored = {
          slug,
          workflowId: input.workflowId,
          title: graph.title,
          pinnedRevision,
          requireAuth,
          ...(tokenHash ? { tokenHash } : {}),
          enabled,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          callCount: existing?.callCount ?? 0,
          ...(existing?.lastCalledAt !== undefined ? { lastCalledAt: existing.lastCalledAt } : {}),
          ...(resolvedTrigVal
            ? { triggerValue: resolvedTrigVal, triggerOperator: resolvedTrigOp ?? 'contains' }
            : {}),
          ...(resolvedTemplate ? { inputTemplate: resolvedTemplate } : {}),
        };
        pubDoc.endpoints[slug] = stored;
      }, context);
      return {
        endpoint: toPublicEndpoint(stored),
        ...(plaintextToken ? { token: plaintextToken } : {}),
      };
    },
    unpublishWorkflow: async (rawSlug: string): Promise<void> => {
      const slug = rawSlug.trim().toLowerCase();
      if (!SLUG_RE.test(slug)) throw new ApiError(400, 'Некорректный адрес API (slug).');
      await harness.commit(async (tx) => {
        const pubDoc = await tx.doc(PublishedApiDoc);
        if (!pubDoc.endpoints?.[slug]) throw new ApiError(404, 'Опубликованный endpoint не найден.');
        delete pubDoc.endpoints[slug];
      }, context);
    },
    publishedOpenApiSpec: async (serverOrigin: string) =>
      publishedOpenApiSpec(serverOrigin, await listPublishedEndpoints()),
  };
}

export function createPublishedService(deps: RunAccess) {
  const { harness, workspace, start: startRun, getRunRef } = deps;
  const resolveAuthorizedPublishedEndpoint = async (
    rawSlug: string,
    authorization?: string,
  ): Promise<StoredPublishedEndpoint> => {
    const slug = rawSlug.trim().toLowerCase();
    if (!SLUG_RE.test(slug)) throw new ApiError(400, 'Некорректный адрес API (slug).');
    const pubSnapshot = await harness.snapshot(PublishedApiDoc, context);
    const ep = pubSnapshot?.endpoints?.[slug];
    if (!ep) throw new ApiError(404, 'Опубликованный endpoint не найден.');
    if (!ep.enabled) throw new ApiError(503, 'Опубликованный endpoint временно отключён.');
    if (ep.requireAuth) {
      const match = authorization?.match(/^Bearer\s+(.+)$/i);
      const token = match?.[1]?.trim() ?? '';
      if (!token || !verifyBearerToken(token, ep.tokenHash ?? '')) {
        throw new ApiError(401, 'Требуется корректный Bearer-токен в заголовке Authorization.');
      }
    }
    return JSON.parse(JSON.stringify(ep)) as StoredPublishedEndpoint;
  };
  const launchPublishedRun = async (
    ep: StoredPublishedEndpoint,
    input: { input: string; requestId?: string },
  ): Promise<{ launched: RunState; ref: RunRef }> => {
    if (typeof input.input !== 'string' || !input.input.trim() || input.input.length > RUN_INPUT_CHARS) {
      throw new ApiError(400, 'Укажите входной текст до 20 000 символов.');
    }
    const requestId = input.requestId?.trim() || crypto.randomUUID();
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(requestId)) {
      throw new ApiError(400, 'Некорректный идентификатор запроса (requestId).');
    }
    let targetRevision = ep.pinnedRevision;
    if (targetRevision === null) {
      const indexed = (await workspace()).workflowIndex?.find((item) => item.id === ep.workflowId);
      if (!indexed) throw new ApiError(404, 'Связанный граф не найден.');
      targetRevision = indexed.revision;
    }
    const launched = await startRun(
      ep.workflowId,
      targetRevision,
      input.input,
      requestId,
      undefined,
      undefined,
      { allowPinnedRevision: ep.pinnedRevision !== null },
    );
    await harness.commit(async (tx) => {
      const pubDoc = await tx.doc(PublishedApiDoc);
      const current = pubDoc.endpoints?.[ep.slug];
      if (current) {
        current.callCount += 1;
        current.lastCalledAt = Date.now();
      }
    }, context);
    return { launched, ref: await getRunRef(launched.id) };
  };
  const invokePublished = async (
    rawSlug: string,
    input: {
      input?: string;
      payload?: unknown;
      requestId?: string;
      async?: boolean;
      authorization?: string;
    },
  ): Promise<{ statusCode: 200 | 202; body: PublishedRunResponse }> => {
    const ep = await resolveAuthorizedPublishedEndpoint(rawSlug, input.authorization);
    const { resolvedInput, matched } = resolvePublishedWebhookInput(ep, input);
    if (!matched) {
      return {
        statusCode: 200,
        body: {
          slug: ep.slug,
          runId: '',
          workflowId: ep.workflowId,
          revision: ep.pinnedRevision ?? 0,
          status: 'completed',
          output: '',
          skipped: true,
          skipReason: 'Событие отфильтровано условием webhook-триггера.',
          steps: [],
        },
      };
    }
    const { launched, ref } = await launchPublishedRun(ep, {
      input: resolvedInput,
      requestId: input.requestId,
    });
    if (input.async) {
      return { statusCode: 202, body: formatPublishedRun(ep.slug, launched) };
    }
    if (launched.status === 'completed' || launched.status === 'failed' || launched.status === 'aborted') {
      return { statusCode: 200, body: formatPublishedRun(ep.slug, launched) };
    }
    await harness.waitForTask(ref.taskId, context);
    const finalRun = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
    return { statusCode: 200, body: formatPublishedRun(ep.slug, finalRun) };
  };
  return {
    ...createEndpointManager(deps),
    invokePublished,
    handlePublishedMcp: async (rawSlug: string | null, payload: unknown, authorization?: string) => {
      const toDescriptor = (
        ep: Pick<StoredPublishedEndpoint, 'slug' | 'title' | 'pinnedRevision' | 'requireAuth' | 'workflowId'>,
        titles?: Map<string, string>,
      ): PublishedMcpDescriptor => ({
        slug: ep.slug,
        title: titles?.get(ep.workflowId) ?? ep.title,
        pinnedRevision: ep.pinnedRevision,
        requireAuth: ep.requireAuth,
      });
      return handlePublishedMcpRequest(
        { slug: rawSlug, payload, authorization },
        {
          authorizeSingle: async (slug, authHeader) => {
            const ep = await resolveAuthorizedPublishedEndpoint(slug, authHeader);
            const titles = new Map(
              ((await workspace()).workflowIndex ?? []).map((item) => [item.id, item.title]),
            );
            return toDescriptor(ep, titles);
          },
          listAccessible: async (authHeader) => {
            const index = (await workspace()).workflowIndex ?? [];
            const titles = new Map(index.map((item) => [item.id, item.title]));
            const pubSnapshot = await harness.snapshot(PublishedApiDoc, context);
            const match = authHeader?.match(/^Bearer\s+(.+)$/i);
            const token = match?.[1]?.trim() ?? '';
            return Object.values(pubSnapshot?.endpoints ?? {})
              .filter(
                (ep) =>
                  ep.enabled &&
                  (!ep.requireAuth || (Boolean(token) && verifyBearerToken(token, ep.tokenHash ?? ''))),
              )
              .sort((a, b) => b.updatedAt - a.updatedAt)
              .map((ep) => toDescriptor(ep, titles));
          },
          invoke: (slug, args) => invokePublished(slug, args),
        },
      );
    },
    getPublishedRun: async (
      rawSlug: string,
      runId: string,
      authorization?: string,
    ): Promise<PublishedRunResponse> => {
      const ep = await resolveAuthorizedPublishedEndpoint(rawSlug, authorization);
      const ref = await getRunRef(runId);
      if (ref.workflowId !== ep.workflowId) {
        throw new ApiError(404, 'Запуск не найден для этого опубликованного API.');
      }
      const run = (await harness.snapshot(RunDoc, ref.conversationId, context))!;
      return formatPublishedRun(ep.slug, run);
    },
    streamPublished: async (
      rawSlug: string,
      input: { input: string; requestId?: string; authorization?: string },
    ) => {
      const ep = await resolveAuthorizedPublishedEndpoint(rawSlug, input.authorization);
      const { launched, ref } = await launchPublishedRun(ep, input);
      const watch = (await harness.watchDoc(RunDoc, ref.conversationId, context))!;
      const initial = formatPublishedRun(ep.slug, watch.value ?? launched);
      return {
        slug: ep.slug,
        initial,
        watch,
        format: (rawRun: RunState) => formatPublishedRun(ep.slug, rawRun),
      };
    },
  };
}
