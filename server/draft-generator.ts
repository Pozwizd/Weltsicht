import { AssistantEntry } from '@earendil-works/pi-durable';
import type { Extension, Harness } from '@earendil-works/pi-durable';
import type { Models } from '@earendil-works/pi-ai/models';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import {
  collectLoopBodyNodes,
  defaultInputPort,
  defaultMemorySlots,
  emptyDiagram,
  formatMemorySlotsLabel,
  isAttachmentNode,
  isAttachmentPort,
  isBranchNode,
  isCompactionNode,
  isMemoryNode,
  isValidProviderId,
  layoutDiagram,
  makeCompactionLink,
  makeLink,
  makeMemoryLink,
  makeNode,
  MAX_MEMORY_PUSH_TOKENS,
  MEMORY_SLOTS,
  nodeDefinition,
  NODE_TYPES,
  parseDiagram,
  validateWorkflow,
} from '../shared/workflow.js';
import type {
  CanvasLink,
  CanvasNode,
  Diagram,
  Locale,
  MemorySlot,
  NodeType,
  RuntimeHealth,
} from '../shared/workflow.js';
import { ApiError } from './errors.js';
import { getDefaultModel } from '../shared/defaults.js';
import { currentLocale, tr } from './locale.js';
import { INSTRUCTIONS_CHARS, MODEL_ID_CHARS, TITLE_CHARS } from '../shared/limits.js';

const context = BACKGROUND_CONTEXT;

const SYSTEM_PROMPT = `Ты — Агент-Архитектор исполняемых графов мышления Weltsicht версии 3.
Верни ТОЛЬКО валидный JSON без пояснений и markdown-обёртки в формате:
{
  "title": "Краткое название графа",
  "nodes": [
    {
      "id": "короткий_id",
      "type": "input | context | agent | condition | output | wait | collect | transform | approval | memory_canon | memory_state | memory_wiki | memory_rag | memory_experiential | compaction_sliding | compaction_structured | compaction_llm",
      "label": "Название шага",
      "instructions": "только для agent",
      "prompt": "только для agent, можно {{input}}, {{previous}}, {{context}}",
      "text": "для context, transform, output, approval, memory_canon, memory_wiki",
      "source": "previous или input (для condition)",
      "operator": "contains или equals (для condition)",
      "value": "строка условия (для condition)",
      "seconds": 0,
      "memoryBackend": "опц. для узлов памяти (markdown_inline, sqlite_local, markdown_wiki, local_bm25, hindsight, qdrant, postgres)",
      "memorySourcePath": "опц. SOUL.md / AGENTS.md / wiki / bankId",
      "memoryPushTokens": 500,
      "memoryStreamScope": "dialogue | repo_docs | user_profile"
    }
  ],
  "links": [
    { "from": "id_источника", "to": "id_цели", "output": "default | true | false", "targetPort": "input | memory", "loop": false, "memorySlots": ["onCycleBoot", "onBeforeStep", "stepTools", "onAfterStep", "onCycleComplete"], "label": "" }
  ]
}

Правила графа и архитектуры памяти (5 ортогональных модулей + 4 слота):
- Ровно один узел type="input" в начале и минимум один узел type="output" в конце. Все узлы потока достижимы от "input". Циклы допускаются только через loop=true от "condition"/"approval".
- Если две и более ветвей сходятся в один шаг, обязательно ставь перед ним узел type="collect".
- Для condition и approval обязательно подключай оба выхода: output="true" (Да) и output="false" (Нет).
- Для долгих сессий к порту targetPort="compaction" AI-узла можно подключить один модуль сжатия контекста: compaction_sliding, compaction_structured или compaction_llm.
- Модули памяти (memory_*) подключаются к AI-узлам (type="agent") через targetPort="memory" и слоты memorySlots:
  1. Canon/Rules (memory_canon): onCycleBoot (SOUL.md/AGENTS.md — без подключений).
  2. State & Ledger (memory_state): onBeforeStep + stepTools + onAfterStep (SQLite/raw_events).
  3. Living Wiki (memory_wiki): stepTools или onCycleComplete (репозиторий/ADR, scope="repo_docs").
  4. Reference RAG (memory_rag): stepTools (Pull поиск по корпусу/коду).
  5. Experiential Memory (memory_experiential): onBeforeStep + stepTools + onCycleComplete (Hindsight/опыт).
- Матрица выбора по архетипу: Личность = Canon+State+Experiential; Код-воркер = Canon+State+Living Wiki(+RAG); Гибрид = Canon+State+Experiential(user_profile)+Wiki/RAG(repo_docs); Исследователь = Canon+State+RAG+Living Wiki.
- 4 жёстких правила: не смешивай авто-запись Wiki и Experiential в одном scope; при подключении Experiential обязательно подключай State & Ledger (onAfterStep); внутри loop-цикла Experiential пишет только в onCycleComplete; сумма memoryPushTokens в onBeforeStep на одном agent <= 2500.`;

