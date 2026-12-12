import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeInput } from './__fixtures__/export-input';
import { commentToAnnotation } from './comments';
import { exportManifest } from './exporter';
import type { IIIFSceneExport } from './import.service';
import { createInteractionRunner } from './interactions';
import type { IIIFInteraction } from './model';
import { parseManifest } from './parser';
import { importedSceneExportInput } from './scene-export';

const LIGHTSWITCH_DIR = join(import.meta.dir, '../../assets/iiif-external-examples/lightswitch');
const readLightswitch = (file: string) =>
  parseManifest(JSON.parse(readFileSync(join(LIGHTSWITCH_DIR, file), 'utf8')));

/** A runner whose effects are recorded as strings. */
const recording = (interactions: IIIFInteraction[]) => {
  const log: string[] = [];
  const runner = createInteractionRunner(interactions, {
    setVisible: (id, visible) => log.push(`${visible ? 'show' : 'hide'} ${id}`),
    startAnimation: (id, name, speed) => log.push(`start ${id} ${name} ${speed}`),
    stopAnimation: (id, name) => log.push(`stop ${id} ${name}`),
    resetAnimation: (id, name) => log.push(`reset ${id} ${name}`),
    startAudio: id => log.push(`start audio ${id}`),
    stopAudio: id => log.push(`stop audio ${id}`),
    resetAudio: id => log.push(`reset audio ${id}`),
  });
  return { log, runner };
};

describe('createInteractionRunner', () => {
  const on: IIIFInteraction = {
    annotationId: 'on',
    targets: ['switch'],
    disabled: false,
    steps: [
      { annotationId: 'on', actions: ['disable'] },
      { annotationId: 'off', actions: ['enable'] },
      { annotationId: 'lamp', actions: ['show'] },
      { annotationId: 'switch', actions: ['start'], animation: { name: 'Flip', speed: 1 } },
    ],
  };
  const off: IIIFInteraction = {
    annotationId: 'off',
    targets: ['switch'],
    disabled: true,
    steps: [
      { annotationId: 'off', actions: ['disable'] },
      { annotationId: 'lamp', actions: ['hide'] },
      { annotationId: 'switch', actions: ['start'], animation: { name: 'Flip', speed: -1 } },
      { annotationId: 'on', actions: ['enable'] },
    ],
  };

  test('toggles between two interactions that enable each other', () => {
    const { log, runner } = recording([on, off]);
    expect(runner.trigger('switch')).toBe(1);
    expect(log).toEqual(['show lamp', 'start switch Flip 1']);
    expect(runner.isEnabled('on')).toBe(false);
    expect(runner.isEnabled('off')).toBe(true);

    log.length = 0;
    expect(runner.trigger('switch')).toBe(1);
    expect(log).toEqual(['hide lamp', 'start switch Flip -1']);
    expect(runner.isEnabled('on')).toBe(true);

    log.length = 0;
    runner.trigger('switch');
    expect(log).toEqual(['show lamp', 'start switch Flip 1']);
  });

  test('an interaction enabled during a trigger does not run in the same trigger', () => {
    const { log, runner } = recording([off, on]);
    runner.trigger('switch');
    expect(log).toEqual(['show lamp', 'start switch Flip 1']);
  });

  test('ignores other targets and lists the triggers', () => {
    const { log, runner } = recording([on, off]);
    expect(runner.trigger('lamp')).toBe(0);
    expect(log).toEqual([]);
    expect([...runner.triggers]).toEqual(['switch']);
  });

  test('stop and reset act on the selected animation; speed defaults to 1', () => {
    const { log, runner } = recording([
      {
        annotationId: 'a',
        targets: ['t'],
        disabled: false,
        steps: [
          { annotationId: 'm', actions: ['stop', 'reset', 'start'], animation: { name: 'Run' } },
        ],
      },
    ]);
    runner.trigger('t');
    expect(log).toEqual(['stop m Run', 'reset m Run', 'start m Run 1']);
  });
});

