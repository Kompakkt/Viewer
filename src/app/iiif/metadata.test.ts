import { describe, expect, test } from 'bun:test';
import { digitalEntityToDescriptive, licenceToRights, pickDescriptive } from './metadata';

const digitalEntity = {
  _id: 'de1',
  title: 'Whale skull',
  description: 'Cranium and mandible of a minke whale.',
  type: 'model',
  objecttype: 'Skull',
  licence: 'BY-SA',
  licenceAttribution: 'Museum Example, CC BY-SA 4.0',
  discipline: ['Zoology'],
  tags: [{ _id: 't1', value: 'whale' }, 't2'],
  dimensions: [{ type: 'Length', value: '1.2', name: 'm' }],
  creation: [{ technique: 'Photogrammetry', program: 'Metashape', equipment: '', date: '2024' }],
  externalId: [{ type: 'Wikidata', value: 'Q12345' }],
  externalLink: [{ description: 'Museum', value: 'https://example.org/whale' }],
  biblioRefs: [],
  other: [{ description: '', value: 'Scanned in situ' }],
  statement: '',
  persons: [
    { _id: 'p1', prename: 'Ada', name: 'Lovelace', roles: { de1: ['CREATOR', 'EDITOR'] } },
    'p2',
  ],
  institutions: [
    { _id: 'i1', name: 'Natural History Museum', university: '', roles: { de1: ['RIGHTSOWNER'] } },
  ],
} as any;

describe('digitalEntityToDescriptive', () => {
  const d = digitalEntityToDescriptive(digitalEntity);

  test('maps description, attribution and licence', () => {
    expect(d.summary).toEqual({ none: ['Cranium and mandible of a minke whale.'] });
    expect(d.requiredStatement).toEqual({
      label: { en: ['Attribution'] },
      value: { none: ['Museum Example, CC BY-SA 4.0'] },
    });
    expect(d.rights).toBe('http://creativecommons.org/licenses/by-sa/4.0/');
  });

  test('maps the metadata, using only resolved persons and tags', () => {
    const byLabel = Object.fromEntries(d.metadata!.map(m => [m.label.en[0], m.value.none]));
    expect(byLabel).toEqual({
      'Title': ['Whale skull'],
      'Persons': ['Ada Lovelace (CREATOR, EDITOR)'],
      'Institutions': ['Natural History Museum (RIGHTSOWNER)'],
      'Type': ['model'],
      'Object type': ['Skull'],
      'Discipline': ['Zoology'],
      'Tags': ['whale'],
      'Dimensions': ['Length: 1.2 m'],
      'Creation': ['Photogrammetry, Metashape, 2024'],
      'External identifiers': ['Wikidata: Q12345'],
      'External links': ['Museum: https://example.org/whale'],
      'Other': ['Scanned in situ'],
      'Licence': ['BY-SA'],
    });
  });

  test('an empty or missing digital entity gives no properties', () => {
    expect(digitalEntityToDescriptive(undefined)).toEqual({});
    expect(digitalEntityToDescriptive({ _id: 'x', title: '', description: '' } as any)).toEqual({});
  });
});

describe('licenceToRights', () => {
  test('maps Kompakkt licence codes with or without hyphens', () => {
    expect(licenceToRights('CC0')).toBe('http://creativecommons.org/publicdomain/zero/1.0/');
    expect(licenceToRights('BYNCND')).toBe('http://creativecommons.org/licenses/by-nc-nd/4.0/');
    expect(licenceToRights('BY-NC-ND')).toBe('http://creativecommons.org/licenses/by-nc-nd/4.0/');
    expect(licenceToRights('AR')).toBe('http://rightsstatements.org/vocab/InC/1.0/');
    expect(licenceToRights('unknown')).toBeUndefined();
  });
});

describe('pickDescriptive', () => {
  test('keeps the descriptive properties of a manifest as they are', () => {
    const manifest = {
      id: 'm',
      type: 'Manifest',
      label: { en: ['x'] },
      summary: { en: ['A summary'] },
      rights: 'http://creativecommons.org/licenses/by/4.0/',
      provider: [{ id: 'https://example.org/agent', type: 'Agent', label: { en: ['Example'] } }],
      items: [],
    };
    expect(pickDescriptive(manifest)).toEqual({
      summary: manifest.summary,
      rights: manifest.rights,
      provider: manifest.provider,
    });
  });
});
