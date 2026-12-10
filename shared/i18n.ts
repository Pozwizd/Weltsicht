export type Locale = 'ru' | 'en';

export const DEFAULT_LOCALE: Locale = 'ru';
export const LOCALE_STORAGE_KEY = 'weltsicht.locale';

export type EnPatternRule = {
  match: RegExp;
  replace: (...groups: string[]) => string;
};

let activeLocale: Locale = DEFAULT_LOCALE;
let localeResolver: (() => Locale | undefined) | null = null;
const enExact = new Map<string, string>();
let enPatterns: EnPatternRule[] = [];
let enLoaded = false;

export function parseLocale(raw?: string | null): Locale {
  if (!raw) return DEFAULT_LOCALE;
  const normalized = raw.trim().toLowerCase();
  if (normalized.startsWith('en')) return 'en';
  if (normalized.startsWith('ru')) return 'ru';
  return DEFAULT_LOCALE;
}

export function setLocaleResolver(resolver: (() => Locale | undefined) | null): void {
  localeResolver = resolver;
}

export function getActiveLocale(): Locale {
  return localeResolver?.() ?? activeLocale;
}

export function setActiveLocale(locale: Locale): void {
  activeLocale = locale;
}

export function registerEnCatalog(exact: Record<string, string>, patterns: EnPatternRule[] = []): void {
  for (const [key, value] of Object.entries(exact)) {
    enExact.set(key, value);
  }
  enPatterns = patterns;
  enLoaded = true;
}

export function isEnCatalogLoaded(): boolean {
  return enLoaded;
}

export function tr(ruText: string, locale: Locale = getActiveLocale()): string {
  if (locale === 'ru' || !ruText) return ruText;
  const exact = enExact.get(ruText);
  if (exact !== undefined) return exact;
  for (const rule of enPatterns) {
    const match = rule.match.exec(ruText);
    if (match) return rule.replace(...match);
  }
  return ruText;
}