describe('light switch examples', () => {
  const MODEL = 'https://example.org/iiif/painting-annotation/lightswitch-1';
  const LIGHT = 'https://example.org/iiif/scene/switch/scene-1/lights/point-light-4';
  const COMMENT = 'https://example.org/iiif/scene/switch/scene-1/annos/1/switch-comment-0';

  test('lightswitch.json: clicking the model toggles the hidden light', () => {
    const model = readLightswitch('lightswitch.json');
    expect(model.warnings).toEqual([]);
    expect(model.lights.find(l => l.annotationId === LIGHT)?.hidden).toBe(true);
    // The comment targets the model: anchored on it when the scene is built
    expect(model.comments.map(c => [c.annotationId, c.anchorAnnotationId])).toEqual([
      [COMMENT, MODEL],
    ]);
    expect(model.interactions?.map(i => [i.targets, i.disabled])).toEqual([
      [[MODEL], false],
      [[MODEL], true],
    ]);
    const { log, runner } = recording(model.interactions!);
    runner.trigger(MODEL);
    runner.trigger(MODEL);
    runner.trigger(COMMENT);
    expect(log).toEqual([`show ${LIGHT}`, `hide ${LIGHT}`]);
  });

  test('lightswitch-animated.json: the switch animation plays forwards and backwards', () => {
    const model = readLightswitch('lightswitch-animated.json');
    expect(model.warnings).toEqual([]);
    const { log, runner } = recording(model.interactions!);
    runner.trigger(MODEL);
    runner.trigger(MODEL);
    expect(log).toEqual([
      `show ${LIGHT}`,
      `start ${MODEL} SwitchAction 1`,
      `hide ${LIGHT}`,
      `start ${MODEL} SwitchAction -1`,
    ]);
  });

  test('lightswitch-animated-anno.json: the comment is the switch', () => {
    const model = readLightswitch('lightswitch-animated-anno.json');
    expect(model.warnings).toEqual([]);
    const { log, runner } = recording(model.interactions!);
    expect(runner.trigger(MODEL)).toBe(0);
    runner.trigger(COMMENT);
    expect(log).toEqual([`show ${LIGHT}`, `start ${MODEL} SwitchAction 1`]);
  });

  test('Voyager exports: the model is the switch, the comment is a List of a Choice', () => {
    const model = readLightswitch('voyager_iiif_lightswitch_anim.json');
    expect(model.warnings).toEqual([
      'Annotation https://example.org/iiif/3d/anno1: Unsupported body type "imagebasedlight"',
    ]);
    expect(model.comments[0].title).toBe('Click the switch to turn the light on or off');
    const { log, runner } = recording(model.interactions!);
    runner.trigger('https://example.org/iiif/3d/anno4');
    expect(log).toEqual([
      'show https://example.org/iiif/3d/anno2',
      'start https://example.org/iiif/3d/anno4 SwitchAction 1',
    ]);
  });
});

