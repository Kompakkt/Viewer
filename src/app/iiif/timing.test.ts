import { describe, expect, test } from 'bun:test';
import { makeAnnotation, makeInput } from './__fixtures__/export-input';
import { exportManifest } from './exporter';
import { parseManifest } from './parser';

const SCENE = 'https://example.org/scene/1';

const manifestWith = (
  painting: object[],
  annotations: object[] = [],
  scene: Record<string, unknown> = { duration: 20 },
) => ({
  '@context': 'http://iiif.io/api/presentation/4/context.json',
  'id': 'https://example.org/manifest',
  'type': 'Manifest',
  'label': { en: ['Timing'] },
  'items': [
    {
      id: SCENE,
      type: 'Scene',
      ...scene,
      items: [{ id: `${SCENE}/page`, type: 'AnnotationPage', items: painting }],
      ...(annotations.length
        ? { annotations: [{ id: `${SCENE}/annos`, type: 'AnnotationPage', items: annotations }] }
        : {}),
    },
  ],
});

const painting = (name: string, body: object, target: unknown, extra: object = {}) => ({
  id: `${SCENE}/${name}`,
  type: 'Annotation',
  motivation: ['painting'],
  body,
  target,
  ...extra,
});

const model = { id: 'https://example.org/model.glb', type: 'Model' };
const light = { id: 'https://example.org/light', type: 'PointLight' };
const audio = {
  type: 'PointAudio',
  source: { id: 'https://example.org/hum.wav', type: 'Audio', duration: 2 },
};
const timeSelector = (value: string) => ({ type: 'FragmentSelector', value });
const pointAndTime = (value: string) => ({
  type: 'SpecificResource',
  source: { id: SCENE, type: 'Scene' },
  selector: [{ type: 'PointSelector', x: 1, y: 2, z: 3 }, timeSelector(value)],
});