const SYSTEM_PROMPT_EN = `You are the Architect Agent for executable Weltsicht v3 thinking graphs.
Return ONLY valid JSON with no commentary or markdown fences in the exact shape:
{
  "title": "Short graph title",
  "nodes": [
    {
      "id": "short_id",
      "type": "input | context | agent | condition | output | wait | collect | transform | approval | memory_canon | memory_state | memory_wiki | memory_rag | memory_experiential | compaction_sliding | compaction_structured | compaction_llm",
      "label": "Step title",
      "instructions": "for agent only",
      "prompt": "for agent only, may use {{input}}, {{previous}}, {{context}}",
      "text": "for context, transform, output, approval, memory_canon, memory_wiki",
      "source": "previous or input (for condition)",
      "operator": "contains or equals (for condition)",
      "value": "condition value (for condition)",
      "seconds": 0,
      "memoryBackend": "optional for memory nodes (markdown_inline, sqlite_local, markdown_wiki, local_bm25, hindsight, qdrant, postgres)",
      "memorySourcePath": "optional SOUL.md / AGENTS.md / wiki / bankId",
      "memoryPushTokens": 500,
      "memoryStreamScope": "dialogue | repo_docs | user_profile"
    }
  ],
  "links": [
    { "from": "source_id", "to": "target_id", "output": "default | true | false", "targetPort": "input | memory", "loop": false, "memorySlots": ["onCycleBoot", "onBeforeStep", "stepTools", "onAfterStep", "onCycleComplete"], "label": "" }
  ]
}

Graph & Memory Architecture Rules (5 orthogonal modules + 4 slots):
- Exactly one type="input" node at the start and at least one type="output" node at the end. All flow nodes must be reachable from "input". Cycles are only permitted via loop=true from "condition"/"approval".
- Whenever two or more branches converge into one step, place a type="collect" node in front of it.
- For condition and approval nodes, connect both outputs: output="true" (Yes) and output="false" (No).
- For long sessions, attach at most one compaction module (compaction_sliding, compaction_structured, or compaction_llm) to an AI Node via targetPort="compaction".
- Memory modules (memory_*) attach to AI Nodes (type="agent") via targetPort="memory" and memorySlots:
  1. Canon/Rules (memory_canon): onCycleBoot (SOUL.md/AGENTS.md — no external connection).
  2. State & Ledger (memory_state): onBeforeStep + stepTools + onAfterStep (SQLite/raw_events).
  3. Living Wiki (memory_wiki): stepTools or onCycleComplete (repo/ADRs, scope="repo_docs").
  4. Reference RAG (memory_rag): stepTools (Pull search over docs/code).
  5. Experiential Memory (memory_experiential): onBeforeStep + stepTools + onCycleComplete (Hindsight/experience).
- Archetype matrix: Companion = Canon+State+Experiential; Code Worker = Canon+State+Living Wiki(+RAG); Hybrid Mentor = Canon+State+Experiential(user_profile)+Wiki/RAG(repo_docs); Researcher = Canon+State+RAG+Living Wiki.
- 4 strict rules: never auto-write both Wiki and Experiential in the same scope; whenever Experiential is attached, include State & Ledger (onAfterStep); inside loops, Experiential may only write on onCycleComplete; total memoryPushTokens on onBeforeStep per agent <= 2500.`;

type RawDraft = {
  title?: unknown;
  nodes?: unknown;
  links?: unknown;
};

function extractJson(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw new Error('Модель вернула ответ не в формате JSON.');
  }
}

