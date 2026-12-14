import { HttpClient } from '@angular/common/http';
import {
  computed,
  effect,
  EnvironmentProviders,
  inject,
  makeEnvironmentProviders,
  provideAppInitializer,
  Service,
  signal,
  untracked,
} from '@angular/core';
import { FluentBundle, FluentResource } from '@fluent/bundle';
import { first } from 'rxjs';
import { defaultBundle, defaultLocale, languageSources } from './translate.config';

@Service()
export class TranslateService {
  #http = inject(HttpClient);
  #requestedLocale = signal<string>('en');
  locale = computed(() => this.#requestedLocale());
  defaultLocale = signal<string>('en');
  sourceMap = signal<Record<string, string>>(languageSources);
  bundleMap = signal<Record<string, FluentBundle>>({
    [defaultLocale]: defaultBundle,
  });

  // Both loader methods read sourceMap/bundleMap synchronously and write to the
  // bundle/requested-locale signals, so keep those reads out of the effect graph.
  _requestLocaleChanged = effect(() => {
    const requestedLocale = this.#requestedLocale();
    void untracked(() => this.#loadLocale(requestedLocale));
  });

  _sourceMapChanged = effect(() => {
    const map = this.sourceMap();
    void untracked(() => this.#loadFromSources(map));
  });

  constructor() {
    // ?locale=de (or a regional tag such as de-DE) sets the initial UI language.
    const requested = new URLSearchParams(location.search).get('locale')?.trim().toLowerCase();
    if (requested) {
      const sources = this.sourceMap();
      const locale = sources[requested] ? requested : requested.split(/[-_]/)[0];
      this.requestLanguage(locale);
    }
  }

  async #loadFromSources(sources: Record<string, string>) {
    const defaultLocale = this.defaultLocale();
    await this.#loadLocale(defaultLocale);
    const otherLocales = Object.keys(sources).filter(locale => locale !== defaultLocale);
    for (const locale of otherLocales) {
      await this.#loadLocale(locale);
    }
  }

  async #loadLocale(locale: string) {
    const bundles = this.bundleMap();
    if (bundles[locale]) return;

    const sources = this.sourceMap();
    console.log('Loading', locale)
    if (!sources[locale]) {
      console.warn(
        '[TranslateService] Requested locale does not exist in sourceMap, returning to defaultLocale',
      );
      this.#requestedLocale.set(this.defaultLocale());
      return;
    }

    this.#http
        .get(sources[locale], { responseType: 'text' })
        .pipe(first())
        .subscribe(content => {
          if (!content) return;
          const resource = new FluentResource(content);
          this.addResource(locale, resource);
        });
  }

  requestLanguage(locale: string) {
    if (!this.sourceMap()[locale] && !this.bundleMap()[locale]) return;
    this.#requestedLocale.set(locale);
  }

  addResource(locale: string, resource: FluentResource | string) {
    const fluentResource = typeof resource === 'string' ? new FluentResource(resource) : resource;
    this.bundleMap.update(map => {
      const bundle = map[locale] ?? new FluentBundle(locale);
      bundle.addResource(fluentResource);
      return { ...map, [locale]: bundle };
    });
  }

  getTranslation(key: string, args?: any) {
    const bundles = this.bundleMap();
    const locale = this.#requestedLocale();
    const defaultLocale = this.defaultLocale();
    const localeBundle: FluentBundle | undefined = bundles[locale];
    const defaultBundle: FluentBundle | undefined = bundles[defaultLocale];
    if (!localeBundle && !defaultBundle) return key;

    const translatedKey = (() => {
      fromLocale: {
        const message = localeBundle?.getMessage(key);
        const value = message?.value;
        if (value) {
          const translated = localeBundle?.formatPattern(value, args);
          return translated;
        }
        break fromLocale;
      }
      fromDefault: {
        const message = defaultBundle?.getMessage(key);
        const value = message?.value;
        if (value) {
          const translated = defaultBundle?.formatPattern(value, args);
          return translated;
        }
        break fromDefault;
      }
      return key;
    })();

    return translatedKey;
  }
}

export const provideTranslateService = (): EnvironmentProviders => {
  return makeEnvironmentProviders([
    provideAppInitializer(() => {
      inject(TranslateService);
    }),
  ]);
};