describe('light switch round trip: import → export → import', () => {
  /** What the IIIF export gets for an imported scene (as importedSceneExportInput builds it). */
  const roundTrip = (file: string) => {
    const original = readLightswitch(file);
    // The scene builder anchors comments on a model at a surface point.
    for (const comment of original.comments) {
      if (comment.anchorAnnotationId) comment.point = { x: 0.01, y: 0.02, z: 0.03 };
    }
    const scene: IIIFSceneExport = {
      models: original.models.map(m => ({ url: m.url, meshes: [], annotationId: m.annotationId })),
      canvases: [],
      comments: original.comments,
      interactions: original.interactions ?? [],
      labels: {},
      name: original.label,
      describeCameraAlternatives: () => [],
      describeLights: () =>
        original.lights.map(l => ({
          kind: l.kind,
          sourceId: l.annotationId,
          ...(l.hidden ? { hidden: true } : {}),
          position: l.position,
        })),
      describeAudio: () =>
        (original.audio ?? []).map(a => ({
          kind: a.kind,
          sourceId: a.annotationId,
          source: a.source,
          ...(a.hidden ? { hidden: true } : {}),
          ...(a.position ? { position: a.position } : {}),
          ...(a.volume !== undefined ? { volume: a.volume } : {}),
          ...(a.timeMode ? { timeMode: a.timeMode } : {}),
        })),
      activateComment: () => {},
    };
    const { input } = importedSceneExportInput(scene, original.label, {
      toAbsolute: url => url,
      placementOf: () => ({ warnings: [] }),
    });
    const annotations = original.comments.map((comment, index) =>
      commentToAnnotation(
        comment,
        index + 1,
        { position: { x: 0, y: 0, z: 1 }, target: comment.point } as any,
        { x: 0, y: 0, z: 1 },
      ),
    );
    const { manifest, warnings } = exportManifest(
      makeInput({ modelUrl: undefined, modelTransform: undefined, annotations, ...input }),
    );
    const json = JSON.parse(JSON.stringify(manifest));
    // Placements come from the loaded meshes, which this test has none of.
    const relevant = warnings.filter(w => !w.startsWith('Effective model placement unavailable'));
    return { original, json, warnings: relevant, reimported: parseManifest(json) };
  };

  test('lightswitch-animated.json: the switch keeps working after the export', () => {
    const { json, warnings, reimported } = roundTrip('lightswitch-animated.json');
    expect(warnings).toEqual([]);
    expect(reimported.warnings).toEqual([]);
    const [model] = reimported.models;
    const [light] = reimported.lights.filter(l => l.hidden);
    expect(reimported.comments[0].anchorAnnotationId).toBe(model.annotationId);
    const { log, runner } = recording(reimported.interactions!);
    runner.trigger(model.annotationId);
    runner.trigger(model.annotationId);
    expect(log).toEqual([
      `show ${light.annotationId}`,
      `start ${model.annotationId} SwitchAction 1`,
      `hide ${light.annotationId}`,
      `start ${model.annotationId} SwitchAction -1`,
    ]);
    // Spec form: one activating annotation per interaction, with a List body
    const page = json.items[0].annotations[0].items;
    const interaction = page.find((a: any) => a.id.endsWith('/interaction/2'));
    expect(interaction.behavior).toEqual(['disabled']);
    expect(interaction.target).toEqual({ id: model.annotationId, type: 'Annotation' });
    expect(interaction.body.type).toBe('List');
    expect(interaction.body.items[2].selector).toEqual([
      { type: 'AnimationSelector', value: 'SwitchAction', speed: -1 },
    ]);
  });

  test('lightswitch-animated-anno.json: the comment stays the switch', () => {
    const { warnings, reimported } = roundTrip('lightswitch-animated-anno.json');
    expect(warnings).toEqual([]);
    expect(reimported.warnings).toEqual([]);
    const comment = reimported.comments[0];
    const { log, runner } = recording(reimported.interactions!);
    expect(runner.trigger(reimported.models[0].annotationId)).toBe(0);
    runner.trigger(comment.annotationId);
    expect(log).toHaveLength(2);
  });

  test('a moved comment is exported at its point', () => {
    const original = readLightswitch('lightswitch.json');
    const comment = original.comments[0];
    const { input } = importedSceneExportInput(
      {
        models: original.models.map(m => ({
          url: m.url,
          meshes: [],
          annotationId: m.annotationId,
        })),
        canvases: [],
        comments: original.comments,
        interactions: [],
        labels: {},
        name: original.label,
        describeCameraAlternatives: () => [],
        describeLights: () => [],
        describeAudio: () => [],
        activateComment: () => {},
      },
      original.label,
      { toAbsolute: url => url, placementOf: () => ({ warnings: [] }) },
    );
    const moved = commentToAnnotation(
      { ...comment, point: { x: 1, y: 2, z: 3 } },
      1,
      { position: { x: 0, y: 0, z: 1 }, target: { x: 1, y: 2, z: 3 } } as any,
      { x: 0, y: 0, z: 1 },
    );
    const { manifest } = exportManifest(
      makeInput({ modelUrl: undefined, modelTransform: undefined, annotations: [moved], ...input }),
    );
    const exported = (manifest.items[0] as any).annotations[0].items[0];
    expect(exported.target.selector).toEqual([{ type: 'PointSelector', x: 1, y: 2, z: 3 }]);
  });

  test('setEnabled enables and disables an interaction from outside (a timeline)', () => {
    const runner = createInteractionRunner(
      [
        { annotationId: 'on', targets: ['switch'], disabled: false, steps: [] },
        { annotationId: 'off', targets: ['switch'], disabled: true, steps: [] },
      ],
      {
        setVisible: () => {},
        startAnimation: () => {},
        stopAnimation: () => {},
        resetAnimation: () => {},
        startAudio: () => {},
        stopAudio: () => {},
        resetAudio: () => {},
      },
    );
    runner.setEnabled('off', true);
    runner.setEnabled('on', false);
    runner.setEnabled('unknown', true);
    expect(runner.isEnabled('off')).toBe(true);
    expect(runner.isEnabled('on')).toBe(false);
    expect(runner.isEnabled('unknown')).toBe(false);
    expect(runner.trigger('switch')).toBe(1);
  });
});
