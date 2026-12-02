export const languageNames = {
  en: 'English',
  de: 'Deutsch (German)',
  fr: 'Français (French)',
  it: 'Italiano (Italian)',
  es: 'Español (Spanish)',
  mn: 'монгол хэл (Mongolian)',
} as const;

export type LanguageKey = keyof typeof languageNames;

export const languageSources = {
  en: 'assets/i18n/en.ftl',
  de: 'assets/i18n/de.ftl',
  fr: 'assets/i18n/fr.ftl',
  it: 'assets/i18n/it.ftl',
  es: 'assets/i18n/es.ftl',
  mn: 'assets/i18n/mn.ftl',
} as const satisfies Partial<Record<LanguageKey, `assets/i18n/${string}.ftl`>>;

// Preload default locale to include it in the bundle. This way, we always have some translations available
import { FluentBundle, FluentResource } from '@fluent/bundle';
import enFtl from 'src/assets/i18n/en.ftl' with { loader: 'text' };

export const defaultLocale: LanguageKey = 'en';
export const defaultBundle = new FluentBundle(defaultLocale);
const resource = new FluentResource(enFtl);
defaultBundle.addResource(resource);