function normalizeDraft(rawValue: unknown, defaultModel: { provider: string; modelId: string }): Diagram {
  if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue))
    throw new Error('Ожидался объект графа.');
  const raw = rawValue as RawDraft;
  if (!Array.isArray(raw.nodes) || !raw.nodes.length || raw.nodes.length > 150)
    throw new Error('Граф должен содержать от 1 до 150 узлов.');
  if (!Array.isArray(raw.links) || raw.links.length > 400)
    throw new Error('Некорректный список связей графа.');

  const diagram = emptyDiagram();
  if (typeof raw.title === 'string' && raw.title.trim())
    diagram.title = raw.title.trim().slice(0, TITLE_CHARS);

  const idMap = new Map<string, string>();
  const nodes: CanvasNode[] = [];
  for (const item of raw.nodes) {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      throw new Error('Каждый узел должен быть объектом.');
    const n = item as Record<string, unknown>;
    const rawId = typeof n['id'] === 'string' && n['id'].trim() ? n['id'].trim() : crypto.randomUUID();
    if (idMap.has(rawId)) throw new Error(`Повторяющийся идентификатор узла: ${rawId}`);
    const def = NODE_TYPES.find((entry) => entry.type === n['type']);
    if (!def) throw new Error(`Неизвестный тип узла: ${String(n['type'])}`);
    const label =
      typeof n['label'] === 'string' && n['label'].trim()
        ? n['label'].trim().slice(0, TITLE_CHARS)
        : def.name;
    const node = makeNode(def.type as NodeType, 0, 0, label);
    if (node.type === 'agent') {
      node.config.provider =
        typeof n['provider'] === 'string' && isValidProviderId(n['provider'].trim())
          ? n['provider'].trim()
          : defaultModel.provider;
      node.config.model =
        typeof n['model'] === 'string' && n['model'].trim()
          ? n['model'].trim().slice(0, MODEL_ID_CHARS)
          : defaultModel.modelId;
      if (typeof n['instructions'] === 'string' && n['instructions'].trim())
        node.config.instructions = n['instructions'].slice(0, INSTRUCTIONS_CHARS);
      if (typeof n['prompt'] === 'string' && n['prompt'].trim())
        node.config.prompt = n['prompt'].slice(0, INSTRUCTIONS_CHARS);
      if (
        n['thinkingLevel'] === 'off' ||
        n['thinkingLevel'] === 'low' ||
        n['thinkingLevel'] === 'medium' ||
        n['thinkingLevel'] === 'high'
      )
        node.config.thinkingLevel = n['thinkingLevel'];
    }
    if (typeof n['text'] === 'string' && n['text'].trim()) node.config.text = n['text'].slice(0, 20000);
    if (node.type === 'condition') {
      if (n['source'] === 'input' || n['source'] === 'previous') node.config.source = n['source'];
      if (n['operator'] === 'contains' || n['operator'] === 'equals') node.config.operator = n['operator'];
      if (typeof n['value'] === 'string') node.config.value = n['value'].slice(0, 2000);
    }
    if (typeof n['seconds'] === 'number' && Number.isFinite(n['seconds']))
      node.config.seconds = Math.max(0, Math.min(86400, n['seconds']));
    if (isMemoryNode(node.type)) {
      const allowedBackends = nodeDefinition(node.type)
        .fields.find((f) => f.key === 'memoryBackend')
        ?.options?.map((o) => o.value);
      if (typeof n['memoryBackend'] === 'string' && allowedBackends?.includes(n['memoryBackend'])) {
        node.config.memoryBackend = n['memoryBackend'] as CanvasNode['config']['memoryBackend'];
      }
      if (
        typeof n['memoryConnectionId'] === 'string' &&
        /^[a-zA-Z0-9_-]{1,80}$/.test(n['memoryConnectionId'].trim())
      ) {
        node.config.memoryConnectionId = n['memoryConnectionId'].trim();
      }
      if (
        typeof n['memorySourcePath'] === 'string' &&
        !n['memorySourcePath'].includes('..') &&
        !n['memorySourcePath'].includes('\0')
      ) {
        node.config.memorySourcePath = n['memorySourcePath'].trim().slice(0, 200);
      }
      if (typeof n['memoryPushTokens'] === 'number' && Number.isFinite(n['memoryPushTokens'])) {
        node.config.memoryPushTokens = Math.max(
          0,
          Math.min(MAX_MEMORY_PUSH_TOKENS, Math.round(n['memoryPushTokens'])),
        );
      }
      if (n['memoryRawLedger'] === 'on' || n['memoryRawLedger'] === 'off') {
        node.config.memoryRawLedger = n['memoryRawLedger'];
      }
      const allowedScopes = nodeDefinition(node.type)
        .fields.find((f) => f.key === 'memoryStreamScope')
        ?.options?.map((o) => o.value);
      if (typeof n['memoryStreamScope'] === 'string' && allowedScopes?.includes(n['memoryStreamScope'])) {
        node.config.memoryStreamScope = n['memoryStreamScope'] as CanvasNode['config']['memoryStreamScope'];
      }
    }

    idMap.set(rawId, node.id);
    nodes.push(node);
  }

  const branchAssigned = new Map<string, number>();
  let links: CanvasLink[] = [];
  for (const item of raw.links) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const l = item as Record<string, unknown>;
    const from = typeof l['from'] === 'string' ? idMap.get(l['from'].trim()) : undefined;
    const to = typeof l['to'] === 'string' ? idMap.get(l['to'].trim()) : undefined;
    if (!from || !to || from === to) continue;
    const sourceNode = nodes.find((node) => node.id === from)!;
    const targetNode = nodes.find((node) => node.id === to)!;
    if (isMemoryNode(sourceNode.type)) {
      if (targetNode.type !== 'agent') continue;
      const rawSlots = Array.isArray(l['memorySlots'])
        ? l['memorySlots'].filter(
            (slot): slot is MemorySlot =>
              typeof slot === 'string' && (MEMORY_SLOTS as readonly string[]).includes(slot),
          )
        : [];
      links.push(
        makeMemoryLink(
          from,
          to,
          sourceNode.type,
          rawSlots.length ? rawSlots : defaultMemorySlots(sourceNode.type),
        ),
      );
      continue;
    }
    if (isCompactionNode(sourceNode.type)) {
      if (targetNode.type !== 'agent') continue;
      links.push(
        makeCompactionLink(
          from,
          to,
          typeof l['label'] === 'string' && l['label'] ? l['label'] : sourceNode.label,
        ),
      );
      continue;
    }
    let output: CanvasLink['output'] = 'default';
    if (isBranchNode(sourceNode.type)) {
      if (l['output'] === 'true' || l['output'] === 'false') output = l['output'];
      else {
        const index = branchAssigned.get(from) ?? 0;
        branchAssigned.set(from, index + 1);
        output = index === 0 ? 'true' : 'false';
      }
    }
    const link = makeLink(from, to, output, defaultInputPort(targetNode.type));
    if (l['loop'] === true && isBranchNode(sourceNode.type)) {
      link.loop = true;
      link.dashed = true;
    }
    if (typeof l['label'] === 'string' && l['label'].trim())
      link.label = l['label'].trim().slice(0, TITLE_CHARS);
    links.push(link);
  }

  for (const node of [...nodes]) {
    if (isAttachmentNode(node.type)) continue;
    const def = nodeDefinition(node.type);
    if (!def.inputs.length || def.inputs[0].multiple) continue;
    const incoming = links.filter(
      (link) => link.to === node.id && !link.loop && !isAttachmentPort(link.targetPort),
    );
    if (incoming.length <= 1) continue;
    const collector = makeNode('collect', 0, 0, tr('Сбор результатов'));
    nodes.push(collector);
    const incomingIds = new Set(incoming.map((link) => link.id));
    links = links.map((link) =>
      incomingIds.has(link.id) ? { ...link, to: collector.id, targetPort: 'items' } : link,
    );
    links.push(makeLink(collector.id, node.id, 'default', defaultInputPort(node.type)));
  }

  // Enforce the 4 memory architecture rules gracefully on LLM-generated drafts
  const loopNodes = collectLoopBodyNodes({ ...diagram, nodes, links });
  const expAgents = new Set(
    links
      .filter(
        (l) =>
          l.targetPort === 'memory' && nodes.find((n) => n.id === l.from)?.type === 'memory_experiential',
      )
      .map((l) => l.to),
  );
  if (expAgents.size) {
    const hasRawLedger = links.some(
      (l) =>
        l.targetPort === 'memory' &&
        nodes.find((n) => n.id === l.from)?.type === 'memory_state' &&
        l.memorySlots?.includes('onAfterStep'),
    );
    if (!hasRawLedger) {
      const stateNode = makeNode('memory_state', 0, 0, tr('State & Ledger (страховка)'));
      nodes.push(stateNode);
      const firstAgentId = [...expAgents][0];
      links.push(
        makeMemoryLink(stateNode.id, firstAgentId, 'memory_state', [
          'onBeforeStep',
          'stepTools',
          'onAfterStep',
        ]),
      );
    }
  }
  for (const link of links) {
    if (link.targetPort !== 'memory') continue;
    const src = nodes.find((n) => n.id === link.from);
    if (
      src?.type === 'memory_experiential' &&
      loopNodes.has(link.to) &&
      link.memorySlots?.includes('onAfterStep')
    ) {
      const fixed = link.memorySlots.filter((s) => s !== 'onAfterStep');
      if (!fixed.includes('onCycleComplete')) fixed.push('onCycleComplete');
      link.memorySlots = fixed;
      link.label = formatMemorySlotsLabel(fixed);
    }
  }

  diagram.nodes = nodes;
  diagram.links = links;
  return parseDiagram(layoutDiagram(diagram));
}

