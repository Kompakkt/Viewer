import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { EXAMPLE_MANIFEST_GROUPS, KOMPAKKT_EXAMPLES_BRANCH } from './example-manifests';

const manifests = EXAMPLE_MANIFEST_GROUPS.flatMap(group => group.manifests);

describe('example manifests', () => {
  test('option values are unique', () => {
    const values = manifests.map(manifest => manifest.value);
    expect(new Set(values).size).toBe(values.length);
  });

  test('examples of this repository point to existing files', () => {
    const prefix = `https://raw.githubusercontent.com/Kompakkt/Viewer/${KOMPAKKT_EXAMPLES_BRANCH}/`;
    const own = manifests.filter(manifest => manifest.url.includes('/Kompakkt/Viewer/'));
    expect(own.length).toBeGreaterThan(0);
    for (const { url } of own) {
      expect(url.startsWith(prefix)).toBe(true);
      expect(existsSync(join(import.meta.dir, '../../..', url.slice(prefix.length)))).toBe(true);
    }
  });
});
