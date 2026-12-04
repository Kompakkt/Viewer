import { describe, expect, test } from 'bun:test';
import { directoryOf, resolveStandaloneModelUrl } from './standalone-url';

describe('resolveStandaloneModelUrl', () => {
  test('joins endpoint and resource, URI-decoded', () => {
    expect(resolveStandaloneModelUrl('https%3A%2F%2Fexample.org%2Fmodels', 'model.glb')).toBe(
      'https://example.org/models/model.glb',
    );
  });

  test('uses a resource URL as it is', () => {
    expect(resolveStandaloneModelUrl(undefined, 'https://example.org/model.glb')).toBe(
      'https://example.org/model.glb',
    );
  });

  test('decodes a Base64 endpoint', () => {
    const url = 'https://example.org/model.glb';
    expect(resolveStandaloneModelUrl(btoa(url), undefined)).toBe(url);
  });

  test('is undefined without endpoint and resource', () => {
    expect(resolveStandaloneModelUrl(undefined, undefined)).toBeUndefined();
    expect(resolveStandaloneModelUrl('', '')).toBeUndefined();
  });
});

describe('directoryOf', () => {
  test('drops the file name', () => {
    expect(directoryOf('https://example.org/models/model.glb')).toBe('https://example.org/models');
  });
});
