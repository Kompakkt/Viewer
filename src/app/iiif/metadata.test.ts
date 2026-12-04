import { describe, expect, test } from 'bun:test';
import {
  descriptiveForDisplay,
  digitalEntityToDescriptive,
  hasDisplayContent,
  licenceToRights,
  pickDescriptive,
} from './metadata';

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

describe('descriptiveForDisplay', () => {
  const descriptive = {
    summary: { en: ['A <b>whale</b> skull.<br>Scanned 2024.'], de: ['Ein Walschädel.'] },
    metadata: [
      { label: { en: ['Species'], de: ['Art'] }, value: { en: ['Minke whale'], de: ['Zwergwal'] } },
      { label: { en: ['Empty'] }, value: { en: [] } },
      { label: { none: ['Inventory'] }, value: { none: ['Z-123', 'Z-124'] } },
    ],
    requiredStatement: { label: { en: ['Attribution'] }, value: { en: ['Example Museum'] } },
    rights: 'http://creativecommons.org/licenses/by/4.0/',
    provider: [
      {
        id: 'https://example.org/agent',
        type: 'Agent',
        label: { en: ['Example Museum'] },
        homepage: [{ id: 'https://example.org', type: 'Text', label: { en: ['Website'] } }],
      },
    ],
    homepage: [{ id: 'https://example.org/whale', type: 'Text', label: { en: ['Object page'] } }],
    seeAlso: [
      { id: 'https://example.org/whale.json', type: 'Dataset' },
      { id: 'urn:x', type: 'Dataset' },
    ],
    thumbnail: [{ id: 'https://example.org/whale.jpg', type: 'Image' }],
  };

  test('picks the preferred language and shows HTML as plain text', () => {
    expect(descriptiveForDisplay(descriptive, ['de']).summary).toBe('Ein Walschädel.');
    expect(descriptiveForDisplay(descriptive, ['en']).summary).toBe(
      'A whale skull.\nScanned 2024.',
    );
  });

  test('prepares metadata, statement, rights, provider and links', () => {
    expect(descriptiveForDisplay(descriptive, ['de'])).toEqual({
      summary: 'Ein Walschädel.',
      metadata: [
        { label: 'Art', values: ['Zwergwal'] },
        { label: 'Inventory', values: ['Z-123', 'Z-124'] },
      ],
      requiredStatement: { label: 'Attribution', values: ['Example Museum'] },
      rights: { url: 'http://creativecommons.org/licenses/by/4.0/', label: 'CC BY 4.0' },
      providers: [
        { label: 'Example Museum', homepages: [{ url: 'https://example.org', label: 'Website' }] },
      ],
      homepages: [{ url: 'https://example.org/whale', label: 'Object page' }],
      seeAlso: [{ url: 'https://example.org/whale.json', label: 'https://example.org/whale.json' }],
      thumbnail: 'https://example.org/whale.jpg',
    });
  });

  test('nothing to show without descriptive properties', () => {
    const display = descriptiveForDisplay(undefined, ['en']);
    expect(hasDisplayContent(display)).toBe(false);
    expect(hasDisplayContent(descriptiveForDisplay({ rights: 'not a url' }, ['en']))).toBe(false);
  });
});