async function resolveModel(
  models: Models,
  health: () => Promise<RuntimeHealth>,
  injectedModels: boolean,
  requestedProvider?: string,
  requestedModel?: string,
): Promise<{ provider: string; modelId: string }> {
  if (requestedProvider && requestedModel?.trim())
    return { provider: requestedProvider, modelId: requestedModel.trim() };

  if (injectedModels) {
    const available = models.getModels();
    const match =
      available.find((item) => !requestedProvider || item.provider === requestedProvider) ?? available[0];
    if (match) return { provider: match.provider, modelId: match.id };
    if (requestedModel?.trim())
      return { provider: requestedProvider ?? getDefaultModel().provider, modelId: requestedModel.trim() };
    throw new ApiError(422, tr('Выберите модель'));
  }

  const status = await health();
  const provider =
    (requestedProvider && status.providers.find((p) => p.id === requestedProvider && p.configured)?.id) ??
    status.providers.find((p) => p.configured)?.id;
  if (!provider)
    throw new ApiError(
      422,
      'Подключите провайдера (например, ChatGPT или API-ключ в .env), чтобы собрать граф по описанию.',
    );
  const available = await models.getAvailable(provider);
  const fallback = requestedModel?.trim() || available[0]?.id || models.getModels(provider)[0]?.id;
  if (!fallback) throw new ApiError(422, tr('Выберите модель'));
  return { provider, modelId: fallback };
}

