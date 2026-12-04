import { describe, expect, test } from 'bun:test';
import { labelInLanguage, pickByLanguage, toLanguageMap } from './language';

const bodies = [
  { value: 'Glove', language: ['en'] },
  { value: 'Guante', language: ['es'] },
  { value: 'Handschuh', language: ['de-AT'] },
];
const languagesOf = (body: { language?: string[] }) => body.language ?? [];

describe('pickByLanguage', () => {
  test('prefers an exact tag, then the primary subtag', () => {
    expect(pickByLanguage(bodies, languagesOf, ['es'])?.value).toBe('Guante');
    expect(pickByLanguage(bodies, languagesOf, ['de'])?.value).toBe('Handschuh');
    expect(pickByLanguage(bodies, languagesOf, ['ES-mx'])?.value).toBe('Guante');
  });

  test('follows the order of the preferred languages', () => {
    expect(pickByLanguage(bodies, languagesOf, ['fr', 'es', 'en'])?.value).toBe('Guante');
  });

  test('without a match: a value without language, otherwise the first', () => {
    expect(pickByLanguage([...bodies, { value: 'Any' }], languagesOf, ['fr'])?.value).toBe('Any');
    expect(pickByLanguage(bodies, languagesOf, ['fr'])?.value).toBe('Glove');
    expect(pickByLanguage([], languagesOf, ['en'])).toBeUndefined();
  });
});

describe('language maps', () => {
  test('labelInLanguage picks the best key', () => {
    const label = { en: ['Helmet'], es: ['Casco'], none: ['Neutral'] };
    expect(labelInLanguage(label, ['es'])).toBe('Casco');
    expect(labelInLanguage(label, ['fr'])).toBe('Neutral');
    expect(labelInLanguage(undefined, ['en'])).toBeUndefined();
  });

  test('toLanguageMap wraps strings and drops invalid values', () => {
    expect(toLanguageMap({ en: 'A', de: ['B', 1], fr: [] })).toEqual({
      en: ['A'],
      de: ['B'],
    });
    expect(toLanguageMap(['A'])).toBeUndefined();
    expect(toLanguageMap({ en: [] })).toBeUndefined();
  });
});
