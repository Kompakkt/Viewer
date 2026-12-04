/**
 * Descriptive IIIF properties of a Manifest (summary, metadata, requiredStatement, rights) from
 * Kompakkt's digital entity metadata. Babylon-free and without runtime imports from
 * @kompakkt/common, so it stays testable on its own.
 */
import type { IDigitalEntity } from '@kompakkt/common';
import { NO_LANGUAGE } from './language';
import type { LanguageMap } from './types';

/** A label/value pair of the IIIF `metadata` property (or `requiredStatement`). */
export interface MetadataEntry {
  label: LanguageMap;
  value: LanguageMap;
}

/** The descriptive properties written onto the exported Manifest. */
export interface DescriptiveProperties {
  summary?: LanguageMap;
  metadata?: MetadataEntry[];
  requiredStatement?: MetadataEntry;
  rights?: string;
  [key: string]: unknown;
}

/**
 * Kompakkt licence codes → IIIF `rights` URIs (Creative Commons, or RightsStatements.org for "all
 * rights reserved"). Codes are compared without hyphens ("BY-SA" and "BYSA").
 */
const LICENCE_URIS: Record<string, string> = {
  CC0: 'http://creativecommons.org/publicdomain/zero/1.0/',
  PDM: 'http://creativecommons.org/publicdomain/mark/1.0/',
  BY: 'http://creativecommons.org/licenses/by/4.0/',
  BYSA: 'http://creativecommons.org/licenses/by-sa/4.0/',
  BYND: 'http://creativecommons.org/licenses/by-nd/4.0/',
  BYNC: 'http://creativecommons.org/licenses/by-nc/4.0/',
  BYNCSA: 'http://creativecommons.org/licenses/by-nc-sa/4.0/',
  BYNCND: 'http://creativecommons.org/licenses/by-nc-nd/4.0/',
  AR: 'http://rightsstatements.org/vocab/InC/1.0/',
};

export const licenceToRights = (licence: unknown): string | undefined =>
  typeof licence === 'string'
    ? LICENCE_URIS[licence.replace(/-/g, '').trim().toUpperCase()]
    : undefined;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const entry = (label: string, values: string[]): MetadataEntry[] => {
  const clean = values.map(text).filter(Boolean);
  return clean.length ? [{ label: { en: [label] }, value: { [NO_LANGUAGE]: clean } }] : [];
};

const isRecord = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Roles of a person or institution for this digital entity (Kompakkt keys roles by entity id). */
const rolesFor = (roles: unknown, entityId: string): string[] =>
  isRecord(roles) && Array.isArray(roles[entityId])
    ? (roles[entityId] as unknown[]).map(text).filter(Boolean)
    : [];

const withRoles = (name: string, roles: string[]) =>
  roles.length ? `${name} (${roles.join(', ')})` : name;

/**
 * Descriptive properties of a digital entity. Only resolved persons, institutions and tags are
 * used (references by id carry no readable content). Kompakkt does not store a language for its
 * texts, so values use the language `none`.
 */
export const digitalEntityToDescriptive = (
  digitalEntity: IDigitalEntity | undefined,
): DescriptiveProperties => {
  if (!isRecord(digitalEntity)) return {};
  const de = digitalEntity as Record<string, any>;
  const id = String(de['_id'] ?? '');
  const list = (key: string): any[] => (Array.isArray(de[key]) ? de[key] : []);

  const persons = list('persons')
    .filter(p => isRecord(p) && (text(p['name']) || text(p['prename'])))
    .map(p =>
      withRoles(`${text(p['prename'])} ${text(p['name'])}`.trim(), rolesFor(p['roles'], id)),
    );
  const institutions = list('institutions')
    .filter(i => isRecord(i) && text(i['name']))
    .map(i => {
      const name = [text(i['name']), text(i['university'])].filter(Boolean).join(', ');
      return withRoles(name, rolesFor(i['roles'], id));
    });
  const tags = list('tags')
    .filter(t => isRecord(t))
    .map(t => text(t['value']));
  const pairs = (key: string, labelOf: (item: any) => string, valueOf: (item: any) => string) =>
    list(key)
      .filter(isRecord)
      .map(item => {
        const label = text(labelOf(item));
        const value = text(valueOf(item));
        return label && value ? `${label}: ${value}` : value;
      });

  const metadata: MetadataEntry[] = [
    ...entry('Title', [de['title']]),
    ...entry('Persons', persons),
    ...entry('Institutions', institutions),
    ...entry('Type', [de['type']]),
    ...entry('Object type', [de['objecttype']]),
    ...entry('Discipline', list('discipline')),
    ...entry('Tags', tags),
    ...entry(
      'Dimensions',
      pairs(
        'dimensions',
        d => d['type'],
        d => [text(d['value']), text(d['name'])].filter(Boolean).join(' '),
      ),
    ),
    ...entry(
      'Creation',
      list('creation')
        .filter(isRecord)
        .map(c =>
          [text(c['technique']), text(c['program']), text(c['equipment']), text(c['date'])]
            .filter(Boolean)
            .join(', '),
        ),
    ),
    ...entry(
      'External identifiers',
      pairs(
        'externalId',
        e => e['type'],
        e => e['value'],
      ),
    ),
    ...entry(
      'External links',
      pairs(
        'externalLink',
        e => e['description'],
        e => e['value'],
      ),
    ),
    ...entry(
      'Bibliographic references',
      pairs(
        'biblioRefs',
        e => e['description'],
        e => e['value'],
      ),
    ),
    ...entry(
      'Other',
      pairs(
        'other',
        e => e['description'],
        e => e['value'],
      ),
    ),
    ...entry('Statement', [de['statement']]),
    ...entry('Licence', [de['licence']]),
  ];

  const attribution = text(de['licenceAttribution']);
  const rights = licenceToRights(de['licence']);
  const summary = text(de['description']);
  return {
    ...(summary ? { summary: { [NO_LANGUAGE]: [summary] } } : {}),
    ...(metadata.length ? { metadata } : {}),
    ...(attribution
      ? {
          requiredStatement: {
            label: { en: ['Attribution'] },
            value: { [NO_LANGUAGE]: [attribution] },
          },
        }
      : {}),
    ...(rights ? { rights } : {}),
  };
};

/** IIIF descriptive and linking properties of a Manifest that are kept on import and export. */
export const DESCRIPTIVE_KEYS = [
  'summary',
  'metadata',
  'requiredStatement',
  'rights',
  'provider',
  'homepage',
  'seeAlso',
  'thumbnail',
] as const;

/** The descriptive properties of an imported Manifest, as they are (for the export). */
export const pickDescriptive = (manifest: unknown): DescriptiveProperties => {
  if (!isRecord(manifest)) return {};
  const picked: DescriptiveProperties = {};
  for (const key of DESCRIPTIVE_KEYS) {
    if (manifest[key] !== undefined && manifest[key] !== null) picked[key] = manifest[key];
  }
  return picked;
};
