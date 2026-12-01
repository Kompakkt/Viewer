/**
 * Language handling for IIIF language maps (`{ "en": ["…"], "none": ["…"] }`) and
 * language-tagged resources (TextualBody `language`). Babylon-free.
 */
import type { LanguageMap } from './types';

/** IIIF's key for values without a language */
export const NO_LANGUAGE = 'none';

const primary = (tag: string) => tag.toLowerCase().split('-')[0];

/**
 * Rank of a resource's languages for the preferred languages: 0 is the best match.
 * Exact tags beat primary subtags (`de-AT` → `de`); resources without a language come
 * after all preferred languages, other languages last.
 */
const rank = (languages: string[], preferred: string[]): number => {
  const tags = languages.map(tag => tag.toLowerCase());
  for (const [index, wanted] of preferred.map(tag => tag.toLowerCase()).entries()) {
    if (tags.includes(wanted)) return index * 2;
    if (tags.some(tag => primary(tag) === primary(wanted))) return index * 2 + 1;
  }
  if (!tags.length || tags.includes(NO_LANGUAGE)) return preferred.length * 2;
  return preferred.length * 2 + 1;
};

/** The item whose languages fit the preferred languages best; on a tie, the first one. */
export const pickByLanguage = <T>(
  items: T[],
  languagesOf: (item: T) => string[],
  preferred: string[],
): T | undefined => {
  let best: T | undefined;
  let bestRank = Infinity;
  for (const item of items) {
    const itemRank = rank(languagesOf(item), preferred);
    if (itemRank < bestRank) [best, bestRank] = [item, itemRank];
  }
  return best;
};

/** A valid language map (string values are wrapped into lists), or undefined. */
export const toLanguageMap = (value: unknown): LanguageMap | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const map: LanguageMap = {};
  for (const [language, values] of Object.entries(value as Record<string, unknown>)) {
    const strings = (Array.isArray(values) ? values : [values]).filter(
      (v): v is string => typeof v === 'string',
    );
    if (strings.length) map[language] = strings;
  }
  return Object.keys(map).length ? map : undefined;
};

/** The first value of a language map in the best fitting language. */
export const labelInLanguage = (value: unknown, preferred: string[]): string | undefined => {
  const map = toLanguageMap(value);
  if (!map) return undefined;
  const language = pickByLanguage(Object.keys(map), key => [key], preferred);
  return language === undefined ? undefined : map[language][0];
};