describe('Scene timing (import)', () => {
  test('reads the duration and the intervals of models, lights and audio', () => {
    const parsed = parseManifest(
      manifestWith([
        painting('model', model, { id: `${SCENE}#t=2,5`, type: 'Scene' }),
        painting('light', light, pointAndTime('t=4,10')),
        painting('audio', audio, {
          type: 'SpecificResource',
          source: { id: SCENE, type: 'Scene' },
          selector: [{ type: 'PointSelector', x: 0, y: 0, z: 0, refinedBy: timeSelector('t=6') }],
        }),
        painting('always', model, { id: SCENE, type: 'Scene' }),
      ]),
    );
    expect(parsed.duration).toBe(20);
    expect(parsed.models[0].during).toEqual({ start: 2, end: 5 });
    expect(parsed.lights[0].during).toEqual({ start: 4, end: 10 });
    expect(parsed.lights[0].position).toEqual({ x: 1, y: 2, z: 3 });
    expect(parsed.audio?.[0].during).toEqual({ start: 6, end: 20 });
    expect(parsed.models[1].during).toBeUndefined();
    expect(parsed.warnings).toEqual([]);
  });

  test('a time in a Scene without duration: always present, with a warning', () => {
    const parsed = parseManifest(
      manifestWith([painting('model', model, { id: `${SCENE}#t=2,5`, type: 'Scene' })], [], {}),
    );
    expect(parsed.duration).toBeUndefined();
    expect(parsed.models[0].during).toBeUndefined();
    expect(parsed.warnings).toEqual([
      `Annotation ${SCENE}/model: placed in time (t=2,5) in a Scene without duration, always present`,
    ]);
  });

  test('warns about unreadable times, cameras and Canvases in time, and timeMode scale', () => {
    const parsed = parseManifest(
      manifestWith([
        painting('model', model, { id: `${SCENE}#t=soon`, type: 'Scene' }),
        painting(
          'camera',
          { id: 'https://example.org/camera', type: 'PerspectiveCamera' },
          pointAndTime('t=1,2'),
        ),
        painting('audio', audio, pointAndTime('t=1,2'), { timeMode: 'scale' }),
      ]),
    );
    expect(parsed.models[0].during).toBeUndefined();
    expect(parsed.audio?.[0].timeMode).toBe('scale');
    expect(parsed.warnings).toEqual([
      `Annotation ${SCENE}/model: unreadable time "t=soon" was ignored`,
      `Annotation ${SCENE}/camera: placing a camera in time is not supported, it is always present`,
      `Annotation ${SCENE}/audio: timeMode "scale" is not supported for audio and is treated as "trim"`,
    ]);
  });

  test('comments: an interval, an instant, and an instant without a point', () => {
    const comment = (name: string, target: unknown) => ({
      id: `${SCENE}/${name}`,
      type: 'Annotation',
      motivation: ['commenting'],
      bodyValue: name,
      target,
    });
    const parsed = parseManifest(
      manifestWith(
        [painting('model', model, { id: SCENE, type: 'Scene' })],
        [
          comment('during', pointAndTime('t=8,12')),
          comment('instant', {
            type: 'SpecificResource',
            source: { id: SCENE, type: 'Scene' },
            selector: [{ type: 'PointSelector', x: 1, y: 0, z: 0, instant: 8 }],
          }),
          comment('timeOnly', {
            type: 'SpecificResource',
            source: { id: SCENE, type: 'Scene' },
            selector: [{ type: 'PointSelector', instant: 3 }],
          }),
        ],
      ),
    );
    const [during, instant, timeOnly] = parsed.comments;
    expect(during).toMatchObject({ during: { start: 8, end: 12 }, time: 8 });
    expect(instant).toMatchObject({ time: 8, point: { x: 1, y: 0, z: 0 } });
    expect(instant.during).toBeUndefined();
    expect(timeOnly).toMatchObject({ time: 3, point: { x: 0, y: 0, z: 0 } });
    expect(parsed.warnings).toEqual([
      `Comment ${SCENE}/timeOnly has a time but no point in space and is shown at the origin`,
    ]);
  });

  test('a timed comment on a shape is anchored at the shape centre', () => {
    const parsed = parseManifest(
      manifestWith(
        [painting('model', model, { id: SCENE, type: 'Scene' })],
        [
          {
            id: `${SCENE}/shape`,
            type: 'Annotation',
            motivation: ['commenting'],
            bodyValue: 'shape',
            target: {
              type: 'SpecificResource',
              source: { id: SCENE, type: 'Scene' },
              selector: [
                { type: 'WktSelector', value: 'POLYGON Z ((0 0 0, 2 0 0, 2 2 0, 0 2 0, 0 0 0))' },
                timeSelector('t=8,12'),
              ],
            },
          },
        ],
      ),
    );
    expect(parsed.comments[0]).toMatchObject({
      point: { x: 1, y: 1, z: 0 },
      during: { start: 8, end: 12 },
      time: 8,
    });
    expect(parsed.warnings).toEqual([
      `Comment ${SCENE}/shape: the WktSelector shape is shown as a point at its centre`,
    ]);
  });
});

describe('timed activating annotations (import)', () => {
  const activating = (name: string, target: unknown, extra: object = {}) => ({
    id: `${SCENE}/${name}`,
    type: 'Annotation',
    motivation: ['activating'],
    target,
    body: {
      type: 'SpecificResource',
      source: { id: `${SCENE}/light`, type: 'Annotation' },
      action: ['show'],
    },
    ...extra,
  });
  const scene = [
    painting('model', model, { id: SCENE, type: 'Scene' }),
    painting('light', light, { id: SCENE, type: 'Scene' }, { behavior: ['hidden'] }),
  ];

  test('a Scene URL fragment, a Scene reference with t= and a FragmentSelector set `at`', () => {
    const parsed = parseManifest(
      manifestWith(scene, [
        activating('a', `${SCENE}#t=2,3`),
        activating('b', { id: `${SCENE}#t=5`, type: 'Scene' }),
        activating('c', {
          type: 'SpecificResource',
          source: { id: SCENE, type: 'Scene' },
          selector: [timeSelector('t=7,8')],
        }),
      ]),
    );
    expect(parsed.interactions?.map(i => [i.annotationId, i.targets, i.at])).toEqual([
      [`${SCENE}/a`, [], { start: 2, end: 3 }],
      [`${SCENE}/b`, [], { start: 5, end: 20 }],
      [`${SCENE}/c`, [], { start: 7, end: 8 }],
    ]);
    expect(parsed.interactions?.[0].steps).toEqual([
      { annotationId: `${SCENE}/light`, actions: ['show'] },
    ]);
    expect(parsed.warnings).toEqual([]);
  });

  test('without a duration a timed activating annotation targets nothing known', () => {
    const parsed = parseManifest(manifestWith(scene, [activating('a', `${SCENE}#t=2,3`)], {}));
    expect(parsed.interactions ?? []).toEqual([]);
    expect(parsed.warnings).toEqual([
      `Activating annotation ${SCENE}/a: placed in time (t=2,3) in a Scene without duration, always present`,
      `Activating annotation ${SCENE}/a does not target a known comment`,
    ]);
  });
});

