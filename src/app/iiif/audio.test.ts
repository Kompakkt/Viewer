import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeInput } from './__fixtures__/export-input';
import { exportManifest } from './exporter';
import { createInteractionRunner } from './interactions';
import { parseManifest } from './parser';
import type { Annotation, Scene } from './types';

const SCENE = 'https://example.org/scene/1';

/** A manifest with the given painting and other annotations in its Scene. */
const manifestWith = (painting: object[], annotations: object[] = []) => ({
  '@context': 'http://iiif.io/api/presentation/4/context.json',
  'id': 'https://example.org/manifest',
  'type': 'Manifest',
  'label': { en: ['Audio'] },
  'items': [
    {
      id: SCENE,
      type: 'Scene',
      items: [{ id: `${SCENE}/page`, type: 'AnnotationPage', items: painting }],
      ...(annotations.length
        ? { annotations: [{ id: `${SCENE}/annos`, type: 'AnnotationPage', items: annotations }] }
        : {}),
    },
  ],
});

const audioSource = (file: string) => ({
  id: `https://example.org/audio/${file}`,
  type: 'Audio',
  format: 'audio/mp3',
  duration: 10,
});

/** The Audio source as the parser keeps it (without its type) */
const parsedSource = (file: string) => {
  const { type: _type, ...source } = audioSource(file);
  return source;
};

const volume = (value: number) => ({ type: 'Quantity', unit: 'relative', quantityValue: value });

const at = (x: number, y: number, z: number) => ({
  type: 'SpecificResource',
  source: { id: SCENE, type: 'Scene' },
  selector: [{ type: 'PointSelector', x, y, z }],
});

const model = {
  id: `${SCENE}/model`,
  type: 'Annotation',
  motivation: ['painting'],
  body: { id: 'https://example.org/model.glb', type: 'Model' },
  target: { id: SCENE, type: 'Scene' },
};

