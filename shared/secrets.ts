/**
 * Shared secret sanitization for portable files: «Взгляд на мир» (.weltsicht.json) and packs (.weltsicht-pack.json).
 * One list of secret field names and credential-looking patterns; the caller chooses what happens to a secret field.
 */

export const REDACTED = '[REDACTED]';

/** Field names that hold credentials. Union of the former worldview (suffix) and pack (exact) rules. */
const SECRET_KEY_SUFFIX =
  /(api[-_]?key|secret|passw(or)?d|authorization|credential|cookie|private[-_]?key|token)$/i;
const SECRET_KEY_EXACT =
  /^(api[-_]?key|secret|token|password|passwd|authorization|headers|credentials|cookie|bot[-_]?token|access[-_]?token|refresh[-_]?token|client[-_]?secret|webhook[-_]?secret)$/i;

export function isSecretKey(key: string): boolean {
  return SECRET_KEY_SUFFIX.test(key) || SECRET_KEY_EXACT.test(key);
}

type SecretPattern = { pattern: RegExp; replacement: string; modes?: readonly SecretUrlMode[] };
type SecretUrlMode = 'credentials' | 'password';

/** Credential-looking substrings. Includes the pack-only prefixes hf_, gsk_ and wl_. */
const SECRET_PATTERNS: SecretPattern[] = [
  {
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    replacement: REDACTED,
  },
  { pattern: /\bsk-[A-Za-z0-9_-]{16,}/g, replacement: REDACTED },
  { pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, replacement: REDACTED },
  { pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, replacement: REDACTED },
  { pattern: /\bAIza[A-Za-z0-9_-]{30,}/g, replacement: REDACTED },
  { pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, replacement: REDACTED },
  { pattern: /\b(?:wl|hf|gsk)_[A-Za-z0-9_-]{20,}/g, replacement: REDACTED },
  { pattern: /(?<![A-Za-z0-9])\d{6,12}:[A-Za-z0-9_-]{30,}/g, replacement: REDACTED },
  { pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}/g, replacement: REDACTED },
  { pattern: /\b(Bearer\s+)(?!\{\{)[A-Za-z0-9._~+/=-]{12,}/gi, replacement: `$1${REDACTED}` },
  // Worldview hides the whole user:password pair, packs keep the user name and hide only the password.
  {
    pattern: /(?<=\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@"']+:[^\s/@"']+(?=@)/gi,
    replacement: REDACTED,
    modes: ['credentials'],
  },
  {
    pattern: /(\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@"']+:)[^/\s@"']+@/gi,
    replacement: `$1${REDACTED}@`,
    modes: ['password'],
  },
  {
    pattern:
      /((?:api[-_]?key|token|secret|password|passwd|authorization)["']?\s*[:=]\s*["']?)(?!\{\{|Bearer\b|\[REDACTED\]|\d+\b)[A-Za-z0-9._~+/=-]{8,}/gi,
    replacement: `$1${REDACTED}`,
  },
];

export type SecretTreeOptions = {
  /** 'redact' replaces a secret field with [REDACTED] (worldview); 'remove' drops the field (packs). */
  secretFields: 'redact' | 'remove';
  /** Return false to drop a string stored under a key ending in EnvVar (worldview env-name allowlist). */
  keepEnvName?: (value: string) => boolean;
};

export function redactSecretText(
  text: string,
  count: { n: number },
  urlMode: SecretUrlMode = 'password',
): string {
  let out = text;
  for (const { pattern, replacement, modes } of SECRET_PATTERNS) {
    if (modes && !modes.includes(urlMode)) continue;
    out = out.replace(pattern, (...args: unknown[]) => {
      count.n += 1;
      return replacement.replace('$1', typeof args[1] === 'string' ? args[1] : '');
    });
  }
  return out;
}

/** Returns a sanitized copy and the number of redacted or removed values. */
export function sanitizeSecretTree<T>(
  value: T,
  options: SecretTreeOptions,
): { value: T; redactions: number } {
  const count = { n: 0 };
  const urlMode: SecretUrlMode = options.secretFields === 'redact' ? 'credentials' : 'password';
  const walk = (input: unknown, key: string): unknown => {
    if (typeof input === 'string') {
      if (!input) return input;
      if (options.keepEnvName && /EnvVar$/.test(key)) {
        if (options.keepEnvName(input)) return input;
        count.n += 1;
        return undefined;
      }
      if (options.secretFields === 'redact' && isSecretKey(key) && input !== REDACTED) {
        count.n += 1;
        return REDACTED;
      }
      return redactSecretText(input, count, urlMode);
    }
    if (Array.isArray(input)) return input.map((item) => walk(item, key));
    if (input && typeof input === 'object') {
      const result: Record<string, unknown> = {};
      for (const [name, item] of Object.entries(input)) {
        if (options.secretFields === 'remove' && isSecretKey(name)) {
          count.n += 1;
          continue;
        }
        const cleaned = walk(item, name);
        if (cleaned !== undefined) result[name] = cleaned;
      }
      return result;
    }
    return input;
  };
  return { value: walk(value, '') as T, redactions: count.n };
}
