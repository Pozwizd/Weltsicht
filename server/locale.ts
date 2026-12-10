import { AsyncLocalStorage } from 'node:async_hooks';
import { EN_EXACT, EN_PATTERNS } from '../shared/i18n-en.js';
import { getActiveLocale, registerEnCatalog, setLocaleResolver, tr, type Locale } from '../shared/i18n.js';

registerEnCatalog(EN_EXACT, EN_PATTERNS);

const localeStorage = new AsyncLocalStorage<Locale>();
setLocaleResolver(() => localeStorage.getStore());

export function currentLocale(): Locale {
  return getActiveLocale();
}

export function runWithLocale<T>(locale: Locale | undefined, fn: () => T): T {
  if (!locale) return fn();
  return localeStorage.run(locale, fn);
}

export { tr };
