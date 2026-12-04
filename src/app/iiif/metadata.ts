/**
 * Descriptive IIIF properties of a Manifest (summary, metadata, requiredStatement, rights) from
 * Kompakkt's digital entity metadata. Babylon-free and without runtime imports from
 * @kompakkt/common, so it stays testable on its own.
 */
import type { IDigitalEntity } from '@kompakkt/common';
import { NO_LANGUAGE, pickByLanguage, toLanguageMap } from './language';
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

/** A descriptive property prepared for display: plain texts in the viewer's language. */
export interface DisplayEntry {
  label: string;
  values: string[];
}

export interface DisplayLink {
  label: string;
  url: string;
}

export interface DescriptiveDisplay {
  summary?: string;
  metadata: DisplayEntry[];
  requiredStatement?: DisplayEntry;
  rights?: DisplayLink;
  providers: Array<{ label: string; homepages: DisplayLink[] }>;
  homepages: DisplayLink[];
  seeAlso: DisplayLink[];
  thumbnail?: string;
}

/**
 * IIIF allows a small set of HTML tags in values; they are shown as plain text here (Angular
 * escapes the text, so nothing from the manifest is rendered as HTML).
 */
const plainText = (value: string): string =>
  value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim();

/** All values of a language map in the best fitting language (IIIF: show every value of it). */
const valuesInLanguage = (value: unknown, preferred: string[]): string[] => {
  const map = toLanguageMap(value);
  if (!map) return [];
  const language = pickByLanguage(Object.keys(map), key => [key], preferred);
  return language === undefined ? [] : map[language].map(plainText).filter(Boolean);
};

const isHttp = (value: unknown): value is string =>
  typeof value === 'string' && /^https?:\/\//i.test(value);

const asList = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];

/** Links (homepage, seeAlso): the resource's label, or its URL. */
const links = (value: unknown, preferred: string[]): DisplayLink[] =>
  asList(value)
    .filter(isRecord)
    .filter(resource => isHttp(resource['id']))
    .map(resource => ({
      url: resource['id'] as string,
      label: valuesInLanguage(resource['label'], preferred)[0] ?? (resource['id'] as string),
    }));

/** Readable names for the rights URIs Kompakkt writes (others are shown as the URI). */
const RIGHTS_NAMES: Record<string, string> = {
  'creativecommons.org/publicdomain/zero/1.0': 'CC0 1.0',
  'creativecommons.org/publicdomain/mark/1.0': 'Public Domain Mark 1.0',
  'creativecommons.org/licenses/by/4.0': 'CC BY 4.0',
  'creativecommons.org/licenses/by-sa/4.0': 'CC BY-SA 4.0',
  'creativecommons.org/licenses/by-nd/4.0': 'CC BY-ND 4.0',
  'creativecommons.org/licenses/by-nc/4.0': 'CC BY-NC 4.0',
  'creativecommons.org/licenses/by-nc-sa/4.0': 'CC BY-NC-SA 4.0',
  'creativecommons.org/licenses/by-nc-nd/4.0': 'CC BY-NC-ND 4.0',
  'rightsstatements.org/vocab/InC/1.0': 'In Copyright',
};

const rightsName = (uri: string): string =>
  RIGHTS_NAMES[uri.replace(/^https?:\/\//i, '').replace(/\/$/, '')] ?? uri;

/**
 * The descriptive properties of an imported manifest, prepared for display in the preferred
 * languages. Entries without a value in any language are left out.
 */
export const descriptiveForDisplay = (
  descriptive: Record<string, unknown> | undefined,
  preferred: string[],
): DescriptiveDisplay => {
  const d = descriptive ?? {};
  const pair = (item: unknown): DisplayEntry | undefined => {
    if (!isRecord(item)) return undefined;
    const label = valuesInLanguage(item['label'], preferred)[0];
    const values = valuesInLanguage(item['value'], preferred);
    return label && values.length ? { label, values } : undefined;
  };
  const summary = valuesInLanguage(d['summary'], preferred).join('\n\n');
  const thumbnail = asList(d['thumbnail'])
    .filter(isRecord)
    .find(t => isHttp(t['id']));
  return {
    ...(summary ? { summary } : {}),
    metadata: asList(d['metadata'])
      .map(pair)
      .filter((e): e is DisplayEntry => !!e),
    ...(pair(d['requiredStatement']) ? { requiredStatement: pair(d['requiredStatement']) } : {}),
    ...(isHttp(d['rights'])
      ? { rights: { url: d['rights'], label: rightsName(d['rights']) } }
      : {}),
    providers: asList(d['provider'])
      .filter(isRecord)
      .map(agent => ({
        label: valuesInLanguage(agent['label'], preferred)[0] ?? '',
        homepages: links(agent['homepage'], preferred),
      }))
      .filter(agent => agent.label || agent.homepages.length),
    homepages: links(d['homepage'], preferred),
    seeAlso: links(d['seeAlso'], preferred),
    ...(thumbnail ? { thumbnail: thumbnail['id'] as string } : {}),
  };
};

/** True if there is anything to show. */
export const hasDisplayContent = (display: DescriptiveDisplay): boolean =>
  !!(
    display.summary ||
    display.metadata.length ||
    display.requiredStatement ||
    display.rights ||
    display.providers.length ||
    display.homepages.length ||
    display.seeAlso.length ||
    display.thumbnail
  );