describe('audio emitters (import)', () => {
  test('reads AmbientAudio, PointAudio and SpotAudio with their properties', () => {
    const parsed = parseManifest(
      manifestWith([
        {
          id: `${SCENE}/ambient`,
          type: 'Annotation',
          motivation: ['painting'],
          body: { type: 'AmbientAudio', source: audioSource('crowd.mp3'), volume: volume(0.1) },
          target: { id: SCENE, type: 'Scene' },
        },
        {
          id: `${SCENE}/point`,
          type: 'Annotation',
          motivation: ['painting'],
          behavior: ['hidden'],
          timeMode: 'loop',
          body: { type: 'PointAudio', source: audioSource('tuba.mp3'), volume: volume(0.2) },
          target: at(-3, 0, -2),
        },
        {
          id: `${SCENE}/spot`,
          type: 'Annotation',
          motivation: ['painting'],
          body: {
            type: 'SpotAudio',
            source: audioSource('drums.mp3'),
            angle: 45,
            lookAt: { type: 'PointSelector', x: 0, y: 0, z: 0 },
            volume: volume(0.3),
          },
          target: at(3, 0, -2),
        },
      ]),
    );
    expect(parsed.audio).toEqual([
      {
        annotationId: `${SCENE}/ambient`,
        kind: 'ambient',
        source: parsedSource('crowd.mp3'),
        volume: 0.1,
        transforms: [],
      },
      {
        annotationId: `${SCENE}/point`,
        kind: 'point',
        hidden: true,
        source: parsedSource('tuba.mp3'),
        volume: 0.2,
        position: { x: -3, y: 0, z: -2 },
        transforms: [],
        timeMode: 'loop',
      },
      {
        annotationId: `${SCENE}/spot`,
        kind: 'spot',
        source: parsedSource('drums.mp3'),
        volume: 0.3,
        angle: 45,
        position: { x: 3, y: 0, z: -2 },
        transforms: [],
        lookAtPoint: { x: 0, y: 0, z: 0 },
      },
    ]);
    expect(parsed.warnings).toEqual([]);
  });

  test('takes the position of a Scene URL fragment and warns about placing audio in time', () => {
    const parsed = parseManifest(
      manifestWith([
        {
          id: `${SCENE}/spot`,
          type: 'Annotation',
          motivation: ['painting'],
          body: { type: 'SpotAudio', source: audioSource('drums.mp3') },
          target: { id: `${SCENE}#3,0,-2&t=30,60`, type: 'Scene' },
        },
      ]),
    );
    expect(parsed.audio?.[0].position).toEqual({ x: 3, y: 0, z: -2 });
    expect(parsed.warnings).toEqual([
      `Annotation ${SCENE}/spot: audio placed in time (t=) is not supported yet and plays when the scene is shown`,
    ]);
  });

  test('skips an emitter without an Audio source', () => {
    const parsed = parseManifest(
      manifestWith([
        {
          id: `${SCENE}/ambient`,
          type: 'Annotation',
          motivation: ['painting'],
          body: { type: 'AmbientAudio' },
          target: { id: SCENE, type: 'Scene' },
        },
      ]),
    );
    expect(parsed.audio).toBeUndefined();
    expect(parsed.warnings).toEqual([
      `Annotation ${SCENE}/ambient: audio emitter without an Audio source`,
    ]);
  });

  test('activating annotations start, stop, reset, show and hide audio', () => {
    const parsed = parseManifest(
      manifestWith(
        [
          model,
          {
            id: `${SCENE}/click`,
            type: 'Annotation',
            motivation: ['painting'],
            body: { type: 'PointAudio', source: audioSource('click.mp3') },
            target: at(0, 0, 0),
          },
        ],
        [
          {
            id: `${SCENE}/activate`,
            type: 'Annotation',
            motivation: ['activating'],
            target: { id: `${SCENE}/model`, type: 'Annotation' },
            body: {
              type: 'List',
              items: [
                {
                  type: 'SpecificResource',
                  source: { id: `${SCENE}/click`, type: 'Annotation' },
                  action: ['reset', 'start', 'show'],
                },
              ],
            },
          },
        ],
      ),
    );
    expect(parsed.interactions?.[0].steps).toEqual([
      { annotationId: `${SCENE}/click`, actions: ['reset', 'start', 'show'] },
    ]);
    expect(parsed.warnings).toEqual([]);

    const log: string[] = [];
    const runner = createInteractionRunner(parsed.interactions!, {
      setVisible: (id, visible) => log.push(`${visible ? 'show' : 'hide'} ${id}`),
      startAnimation: () => log.push('start animation'),
      stopAnimation: () => log.push('stop animation'),
      resetAnimation: () => log.push('reset animation'),
      startAudio: id => log.push(`start ${id}`),
      stopAudio: id => log.push(`stop ${id}`),
      resetAudio: id => log.push(`reset ${id}`),
    });
    runner.trigger(`${SCENE}/model`);
    expect(log).toEqual([`reset ${SCENE}/click`, `start ${SCENE}/click`, `show ${SCENE}/click`]);
  });
});

describe('audio emitters (export)', () => {
  test('exports each kind as in the specification', () => {
    const { manifest, warnings } = exportManifest(
      makeInput({
        audio: [
          { kind: 'ambient', source: audioSource('crowd.mp3'), volume: 0.1 },
          {
            kind: 'spot',
            sourceId: 'imported/spot',
            source: audioSource('drums.mp3'),
            hidden: true,
            position: { x: 3, y: 0, z: -2 },
            lookAt: { x: 0, y: 0, z: 0 },
            angle: 45,
            volume: 0.3,
            timeMode: 'loop',
          },
        ],
      }),
    );
    expect(warnings.filter(w => /audio/i.test(w))).toEqual([]);
    const scene = manifest.items[0] as Scene;
    const painting = (scene.items?.at(0)?.items ?? []) as Annotation[];
    const audio = painting.filter(a => a.id.includes('/anno/audio/'));
    const sceneId = scene.id;
    expect(audio[0]).toMatchObject({
      id: `${sceneId}/anno/audio/1`,
      motivation: ['painting'],
      body: {
        type: 'AmbientAudio',
        source: audioSource('crowd.mp3'),
        volume: { type: 'Quantity', quantityValue: 0.1, unit: 'relative' },
      },
      target: { id: sceneId, type: 'Scene' },
    });
    expect(audio[1]).toMatchObject({
      behavior: ['hidden'],
      timeMode: 'loop',
      body: {
        type: 'SpotAudio',
        angle: 45,
        lookAt: { type: 'PointSelector', x: 0, y: 0, z: 0 },
      },
      target: {
        type: 'SpecificResource',
        selector: [{ type: 'PointSelector', x: 3, y: 0, z: -2 }],
      },
    });
  });
});