export async function generateWorkflowDraft(
  harness: Harness,
  models: Models,
  health: () => Promise<RuntimeHealth>,
  injectedModels: boolean,
  input: {
    prompt: string;
    provider?: string;
    model?: string;
    excludeExtensions?: Extension[];
    locale?: Locale;
  },
): Promise<Diagram> {
  const locale = input.locale ?? currentLocale();
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > 10000)
    throw new ApiError(400, tr('Опишите задачу текстом от 1 до 10 000 символов.', locale));

  const model = await resolveModel(models, health, injectedModels, input.provider, input.model);
  const conversation = await harness.createConversation({ ownership: { kind: 'ownerless' } }, context);
  await conversation.configure(
    {
      model,
      instructions: locale === 'en' ? SYSTEM_PROMPT_EN : SYSTEM_PROMPT,
      tools: [],
      ...(input.excludeExtensions?.length ? { extensions: { remove: input.excludeExtensions } } : {}),
    },
    context,
  );

  const ask = async (message: string): Promise<string> => {
    const submission = await conversation.submit({ type: 'input', content: message }, context);
    const settled = await submission.wait(context);
    if (settled.status !== 'done' || settled.type !== 'input') {
      const reason =
        settled.status === 'unanswered'
          ? settled.detail || settled.reason
          : tr('Модель не ответила.', locale);
      throw new ApiError(502, String(reason));
    }
    const page = await conversation.entries({ order: 'descending' }, 5, undefined, context);
    const entry = page.items.find((item) => item.id === settled.answer);
    const assistant = entry && AssistantEntry.is(entry) ? entry.model?.[0] : undefined;
    const text =
      assistant?.role === 'assistant'
        ? assistant.content
            .filter((part) => part.type === 'text')
            .map((part) => part.text)
            .join('\n')
        : '';
    if (!text) throw new ApiError(502, tr('Модель вернула пустой ответ.', locale));
    return text;
  };

  let lastIssues: string[] = [];
  let candidateMessage =
    locale === 'en'
      ? `Design a Weltsicht v3 thinking graph for the task:\n${prompt}`
      : `Спроектируй граф мышления для задачи:\n${prompt}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const rawText = await ask(candidateMessage);
    try {
      const diagram = normalizeDraft(extractJson(rawText), model);
      const issues = validateWorkflow(diagram, locale);
      if (!issues.length) return diagram;
      lastIssues = issues.map((item) => item.message);
      candidateMessage =
        locale === 'en'
          ? `The graph has validation errors:\n${lastIssues.join('\n')}\nFix all errors and return ONLY the complete corrected JSON.`
          : `В графе есть ошибки валидации:\n${lastIssues.join('\n')}\nИсправь их и верни только исправленный JSON целиком.`;
    } catch (error) {
      lastIssues = [error instanceof Error ? error.message : tr('Некорректный JSON графа.', locale)];
      candidateMessage =
        locale === 'en'
          ? `Could not parse the response as a Weltsicht graph (${lastIssues[0]}). Return ONLY valid complete JSON.`
          : `Ответ не удалось разобрать как граф Weltsicht (${lastIssues[0]}). Верни только корректный JSON целиком.`;
    }
  }
  throw new ApiError(422, tr(`Не удалось собрать корректный граф: ${lastIssues.join('; ')}`, locale));
}
