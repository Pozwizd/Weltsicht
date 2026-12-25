import {
  extractAgentRequirements,
  isValidProviderId,
  parseDiagram,
  TOOL_EXECUTION_MODES,
  tr,
} from './workflow';
import type { AgentRequirements, Diagram, NodeConfig, ToolExecutionModeChoice } from './workflow';
import type { CompactionStrategy, SessionState, ToolPolicy, ToolPolicyRule, ToolRuleEffect } from './session';
import { getDefaultModel } from './defaults';
import { INSTRUCTIONS_CHARS, MODEL_ID_CHARS, TITLE_CHARS } from './limits';

export type HarnessSessionSpec = {
  title: string;
  provider: string;
  model: string;
  thinkingLevel: NodeConfig['thinkingLevel'];
  instructions: string;
  tools: string[];
  toolExecutionMode?: ToolExecutionModeChoice;
  maxTurns?: number;
  toolPolicy: ToolPolicy;
  toolRules: ToolPolicyRule[];
  compactionStrategy: CompactionStrategy;
};

export type HarnessBundle = {
  version: 1;
  kind: 'weltsicht.harness-bundle';
  exportedAt: string;
  workflow: Diagram;
  compactionWorkflow?: Diagram;
  session?: HarnessSessionSpec;
  requirements?: AgentRequirements;
};

function sanitizeRule(raw: unknown): ToolPolicyRule | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const tool = typeof obj['tool'] === 'string' ? obj['tool'].trim() : '';
  const effect = obj['effect'];
  if (!tool || (tool !== '*' && !/^[a-zA-Z0-9_.:-]{1,120}$/.test(tool))) return null;
  if (effect !== 'allow' && effect !== 'confirm' && effect !== 'deny') return null;
  const pattern = typeof obj['pattern'] === 'string' ? obj['pattern'].trim().slice(0, 300) : '';
  const id =
    typeof obj['id'] === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(obj['id'].trim())
      ? obj['id'].trim()
      : crypto.randomUUID();
  return {
    id,
    tool,
    ...(pattern ? { pattern } : {}),
    effect: effect as ToolRuleEffect,
  };
}

export function buildHarnessBundle(input: {
  workflow: Diagram;
  session?: SessionState | null;
  compactionWorkflow?: Diagram | null;
}): HarnessBundle {
  const workflow = parseDiagram(structuredClone(input.workflow));
  const compactionWorkflow = input.compactionWorkflow
    ? parseDiagram(structuredClone(input.compactionWorkflow))
    : undefined;
  const session: HarnessSessionSpec | undefined = input.session
    ? {
        title: input.session.title,
        provider: input.session.provider,
        model: input.session.model,
        thinkingLevel: input.session.thinkingLevel,
        instructions: input.session.instructions,
        tools: [...input.session.tools],
        ...(input.session.toolExecutionMode ? { toolExecutionMode: input.session.toolExecutionMode } : {}),
        ...(input.session.maxTurns ? { maxTurns: input.session.maxTurns } : {}),
        toolPolicy: input.session.toolPolicy,
        toolRules: (input.session.toolRules ?? []).map((rule) => ({ ...rule })),
        compactionStrategy: input.session.compactionStrategy,
      }
    : undefined;

  const requirements = extractAgentRequirements(
    workflow,
    compactionWorkflow ? [compactionWorkflow] : [],
    session ? { provider: session.provider, tools: session.tools } : undefined,
  );

  return {
    version: 1,
    kind: 'weltsicht.harness-bundle',
    exportedAt: new Date().toISOString(),
    workflow,
    ...(compactionWorkflow ? { compactionWorkflow } : {}),
    ...(session ? { session } : {}),
    requirements,
  };
}