describe('light switch with sound (example)', () => {
  const file = join(
    import.meta.dir,
    '../../assets/iiif-interaction-examples/lightswitch-audio/manifest.json',
  );
  const parsed = parseManifest(JSON.parse(readFileSync(file, 'utf8')));
  const base =
    'https://raw.githubusercontent.com/Kompakkt/Viewer/main/src/assets/iiif-interaction-examples/lightswitch-audio';

  test('has a click and a hidden, looping hum', () => {
    expect(parsed.warnings).toEqual([]);
    expect(parsed.audio?.map(a => [a.source.id, a.hidden ?? false, a.timeMode])).toEqual([
      [`${base}/click.wav`, false, undefined],
      [`${base}/hum.wav`, true, 'loop'],
    ]);
  });

  test('clicks on and off and hums while the lamp is on', () => {
    const log: string[] = [];
    const short = (id: string) => id.slice(id.lastIndexOf('/') + 1);
    const runner = createInteractionRunner(parsed.interactions!, {
      setVisible: (id, visible) => log.push(`${visible ? 'show' : 'hide'} ${short(id)}`),
      startAnimation: (id, name, speed) => log.push(`animate ${short(id)} ${speed}`),
      stopAnimation: () => {},
      resetAnimation: () => {},
      startAudio: id => log.push(`start ${short(id)}`),
      stopAudio: id => log.push(`stop ${short(id)}`),
      resetAudio: id => log.push(`reset ${short(id)}`),
    });
    const [switchId] = [...runner.triggers];
    runner.trigger(switchId);
    expect(log).toEqual([
      'show light',
      'show hum',
      'animate switch 1',
      'reset click',
      'start click',
    ]);
    log.length = 0;
    runner.trigger(switchId);
    expect(log).toEqual([
      'hide light',
      'hide hum',
      'animate switch -1',
      'reset click',
      'start click',
    ]);
  });

  test('keeps its audio and audio steps through an export', () => {
    const { manifest } = exportManifest(
      makeInput({
        modelUrl: undefined,
        modelTransform: undefined,
        models: parsed.models.map(m => ({ url: m.url, sourceId: m.annotationId })),
        lights: parsed.lights.map(l => ({
          kind: l.kind,
          sourceId: l.annotationId,
          ...(l.hidden ? { hidden: true } : {}),
          position: l.position,
        })),
        audio: parsed.audio!.map(a => ({
          kind: a.kind,
          sourceId: a.annotationId,
          source: a.source,
          ...(a.hidden ? { hidden: true } : {}),
          position: a.position,
          volume: a.volume,
          timeMode: a.timeMode,
        })),
        interactions: parsed.interactions!.map(i => ({
          sourceId: i.annotationId,
          targets: i.targets,
          disabled: i.disabled,
          steps: i.steps.map(s => ({
            sourceId: s.annotationId,
            actions: s.actions,
            ...(s.animation ? { animation: s.animation } : {}),
          })),
        })),
      }),
    );
    const reimported = parseManifest(JSON.parse(JSON.stringify(manifest)));
    expect(reimported.audio?.map(a => [a.source.id, a.hidden ?? false, a.volume])).toEqual([
      [`${base}/click.wav`, false, 1],
      [`${base}/hum.wav`, true, 0.5],
    ]);
    const audioSteps = reimported.interactions!.map(i =>
      i.steps.filter(s => reimported.audio!.some(a => a.annotationId === s.annotationId)),
    );
    expect(audioSteps.map(steps => steps.map(s => s.actions))).toEqual([
      [['show'], ['reset', 'start']],
      [['hide'], ['reset', 'start']],
    ]);
  });
});