describe('Scene timing (export and round trip)', () => {
  test('warns when the time of a comment anchored on a model cannot be exported', () => {
    const { warnings } = exportManifest(
      makeInput({
        duration: 20,
        models: [{ url: 'https://example.org/model.glb', sourceId: 'imported/model' }],
        annotations: [makeAnnotation('c1', 1, 'Anchored', 'Text', { x: 1, y: 0, z: 0 })],
        commentSources: {
          c1: {
            title: 'Anchored',
            description: 'Text',
            bodies: [],
            anchor: { sourceId: 'imported/model', point: { x: -1, y: 0, z: 0 } },
            time: 8,
            during: { start: 8, end: 12 },
          },
        },
      }),
    );
    expect(warnings).toContain(
      'Comment c1 is anchored on an annotation; its time (t=8,12) cannot be exported',
    );
  });

  test('exports the duration, intervals, timed interactions and comment times', () => {
    const { manifest, warnings } = exportManifest(
      makeInput({
        duration: 20,
        models: [
          {
            url: 'https://example.org/model.glb',
            sourceId: 'imported/model',
            during: { start: 2, end: 5 },
          },
        ],
        lights: [
          {
            kind: 'point',
            sourceId: 'imported/light',
            position: { x: 1, y: 2, z: 3 },
            during: { start: 4, end: 10 },
          },
        ],
        audio: [
          {
            kind: 'ambient',
            sourceId: 'imported/hum',
            source: { id: 'https://example.org/hum.wav' },
            during: { start: 6, end: 20 },
          },
        ],
        annotations: [makeAnnotation('note', 1, 'Note', 'At eight', { x: 1, y: 0, z: 0 })],
        commentSources: {
          note: {
            title: 'Note',
            description: 'At eight',
            bodies: [],
            time: 8,
            during: { start: 8, end: 12 },
          },
        },
        interactions: [
          {
            sourceId: 'imported/on',
            targets: [],
            disabled: false,
            at: { start: 2, end: 3 },
            steps: [{ sourceId: 'imported/light', actions: ['show'] }],
          },
        ],
      }),
    );
    expect(warnings.filter(w => /interaction|time/i.test(w))).toEqual([]);

    const reparsed = parseManifest(manifest);
    expect(reparsed.duration).toBe(20);
    expect(reparsed.models[0].during).toEqual({ start: 2, end: 5 });
    expect(reparsed.lights[0]).toMatchObject({
      during: { start: 4, end: 10 },
      position: { x: 1, y: 2, z: 3 },
    });
    expect(reparsed.audio?.[0].during).toEqual({ start: 6, end: 20 });
    expect(reparsed.comments[0]).toMatchObject({ time: 8, during: { start: 8, end: 12 } });
    expect(reparsed.interactions?.[0]).toMatchObject({ targets: [], at: { start: 2, end: 3 } });
    expect(reparsed.warnings).toEqual([]);
  });

  test('without a duration, no timing is exported', () => {
    const { manifest } = exportManifest(
      makeInput({
        models: [{ url: 'https://example.org/model.glb', during: { start: 2, end: 5 } }],
      }),
    );
    const reparsed = parseManifest(manifest);
    expect(reparsed.duration).toBeUndefined();
    expect(reparsed.models[0].during).toBeUndefined();
    expect(reparsed.warnings).toEqual([]);
  });
});
