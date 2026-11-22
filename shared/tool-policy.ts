import type { ToolPolicy, ToolPolicyRule, ToolRuleEffect } from './session';

export const MUTATING_CODING_TOOLS = new Set(['write', 'edit', 'bash', 'powershell']);
export const SHELL_TOOLS = new Set(['bash', 'powershell']);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function globToRegex(pattern: string, shellMode: boolean): RegExp {
  const tokenized = pattern
    .replace(/\*\*\//g, '__GLOBSTAR_SLASH__')
    .replace(/\*\*/g, '__GLOBSTAR__')
    .replace(/\*/g, '__STAR__')
    .replace(/\?/g, '__QMARK__');
  const escaped = escapeRegex(tokenized);
  const body = escaped
    .replace(/__GLOBSTAR_SLASH__/g, '(?:.*/)?')
    .replace(/__GLOBSTAR__/g, '.*')
    .replace(/__STAR__/g, shellMode ? '.*' : '[^/]*')
    .replace(/__QMARK__/g, shellMode ? '.' : '[^/]');
  return shellMode ? new RegExp(body, 'i') : new RegExp(`^${body}$`, 'i');
}

export function matchesToolPattern(toolName: string, pattern: string | undefined, target: string): boolean {
  const raw = pattern?.trim() ?? '';
  if (!raw || raw === '*') return true;
  const p = raw.replace(/\\/g, '/');
  const t = target.trim().replace(/\\/g, '/');

  if (SHELL_TOOLS.has(toolName)) {
    if (p.includes('*') || p.includes('?')) {
      return globToRegex(p, true).test(t);
    }
    return t.toLocaleLowerCase().includes(p.toLocaleLowerCase());
  }

  const cleanP = p.replace(/^\.\//, '');
  const cleanT = t.replace(/^\.\//, '');
  if (cleanP.includes('*') || cleanP.includes('?')) {
    return globToRegex(cleanP, false).test(cleanT);
  }
  const lowerP = cleanP.toLocaleLowerCase();
  const lowerT = cleanT.toLocaleLowerCase();
  return lowerT === lowerP || lowerT.startsWith(`${lowerP}/`);
}

export function evaluateToolPolicy(input: {
  toolName: string;
  target?: string;
  defaultPolicy: ToolPolicy;
  rules?: readonly ToolPolicyRule[];
}): { effect: ToolRuleEffect; matchedRule?: ToolPolicyRule } {
  const target = input.target ?? '';
  const matches = (input.rules ?? []).filter(
    (rule) =>
      (rule.tool === '*' || rule.tool === input.toolName) &&
      matchesToolPattern(input.toolName, rule.pattern, target),
  );
  const denied = matches.find((rule) => rule.effect === 'deny');
  if (denied) return { effect: 'deny', matchedRule: denied };
  if (matches.length > 0) return { effect: matches[0].effect, matchedRule: matches[0] };
  if (MUTATING_CODING_TOOLS.has(input.toolName)) {
    return { effect: input.defaultPolicy === 'auto' ? 'allow' : 'confirm' };
  }
  return { effect: 'allow' };
}
