import { Injectable, signal } from '@angular/core';
import {
  DEFAULT_LOCALE,
  isEnCatalogLoaded,
  LOCALE_STORAGE_KEY,
  parseLocale,
  registerEnCatalog,
  setActiveLocale,
  tr,
  type Locale,
} from './diagram.model';

@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly locale = signal<Locale>(DEFAULT_LOCALE);
  readonly revision = signal(0);
  readonly ready: Promise<void>;
  private enLoadPromise: Promise<void> | null = null;

  constructor() {
    let initial: Locale = DEFAULT_LOCALE;
    try {
      if (typeof localStorage !== 'undefined') {
        initial = parseLocale(localStorage.getItem(LOCALE_STORAGE_KEY));
      }
    } catch {
      initial = DEFAULT_LOCALE;
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = initial;
    }
    if (initial === 'en') {
      setActiveLocale('en');
      this.syncTitle('en');
      this.locale.set('en');
      this.ready = this.setLocale('en');
    } else {
      setActiveLocale('ru');
      this.syncTitle('ru');
      this.ready = Promise.resolve();
    }
  }

  private syncTitle(locale: Locale): void {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = locale;
    document.title = locale === 'en' ? 'Weltsicht — Thinking Graph' : 'Weltsicht — Граф мышления';
  }

  private async ensureEnLoaded(): Promise<void> {
    if (isEnCatalogLoaded()) return;
    if (!this.enLoadPromise) {
      this.enLoadPromise = import('../../shared/i18n-en')
        .then((mod) => {
          registerEnCatalog(mod.EN_EXACT, mod.EN_PATTERNS);
        })
        .finally(() => {
          this.enLoadPromise = null;
        });
    }
    await this.enLoadPromise;
  }

  async setLocale(next: Locale): Promise<void> {
    if (next === 'en') {
      await this.ensureEnLoaded();
    }
    setActiveLocale(next);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LOCALE_STORAGE_KEY, next);
      }
    } catch {
      // Ignore storage failures in restricted contexts.
    }
    this.syncTitle(next);
    this.locale.set(next);
    this.revision.update((n) => n + 1);
  }

  async toggleLocale(): Promise<void> {
    await this.setLocale(this.locale() === 'ru' ? 'en' : 'ru');
  }

  t(ruText: string): string {
    this.locale();
    this.revision();
    return tr(ruText, this.locale());
  }

  dateLocale(): string {
    return this.locale() === 'en' ? 'en-US' : 'ru-RU';
  }
}