export function parseHarnessBundle(raw: unknown): HarnessBundle {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(tr('Выберите корректный JSON-пакет харнеса Weltsicht.'));
  }
  const data = raw as Record<string, unknown>;
  if (data['kind'] !== 'weltsicht.harness-bundle' || data['version'] !== 1) {
    throw new Error(tr('Ожидается пакет харнеса Weltsicht версии 1 (weltsicht.harness-bundle).'));
  }
  const workflow = parseDiagram(data['workflow']);
  const compactionWorkflow =
    data['compactionWorkflow'] !== undefined ? parseDiagram(data['compactionWorkflow']) : undefined;
  const exportedAt =
    typeof data['exportedAt'] === 'string' && data['exportedAt'].trim()
      ? data['exportedAt']
      : new Date().toISOString();

  let session: HarnessSessionSpec | undefined;
  if (data['session'] !== undefined) {
    if (!data['session'] || typeof data['session'] !== 'object' || Array.isArray(data['session'])) {
      throw new Error(tr('Некорректный блок session в пакете харнеса.'));
    }
    const s = data['session'] as Record<string, unknown>;
    const provider = typeof s['provider'] === 'string' ? s['provider'].trim() : getDefaultModel().provider;
    if (!isValidProviderId(provider)) throw new Error(tr('Некорректный провайдер в пакете харнеса.'));
    const model =
      typeof s['model'] === 'string' && s['model'].trim()
        ? s['model'].trim().slice(0, MODEL_ID_CHARS)
        : getDefaultModel().model;
    const thinkingLevel =
      s['thinkingLevel'] === 'low' || s['thinkingLevel'] === 'medium' || s['thinkingLevel'] === 'high'
        ? s['thinkingLevel']
        : 'off';
    const toolPolicy: ToolPolicy = s['toolPolicy'] === 'auto' ? 'auto' : 'confirm';
    const compactionStrategy: CompactionStrategy =
      s['compactionStrategy'] === 'prune_tools' ||
      s['compactionStrategy'] === 'structured_memory' ||
      s['compactionStrategy'] === 'workflow'
        ? s['compactionStrategy']
        : 'default';
    const tools = Array.isArray(s['tools'])
      ? s['tools'].filter((t): t is string => typeof t === 'string' && /^[a-zA-Z0-9_.:-]{1,120}$/.test(t))
      : [];
    const toolRules = Array.isArray(s['toolRules'])
      ? s['toolRules'].map(sanitizeRule).filter((r): r is ToolPolicyRule => Boolean(r))
      : [];
    const toolExecutionMode =
      typeof s['toolExecutionMode'] === 'string' &&
      TOOL_EXECUTION_MODES.includes(s['toolExecutionMode'] as ToolExecutionModeChoice)
        ? (s['toolExecutionMode'] as ToolExecutionModeChoice)
        : undefined;
    const maxTurns =
      typeof s['maxTurns'] === 'number' &&
      Number.isInteger(s['maxTurns']) &&
      s['maxTurns'] >= 0 &&
      s['maxTurns'] <= 50
        ? s['maxTurns']
        : undefined;
    session = {
      title:
        typeof s['title'] === 'string' && s['title'].trim()
          ? s['title'].trim().slice(0, TITLE_CHARS)
          : workflow.title,
      provider,
      model,
      thinkingLevel,
      instructions:
        typeof s['instructions'] === 'string' ? s['instructions'].slice(0, INSTRUCTIONS_CHARS) : '',
      tools: [...new Set(tools)].slice(0, 200),
      ...(toolExecutionMode ? { toolExecutionMode } : {}),
      ...(maxTurns ? { maxTurns } : {}),
      toolPolicy,
      toolRules: toolRules.slice(0, 50),
      compactionStrategy,
    };
  }

  const requirements = extractAgentRequirements(
    workflow,
    compactionWorkflow ? [compactionWorkflow] : [],
    session ? { provider: session.provider, tools: session.tools } : undefined,
  );

  return {
    version: 1,
    kind: 'weltsicht.harness-bundle',
    exportedAt,
    workflow,
    ...(compactionWorkflow ? { compactionWorkflow } : {}),
    ...(session ? { session } : {}),
    requirements,
  };
}

function extensionSlug(id: string): string {
  const clean = id
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean ? `weltsicht-${clean}` : 'weltsicht-exported';
}

