import { AssistantEntry } from '@earendil-works/pi-durable';
import type { Extension, Harness } from '@earendil-works/pi-durable';
import type { Models } from '@earendil-works/pi-ai/models';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import {
  defaultInputPort,
  emptyDiagram,
  isBranchNode,
  isValidProviderId,
  layoutDiagram,
  makeLink,
  makeNode,
  nodeDefinition,
  NODE_TYPES,
  parseDiagram,
  validateWorkflow,
} from '../shared/workflow.js';
import type { CanvasLink, CanvasNode, Diagram, NodeType, RuntimeHealth } from '../shared/workflow.js';
import { ApiError } from './errors.js';

const context = BACKGROUND_CONTEXT;

const SYSTEM_PROMPT = `Ты проектируешь исполняемые графы мышления Weltsicht версии 3.
Верни ТОЛЬКО валидный JSON без пояснений и markdown-обёртки в формате:
{
  "title": "Краткое название графа",
  "nodes": [
    {
      "id": "короткий_id",
      "type": "input | context | agent | condition | output | wait | collect | transform | approval",
      "label": "Название шага",
      "instructions": "только для agent",
      "prompt": "только для agent, можно {{input}}, {{previous}}, {{context}}",
      "text": "для context, transform, output, approval",
      "source": "previous или input (для condition)",
      "operator": "contains или equals (для condition)",
      "value": "строка условия (для condition)",
      "seconds": 0
    }
  ],
  "links": [
    { "from": "id_источника", "to": "id_цели", "output": "default | true | false", "label": "" }
  ]
}

Правила графа:
- Ровно один узел type="input" в начале и минимум один узел type="output" в конце.
- Граф без циклов, все узлы достижимы от "input".
- Если две и более ветвей сходятся в один шаг, обязательно ставь перед ним узел type="collect".
- Для condition и approval обязательно подключай оба выхода: output="true" (Да) и output="false" (Нет).
- У output нет исходящих связей. У input нет входящих связей.`;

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
  if (typeof raw.title === 'string' && raw.title.trim()) diagram.title = raw.title.trim().slice(0, 120);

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
      typeof n['label'] === 'string' && n['label'].trim() ? n['label'].trim().slice(0, 120) : def.name;
    const node = makeNode(def.type as NodeType, 0, 0, label);
    if (node.type === 'agent') {
      node.config.provider =
        typeof n['provider'] === 'string' && isValidProviderId(n['provider'].trim())
          ? n['provider'].trim()
          : defaultModel.provider;
      node.config.model =
        typeof n['model'] === 'string' && n['model'].trim()
          ? n['model'].trim().slice(0, 150)
          : defaultModel.modelId;
      if (typeof n['instructions'] === 'string' && n['instructions'].trim())
        node.config.instructions = n['instructions'].slice(0, 20000);
      if (typeof n['prompt'] === 'string' && n['prompt'].trim())
        node.config.prompt = n['prompt'].slice(0, 20000);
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
    if (typeof l['label'] === 'string' && l['label'].trim()) link.label = l['label'].trim().slice(0, 120);
    links.push(link);
  }

  for (const node of [...nodes]) {
    const def = nodeDefinition(node.type);
    if (!def.inputs.length || def.inputs[0].multiple) continue;
    const incoming = links.filter((link) => link.to === node.id);
    if (incoming.length <= 1) continue;
    const collector = makeNode('collect', 0, 0, 'Сбор результатов');
    nodes.push(collector);
    const incomingIds = new Set(incoming.map((link) => link.id));
    links = links.map((link) =>
      incomingIds.has(link.id) ? { ...link, to: collector.id, targetPort: 'items' } : link,
    );
    links.push(makeLink(collector.id, node.id, 'default', defaultInputPort(node.type)));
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
    return match
      ? { provider: match.provider, modelId: match.id }
      : { provider: requestedProvider ?? 'openai', modelId: 'gpt-6-sol' };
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
  const fallback =
    requestedModel?.trim() ||
    available[0]?.id ||
    models.getModels(provider)[0]?.id ||
    (provider === 'openai' ? 'gpt-6-sol' : 'claude-sonnet-4-5');
  return { provider, modelId: fallback };
}

export async function generateWorkflowDraft(
  harness: Harness,
  models: Models,
  health: () => Promise<RuntimeHealth>,
  injectedModels: boolean,
  input: { prompt: string; provider?: string; model?: string; excludeExtensions?: Extension[] },
): Promise<Diagram> {
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > 10000)
    throw new ApiError(400, 'Опишите задачу текстом от 1 до 10 000 символов.');

  const model = await resolveModel(models, health, injectedModels, input.provider, input.model);
  const conversation = await harness.createConversation({ ownership: { kind: 'ownerless' } }, context);
  await conversation.configure(
    {
      model,
      instructions: SYSTEM_PROMPT,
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
        settled.status === 'unanswered' ? settled.detail || settled.reason : 'Модель не ответила.';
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
    if (!text) throw new ApiError(502, 'Модель вернула пустой ответ.');
    return text;
  };

  let lastIssues: string[] = [];
  let candidateMessage = `Спроектируй граф мышления для задачи:\n${prompt}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const rawText = await ask(candidateMessage);
    try {
      const diagram = normalizeDraft(extractJson(rawText), model);
      const issues = validateWorkflow(diagram);
      if (!issues.length) return diagram;
      lastIssues = issues.map((item) => item.message);
      candidateMessage = `В графе есть ошибки валидации:\n${lastIssues.join('\n')}\nИсправь их и верни только исправленный JSON целиком.`;
    } catch (error) {
      lastIssues = [error instanceof Error ? error.message : 'Некорректный JSON графа.'];
      candidateMessage = `Ответ не удалось разобрать как граф Weltsicht (${lastIssues[0]}). Верни только корректный JSON целиком.`;
    }
  }
  throw new ApiError(422, `Не удалось собрать корректный граф: ${lastIssues.join('; ')}`);
}