export function generatePiExtensionTs(bundle: HarnessBundle): string {
  const safeBundle: HarnessBundle = {
    version: 1,
    kind: 'weltsicht.harness-bundle',
    exportedAt: bundle.exportedAt,
    workflow: bundle.workflow,
    ...(bundle.compactionWorkflow ? { compactionWorkflow: bundle.compactionWorkflow } : {}),
    ...(bundle.session ? { session: bundle.session } : {}),
  };
  const extName = extensionSlug(bundle.workflow.id || bundle.workflow.title);
  const embedded = JSON.stringify(safeBundle, null, 2);

  return `import { CompactionTask, defineExtension, hook, ToolTask } from '@earendil-works/pi-durable';

type RuleEffect = 'allow' | 'confirm' | 'deny';
type PolicyRule = { id: string; tool: string; pattern?: string; effect: RuleEffect };

export const WELTSICHT_HARNESS = ${embedded} as const;

const MUTATING_TOOLS = new Set(['write', 'edit', 'bash', 'powershell']);
const SHELL_TOOLS = new Set(['bash', 'powershell']);

function globToRegExp(pattern: string, shellMode: boolean): RegExp {
  const tokenized = pattern
    .replace(/\\*\\*\\//g, '__GLOBSTAR_SLASH__')
    .replace(/\\*\\*/g, '__GLOBSTAR__')
    .replace(/\\*/g, '__STAR__')
    .replace(/\\?/g, '__QMARK__');
  const escaped = tokenized.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
  const body = escaped
    .replace(/__GLOBSTAR_SLASH__/g, '(?:.*/)?')
    .replace(/__GLOBSTAR__/g, '.*')
    .replace(/__STAR__/g, shellMode ? '.*' : '[^/]*')
    .replace(/__QMARK__/g, shellMode ? '.' : '[^/]');
  return shellMode ? new RegExp(body, 'i') : new RegExp('^' + body + '$', 'i');
}

function matchesRulePattern(toolName: string, pattern: string | undefined, target: string): boolean {
  const raw = pattern?.trim() ?? '';
  if (!raw || raw === '*') return true;
  const p = raw.replace(/\\\\/g, '/');
  const t = target.trim().replace(/\\\\/g, '/');
  if (SHELL_TOOLS.has(toolName)) {
    return p.includes('*') || p.includes('?')
      ? globToRegExp(p, true).test(t)
      : t.toLowerCase().includes(p.toLowerCase());
  }
  const cleanP = p.replace(/^\\.\\//, '');
  const cleanT = t.replace(/^\\.\\//, '');
  if (cleanP.includes('*') || cleanP.includes('?')) return globToRegExp(cleanP, false).test(cleanT);
  const lp = cleanP.toLowerCase();
  const lt = cleanT.toLowerCase();
  return lt === lp || lt.startsWith(lp + '/');
}

function evaluateRulePolicy(
  toolName: string,
  target: string,
  defaultPolicy: 'confirm' | 'auto',
  rules: readonly PolicyRule[],
): { effect: RuleEffect; matchedRule?: PolicyRule } {
  const matched = rules.filter(
    (rule) => (rule.tool === '*' || rule.tool === toolName) && matchesRulePattern(toolName, rule.pattern, target),
  );
  const denied = matched.find((rule) => rule.effect === 'deny');
  if (denied) return { effect: 'deny', matchedRule: denied };
  if (matched.length > 0) return { effect: matched[0].effect, matchedRule: matched[0] };
  return { effect: MUTATING_TOOLS.has(toolName) && defaultPolicy !== 'auto' ? 'confirm' : 'allow' };
}

function extractMessageText(message: { role: string; content: unknown; toolName?: string }): string {
  if (typeof message.content === 'string') return message.content;
  if (!Array.isArray(message.content)) return '';
  return message.content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const record = part as { type?: string; text?: string; name?: string };
      if (record.type === 'text' && typeof record.text === 'string') return record.text;
      if (record.type === 'toolCall' && typeof record.name === 'string') return '[tool_call: ' + record.name + ']';
      return '';
    })
    .filter(Boolean)
    .join('\\n');
}

export default defineExtension({
  name: ${JSON.stringify(extName)},
  hooks: [
    hook(ToolTask, {
      beforeTool: async (call) => {
        const session = WELTSICHT_HARNESS.session;
        if (!session) return undefined;
        const args = (call.arguments ?? {}) as Record<string, unknown>;
        const target =
          call.name === 'bash' || call.name === 'powershell'
            ? typeof args['command'] === 'string'
              ? args['command']
              : ''
            : typeof args['path'] === 'string'
              ? args['path']
              : '';
        const rules = (session.toolRules ?? []) as readonly PolicyRule[];
        const decision = evaluateRulePolicy(call.name, target, session.toolPolicy, rules);
        if (decision.effect === 'deny') {
          const note = decision.matchedRule?.pattern ? ' (' + decision.matchedRule.pattern + ')' : '';
          return { block: 'Blocked by Weltsicht rule for ' + call.name + note };
        }
        return undefined;
      },
    }),
    hook(CompactionTask, {
      beforeCompact: async (compaction) => {
        const strategy = WELTSICHT_HARNESS.session?.compactionStrategy ?? 'default';
        if (strategy === 'default' || strategy === 'workflow') return undefined;
        if (strategy === 'prune_tools') {
          const lines = compaction.messages
            .filter((msg) => msg.role !== 'system')
            .map((msg) => {
              const txt = extractMessageText(msg).trim();
              if (!txt) return '';
              if (msg.role === 'toolResult' && txt.length > 200) {
                return 'toolResult: [pruned ' + txt.length + ' chars]';
              }
              return msg.role + ': ' + txt.slice(0, 800);
            })
            .filter(Boolean);
          if (compaction.instructions?.trim()) lines.push('Instructions: ' + compaction.instructions.trim());
          return { kind: 'summary', summary: ['[Compaction: prune_tools]', ...lines].join('\\n') };
        }
        const goals = compaction.messages
          .filter((msg) => msg.role === 'user')
          .map((msg) => extractMessageText(msg).trim())
          .filter(Boolean)
          .slice(-6)
          .map((t) => '- ' + t.slice(0, 600));
        const outcomes = compaction.messages
          .filter((msg) => msg.role === 'assistant')
          .map((msg) => extractMessageText(msg).trim())
          .filter(Boolean)
          .slice(-8)
          .map((t) => '- ' + t.slice(0, 600));
        const sections = [
          '## Goals & Constraints',
          goals.join('\\n') || '- (none)',
          '## Key Outcomes',
          outcomes.join('\\n') || '- (none)',
        ];
        if (compaction.instructions?.trim()) {
          sections.push('## Instructions', compaction.instructions.trim());
        }
        return { kind: 'summary', summary: sections.join('\\n\\n') };
      },
    }),
  ],
});
`;
}
